// Phase C — Media integrity events: the first real media integrity signal.
//
// Pure, synchronous, zero-`@/`-import module (same discipline as
// services/interview/video-session-model.js and services/interview/
// role-profile.js — plain-`node`-smoke-testable, framework-agnostic, no DB,
// no network, no storage of any kind).
//
// This module has exactly one job: define the CANONICAL shape of a media
// integrity event and build one. Today the only producer is
// hooks/useMediaController.js, which calls buildScreenShareStoppedEvent()
// when a screen-share track ends WITHOUT this app's own code having called
// stop() first (per the MediaStreamTrack spec — confirmed in Phase B —
// track.stop() never fires the 'ended' event, so any 'ended' this hook
// observes is definitionally an external cause: the browser's native "Stop
// sharing" control, the shared window/tab closing, or the OS reclaiming the
// capture). See hooks/useMediaController.js's requestScreenShare/
// stopScreenShare for exactly where this fires.
//
// CRITICAL, explicit per the Phase C directive (§10): an integrity event is
// an OBSERVABLE FACT about media state, never a judgment of intent. This
// module must never be extended with a "confidence", "suspicion", or
// "violation" field, and nothing here may be named or treated as
// CHEATING_DETECTED. Stopping screen share is something that legitimately
// happens for all kinds of ordinary reasons (a candidate switching windows
// to reference notes, a laptop sleeping, an accidental click) — scoring or
// flagging behavior belongs to a future phase's product decision, informed
// by a human, never inferred here.
//
// This module builds the event shape only. It does not persist, transmit,
// or log it anywhere — no endpoint, no database write, no third-party
// service. Wiring this into a live interview session (persisting it against
// interview_sessions, the way buildLivePresenceRecord's consent record is
// persisted today) is left for whenever screen sharing is actually wired
// into the canonical /interview experience — out of scope for this
// foundation phase, exactly as Phase B's Media Controller was built before
// any page called it.

export const INTEGRITY_EVENT_TYPES = Object.freeze({
  SCREEN_SHARE_STOPPED: 'SCREEN_SHARE_STOPPED',
})

// Reasons a screen share can end. Deliberately neutral, descriptive labels —
// never a value that implies intent or wrongdoing.
export const SCREEN_SHARE_STOP_REASONS = Object.freeze({
  // The candidate used this app's own "Stop sharing" control. Not surfaced
  // as an integrity event today (see the hook) — kept here so a future
  // caller can still build one for this reason if a product decision ever
  // needs it, without inventing a new label under time pressure.
  USER_ACTION: 'user_action',
  // The 'ended' event fired without this app having called stop() first —
  // the browser's native "Stop sharing" bar/button, the shared window or
  // tab being closed, or the OS reclaiming the capture. This is the only
  // reason the hook currently builds a SCREEN_SHARE_STOPPED event for.
  BROWSER_NATIVE_STOP: 'browser_native_stop',
  UNKNOWN: 'unknown',
})

export function isValidIntegrityEventType(type) {
  return Object.values(INTEGRITY_EVENT_TYPES).includes(type)
}

// Builds one SCREEN_SHARE_STOPPED event. `sessionId` is the interview
// session id when one is safely available to the caller (null in contexts
// with no session, e.g. the /mic-test diagnostic surface — never fabricated).
export function buildScreenShareStoppedEvent({ sessionId = null, reason = SCREEN_SHARE_STOP_REASONS.UNKNOWN, occurredAt } = {}) {
  return {
    type: INTEGRITY_EVENT_TYPES.SCREEN_SHARE_STOPPED,
    // Distinguishes this from a future server-side or third-party-vendor
    // signal — everything today comes from the candidate's own browser.
    source: 'browser_media',
    session_id: sessionId,
    reason: Object.values(SCREEN_SHARE_STOP_REASONS).includes(reason) ? reason : SCREEN_SHARE_STOP_REASONS.UNKNOWN,
    occurred_at: occurredAt || new Date().toISOString(),
  }
}
