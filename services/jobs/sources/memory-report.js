// Nov 2026 (push40) -- what the web process keeps after the hourly pull, and one clean-up after it.
//
// Context. After the push39 restart the container's resting memory (Render's graph, read just after each pull) climbed from about
// 190 MB to about 242 MB over ten hours and then flattened, while the pull kept using its whole run limit. The hourly
// `ingestion memory` line says how big the process is, not what it is made of. This file adds three small things; everything is
// read-only except the one gc() call:
//
//   * startGcWatch()  how many garbage collections a pull caused and how long they paused the process (perf_hooks 'gc' entries);
//   * runPostPullGc() ONE full garbage collection after the pull, with the process memory before and after it. It needs
//                     `node --expose-gc` (see the Dockerfile CMD); without it the result says so and nothing happens.
//                     COMPANY_SOURCE_POST_PULL_GC=off|0|false|no switches the collection off without a code change;
//   * heapPicture()   V8's heap spaces, native memory, the highest RSS since the process started, and the sizes of the
//                     in-process memories (passed in by the caller), so the next hours show WHERE the memory sits.
//
// company-source.service.js logs the three together as one `ingestion heap` line after the pull. Every function here swallows its
// own errors: reporting must never fail or slow a pull. The memory guard's own gc() call (memory-guard.js, used only while it waits
// above its soft ceiling) is deliberately left off in production (the service passes gc: null), so exposing gc changes nothing
// about what the guard does.

import v8 from 'v8'
import { performance, PerformanceObserver, constants as perfConstants } from 'perf_hooks'
import { readMemoryMb } from './memory-guard.js'

const MiB = 1024 * 1024
const round1 = n => Math.round(n * 10) / 10

/** COMPANY_SOURCE_POST_PULL_GC=off|0|false|no turns the clean-up off; unset or anything else leaves it on. */
export function resolvePostPullGcSwitch(env = process.env) {
  const raw = String(env?.COMPANY_SOURCE_POST_PULL_GC ?? '').trim().toLowerCase()
  return !['off', '0', 'false', 'no'].includes(raw)
}

// perf_hooks reports a collection's kind as a number (Node >= 16 puts it in entry.detail.kind). The fallbacks are V8's own values.
const KIND_NAMES = new Map([
  [perfConstants?.NODE_PERFORMANCE_GC_MINOR ?? 1, 'minor'],
  [perfConstants?.NODE_PERFORMANCE_GC_MAJOR ?? 4, 'major'],
  [perfConstants?.NODE_PERFORMANCE_GC_INCREMENTAL ?? 8, 'incremental'],
  [perfConstants?.NODE_PERFORMANCE_GC_WEAKCB ?? 16, 'weak_callbacks'],
])

let activeWatch = null

/**
 * Counts the garbage collections between now and stop(), by kind, with the time they held the process still.
 * Only one watch is live at a time: starting a new one closes a previous one that never reached its stop() (a run that threw).
 * stop() returns { minor: {count, ms}, major: {...}, incremental: {...}, weak_callbacks: {...}, total_ms }; it is safe to call twice,
 * and collections that happen after the first stop() are not counted.
 * Node hands collection entries to observers a little after the collection itself (on a later turn of the event loop), so the last
 * few milliseconds before stop() can be missing; over a pull that lasts minutes that is a handful of minor collections at most.
 * @param {object} [o]
 * @param {typeof PerformanceObserver} [o.Observer] injectable for the tests
 */
export function startGcWatch({ Observer = PerformanceObserver } = {}) {
  if (activeWatch) activeWatch.stop()
  const tally = Object.fromEntries([...KIND_NAMES.values()].map(name => [name, { count: 0, ms: 0 }]))
  let live = true
  const add = entries => {
    if (!live) return
    for (const e of entries || []) {
      const name = KIND_NAMES.get(e?.detail?.kind ?? e?.kind)
      if (!name) continue
      tally[name].count++
      tally[name].ms += Number(e.duration) || 0
    }
  }
  let observer = null
  try {
    observer = new Observer(list => { try { add(list.getEntries()) } catch { /* ignore */ } })
    observer.observe({ entryTypes: ['gc'] })
  } catch { observer = null }
  const watch = {
    /** true while the observer is listening: false when it could not be started, and after stop() */
    get watching() { return observer !== null },
    stop() {
      if (observer) {
        // two separate steps: a takeRecords() that throws must never leave the observer connected
        try { add(observer.takeRecords()) } catch { /* ignore */ }
        try { observer.disconnect() } catch { /* ignore */ }
        observer = null
      }
      live = false
      if (activeWatch === watch) activeWatch = null
      const out = {}
      let total = 0
      for (const [name, t] of Object.entries(tally)) { out[name] = { count: t.count, ms: round1(t.ms) }; total += t.ms }
      out.total_ms = round1(total)
      return out
    },
  }
  activeWatch = watch
  return watch
}

/**
 * One full garbage collection, with the process memory (readMemoryMb()) just before and just after it.
 * { ran: true, gc_ms, before, after } | { ran: false, reason: 'off' | 'gc_not_exposed' | 'gc_failed' }
 * @param {object} [o]
 * @param {boolean} [o.enabled]      defaults to the COMPANY_SOURCE_POST_PULL_GC switch
 * @param {Function} [o.gc]          defaults to globalThis.gc (present only under `node --expose-gc`)
 * @param {Function} [o.read]        memory reader, defaults to readMemoryMb
 * @param {() => number} [o.now]     millisecond clock
 */
export function runPostPullGc({ enabled = resolvePostPullGcSwitch(), gc = globalThis.gc, read = readMemoryMb, now = () => performance.now() } = {}) {
  if (!enabled) return { ran: false, reason: 'off' }
  if (typeof gc !== 'function') return { ran: false, reason: 'gc_not_exposed' }
  try {
    const before = read()
    const t0 = now()
    gc()
    const ms = now() - t0
    return { ran: true, gc_ms: round1(ms), before, after: read() }
  } catch { return { ran: false, reason: 'gc_failed' } }
}

/**
 * A short, fixed-shape picture of where the process memory sits (MiB):
 *   spaces   V8 heap spaces that hold something: used / size (reserved for the space) / phys (committed)
 *   v8       physical heap, malloc'd and peak malloc'd memory, external memory, detached and native contexts
 *   process  the highest RSS since the process started, uptime, and how many handles/timers/requests are active
 *   caches   whatever the caller passes (the in-process memories and their entry counts)
 * Each part is read on its own, so one that cannot be read never hides the others.
 * @param {object} [o]
 * @param {object} [o.caches]
 * @param {object} [o.proc]  process-like, for the tests
 */
export function heapPicture({ caches = {}, proc = process } = {}) {
  const out = {}
  try {
    const spaces = {}
    for (const s of v8.getHeapSpaceStatistics()) {
      if (!(s.space_size > 0 || s.physical_space_size > 0)) continue
      spaces[String(s.space_name).replace(/_space$/, '')] = { used: round1(s.space_used_size / MiB), size: round1(s.space_size / MiB), phys: round1(s.physical_space_size / MiB) }
    }
    out.spaces = spaces
  } catch { /* ignore */ }
  try {
    const h = v8.getHeapStatistics()
    out.v8 = {
      physical_mb: round1(h.total_physical_size / MiB),
      malloced_mb: round1(h.malloced_memory / MiB),
      peak_malloced_mb: round1(h.peak_malloced_memory / MiB),
      external_mb: round1(h.external_memory / MiB),
      detached_contexts: h.number_of_detached_contexts,
      native_contexts: h.number_of_native_contexts,
    }
  } catch { /* ignore */ }
  try {
    out.process = {
      max_rss_mb: round1(proc.resourceUsage().maxRSS / 1024), // resourceUsage() reports kilobytes
      uptime_s: Math.round(proc.uptime()),
      active_resources: typeof proc.getActiveResourcesInfo === 'function' ? proc.getActiveResourcesInfo().length : null,
    }
  } catch { /* ignore */ }
  out.caches = caches
  return out
}
