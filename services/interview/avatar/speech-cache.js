// A small, short-lived memory of interviewer speech that has already been made (or is being made right now).
//
// Why: making speech is the slowest step between "the candidate stopped talking" and "the interviewer answers", and
// the same words are asked for more than once. The next question's speech can be started in the background the moment
// the question exists, the "mm-hm, thank you" lines are the same for everyone (there are only a handful per voice), and a
// candidate who asks to hear a question again should not pay for it twice. A request that arrives while the speech is
// still being made simply waits for that one job instead of starting a second.
//
// Safety and cost:
//   - What is stored is only audio the server itself made from text the server itself chose (never from a client's
//     words), under a key that hashes the voice, the delivery instructions and the text, so a cached line can only be
//     returned for exactly the same words in exactly the same voice.
//   - A failure is never kept: the next request tries again.
//   - A job that never answers is given up on after a deadline (SPEECH_CACHE_PENDING_MS): everyone waiting for it gets
//     an error, and the line is free to be made again. Without that, one stuck request to the speech service would make
//     every later request for the same line wait for it for as long as the server runs.
//   - It is bounded in bytes and in age, oldest first, so it can never grow into a memory problem: the defaults hold a
//     couple of dozen lines at most and drop anything older than ten minutes (the longest a candidate is expected to
//     stay on the welcome screen before the first question is spoken).
//
// Pure module (node:crypto only), tested in plain node: tests/interview/speech-cache.mjs.
import { createHash } from 'node:crypto'

export const SPEECH_CACHE_MAX_BYTES = 24 * 1024 * 1024
export const SPEECH_CACHE_TTL_MS = 10 * 60 * 1000
/**
 * How long a FIXED line is kept (the "mm-hm, thank you" bank): the same words in the same voice for every interview, so a line made
 * once is ready for every later interview that day instead of being made again after ten minutes. Still bounded by the byte limit.
 */
export const SPEECH_CACHE_LASTING_TTL_MS = 6 * 60 * 60 * 1000
/** Longer than a healthy line takes (a few seconds) and than the page waits for one (20 s), short enough to be a deadline. */
export const SPEECH_CACHE_PENDING_MS = 25 * 1000

/** The key for one spoken line: the same text in the same voice and delivery, and nothing else, shares a key. */
export function speechCacheKey(parts) {
  const { text, voice, instructions } = parts && typeof parts === 'object' ? parts : {}
  return createHash('sha256').update(`${voice || ''}\u0000${instructions || ''}\u0000${String(text ?? '').trim()}`).digest('hex')
}

/** How many bytes a made line takes in memory (its base64 text is what is kept). */
function sizeOf(value) {
  return typeof value?.audioBase64 === 'string' ? value.audioBase64.length : 0
}

/**
 * @param {{ maxBytes?: number, ttlMs?: number, pendingMs?: number, now?: () => number }} [options]
 *   `pendingMs` is how long one job may take before it is given up on (see the header); it is real time, not `now()`.
 */
export function createSpeechCache({ maxBytes = SPEECH_CACHE_MAX_BYTES, ttlMs = SPEECH_CACHE_TTL_MS, pendingMs = SPEECH_CACHE_PENDING_MS, now = Date.now } = {}) {
  const deadlineMs = Number.isFinite(pendingMs) && pendingMs > 0 ? pendingMs : SPEECH_CACHE_PENDING_MS
  /** @type {Map<string, { promise: Promise<any>, bytes: number, at: number, done: boolean, ttl: number }>} */
  const entries = new Map()
  let hits = 0
  let joins = 0
  let misses = 0

  function dropExpired() {
    const t = now()
    for (const [key, entry] of entries) {
      if (entry.done && t - entry.at > entry.ttl) entries.delete(key)
    }
  }

  function totalBytes() {
    let sum = 0
    for (const entry of entries.values()) sum += entry.bytes
    return sum
  }

  function enforceBudget() {
    dropExpired()
    // Oldest finished entries go first. A job that is still running is never dropped (its callers are waiting for it).
    let sum = totalBytes()
    if (sum <= maxBytes) return
    for (const [key, entry] of entries) {
      if (!entry.done) continue
      entries.delete(key)
      sum -= entry.bytes
      if (sum <= maxBytes) return
    }
  }

  return {
    /**
     * The speech for `key`: from memory if it was made recently, from the job already making it if there is one,
     * otherwise made now by `make()`.
     * @template T
     * @param {string} key
     * @param {() => Promise<T>} make
     * @param {{ lasting?: boolean }} [options] `lasting: true` (exactly true) keeps a finished line for SPEECH_CACHE_LASTING_TTL_MS
     *   instead of the normal time. The request that makes a line decides; asking again with or without it changes nothing.
     * @returns {Promise<T>}
     */
    getOrMake(key, make, options) {
      // (a missing maker is a mistake in the caller; keeping "nothing" under a key would make it look like speech)
      if (typeof make !== 'function') return Promise.reject(new TypeError('getOrMake needs a function that makes the speech'))
      dropExpired()
      const existing = entries.get(key)
      if (existing) {
        if (existing.done) hits += 1
        else joins += 1
        return existing.promise
      }
      misses += 1
      const lasting = !!options && typeof options === 'object' && options.lasting === true
      const entry = { promise: null, bytes: 0, at: now(), done: false, ttl: lasting ? Math.max(ttlMs, SPEECH_CACHE_LASTING_TTL_MS) : ttlMs }
      const job = Promise.resolve().then(make)
      // The deadline: if the job has not answered by then, the entry fails like any other failure (it is not kept, and the
      // line can be made again), and whatever the job says later is ignored.
      let timer = null
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Making this line of speech took too long.'), { code: 'speech-timeout' })), deadlineMs)
        timer.unref?.()
      })
      const settled = () => clearTimeout(timer)
      job.then(settled, settled)
      entry.promise = Promise.race([job, deadline])
        .then(
          (value) => {
            entry.done = true
            entry.bytes = sizeOf(value)
            entry.at = now()
            enforceBudget()
            return value
          },
          (error) => {
            // A failure is not kept.
            if (entries.get(key) === entry) entries.delete(key)
            throw error
          },
        )
      entries.set(key, entry)
      return entry.promise
    },
    /** True when the speech for `key` is already made or being made. */
    has(key) {
      dropExpired()
      return entries.has(key)
    },
    clear() { entries.clear() },
    stats() {
      dropExpired()
      return { entries: entries.size, bytes: totalBytes(), hits, joins, misses }
    },
  }
}
