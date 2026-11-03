// What the welcome step is doing right now, kept as one small shared value so that other first-visit screens can wait their turn.
//
// The first time someone opens the app three things want the screen: the welcome step (WelcomeGate: full name and the Terms), the
// opening animation (BootSequence), and the guided tour. They must come one after the other, in that order, never on top of each
// other: the Terms are agreed to before anything else is collected or shown. So the opening animation and the tour both ask this
// value whether the welcome step is out of the way. No React in this file, so it can be tested on its own.
//
//   'unknown'  the page has just opened and the welcome step has not found out yet whether this person owes it
//   'open'     they owe it and it is on screen
//   'clear'    nothing is in the way: it is done, it was never needed, it could not be loaded, or it was put off for this page view
export const WELCOME_STATES = Object.freeze(['unknown', 'open', 'clear'])

/** How long the others wait for an answer before they go ahead anyway (the welcome step gives up on its own request much sooner). */
export const WELCOME_MAX_WAIT_MS = 12_000

let current = 'unknown'
const listeners = new Set()

export function getWelcomeState() { return current }

export function setWelcomeState(next) {
  if (!WELCOME_STATES.includes(next) || next === current) return
  current = next
  for (const fn of [...listeners]) {
    try { fn(current) } catch { /* one listener must not stop the others */ }
  }
}

/** Listen for changes. Returns the function that stops listening. */
export function subscribeWelcomeState(fn) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/**
 * Is the welcome step out of the way? True once it is clear. If it never answers at all (it is not on this page, or its
 * request hangs), the screens waiting on it go ahead after `maxWaitMs` rather than wait forever. A step that is on screen is
 * waited for, however long the person takes.
 */
export function isWelcomeOutOfTheWay(state, waitedMs = 0, maxWaitMs = WELCOME_MAX_WAIT_MS) {
  if (state === 'clear') return true
  return state === 'unknown' && waitedMs >= maxWaitMs
}

/** For tests only. */
export function resetWelcomeState() {
  current = 'unknown'
  listeners.clear()
}
