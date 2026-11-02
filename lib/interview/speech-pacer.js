// Sending the interviewer's voice to the picture service at the pace it is spoken.
//
// The audio for a line arrives all at once (a few seconds of it, already made), but the picture service plays what it is
// given, and a stop or an interruption can only drop what it has not played yet. So the page hands the sound over in
// pieces at the speed it is spoken, a little ahead of the clock, instead of in one lump.
//
// PIECE SIZE AND LEAD (changed): the pieces used to be 20 ms (640 bytes) with a tenth of a second of lead. Simli's own
// documentation (https://docs.simli.com/api-reference/audio-info) recommends chunks of about 6000 bytes, and its own client
// (simli-client's AudioWorklet, audioBufferSize 3000 samples) sends exactly 6000-byte messages. Fifty tiny messages a second,
// each handed over by a timer that a busy page can make late, left Simli's buffer thin; when it ran dry the lips stalled or
// trailed the voice, which is the "lip-sync is not perfect" a candidate sees. Now: 6000-byte pieces (187.5 ms) and 250 ms of lead.
//
// THE LEAD IS A SETTING TO PROVE ON A LIVE CALL, NOT A FACT. How much sound Simli accepts ahead of the speaking clock, and how
// quickly ClearBuffer() silences what it has been given when the candidate talks over the interviewer or presses mute, have not
// been seen on a live session from here (no live Simli session is available to the build). So the lead is kept short on purpose:
// long enough that a late timer on a busy page is absorbed (the service only runs dry when a timer is later than the lead), short
// enough that an interruption, a mute, or the interviewer's own voice leaking back into the microphone has little sound left to
// act on. If a live call shows lips stalling, raise `leadMs`; if it shows the interviewer talking on after a mute, lower it.
// It is a parameter of createPacer for exactly that reason (docs/interview-realism.md, "only a live session can judge").
//
// What the old way got wrong, and this fixes:
//   - "wait 20 ms, send, repeat" drifts: a timer that fires 3 ms late every time makes the voice 15% slower than real
//     time over a long question, and any busy moment on the page (it redraws about ten times a second while the
//     microphone level is shown) leaves a hole in the sound. Here every piece has a DUE TIME computed from where the
//     speech started, so a late timer is made up for by the next one, and the average speed is exactly real time.
//   - A small LEAD (the service is kept a quarter of a second of sound ahead) so that a late timer is never heard.
//   - A page that was frozen (a hidden tab throttles timers to once a second) must not send a flood to "catch up":
//     after a long stall the clock starts again from now.
//   - Several lines in a row (an acknowledgement and then a question, or the parts of one long question) share one
//     clock, so they follow each other without a gap or an overlap.
//
// Pure module: the clock, the sleep and the send are given to it, so every rule here is tested with a fake clock in plain
// node (tests/interview/speech-pacer.mjs).

export const BYTES_PER_MS = 32            // 16 kHz, 16-bit, mono
export const CHUNK_BYTES = 6000           // 3000 samples: what Simli's own client sends and its docs recommend (always even)
export const CHUNK_MS = CHUNK_BYTES / BYTES_PER_MS   // 187.5
export const LEAD_MS = 250                // how far ahead of the speaking clock sound is handed over (a little over one piece); see the note at the top
export const MAX_BEHIND_MS = 700          // later than this and the page was frozen: start the clock again from now
export const YIELD_EVERY = 8              // pieces sent in a row without waiting before the page gets a turn

/**
 * @param {object} p
 * @param {(chunk: Uint8Array) => void} p.send               hands one piece of sound to the picture service (may throw)
 * @param {() => number} [p.now]                             milliseconds, monotonic
 * @param {(ms: number) => Promise<void>} [p.sleep]
 * @param {() => boolean} [p.isStale]                        true once this speech has been cancelled
 * @param {number} [p.leadMs]
 * @param {number} [p.maxBehindMs]
 * @param {number} [p.chunkBytes]                            size of one piece; rounded down to whole 16-bit samples
 */
export function createPacer({ send, now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), isStale = () => false, leadMs = LEAD_MS, maxBehindMs = MAX_BEHIND_MS, chunkBytes = CHUNK_BYTES } = {}) {
  if (typeof send !== 'function') throw new TypeError('createPacer needs a send function')
  const lead = Number.isFinite(leadMs) ? Math.max(0, leadMs) : LEAD_MS
  const maxBehind = Number.isFinite(maxBehindMs) ? Math.max(0, maxBehindMs) : MAX_BEHIND_MS
  const size = Number.isFinite(chunkBytes) && chunkBytes >= 2 ? Math.floor(chunkBytes / 2) * 2 : CHUNK_BYTES   // whole samples only
  let anchor = null      // the moment this run of speech started (ms on the clock)
  let sentMs = 0         // how much speech has been handed over (or skipped as a pause) since the anchor
  let sinceYield = 0

  /** Speaking position, in ms from the start of the run, that the clock has reached. */
  function elapsed() { return anchor === null ? 0 : now() - anchor }

  return {
    /** True while a run is going: sound has been handed over and has not all been spoken yet. */
    get active() { return anchor !== null && anchor + sentMs > now() },
    /** How much of what was handed over is still to be spoken, in ms. */
    get pendingMs() { return anchor === null ? 0 : Math.max(0, anchor + sentMs - now()) },
    /** Total speech handed over in this run, in ms (pauses included). */
    get sentMs() { return sentMs },

    /**
     * Hands over `bytes` (16 kHz 16-bit mono PCM) at speaking pace. Resolves true when all of it has been handed over,
     * false when the speech was cancelled meanwhile. Throws what `send` throws.
     * @param {Uint8Array} bytes
     */
    async play(bytes) {
      if (!bytes || !bytes.length) return true
      const t0 = now()
      if (anchor === null || t0 > anchor + sentMs) {
        // Starting, or everything handed over before has already been spoken (a real silence): a new run.
        anchor = t0
        sentMs = 0
        sinceYield = 0
      }
      // Always whole 16-bit samples: a stray last byte is dropped rather than sent (an odd message garbles the next one).
      const length = bytes.length - (bytes.length % 2)
      for (let offset = 0; offset < length; offset += size) {
        if (isStale()) return false
        const chunk = bytes.subarray(offset, Math.min(length, offset + size))
        let wait = anchor + sentMs - lead - now()
        if (wait > 0.5) {
          await sleep(wait)
          sinceYield = 0
          if (isStale()) return false
        } else if (-wait > maxBehind) {
          // The page was frozen for a while. Do not send everything that was missed in one go: carry on from here.
          anchor = now() - sentMs + lead
          wait = 0
        }
        send(chunk)
        sentMs += chunk.length / BYTES_PER_MS
        sinceYield += 1
        if (sinceYield >= YIELD_EVERY) {
          // Many pieces due at once (catching up): let the page breathe between bursts.
          sinceYield = 0
          await sleep(0)
        }
      }
      return !isStale()
    },

    /** Leaves a silence of `ms` before whatever is handed over next (it is a part of the clock, nothing is sent). */
    pause(ms) {
      if (anchor === null) return
      const n = Number.isFinite(ms) ? Math.max(0, ms) : 0
      // A silence only means something while sound is still being spoken; after that the next run starts fresh anyway.
      if (anchor + sentMs > now()) sentMs += n
    },

    /**
     * Resolves true once everything handed over so far has been spoken (about a tenth of a second after the last piece
     * was sent), false if the speech was cancelled meanwhile. The clock is reset, so the next line starts a new run.
     */
    async drain() {
      if (anchor === null) return !isStale()
      const remaining = anchor + sentMs - now()
      if (remaining > 0) await sleep(remaining)
      const stale = isStale()
      anchor = null
      sentMs = 0
      sinceYield = 0
      return !stale
    },

    /** Forgets the run (after an interruption: whatever was handed over has been dropped by the service). */
    reset() { anchor = null; sentMs = 0; sinceYield = 0 },

    /** For tests and the health report. */
    elapsed,
  }
}
