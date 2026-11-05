// Nov 2026 -- the job-search result cache, bounded by BYTES (not only by entry count), plus the two small helpers that
// keep a burst of searches from multiplying their memory: one fetch per identical search, and at most a few provider
// fan-outs at a time.
//
// WHY THIS FILE EXISTS (production evidence, Render events and logs of the web service, 5 Nov 2026):
//   04:42:10 UTC  "FATAL ERROR: ... JavaScript heap out of memory" in the WEB process; Render logged server_failed with a
//                 non-zero exit at 04:42:18 and restarted it; the edge answered 502s on and off until 04:45:36 (about 3.5 minutes).
//   What was in that heap: jobs.service.js kept every search it had answered in a Map -- up to 500 entries, one per
//   distinct (query, place, country, scope) -- and each entry held the WHOLE merged result set of that search: the
//   500 best direct-company roles as full documents (about 7 KB of description each, held twice because the legacy
//   shape adds a 4,000-character plain-text copy) plus up to 25 roles from each of nine live job boards. That is
//   roughly 5-12 MB per search. The only limit was the NUMBER of entries, so twelve different searches in a minute
//   (a person trying search terms one after another) held more than the whole V8 heap allows (~259 MB on the 512 MB
//   Render instance), and one live board (Arbeitnow, a 5.6 MB JSON body that is re-parsed on every cache miss) was
//   enough to tip it over. Nothing here was a leak: the cache simply had no byte limit.
//
// WHAT THIS DOES
//   1. createSearchCache(): an LRU keyed like the old Map, with a budget in estimated bytes (default about a tenth of
//      the V8 heap limit, so ~26 MB here), an entry cap, a time-to-live, and a heap-pressure check: when the heap is
//      already above a share of its limit, the cache is emptied and nothing new is kept until it recovers. A result
//      set that cannot be kept is still returned to the caller (it is simply not cached), so a search never fails
//      because of the cache.
//   2. createSingleFlight(): identical searches that arrive while one is already being fetched share that one fetch.
//   3. createLimiter(): at most N provider fan-outs run at once (default 2); the rest wait their turn. Each fan-out
//      parses several MB of JSON and hydrates up to 500 full documents, which is where the transient peak comes from.
//
// Pure of the database and of the HTTP layer; the clock and the heap statistics are injectable, which is how
// tests/jobs/search-cache.mjs drives every branch (including heap pressure) without a real heap.
import v8 from 'node:v8'

const MB = 1024 * 1024

export const DEFAULT_TTL_MS = 60 * 60 * 1000 // the old cache's lifetime: unchanged
export const DEFAULT_MAX_ENTRIES = 60
export const DEFAULT_CONCURRENCY = 2
export const DEFAULT_PRESSURE_RATIO = 0.72
export const MIN_BUDGET_BYTES = 12 * MB
export const MAX_BUDGET_BYTES = 48 * MB
const BUDGET_SHARE_OF_HEAP = 0.10

function clampInt(raw, { min, max, fallback }) {
  const n = Number.parseInt(String(raw ?? '').trim(), 10)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, n))
}

function clampRatio(raw, { min, max, fallback }) {
  const n = Number.parseFloat(String(raw ?? '').trim())
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, n))
}

/** The V8 numbers the cache looks at. Replaceable in tests. */
export function readHeap() {
  const h = v8.getHeapStatistics()
  return { used: h.used_heap_size, limit: h.heap_size_limit }
}

/**
 * The tunables, read from the environment on every call. Anything unreadable falls back to the default and everything
 * is clamped, so a typo cannot switch the safety bounds off.
 *   JOB_SEARCH_CACHE_MAX_MB        12..48 (MB of estimated result data kept); default: a tenth of the V8 heap limit, within that range
 *   JOB_SEARCH_CACHE_MAX_ENTRIES   1..500, default 60
 *   JOB_SEARCH_CACHE_TTL_MS        60 s .. 6 h, default 1 h
 *   JOB_SEARCH_CACHE_HEAP_PRESSURE 0.4..0.95 (share of the heap limit above which the cache empties itself), default 0.72
 *   JOB_SEARCH_CONCURRENCY         1..8 provider fan-outs at once, default 2
 */
export function resolveSearchCacheConfig(env = process.env, heap = readHeap) {
  let limit = 0
  try { limit = Number(heap()?.limit) || 0 } catch { limit = 0 }
  const derived = limit > 0 ? Math.round(limit * BUDGET_SHARE_OF_HEAP) : 24 * MB
  const fallbackBytes = Math.min(MAX_BUDGET_BYTES, Math.max(MIN_BUDGET_BYTES, derived))
  const mb = clampInt(env?.JOB_SEARCH_CACHE_MAX_MB, { min: MIN_BUDGET_BYTES / MB, max: MAX_BUDGET_BYTES / MB, fallback: 0 })
  return {
    maxBytes: mb > 0 ? mb * MB : fallbackBytes,
    maxEntries: clampInt(env?.JOB_SEARCH_CACHE_MAX_ENTRIES, { min: 1, max: 500, fallback: DEFAULT_MAX_ENTRIES }),
    ttlMs: clampInt(env?.JOB_SEARCH_CACHE_TTL_MS, { min: 60_000, max: 6 * 3_600_000, fallback: DEFAULT_TTL_MS }),
    pressureRatio: clampRatio(env?.JOB_SEARCH_CACHE_HEAP_PRESSURE, { min: 0.4, max: 0.95, fallback: DEFAULT_PRESSURE_RATIO }),
    concurrency: clampInt(env?.JOB_SEARCH_CONCURRENCY, { min: 1, max: 8, fallback: DEFAULT_CONCURRENCY }),
  }
}

// ---------------------------------------------------------------------------------------------- size estimate
// Deliberately pessimistic: every character counts as two bytes (V8 keeps a string two-byte as soon as it holds one
// character outside Latin-1 -- a typographic apostrophe is enough), plus a fixed cost per object. tests/jobs/search-cache.mjs
// compares the estimate with a real heap measurement. It never reads more than the first level of nested objects.
const JOB_BASE_BYTES = 640 // the object itself and its ~35 slots
const STRING_OVERHEAD_BYTES = 24
const strBytes = s => (typeof s === 'string' ? s.length * 2 + STRING_OVERHEAD_BYTES : 0)

export function estimateJobBytes(job) {
  if (!job || typeof job !== 'object') return 0
  let bytes = JOB_BASE_BYTES
  for (const key of Object.keys(job)) {
    const v = job[key]
    if (typeof v === 'string') {
      if (key === 'description_html' && v === job.description) continue // the legacy shape points at the SAME string: no second copy
      bytes += strBytes(v)
    } else if (Array.isArray(v)) {
      bytes += 32 + v.length * 8
      for (const item of v) {
        if (typeof item === 'string') bytes += strBytes(item)
        else if (item && typeof item === 'object') { bytes += 64; for (const k of Object.keys(item)) bytes += 24 + strBytes(item[k]) }
      }
    } else if (v && typeof v === 'object') {
      bytes += 96
      for (const k of Object.keys(v)) bytes += 24 + strBytes(v[k])
    }
  }
  return bytes
}

export function estimateJobsBytes(jobs) {
  if (!Array.isArray(jobs)) return 0
  let bytes = 64 + jobs.length * 8
  for (const job of jobs) bytes += estimateJobBytes(job)
  return bytes
}

// ---------------------------------------------------------------------------------------------- the cache
/**
 * @param {object}   [opts]
 * @param {number}   [opts.maxBytes]       budget in estimated bytes (see resolveSearchCacheConfig)
 * @param {number}   [opts.maxEntries]
 * @param {number}   [opts.ttlMs]
 * @param {number}   [opts.pressureRatio]  used heap / heap limit above which the cache empties itself and refuses new entries
 * @param {Function} [opts.now]            clock in ms
 * @param {Function} [opts.heap]           () => { used, limit } in bytes
 */
export function createSearchCache({
  maxBytes = 24 * MB,
  maxEntries = DEFAULT_MAX_ENTRIES,
  ttlMs = DEFAULT_TTL_MS,
  pressureRatio = DEFAULT_PRESSURE_RATIO,
  now = Date.now,
  heap = readHeap,
} = {}) {
  const map = new Map() // key -> { at, bytes, value }; insertion order = least recently used first
  let bytes = 0
  const counters = { evictedBySize: 0, evictedByCount: 0, expired: 0, flushes: 0, refusedTooBig: 0, refusedPressure: 0 }

  function remove(key) {
    const entry = map.get(key)
    if (!entry) return
    bytes -= entry.bytes
    map.delete(key)
  }

  function underPressure() {
    try {
      const h = heap()
      return h && h.limit > 0 && h.used > h.limit * pressureRatio
    } catch { return false } // an unreadable heap is not a reason to stop caching
  }

  function dropExpired() {
    const t = now()
    for (const [key, entry] of map) if (t - entry.at >= ttlMs) { remove(key); counters.expired++ }
  }

  function evictToFit(extraBytes) {
    while (map.size > 0 && (bytes + extraBytes > maxBytes || map.size + 1 > maxEntries)) {
      const oldest = map.keys().next().value
      if (bytes + extraBytes > maxBytes) counters.evictedBySize++
      else counters.evictedByCount++
      remove(oldest)
    }
  }

  return {
    /** The cached value, or undefined (never stored, expired, or evicted). A hit makes the entry the most recently used. */
    get(key) {
      const entry = map.get(key)
      if (!entry) return undefined
      if (now() - entry.at >= ttlMs) { remove(key); counters.expired++; return undefined }
      map.delete(key)
      map.set(key, entry)
      return entry.value
    },

    /**
     * Keeps `value` (costing `entryBytes`, see estimateJobsBytes) and makes room for it by dropping the least recently
     * used entries. Returns false, and keeps nothing, when the value alone is over the budget or the heap is under pressure.
     * Under pressure the whole cache is emptied first: every held result set is a cost that can be re-fetched.
     */
    set(key, value, entryBytes) {
      const cost = Number.isFinite(entryBytes) && entryBytes > 0 ? Math.ceil(entryBytes) : 0
      remove(key) // replacing an entry first gives its bytes back
      if (cost > maxBytes) { counters.refusedTooBig++; return false }
      if (underPressure()) {
        if (map.size > 0) { map.clear(); bytes = 0; counters.flushes++ }
        counters.refusedPressure++
        return false
      }
      dropExpired()
      evictToFit(cost)
      map.set(key, { at: now(), bytes: cost, value })
      bytes += cost
      return true
    },

    delete(key) { remove(key) },
    clear() { map.clear(); bytes = 0 },
    /** The held values, least recently used first (jobs.service.js similar() reads them all). */
    *values() { for (const entry of map.values()) yield entry.value },
    get size() { return map.size },
    get bytes() { return bytes },
    stats() {
      return { entries: map.size, bytes, maxBytes, maxEntries, ttlMs, pressureRatio, ...counters }
    },
  }
}

// ---------------------------------------------------------------------------------------------- one fetch per identical search
/**
 * run(key, fn): while a call for `key` is still running, every other call for it gets that same promise (and so the same
 * result or the same failure); once it settles the key is free again. Nothing is cached here.
 */
export function createSingleFlight() {
  const flights = new Map()
  return {
    run(key, fn) {
      const running = flights.get(key)
      if (running) return running
      const promise = Promise.resolve().then(fn).finally(() => { if (flights.get(key) === promise) flights.delete(key) })
      flights.set(key, promise)
      return promise
    },
    get size() { return flights.size },
  }
}

// ---------------------------------------------------------------------------------------------- at most N at a time
/** limited(fn): at most `max` calls run at once; the rest wait FIFO and are started as slots free up. */
export function createLimiter(max) {
  const cap = Math.max(1, Math.floor(Number(max)) || 1)
  let active = 0
  const waiting = []
  const limited = async function limited(fn) {
    if (active >= cap) await new Promise(resolve => waiting.push(resolve))
    else active++
    try { return await fn() }
    finally {
      const next = waiting.shift()
      if (next) next() // the slot goes straight to the next waiter
      else active--
    }
  }
  Object.defineProperties(limited, {
    active: { get: () => active },
    waiting: { get: () => waiting.length },
  })
  return limited
}
