// Bounded, batched retention sweep -- see retention.policy.js for the why and the
// exact (small) set of collections it may touch.
//
// Safety properties (each is asserted in tests/maintenance/retention-and-db-usage.mjs):
//   * only collections listed in the policy table are ever queried;
//   * deletes are always an explicit `_id` list found by a prior `find`, never a
//     bare timestamp filter, in batches of `batchSize` -- and the delete ALSO
//     repeats the policy's own filter (age, status, events), so a row that
//     changed between the lookup and the delete (a closed job listing that came
//     back 'active', a cache entry that was rewritten, a role whose date was
//     repaired) survives;
//   * capped per run (`maxPerRun`) and time-boxed (`timeBudgetMs`) so it can never
//     dominate the hourly ingestion request it runs inside;
//   * a write-blocked cluster (Atlas error code 8000) stops the whole sweep at the
//     first failure instead of hammering every remaining collection;
//   * one collection failing never stops the others, and nothing here throws;
//   * the log line carries counts and collection names only, never row contents.
//
// `capped: true` means the per-run limit was reached, so more expired rows MAY
// remain; the next hourly run continues where this one stopped.
import { RETENTION_POLICIES, resolveRetentionMode } from './retention.policy.js'

const DAY_MS = 86400e3
const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function isQuotaError(e) {
  return e?.code === 8000 || /over your space quota|writes are blocked/i.test(String(e?.message || ''))
}

export async function runRetentionSweep({
  db,
  now = Date.now(),
  mode = resolveRetentionMode(process.env.RETENTION_SWEEP),
  policies = RETENTION_POLICIES,
  batchSize = 500,
  maxPerRun = 20000,
  timeBudgetMs = 20000,
  pauseMs = 50,
  clock = Date.now,
  sleep = defaultSleep,
  log = console,
} = {}) {
  const summary = {
    mode, totalDeleted: 0, totalWouldDelete: 0,
    blocked: false, capped: false, timeBudgetExhausted: false,
    collections: [],
  }
  if (mode === 'off') { summary.skipped = true; return summary }

  const started = clock()

  for (const policy of policies) {
    if (summary.blocked || summary.capped || summary.timeBudgetExhausted) break

    const cutoff = new Date(now - policy.maxAgeDays * DAY_MS).toISOString()
    // The age condition is `field < cutoff`, or -- for a rule that is not that simple (the job age
    // window) -- whatever the policy's own filterFor(cutoff) builds. `match` (e.g. status: 'stale')
    // goes in first so nothing in it can ever override the age condition or the event list.
    const age = typeof policy.filterFor === 'function' ? policy.filterFor(cutoff) : { [policy.field]: { $lt: cutoff } }
    const filter = { ...(policy.match || {}), ...age }
    if (Array.isArray(policy.events) && policy.events.length) filter.event = { $in: [...policy.events] }
    const entry = { collection: policy.collection, ...(policy.rule ? { rule: policy.rule } : {}), maxAgeDays: policy.maxAgeDays, cutoff }
    summary.collections.push(entry)

    try {
      const col = db.collection(policy.collection)

      if (mode === 'dry-run') {
        entry.wouldDelete = await col.countDocuments(filter, { limit: maxPerRun })
        summary.totalWouldDelete += entry.wouldDelete
        continue
      }

      entry.deleted = 0
      while (true) {
        if (clock() - started > timeBudgetMs) { summary.timeBudgetExhausted = true; break }
        const remaining = maxPerRun - summary.totalDeleted
        if (remaining <= 0) { summary.capped = true; break }
        const take = Math.min(batchSize, remaining)

        const docs = await col.find(filter, { projection: { _id: 1 } }).limit(take).toArray()
        if (!docs.length) break

        // The filter is repeated next to the ids: a row that stopped matching since
        // the lookup is left alone. `_id` is last so the filter can never replace it.
        const res = await col.deleteMany({ ...filter, _id: { $in: docs.map(d => d._id) } })
        const n = Number(res?.deletedCount) || 0
        entry.deleted += n
        summary.totalDeleted += n
        // A batch that removed nothing would otherwise be re-read and re-"deleted"
        // forever; stop and flag it.
        if (n === 0) { entry.stalled = true; break }
        if (docs.length < take) break
        await sleep(pauseMs)
      }
    } catch (e) {
      if (isQuotaError(e)) { entry.error = 'writes_blocked'; summary.blocked = true }
      else entry.error = String(e?.message || e).slice(0, 200)
    }
  }

  log.log('[retention] sweep', JSON.stringify(summary))
  return summary
}
