// Step 6 — External Career Portal Workspace.
//
// The SERVER decides what counts as a safe, real application destination —
// never the client. Used at two points: when an application is first
// created (applicationsService.applyToJob()/create(), so a bad URL is never
// even persisted) and again at launch time (applicationsService.
// launchExternal(), so a legacy/manually-edited record with a bad URL still
// can't be opened). Belt and suspenders is deliberate — validating only at
// write time would leave a stored record vulnerable to whatever future code
// path writes to it next; validating only at launch time would let a
// dangerous value sit in the database in the meantime.
//
// Only https: is ever allowed. This rejects javascript:, data:, vbscript:,
// file:, and any other scheme in one place, including the bare-string
// "javascript:alert(1)" style payloads that never parse as a valid
// http(s) URL to begin with.
const SAFE_PROTOCOLS = new Set(['https:'])

export function isSafeExternalUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false
  let parsed
  try {
    parsed = new URL(url.trim())
  } catch {
    return false
  }
  return SAFE_PROTOCOLS.has(parsed.protocol)
}

// Convenience for "store this URL, but only if it's honestly safe — silently
// drop it to null otherwise rather than persisting something we'd later
// refuse to open anyway." Never throws.
export function safeExternalUrlOrNull(url) {
  return isSafeExternalUrl(url) ? url.trim() : null
}
