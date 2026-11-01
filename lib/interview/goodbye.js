// The interviewer's goodbye at the end of a video interview, and how long the page waits for it.
//
// When the last answer has been given the report takes several seconds to build. In a video interview the interviewer
// spends that time saying goodbye (services/interview/opening.js writes the words, the avatar speaks them). The page
// asks for the goodbye and for the report at the same moment, and before it swaps the interview for the report it
// waits for the interviewer to finish: a person who is mid-sentence is not cut off, and the avatar's connection is not
// closed on their last word. The wait is bounded, so a goodbye that hangs can never keep the report from the candidate.
//
// Plain function, no React, no browser API beyond timers: tested in tests/interview/interviewer-opening.mjs.

/** The longest the page waits for the goodbye, counted from the moment the report is ready. */
export const GOODBYE_MAX_WAIT_MS = 15_000
/** A short pause after the last audio is sent: it is still playing in the browser for a moment. */
export const GOODBYE_TAIL_MS = 900

/**
 * Waits for a goodbye that the avatar has been asked to speak.
 *
 * @param {Promise<boolean>|null|undefined} goodbye  the avatar's answer (true once all of the speech was sent), or
 *                                                    nothing when no goodbye was asked for
 * @param {{ maxWaitMs?: number, tailMs?: number }} [options]
 * @returns {Promise<'none'|'spoken'|'failed'|'timeout'>}
 *   none      no goodbye was asked for, so there is nothing to wait for
 *   spoken    it was said to the end (after the short tail)
 *   failed    it could not be said at all; the caller may use its plain voice instead
 *   timeout   it was still going when the time ran out; the caller moves on and must not talk over it
 */
export async function waitForGoodbye(goodbye, { maxWaitMs = GOODBYE_MAX_WAIT_MS, tailMs = GOODBYE_TAIL_MS } = {}) {
  if (!goodbye || typeof goodbye.then !== 'function') return 'none'
  let timer
  const timedOut = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(0, Number(maxWaitMs) || 0)) })
  try {
    const outcome = await Promise.race([Promise.resolve(goodbye).then((sent) => (sent === true ? 'spoken' : 'failed'), () => 'failed'), timedOut])
    if (outcome === 'spoken') await new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(tailMs) || 0)))
    return outcome
  } finally {
    clearTimeout(timer)
  }
}
