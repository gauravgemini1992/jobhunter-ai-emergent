// Nov 2026 -- the one-time clean-up behind "only India, Australia, the UK and the UAE for now" (job-region-policy.js).
//
// WHY IT EXISTS. From the moment the region rule ships, the hourly pull no longer stores or refreshes a role of another country, and the search
// index no longer shows one. A role that is already stored then leaves the database by itself: the closure rule closes it once two complete pulls
// have gone by without it, and the retention sweep deletes a closed row two days after it was last seen -- about two to three days in all. During
// that time those rows still fill the 36,000-role storage cap (JOB_STORE_MAX_ROWS), so NEW roles of the four countries are refused until space
// frees up. This step deletes them straight away instead, a bounded slice per hourly run.
//
// IT DELETES DATA, so it is switched on by a setting, never by default:
//   JOB_REGIONS_PURGE = dry-run (the default: unset, empty or unreadable) | on | off
//     dry-run  scans the stored roles and logs how many it WOULD delete; nothing is written
//     on      deletes (and logs how many it deleted)
//     off      does nothing
//   JOB_REGIONS_PURGE_MAX_PER_RUN       roles deleted per hourly run, default 6000 (100..20000)
//   JOB_REGIONS_PURGE_TIME_BUDGET_MS    time box per run, default 8000 (1000..30000): this runs inside the hourly cron request, whose client gives up
//                                       after 280 s, next to the retention sweep (20 s) and the pull (240 s)
// It does nothing at all while the region rule is off (JOB_REGIONS=ALL).
//
// WHAT IT MAY DELETE. Only a role whose location text the rule judges 'out': it names places outside the allowed countries and none inside
// ("Austin, TX", "Dublin, Ireland", "Remote - USA"). Never one that is 'in', never one with no place in its text ('unplaced': "Remote", empty),
// and never one whose place the rule cannot read ('unknown'): an unreadable name may well be an Indian suburb, and deleting it would be a mistake
// nobody could undo. Roles of every status go -- a live role of another country is exactly what this is for -- but the delete repeats the
// location text next to the ids, so a row whose location changed between the lookup and the delete (a pull that has just rewritten it) survives.
// Saved jobs, favourites and applications keep their own copy of a role, so deleting the row cannot break them (the same holds for the retention sweep).
//
// SAFETY NETS, all asserted in tests/maintenance/region-purge.mjs:
//   * a tripwire: nothing is deleted until at least one role has been judged IN (proof that the rule recognizes the four countries). Roles that
//     name no place ("Remote") or a place nobody can read prove nothing -- a broken word list would leave exactly those. A run that holds as many
//     roles to delete as it may delete in one run without a single one judged in, or that scans at least 1,000 roles in all and finds none, means the
//     rule (or its word lists) is broken, not that the store holds no role of the four countries -- nothing is deleted and the run says so (a dry
//     run says so too, so the log a person reads before switching the purge on already shows it);
//   * deletes go in batches of explicit `_id` lists (also the roles held back until the first one judged in turned up: in slices of one batch, with
//     the pause between them), capped per run and time-boxed (a run that is out of time stops between two batches); a write-blocked cluster
//     (Atlas code 8000) stops the run at once;
//   * the log line carries counts, at most five location texts that could not be read (so a name missing from job-region-places.js gets added) and
//     at most eight distinct location texts of roles judged out, picked by a hash of the text so they are a fair, order-independent picture of
//     what goes -- a person reads them in the dry-run log before switching the purge on.
// Nothing here throws into the caller.
import { classifyLocation, resolveRegionConfig } from '../jobs/sources/job-region-policy.js'

export const REGION_PURGE_COLLECTION = 'ingested_company_jobs'
const TRIPWIRE_MIN_ROWS = 1000
const OUT_SAMPLE_LIMIT = 8
const SAMPLE_TEXT_CHARS = 60

// FNV-1a over the text: a stable number, so the same store always gives the same samples whatever the order the rows are read in.
function textHash(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function isQuotaError(e) {
  return e?.code === 8000 || /over your space quota|writes are blocked/i.test(String(e?.message || ''))
}

function clampedInt(raw, { min, max, fallback }) {
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, n))
}

/** unset / empty / unreadable -> 'dry-run' (it must never delete by accident); on | 1 | true | yes -> 'on'; off | 0 | false | no | disabled -> 'off'. */
export function resolveRegionPurgeMode(raw) {
  if (raw === undefined || raw === null) return 'dry-run'
  const v = String(raw).trim().toLowerCase()
  if (v === 'on' || v === '1' || v === 'true' || v === 'yes') return 'on'
  if (v === 'off' || v === '0' || v === 'false' || v === 'no' || v === 'disabled') return 'off'
  return 'dry-run'
}

/** { mode, maxPerRun, timeBudgetMs } from the environment. */
export function resolveRegionPurgeSettings(env = process.env) {
  return {
    mode: resolveRegionPurgeMode(env?.JOB_REGIONS_PURGE),
    maxPerRun: clampedInt(env?.JOB_REGIONS_PURGE_MAX_PER_RUN, { min: 100, max: 20000, fallback: 6000 }),
    timeBudgetMs: clampedInt(env?.JOB_REGIONS_PURGE_TIME_BUDGET_MS, { min: 1000, max: 30000, fallback: 8000 }),
  }
}

export async function runRegionPurge({
  db,
  config = resolveRegionConfig(),
  mode = resolveRegionPurgeMode(process.env.JOB_REGIONS_PURGE),
  maxPerRun = 6000,
  timeBudgetMs = 8000,
  batchSize = 500,
  pauseMs = 50,
  clock = Date.now,
  sleep = defaultSleep,
  log = console,
} = {}) {
  const summary = {
    mode, rule: config.enabled ? config.regions.join(',') : 'off',
    scanned: 0, in: 0, unplaced: 0, unknown: 0, out: 0,
    wouldDelete: 0, deleted: 0,
    complete: false, capped: false, timeBudgetExhausted: false, blocked: false, tripwire: false,
    unknownSamples: [], outSamples: [],
  }
  if (mode === 'off') { summary.skipped = 'off'; return summary }
  if (!config.enabled) { summary.skipped = 'region_rule_off'; return summary }

  const started = clock()
  let col = null // set inside the try below: a missing or broken database handle ends the run with an error in the summary, never a throw
  let pending = [] // { _id, location } of roles judged 'out' and waiting for their batch to be deleted

  // Deletes what is pending, one batch at a time. The roles held back until the first one judged in turned up can number a whole run's worth, so
  // they go in slices like any others, with the pause between them; a run that is out of time stops between two slices and drops the rest (the next
  // hourly run finds them again). The first slice of a call always goes: what was judged before the time ran out is still deleted.
  async function flush() {
    let first = true
    while (pending.length) {
      if (!first) {
        await sleep(pauseMs)
        if (clock() - started > timeBudgetMs) { summary.timeBudgetExhausted = true; pending = []; return }
      }
      first = false
      const batch = pending.splice(0, batchSize)
      const ids = batch.map(d => d._id)
      const places = [...new Set(batch.map(d => d.location))]
      // The ids AND their location texts: a row that was rewritten with another place since the lookup no longer matches and stays.
      const res = await col.deleteMany({ location: { $in: places }, _id: { $in: ids } })
      const n = Number(res?.deletedCount) || 0
      summary.deleted += n
      if (n === 0) throw Object.assign(new Error('region purge stalled: a batch deleted nothing'), { stalled: true })
    }
  }

  const sampled = [] // [{ hash, text }] sorted by hash: the OUT_SAMPLE_LIMIT distinct texts of roles judged out with the smallest hash
  function noteOut(location) {
    const text = String(location ?? '').slice(0, SAMPLE_TEXT_CHARS)
    const hash = textHash(text)
    if (sampled.length >= OUT_SAMPLE_LIMIT && hash >= sampled[sampled.length - 1].hash) return
    if (sampled.some(x => x.text === text)) return
    sampled.push({ hash, text })
    sampled.sort((a, b) => a.hash - b.hash)
    if (sampled.length > OUT_SAMPLE_LIMIT) sampled.pop()
  }

  // Proof that the rule recognizes the four countries: roles judged IN. Roles with no place in their text ('unplaced') or an unreadable place
  // ('unknown') prove nothing: a broken word list would leave exactly those.
  const proof = () => summary.in
  try {
    col = db.collection(REGION_PURGE_COLLECTION)
    const cursor = col.find({}, { projection: { _id: 1, location: 1 }, batchSize: 1000 })
    for await (const doc of cursor) { // leaving the loop closes the cursor
      if (clock() - started > timeBudgetMs) { summary.timeBudgetExhausted = true; break }
      summary.scanned++
      const verdict = classifyLocation(doc.location, config).verdict
      summary[verdict]++
      if (verdict === 'unknown' && summary.unknownSamples.length < 5) {
        const text = String(doc.location ?? '').slice(0, 60)
        if (!summary.unknownSamples.includes(text)) summary.unknownSamples.push(text)
      }
      if (verdict !== 'out') continue
      noteOut(doc.location)
      if (mode === 'dry-run') { summary.wouldDelete++; continue }
      if (proof() === 0) {
        // No role judged in so far. Hold this one (it is only deleted once a role judged in has turned up). The hold may grow to as many roles as
        // one run may delete; with that many to delete and not one judged in the rule is broken (the store is not empty of the four countries): stop.
        // Not "the first 1,000 rows": the oldest rows of a store can all belong to one country, and the tripwire must not be fooled by that.
        if (pending.length >= maxPerRun) { summary.tripwire = true; break }
        pending.push({ _id: doc._id, location: doc.location })
        continue
      }
      if (summary.deleted + pending.length >= maxPerRun) { summary.capped = true; break }
      pending.push({ _id: doc._id, location: doc.location })
      if (pending.length >= batchSize) { await flush(); await sleep(pauseMs) }
    }
    // A scan of at least TRIPWIRE_MIN_ROWS roles in which not one was judged in: the rule (or its word lists) is broken. Flagged in a dry run too.
    if (!summary.tripwire && summary.scanned >= TRIPWIRE_MIN_ROWS && proof() === 0 && summary.out > 0) summary.tripwire = true
    if (mode === 'on' && !summary.tripwire && proof() > 0) await flush() // a store with no role judged in (tiny, or all of it elsewhere) deletes nothing on so little evidence
    summary.complete = !summary.tripwire && !summary.capped && !summary.timeBudgetExhausted && !summary.blocked
  } catch (e) {
    if (isQuotaError(e)) { summary.blocked = true; summary.error = 'writes_blocked' }
    else summary.error = String(e?.message || e).slice(0, 200)
  }
  summary.outSamples = sampled.map(x => x.text)

  try {
    const note = summary.tripwire
      ? '-- TRIPWIRE: not one scanned role was judged in (a place of the four countries), so the region rule (or its word lists) looks broken; nothing is deleted'
      : mode === 'dry-run'
        ? `-- dry run: nothing was deleted; ${summary.wouldDelete} of ${summary.scanned} scanned roles are in other countries (set JOB_REGIONS_PURGE=on to delete them)`
        : ''
    log.log('[region-purge]', JSON.stringify(summary), note)
  } catch { /* logging must never fail the run */ }
  return summary
}
