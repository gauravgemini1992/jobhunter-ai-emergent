#!/usr/bin/env node
// Standalone smoke test for Phase C's media integrity event module
// (services/interview/media-integrity-events.js). No Next.js bundler, Mongo,
// browser, or camera/mic/screen-share hardware required -- every export here
// is pure and synchronous by design. Run with:
//   node scripts/smoke-test-media-integrity-events.mjs

import {
  INTEGRITY_EVENT_TYPES, SCREEN_SHARE_STOP_REASONS,
  isValidIntegrityEventType, buildScreenShareStoppedEvent,
} from '../services/interview/media-integrity-events.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- 1. Event type enum ----
assert(INTEGRITY_EVENT_TYPES.SCREEN_SHARE_STOPPED === 'SCREEN_SHARE_STOPPED', 'INTEGRITY_EVENT_TYPES exposes SCREEN_SHARE_STOPPED')
assert(isValidIntegrityEventType('SCREEN_SHARE_STOPPED') === true, 'isValidIntegrityEventType accepts a real type')
assert(isValidIntegrityEventType('CHEATING_DETECTED') === false, 'isValidIntegrityEventType rejects a made-up type (never silently accepts a judgment-style event name)')

// §10 of the Phase C directive is explicit: this must never be named or
// treated as a cheating signal. Assert the forbidden name is not present
// ANYWHERE in the module's own vocabulary — a mechanical guard, not just a
// comment, against ever adding it later.
const allEventTypeValues = Object.values(INTEGRITY_EVENT_TYPES).join(' ')
const allReasonValues = Object.values(SCREEN_SHARE_STOP_REASONS).join(' ')
assert(!/cheat/i.test(allEventTypeValues) && !/cheat/i.test(allReasonValues),
  'no event type or stop reason ever contains "cheat" (this module states facts, never verdicts)')

// ---- 2. Stop reasons ----
assert(SCREEN_SHARE_STOP_REASONS.USER_ACTION === 'user_action', 'SCREEN_SHARE_STOP_REASONS exposes user_action')
assert(SCREEN_SHARE_STOP_REASONS.BROWSER_NATIVE_STOP === 'browser_native_stop', 'SCREEN_SHARE_STOP_REASONS exposes browser_native_stop')
assert(SCREEN_SHARE_STOP_REASONS.UNKNOWN === 'unknown', 'SCREEN_SHARE_STOP_REASONS exposes unknown as an explicit fallback')

// ---- 3. buildScreenShareStoppedEvent ----
const ev = buildScreenShareStoppedEvent({ sessionId: 'sess_123', reason: SCREEN_SHARE_STOP_REASONS.BROWSER_NATIVE_STOP })
assert(ev.type === 'SCREEN_SHARE_STOPPED', 'built event has the correct type', JSON.stringify(ev))
assert(ev.source === 'browser_media', 'built event states its source as browser_media')
assert(ev.session_id === 'sess_123', 'built event carries the session id it was given')
assert(ev.reason === 'browser_native_stop', 'built event carries the reason it was given')
assert(typeof ev.occurred_at === 'string' && !Number.isNaN(Date.parse(ev.occurred_at)), 'built event has a valid ISO timestamp', ev.occurred_at)

// Never fabricates a session id — must stay exactly what was passed in
// (null when the caller has none), never invented.
const evNoSession = buildScreenShareStoppedEvent({ reason: SCREEN_SHARE_STOP_REASONS.USER_ACTION })
assert(evNoSession.session_id === null, 'omitting sessionId defaults to null, never a fabricated id')

// An unrecognized reason degrades to 'unknown' rather than passing through
// arbitrary caller input unchecked (defends the enum's integrity).
const evBadReason = buildScreenShareStoppedEvent({ reason: 'made_up_reason' })
assert(evBadReason.reason === 'unknown', 'an unrecognized reason value degrades to unknown, never passed through raw', evBadReason.reason)

// Never throws on a completely empty call.
assert((() => {
  try { const e = buildScreenShareStoppedEvent(); return e.type === 'SCREEN_SHARE_STOPPED' && e.session_id === null && e.reason === 'unknown' } catch { return false }
})(), 'buildScreenShareStoppedEvent() with no args does not throw and returns sane defaults')

// A caller-supplied occurredAt is honored verbatim (never silently replaced).
const fixedTime = '2026-01-01T00:00:00.000Z'
const evFixedTime = buildScreenShareStoppedEvent({ occurredAt: fixedTime })
assert(evFixedTime.occurred_at === fixedTime, 'a supplied occurredAt is used as-is')

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`}`)
process.exitCode = failures === 0 ? 0 : 1
