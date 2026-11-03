// Hourly housekeeping, run at the START of the ingestion cron request
// (POST /api/cron/ingest-company-jobs, after the CRON_SECRET check):
//
//   1. a read-only storage report            ([db-usage] report ...)
//   2. a bounded retention sweep             ([retention] sweep ...)
//
// Both are isolated and best-effort: a failure in either is logged and swallowed,
// nothing here can throw into the caller, and the whole thing is time-boxed by the
// budgets inside each step. Running first means the storage report is logged even
// when the ingestion that follows fails, and an unblocked cluster gets its space
// back before ingestion needs to write.
//
// Switches (all optional; defaults are the safe production behaviour):
//   MAINTENANCE_ENABLED=0           skip everything (never even opens the database)
//   DB_USAGE_REPORT=0               skip the storage report
//   RETENTION_SWEEP=on|dry-run|off  default on; unknown values fail safe to dry-run
//   JOB_MAX_AGE_DAYS                size of the job age window (default 60, clamped to 14-365): roles
//                                   posted before it are deleted by the sweep (see retention.policy.js)
//   RETENTION_MAX_DELETES_PER_RUN   default 20000
//   RETENTION_TIME_BUDGET_MS        time box for the sweep; default 20000, clamped to
//                                   1000-60000 (raise it to drain a big backlog of
//                                   closed job listings faster, no code deploy needed)
//   ATLAS_STORAGE_LIMIT_MB          quota used for the percentage; default 512 (free M0). The
//                                   percentage is of the LOGICAL size (data + index), which
//                                   is what Atlas enforces; on-disk size is logged beside it
import { collectDbUsage, logDbUsage, resolveStorageLimitMb } from './db-usage.service.js'
import { runRetentionSweep } from './retention.service.js'
import { buildRetentionPolicies, resolveRetentionMode } from './retention.policy.js'

const isOff = v => ['0', 'false', 'off', 'no'].includes(String(v ?? '').trim().toLowerCase())
const describeError = e => String(e?.message || e).slice(0, 200)

function positiveInt(raw, fallback) {
  const n = Math.floor(Number(raw))
  return Number.isFinite(n) && n > 0 ? n : fallback
}

// A positive integer clamped into [min, max]; anything else (unset, 0, negative,
// text) falls back to the default instead of disabling or unbounding the sweep.
function clampedPositiveInt(raw, { min, max, fallback }) {
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, n))
}

export function createMaintenanceService({
  getDb,
  env = process.env,
  log = console,
  now = () => Date.now(),
  sleep,
  clock,
} = {}) {
  async function runHourly() {
    if (isOff(env.MAINTENANCE_ENABLED)) return { skipped: true }

    let db
    try {
      db = await getDb()
    } catch (e) {
      const error = describeError(e)
      log.warn('[maintenance] database unavailable, skipping housekeeping:', error)
      return { ok: false, error }
    }

    const result = { ok: true, usage: null, retention: null }

    if (isOff(env.DB_USAGE_REPORT)) {
      result.usage = { skipped: true }
    } else {
      try {
        result.usage = await collectDbUsage({
          db, limitMb: resolveStorageLimitMb(env.ATLAS_STORAGE_LIMIT_MB), ...(clock ? { clock } : {}),
        })
        logDbUsage(result.usage, log)
      } catch (e) {
        result.usage = { ok: false, error: describeError(e) }
        log.warn('[maintenance] storage report failed:', result.usage.error)
      }
    }

    try {
      result.retention = await runRetentionSweep({
        db,
        now: now(),
        mode: resolveRetentionMode(env.RETENTION_SWEEP),
        policies: buildRetentionPolicies(env), // the job age window follows JOB_MAX_AGE_DAYS
        maxPerRun: positiveInt(env.RETENTION_MAX_DELETES_PER_RUN, 20000),
        timeBudgetMs: clampedPositiveInt(env.RETENTION_TIME_BUDGET_MS, { min: 1000, max: 60000, fallback: 20000 }),
        log,
        ...(sleep ? { sleep } : {}),
        ...(clock ? { clock } : {}),
      })
    } catch (e) {
      result.retention = { ok: false, error: describeError(e) }
      log.warn('[maintenance] retention sweep failed:', result.retention.error)
    }

    return result
  }

  return { runHourly }
}

// Production instance: resolves the shared Mongo handle lazily so importing this
// module (e.g. from the offline tests) never needs the '@/' alias or a connection.
export const maintenanceService = createMaintenanceService({
  getDb: async () => {
    const mongo = await import('@/repositories/mongo/mongo.client')
    return mongo.getDb()
  },
})
