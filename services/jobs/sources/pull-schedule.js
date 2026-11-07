// Release 16 (Nov 2026) -- "pull new listings once every 3 hours", decided inside the app.
//
// THE SITUATION. One Render cron job calls POST /api/cron/ingest-company-jobs every HOUR. That call
// carries more than the company-job pull: the endpoint runs the housekeeping first (storage report and
// retention sweep, services/maintenance), and the cron script makes the reminders call before it. All
// of that must stay hourly. Moving the Render schedule to "every 3 hours" would slow it down too, and it
// is a dashboard change that lives outside the code. So the cron keeps calling every hour and the ENDPOINT
// decides, once per call, whether a pull is due:
//
//   due      -> pull, exactly as before;
//   not due  -> answer 200 { ok: true, skipped: true, reason: 'not_due', next_due_at } and do nothing
//               (housekeeping has already run; the cron script prints "ingest=skipped").
//
// THE STATE. One small document, collection job_pull_state, _id 'company-ingestion':
//   last_started_at, last_finished_at (null while running), last_status ('running' | 'ok' | 'failed'),
//   last_ok_at, last_error, last_summary (a few counters), run_id, every_hours, created_at, updated_at.
//
// WHEN IS A PULL DUE?  (pullDueDecision() below is the one place that says so; claimFilter() is the same
// rule as a MongoDB filter and a test checks that the two agree on every state.)
//   * there is no state document yet (first run ever, or the operator deleted it);
//   * the last pull STARTED more than  INGEST_EVERY_HOURS x 60 - 10  minutes ago (170 for the default 3 h).
//     The 10 minutes are slack for the hourly cron's jitter: a cron that fires 8 minutes early must not
//     push a pull a whole hour later;
//   * the last pull FAILED or never FINISHED (the process died, the request timed out) and started more than
//     45 minutes ago: it is retried at the next hourly firing instead of waiting out the full gap;
//   * the start time is unreadable or more than 5 minutes in the future (a clock step, a hand edit): the
//     gate must never be able to block pulls for hours or days.
// A pull that is RUNNING and started 45 minutes ago or less is never doubled up.
//
// THE CLAIM IS ATOMIC. Starting a pull is ONE updateOne with upsert: the filter is the _id plus the due
// conditions; the update marks the run as started. Of two requests that arrive together, exactly one
// matches (or inserts); the other finds the document there but not due, MongoDB then tries to INSERT it,
// and the duplicate _id fails with error 11000 -- which here simply means "somebody else just claimed it".
// A cheap read comes first, only to skip the write when the answer is plainly "not due".
//
// THE GATE FAILS OPEN. It exists to keep the pull from running too often, not to stop it from running.
// Any other error while claiming (database hiccup, no connection) is logged and the pull goes ahead; at
// worst that is one extra pull, which is idempotent. Finishing a run never throws either.
//
// FINISHING. finish() writes the outcome filtered by run_id, so a run that was replaced by a newer claim
// (it hung for 45 minutes, the retry started) cannot overwrite the newer run's state when it finally ends.
// A run is "failed" when ingestion threw, or when it returned but not one company could be pulled.
//
// OPERATING IT.
//   INGEST_EVERY_HOURS   whole or fractional hours, clamped to 1..24, default 3. 1 = every hourly firing pulls.
//   pull right now       delete the document (db.job_pull_state.deleteOne({_id:'company-ingestion'})); the next
//                        hourly firing pulls. Nothing else needs to change.
//   what happened last   read the document: last_status, last_started_at, last_ok_at, last_summary.
// Every caller of the endpoint is gated alike (the validation environment's GitHub Actions call included).

import { randomUUID } from 'node:crypto'
import { COLLECTIONS } from '../../../packages/config/constants.js'

export const PULL_STATE_ID = 'company-ingestion'
export const DEFAULT_INGEST_EVERY_HOURS = 3
export const MIN_INGEST_EVERY_HOURS = 1
export const MAX_INGEST_EVERY_HOURS = 24
export const CADENCE_SLACK_MS = 10 * 60 * 1000
export const STUCK_AFTER_MS = 45 * 60 * 1000
export const FUTURE_SKEW_MS = 5 * 60 * 1000
const HOUR_MS = 3_600_000
const NOT_FINISHED = ['running', 'failed']

/** INGEST_EVERY_HOURS: a number of hours, clamped to 1..24; anything unreadable -> 3. */
export function resolveIngestEveryHours(env = process.env) {
  const raw = env?.INGEST_EVERY_HOURS
  if (raw === undefined || raw === null) return DEFAULT_INGEST_EVERY_HOURS
  const text = String(raw).trim()
  if (!/^\d+(\.\d+)?$/.test(text)) return DEFAULT_INGEST_EVERY_HOURS
  const n = Number(text)
  if (!Number.isFinite(n)) return DEFAULT_INGEST_EVERY_HOURS
  return Math.min(MAX_INGEST_EVERY_HOURS, Math.max(MIN_INGEST_EVERY_HOURS, n))
}

const cadenceMs = hours => hours * HOUR_MS - CADENCE_SLACK_MS

/**
 * Is a pull due, given the state document (or null)? -> { due, reason }
 *   due:     'first_run' | 'no_start_time' | 'clock_skew' | 'retry_unfinished' | 'retry_failed' | 'cadence'
 *   not due: 'not_due'
 * Every comparison is strict, exactly like the MongoDB filter below.
 */
export function pullDueDecision(state, nowMs, hours = DEFAULT_INGEST_EVERY_HOURS) {
  if (!state) return { due: true, reason: 'first_run' }
  const raw = state.last_started_at
  const startedMs = typeof raw === 'string' ? Date.parse(raw) : NaN
  if (!Number.isFinite(startedMs)) return { due: true, reason: 'no_start_time' }
  const elapsed = nowMs - startedMs
  if (elapsed < -FUTURE_SKEW_MS) return { due: true, reason: 'clock_skew' }
  if (elapsed > STUCK_AFTER_MS) {
    if (state.last_status === 'running') return { due: true, reason: 'retry_unfinished' }
    if (state.last_status === 'failed') return { due: true, reason: 'retry_failed' }
  }
  if (elapsed > cadenceMs(hours)) return { due: true, reason: 'cadence' }
  return { due: false, reason: 'not_due' }
}

/** When would the next request be accepted (ISO)? Informational; null when it would be accepted now. */
export function nextDueAtIso(state, hours = DEFAULT_INGEST_EVERY_HOURS, nowMs) {
  const raw = state?.last_started_at
  const startedMs = typeof raw === 'string' ? Date.parse(raw) : NaN
  if (!Number.isFinite(startedMs)) return null
  if (nowMs !== undefined && startedMs - nowMs > FUTURE_SKEW_MS) return null
  const wait = NOT_FINISHED.includes(state.last_status) ? Math.min(cadenceMs(hours), STUCK_AFTER_MS) : cadenceMs(hours)
  return new Date(startedMs + wait).toISOString()
}

/**
 * The same rule as a MongoDB filter: it matches the state document exactly when a pull is due.
 * ISO strings compare as text, which is time order for the canonical UTC form this code writes.
 */
export function claimFilter(nowMs, hours = DEFAULT_INGEST_EVERY_HOURS) {
  const at = ms => new Date(ms).toISOString()
  return {
    _id: PULL_STATE_ID,
    $or: [
      { last_started_at: { $not: { $type: 'string' } } }, // missing, null or not text: there is nothing to wait for
      { last_started_at: { $lt: at(nowMs - cadenceMs(hours)) } }, // the normal gap has passed
      { last_started_at: { $gt: at(nowMs + FUTURE_SKEW_MS) } }, // a start time in the future must not block pulls
      { last_status: { $in: NOT_FINISHED }, last_started_at: { $lt: at(nowMs - STUCK_AFTER_MS) } }, // unfinished or failed: retry
    ],
  }
}

// ----------------------------------------------------------------------------------- what a run leaves behind
const plainNumbers = (obj, keys) => {
  if (!obj || typeof obj !== 'object') return null
  const out = {}
  for (const k of keys) if (typeof obj[k] === 'number' && Number.isFinite(obj[k])) out[k] = obj[k]
  return out
}

/** A few counters from ingestAll()'s (large) result: the state document stays tiny. */
export function summarizeRun(result) {
  if (!result || typeof result !== 'object') return null
  const list = Array.isArray(result.companies) ? result.companies : []
  const companies = { total: list.length, ok: 0, failed: 0, skipped: 0 }
  for (const c of list) {
    if (c?.ok) companies.ok++
    else if (c?.skipped) companies.skipped++
    else companies.failed++
  }
  return {
    ran_at: typeof result.ran_at === 'string' ? result.ran_at : null,
    companies,
    writes: plainNumbers(result.writes, ['jobs_total', 'jobs_rewritten', 'jobs_unchanged', 'approx_upload_mb']),
    roles: plainNumbers(result.roles, ['window_days', 'jobs_on_board', 'jobs_skipped_too_old', 'jobs_undated', 'jobs_closed', 'backstop_closed', 'closure_errors']),
    // Release 17: how many HTTP 429s / retries the employers' APIs cost this run (services/jobs/sources/http-retry.js)
    http: plainNumbers(result.http, ['retries', 'rate_limited', 'backoff_ms', 'companies_rate_limited']),
    // Release 17: how the paging adapters (Workday, SmartRecruiters) did: companies pulled completely vs partially, and the calls they cost
    paging: plainNumbers(result.paging, ['companies', 'complete', 'partial', 'stopped_early', 'list_pages', 'details_fetched', 'details_skipped', 'details_old_skipped', 'details_deferred']),
  }
}

/** 'failed' when companies were attempted and not one could be pulled; otherwise 'ok' (never invent a failure). */
export function classifyRun(result) {
  const s = summarizeRun(result)
  return s && s.companies.total > 0 && s.companies.ok === 0 ? 'failed' : 'ok'
}

// ----------------------------------------------------------------------------------- the service
const describeError = e => String(e?.message || e).slice(0, 200)
const isDuplicateKey = e => e?.code === 11000 || e?.codeName === 'DuplicateKey'

export function createPullSchedule({
  getDb,
  env = process.env,
  now = () => Date.now(),
  log = console,
  newRunId = () => randomUUID(),
} = {}) {
  const info = (...a) => { try { log.log(...a) } catch { /* logging must never fail a run */ } }
  const warn = (...a) => { try { log.warn(...a) } catch { /* logging must never fail a run */ } }
  const stateCol = async () => (await getDb()).collection(COLLECTIONS.JOB_PULL_STATE)

  function failOpen(e, hours, runId = newRunId()) {
    const error = describeError(e)
    warn(`[pull-schedule] cadence gate unavailable, pulling anyway: ${error}`)
    return { claimed: true, run_id: runId, reason: 'gate_error', error, every_hours: hours }
  }

  function refused(state, hours, nowMs) {
    const nextDueAt = nextDueAtIso(state, hours, nowMs)
    const minutes = typeof state?.last_started_at === 'string' && Number.isFinite(Date.parse(state.last_started_at))
      ? Math.round((nowMs - Date.parse(state.last_started_at)) / 60000) : null
    info(`[pull-schedule] not due: last pull started ${minutes === null ? 'at an unknown time' : `${minutes} min ago`} (${state?.last_status || 'no status'}), every ${hours} h; next due at ${nextDueAt || 'the next hourly firing'}`)
    return { claimed: false, reason: 'not_due', every_hours: hours, next_due_at: nextDueAt, last_started_at: state?.last_started_at ?? null, last_status: state?.last_status ?? null }
  }

  /**
   * Is a pull due, and if so, take it (atomically). Never throws.
   *  -> { claimed: true,  run_id, reason, every_hours }   reason: first_run | cadence | retry_failed | retry_unfinished | clock_skew | no_start_time | gate_error
   *  -> { claimed: false, reason: 'not_due', every_hours, next_due_at, last_started_at, last_status }
   */
  async function tryClaim() {
    const hours = resolveIngestEveryHours(env)
    const nowMs = now()
    const nowIso = new Date(nowMs).toISOString()
    let col
    try { col = await stateCol() } catch (e) { return failOpen(e, hours) }

    // A cheap read first: when the answer is plainly "not due" no write is attempted at all. It is only
    // an optimisation; the conditional upsert below is what decides, so a failed or stale read is harmless.
    let prior = null
    let priorKnown = false
    try { prior = await col.findOne({ _id: PULL_STATE_ID }); priorKnown = true } catch { /* best effort */ }
    if (priorKnown && !pullDueDecision(prior, nowMs, hours).due) return refused(prior, hours, nowMs)

    const runId = newRunId()
    try {
      const res = await col.updateOne(
        claimFilter(nowMs, hours),
        {
          $set: { last_started_at: nowIso, last_finished_at: null, last_status: 'running', last_error: null, run_id: runId, every_hours: hours, updated_at: nowIso },
          $setOnInsert: { created_at: nowIso },
        },
        { upsert: true },
      )
      const inserted = (res?.upsertedCount ?? 0) > 0 || res?.upsertedId != null
      const matched = (res?.matchedCount ?? 0) > 0
      if (!inserted && !matched) return failOpen(new Error('the claim was not acknowledged'), hours, runId)
      let reason = 'cadence'
      if (inserted) reason = 'first_run'
      else if (priorKnown) { const d = pullDueDecision(prior, nowMs, hours); if (d.due) reason = d.reason }
      info(`[pull-schedule] claimed run ${runId} (${reason}); pulls every ${hours} h`)
      return { claimed: true, run_id: runId, reason, every_hours: hours, started_at: nowIso }
    } catch (e) {
      if (!isDuplicateKey(e)) return failOpen(e, hours, runId)
      // Somebody else claimed between our read and our write: that is the normal "not due" answer.
      let winner = null
      try { winner = await col.findOne({ _id: PULL_STATE_ID }) } catch { /* next_due_at stays null */ }
      return refused(winner, hours, nowMs)
    }
  }

  /**
   * Record how a claimed run ended. Filtered by run_id: a run that was replaced by a newer claim
   * cannot overwrite it. Never throws.  -> { ok, matched, status } | { ok: false, error }
   */
  async function finish(runId, { result, error } = {}) {
    try {
      const col = await stateCol()
      const nowIso = new Date(now()).toISOString()
      const status = error ? 'failed' : classifyRun(result)
      const lastError = error ? describeError(error) : status === 'failed' ? 'no company could be pulled (every company failed or was skipped)' : null
      const $set = { last_finished_at: nowIso, last_status: status, last_error: lastError, updated_at: nowIso }
      const summary = summarizeRun(result)
      if (summary) $set.last_summary = summary
      if (status === 'ok') $set.last_ok_at = nowIso
      const res = await col.updateOne({ _id: PULL_STATE_ID, run_id: runId }, { $set })
      const matched = (res?.matchedCount ?? 0) > 0
      if (matched) info(`[pull-schedule] run ${runId} finished: ${status}${lastError ? ` (${lastError})` : ''}`)
      else info(`[pull-schedule] run ${runId} finished (${status}) but is no longer the recorded run (superseded by a newer claim, or the gate was unavailable when it started): state left untouched`)
      return { ok: true, matched, status }
    } catch (e) {
      const message = describeError(e)
      warn(`[pull-schedule] could not record the end of run ${runId}: ${message}`)
      return { ok: false, error: message }
    }
  }

  /**
   * What the endpoint calls: pull only when due. `ingest` is the pull itself (ingestAll). Returns the body
   * to answer with: the pull's own result plus a small `pull` block (run id, why it ran), or, when not due,
   * { ok: true, skipped: true, reason: 'not_due', next_due_at }. If the pull throws, the run is recorded as
   * failed and the SAME error is rethrown (the endpoint answers 500 as it always did).
   */
  async function runIfDue(ingest) {
    const claim = await tryClaim()
    if (!claim.claimed) return { ok: true, skipped: true, reason: 'not_due', next_due_at: claim.next_due_at }
    const pull = { run_id: claim.run_id, reason: claim.reason, every_hours: claim.every_hours, ...(claim.error ? { error: claim.error } : {}) }
    let result
    try {
      result = await ingest()
    } catch (e) {
      await finish(claim.run_id, { error: e })
      throw e
    }
    await finish(claim.run_id, { result })
    return result && typeof result === 'object' && !Array.isArray(result) ? { ...result, pull } : { result, pull }
  }

  return { tryClaim, finish, runIfDue }
}

// Production instance: resolves the shared Mongo handle lazily, so importing this module (the offline
// tests do) never needs the '@/' alias or a connection.
export const pullSchedule = createPullSchedule({
  getDb: async () => {
    const mongo = await import('@/repositories/mongo/mongo.client')
    return mongo.getDb()
  },
})
