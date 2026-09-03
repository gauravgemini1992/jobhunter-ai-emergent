// Phase B (mic/camera) + Phase C (screen share) — Media Controller pure-logic
// smoke test.
//
// Node-only, DB-free, network-free, DOM-free — same discipline as
// scripts/smoke-test-role-profile.mjs / smoke-test-adaptive-engine.mjs.
// Exercises the deterministic parts of packages/media/browser-media-
// controller.js: the getUserMedia/getDisplayMedia error → permission-state
// classification (denied / unavailable / error) and the human-readable
// translation, which together are what drives the "missing device" (D, E)
// and "device failure" (§7) UX requirements from Phase B's directive, and
// Phase C's §8 (permission/error UX) and §12.L (error classification)
// requirements — the parts that don't need a real browser to prove correct.
//
// Run: node scripts/smoke-test-media-controller.mjs
// Exit code 0 = all checks passed, 1 = at least one failed.

import { classifyMediaError, translateMediaError, classifyScreenShareError, translateScreenShareError } from '../packages/media/browser-media-controller.js'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

// ---- classifyMediaError: every real getUserMedia DOMException name must
// land in exactly the bucket the Media Controller's permission state machine
// expects (see hooks/useMediaController.js's PermissionState mapping). ----
const CASES = [
  ['NotAllowedError', 'denied'],
  ['PermissionDeniedError', 'denied'],
  ['SecurityError', 'denied'],
  ['NotFoundError', 'unavailable'],
  ['DevicesNotFoundError', 'unavailable'],
  ['NotReadableError', 'error'],
  ['TrackStartError', 'error'],
  ['OverconstrainedError', 'error'],
  ['AbortError', 'error'],
  ['TypeError', 'error'],
  ['SomeUnknownFutureBrowserError', 'error'],
]

for (const [name, expected] of CASES) {
  const got = classifyMediaError({ name })
  record(`classifyMediaError('${name}') → '${expected}'`, got === expected, `got '${got}'`)
}

// Case-insensitivity — real browsers are consistent about casing, but the
// classifier must not silently misroute if that ever changes.
record('classifyMediaError is case-insensitive', classifyMediaError({ name: 'notallowederror' }) === 'denied')

// Missing/undefined error name must degrade to 'error', never throw and
// never silently classify as 'denied' (which would show the WRONG guidance
// copy — "access is required" — for what might just be a hardware fault).
record('classifyMediaError(undefined-ish) degrades to error, does not throw', (() => {
  try { return classifyMediaError({}) === 'error' && classifyMediaError(undefined) === 'error' } catch { return false }
})())

// ---- translateMediaError: every mapped case must return a non-empty,
// human-readable string that never JUST echoes the raw code back — this is
// the "do not expose raw browser errors as the primary UX" requirement
// (§6) verified mechanically, not by eyeballing the UI. ----
for (const [name] of CASES) {
  const msg = translateMediaError(name)
  const isNonEmptyString = typeof msg === 'string' && msg.trim().length > 10
  const isNotRawEcho = msg.trim().toLowerCase() !== String(name).toLowerCase()
  record(`translateMediaError('${name}') returns human-readable text`, isNonEmptyString && isNotRawEcho, isNonEmptyString ? undefined : `got: ${JSON.stringify(msg)}`)
}

record('translateMediaError(undefined) does not throw and still returns text', (() => {
  try { const msg = translateMediaError(undefined); return typeof msg === 'string' && msg.length > 10 } catch { return false }
})())

// ---- Phase C: classifyScreenShareError / translateScreenShareError ----
// Covers every exception name §8 of the Phase C directive explicitly lists:
// NotAllowedError, AbortError, NotFoundError, NotReadableError,
// InvalidStateError, SecurityError.
const SCREEN_SHARE_CASES = [
  ['NotAllowedError', 'denied'],
  ['PermissionDeniedError', 'denied'],
  ['SecurityError', 'denied'],
  ['NotFoundError', 'unavailable'],
  ['NotReadableError', 'error'],
  ['InvalidStateError', 'error'],
  ['AbortError', 'error'],
  ['TypeError', 'error'],
  ['SomeUnknownFutureBrowserError', 'error'],
]

for (const [name, expected] of SCREEN_SHARE_CASES) {
  const got = classifyScreenShareError({ name })
  record(`classifyScreenShareError('${name}') → '${expected}'`, got === expected, `got '${got}'`)
}

record('classifyScreenShareError is case-insensitive', classifyScreenShareError({ name: 'notallowederror' }) === 'denied')

record('classifyScreenShareError(undefined-ish) degrades to error, does not throw', (() => {
  try { return classifyScreenShareError({}) === 'error' && classifyScreenShareError(undefined) === 'error' } catch { return false }
})())

for (const [name] of SCREEN_SHARE_CASES) {
  const msg = translateScreenShareError(name)
  const isNonEmptyString = typeof msg === 'string' && msg.trim().length > 10
  const isNotRawEcho = msg.trim().toLowerCase() !== String(name).toLowerCase()
  record(`translateScreenShareError('${name}') returns human-readable text`, isNonEmptyString && isNotRawEcho, isNonEmptyString ? undefined : `got: ${JSON.stringify(msg)}`)
}

record('translateScreenShareError(undefined) does not throw and still returns text', (() => {
  try { const msg = translateScreenShareError(undefined); return typeof msg === 'string' && msg.length > 10 } catch { return false }
})())

// NotAllowedError must map to the SAME neutral copy the UI would show for
// "denied" — proving we never fork messaging on a distinction
// (denied vs. cancelled) the browser doesn't actually give us. See
// classifyScreenShareError's own doc comment for why.
record('translateScreenShareError never claims to distinguish denial from cancellation', (() => {
  const msg = translateScreenShareError('NotAllowedError')
  const lower = msg.toLowerCase()
  return !lower.includes('denied') && !lower.includes('blocked')
})(), `got: ${JSON.stringify(translateScreenShareError('NotAllowedError'))}`)

const failed = results.filter((r) => !r.pass)
console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed ===`)
if (failed.length) {
  console.log('FAILURES:')
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail || ''}`)
  process.exitCode = 1
} else {
  process.exitCode = 0
}
