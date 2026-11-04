// Oct 2026 production-OOM fix -- memory telemetry + a backend memory check for
// the hourly company-source ingestion run.
//
// WHY THIS EXISTS: notcookedjobs-production (Render, 512MB) was OOM-killed
// every few hours, always during the :00 ingestion run (see the incident
// comment in company-source.service.js for the evidence and the measurements).
// The structural fixes (bounded per-job/per-company concurrency, chunked
// writes, change-only writes, MALLOC_ARENA_MAX in the Dockerfile) remove the
// cause; this file is the "check in the backend" that makes sure a repeat can
// neither (a) happen silently nor (b) take the whole web server down with it:
//
//  1. TELEMETRY -- readMemoryMb()/startPeakSampler() put real numbers (rss,
//     heap, external memory, peak rss, the container limit) into the
//     ingestion response, which the Render cron job prints verbatim, and into
//     the web service's own logs. Before this, the only evidence of the
//     problem was Render's after-the-fact "server_failed / oomKilled" event.
//  2. BACKEND MEMORY CHECK -- createMemoryGuard() is consulted before each
//     company starts and degrades the run in two steps instead of letting the
//     kernel OOM-kill the process mid-request (which drops every in-flight user
//     request with it):
//
//       rss < SOFT ceiling (default 70% of the container limit)
//           -> normal operation, up to COMPANY_SOURCE_INGEST_CONCURRENCY
//              companies at once.
//       SOFT <= rss < HARD ceiling (default 88%)
//           -> SERIALIZE: a new company is only started when none of this
//              run's other companies is still in flight, so the live working
//              set is bounded to ONE company (the biggest is a few tens of MB).
//       rss >= HARD ceiling while nothing is in flight (or in-flight work is
//       still stuck after the wait budget)
//           -> STOP DISPATCHING: the rest of the run is skipped and reported
//              as skipped_memory_pressure. A skipped company is simply retried
//              on the next pull (every 3 hours since Release 16; a run in which no
//              company at all could be pulled is retried at the next hourly call).
//              A skipped company is never counted as "a pull that did not contain
//              the role", so nothing of it is closed (closure-rule.js).
//
//     Why serialize instead of skipping at the soft ceiling: RSS is "sticky".
//     V8 and glibc keep freed pages, so on a long-lived instance rss can sit
//     above any fixed ceiling long after the work that caused it has finished
//     (in the offline reproduction resting rss was 363-454MB before the fixes
//     -- above the 70% line of a 512MB container -- and still 301-319MB
//     after them). A guard that skipped work
//     whenever rss >= ceiling could therefore silently stop ingestion for
//     good. Serializing under pressure always makes progress and still bounds
//     the peak.
//
// The guard is inert (never throttles or skips, only reports) when no
// container memory limit can be determined -- e.g. local development on a
// laptop -- so it can never throttle a developer machine. Everything is
// injectable so tests/jobs/company-source-memory-guard.mjs can drive it
// deterministically.
import v8 from 'v8'
import { setTimeout as sleepMs } from 'timers/promises'

const MiB = 1024 * 1024
const round1 = n => Math.round(n * 10) / 10

/** Point-in-time process memory, in MiB, with the fields that distinguish a
 * JS-heap problem (heap_*) from a buffer/native one (external_mb,
 * array_buffers_mb) -- the distinction that was impossible to make from
 * Render's single "memory" graph. */
export function readMemoryMb(proc = process) {
  const m = proc.memoryUsage()
  return {
    rss_mb: round1(m.rss / MiB),
    heap_used_mb: round1(m.heapUsed / MiB),
    heap_total_mb: round1(m.heapTotal / MiB),
    external_mb: round1(m.external / MiB),
    array_buffers_mb: round1((m.arrayBuffers || 0) / MiB),
  }
}

/** V8's effective heap ceiling in MiB (reflects --max-old-space-size; V8
 * reports old space plus the young generation, so it reads a little above
 * the flag's value). */
export function heapSizeLimitMb() {
  try { return round1(v8.getHeapStatistics().heap_size_limit / MiB) } catch { return null }
}

/** The container's memory limit in BYTES, or null when it can't be
 * determined. Precedence: explicit COMPANY_SOURCE_MEMORY_LIMIT_MB override,
 * then the cgroup limit Node itself reports (process.constrainedMemory(),
 * Node >= 19/18.15). A cgroup "no limit" value (0, or an absurdly large
 * sentinel) is treated as unknown. */
export function resolveMemoryLimitBytes(env = process.env, proc = process) {
  const overrideMb = Number(env.COMPANY_SOURCE_MEMORY_LIMIT_MB)
  if (Number.isFinite(overrideMb) && overrideMb > 0) return overrideMb * MiB
  try {
    const c = typeof proc.constrainedMemory === 'function' ? Number(proc.constrainedMemory()) : 0
    if (Number.isFinite(c) && c > 0 && c < 256 * 1024 * MiB) return c
  } catch { /* fall through to unknown */ }
  return null
}

/** Tracks the highest rss / heapUsed seen between start() and stop() -- a run
 * that spikes and recovers between two point-in-time readings would
 * otherwise look healthy. Unref'd so it can never keep the process alive. */
export function startPeakSampler({ intervalMs = 250, proc = process } = {}) {
  let peakRss = 0
  let peakHeap = 0
  const sample = () => {
    const m = proc.memoryUsage()
    if (m.rss > peakRss) peakRss = m.rss
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed
  }
  sample()
  const timer = setInterval(sample, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return {
    stop() {
      clearInterval(timer)
      sample()
      return { peak_rss_mb: round1(peakRss / MiB), peak_heap_used_mb: round1(peakHeap / MiB) }
    },
  }
}

/**
 * Backend memory check. `admit()` is called before each company starts:
 *
 *   const slot = await guard.admit()
 *   if (!slot.ok) -> skip the company (slot.reason / rss_mb / ceiling_mb say why)
 *   else          -> try { ingest } finally { slot.release() }
 *
 * `release()` MUST be called when the admitted company finishes (the guard
 * uses it to know when the run is down to zero in-flight companies). It is
 * idempotent. A caller that forgets only ever makes the guard more
 * conservative (it will wait out its budget and then stop dispatching) --
 * never less.
 *
 * @param {object} [o]
 * @param {number|null} [o.limitBytes]  container limit; null => guard inert
 * @param {number} [o.softRatio=0.7]    fraction of the limit above which new
 *   companies are only started one at a time. Headroom reasoning: the check
 *   only sees memory when a company is ADMITTED, but other companies are
 *   already in flight and can still grow while their board is downloaded and
 *   parsed (a Greenhouse board fetched with `?content=true` is one large JSON
 *   body). The remaining 30% (~150MB on a 512MB instance) covers those plus
 *   the Next.js server's own working set.
 * @param {number} [o.hardRatio=0.88]   fraction of the limit above which an
 *   otherwise idle run stops dispatching altogether.
 * @param {number} [o.waitMs=60000]     longest an admission waits for the
 *   run's in-flight companies to finish; exhausting it opens the circuit for
 *   the rest of the run. 60 s was right for Release 16, where per-fetch
 *   timeouts are 20 s and a healthy company is done in seconds. Since Release
 *   17 a paging company (Workday, SmartRecruiters) may be in flight for its
 *   whole time budget (120 s), so ingestAll() passes the company budget plus
 *   15 s (resolveRunLimits().memoryWaitMs); only an ingestion that overstays
 *   its OWN deadline is "stuck". Waiting does not add memory: while an
 *   admission waits, nothing new is started.
 * @param {number} [o.pollMs=250]
 * @param {() => number} [o.readRss]    injectable rss reader (bytes)
 * @param {(() => void)|undefined} [o.gc] called while waiting; defaults to
 *   global.gc, which only exists when Node runs with --expose-gc (a no-op in
 *   production -- V8 collects on its own once --max-old-space-size is set)
 * @param {(ms: number) => Promise<void>} [o.sleep]
 */
export function createMemoryGuard({
  limitBytes = resolveMemoryLimitBytes(),
  softRatio = Number(process.env.COMPANY_SOURCE_MEMORY_SOFT_RATIO) || 0.7,
  hardRatio = Number(process.env.COMPANY_SOURCE_MEMORY_HARD_RATIO) || 0.88,
  waitMs = Number(process.env.COMPANY_SOURCE_MEMORY_WAIT_MS) || 60_000,
  pollMs = 250,
  readRss = () => process.memoryUsage.rss(),
  gc = typeof globalThis.gc === 'function' ? globalThis.gc : undefined,
  sleep = ms => sleepMs(ms),
} = {}) {
  const softBytes = limitBytes ? limitBytes * softRatio : null
  // A misconfigured hard ratio below the soft one would make the soft tier
  // unreachable; keep the tiers ordered.
  const hardBytes = limitBytes ? limitBytes * Math.max(hardRatio, softRatio) : null
  let inFlight = 0
  let tripped = false
  let skipped = 0
  let throttled = 0

  const grant = () => {
    inFlight++
    let released = false
    return { ok: true, release() { if (!released) { released = true; inFlight-- } } }
  }
  const refuse = (reason, rssBytes, ceilingBytes) => {
    skipped++
    return { ok: false, reason, rss_mb: round1(rssBytes / MiB), ceiling_mb: round1(ceilingBytes / MiB) }
  }

  return {
    enabled: !!softBytes,
    limitMb: limitBytes ? round1(limitBytes / MiB) : null,
    softCeilingMb: softBytes ? round1(softBytes / MiB) : null,
    hardCeilingMb: hardBytes ? round1(hardBytes / MiB) : null,
    /** true once the circuit has opened -- everything after is skipped */
    get tripped() { return tripped },
    /** companies skipped because of memory pressure */
    get skipped() { return skipped },
    /** admissions that found rss above the soft ceiling and had to wait for the run's other companies to finish */
    get throttled() { return throttled },
    get inFlight() { return inFlight },
    async admit() {
      if (!softBytes) return { ok: true, release() {} } // no known limit: observe only
      if (tripped) return refuse('circuit_open', readRss(), hardBytes)
      let waited = 0
      let counted = false
      for (;;) {
        const rss = readRss()
        if (rss < softBytes) return grant()
        if (!counted) { counted = true; throttled++ }
        if (inFlight === 0) {
          // Nothing of this run is left to wait for, so what the process holds
          // now is its resting size. Run this company alone unless even that
          // is above the hard ceiling.
          if (rss < hardBytes) return grant()
          tripped = true
          return refuse('hard_ceiling', rss, hardBytes)
        }
        if (waited >= waitMs) {
          tripped = true
          return refuse('wait_budget_exhausted', rss, softBytes)
        }
        if (gc) { try { gc() } catch { /* ignore */ } }
        await sleep(pollMs)
        waited += pollMs
      }
    },
  }
}
