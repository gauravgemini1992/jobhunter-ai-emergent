// "Don't count this browser": a switch the owner turns on in Admin > Visitor Analytics for each of their own browsers.
// While it is on, this browser sends no visit record and loads neither Google Analytics nor Clarity.
// It is a plain flag in this browser's own storage; it is never sent anywhere.
export const IGNORE_KEY = 'ncj_ignore_me'

export function isIgnored() {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(IGNORE_KEY) === '1' } catch { return false }
}

/** Turns the switch on or off. Returns false when the browser does not allow it to be saved. */
export function setIgnored(on) {
  try {
    if (on) window.localStorage.setItem(IGNORE_KEY, '1')
    else window.localStorage.removeItem(IGNORE_KEY)
    return true
  } catch { return false }
}
