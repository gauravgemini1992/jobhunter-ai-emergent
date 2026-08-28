// Phase 9 — Video Interview: shared data-model constants + future-proofing.
//
// Pure, synchronous, zero-`@/`-import module (same discipline as
// services/interview/role-profile.js and services/ats/engine/analyzers.js —
// keeps it plain-`node`-smoke-testable and framework-agnostic).
//
// This module has exactly two jobs:
//
//   1. Define INTERVIEW_MODES so every layer (API, service, UI) agrees on
//      the same three-way split — text / audio / video — that all share the
//      SAME interview engine, question set, and evaluation pipeline. Adding
//      "video" here does NOT create a fourth parallel interview system; it
//      is a value the existing `interview_sessions` documents can carry.
//
//   2. Describe, but deliberately NOT implement, the future `VideoInterviewSession`
//      shape the user asked us to plan for (consent / recording metadata /
//      storage reference / retention policy / transcript / evaluation /
//      deletion status) so a later phase can add real recording+storage by
//      filling in this shape, not by inventing a new one under time
//      pressure. Nothing in this file talks to a database, a storage
//      bucket, or any paid service — see the module-level cost note below.
//
// COST: this file introduces zero infrastructure. `buildLivePresenceRecord`
// returns a small plain object (a few booleans + an ISO timestamp) that gets
// stored as an additive field on the EXISTING `interview_sessions` document
// (MongoDB is schemaless — no migration needed). No video bytes, frames, or
// media of any kind are ever referenced, buffered, or persisted here.

export const INTERVIEW_MODES = Object.freeze({
  TEXT: 'text',
  AUDIO: 'audio',
  VIDEO: 'video',
})

export const ALL_INTERVIEW_MODES = Object.freeze([
  INTERVIEW_MODES.TEXT,
  INTERVIEW_MODES.AUDIO,
  INTERVIEW_MODES.VIDEO,
])

export function isValidInterviewMode(mode) {
  return ALL_INTERVIEW_MODES.includes(mode)
}

// Normalizes any input to a valid mode, defaulting to 'audio' — the existing
// interview page's default experience — never throwing on bad/legacy input
// (older sessions predate this field entirely and have no `mode` at all).
export function normalizeInterviewMode(mode) {
  return isValidInterviewMode(mode) ? mode : INTERVIEW_MODES.AUDIO
}

// ---------------------------------------------------------------------------
// Live presence record — the ONLY video-related thing actually persisted
// today. Recorded once, when a candidate starts a video-mode session, after
// they have explicitly granted camera + microphone permission in the browser.
// Everything here is metadata about consent and capability, never the media
// itself.
// ---------------------------------------------------------------------------
export function buildLivePresenceRecord({ cameraGranted = false, microphoneGranted = false } = {}) {
  return {
    // Distinguishes today's zero-storage experience from a future recorded
    // mode without reusing a name ('live') that could be confused with a
    // recording state.
    presence_mode: 'live_presence_only',
    consent: {
      camera: !!cameraGranted,
      microphone: !!microphoneGranted,
      // What the candidate was told before the browser permission prompt —
      // kept verbatim so a future audit/compliance review can see exactly
      // what consent covered, without re-deriving it from UI copy that may
      // have since changed.
      disclosure_shown: 'This interview uses your camera and microphone for a live preview only. Nothing is recorded or uploaded.',
      consented_at: new Date().toISOString(),
    },
    // Deliberately explicit (not just "absent") so a report or export can
    // state plainly that no recording exists for this session, rather than
    // an absent field reading as "unknown."
    recording: {
      captured: false,
      uploaded: false,
      storage_reference: null,
    },
  }
}

// ---------------------------------------------------------------------------
// FUTURE — VideoInterviewSession placeholder shape (v0, unimplemented).
//
// Per the explicit Phase 9 spec: "Create the appropriate abstraction... but
// DO NOT implement paid storage now." This function returns the documented
// shape a future phase would populate once recording, upload, retention and
// deletion are actually built — it is never called by any live code path in
// this phase. It exists so that work is designed once, not improvised later.
//
// Every field is present so the SHAPE is fixed, but every value is a null /
// false / 'not_applicable' placeholder — there is nothing here to migrate
// away from later, because nothing here is live.
// ---------------------------------------------------------------------------
export function describeFutureVideoInterviewSessionShape() {
  return {
    _status: 'PLANNED — not implemented. No paid storage, media server, or third-party video platform exists in this codebase.',
    session_id: null,
    interview_session_id: null, // FK back to the existing interview_sessions._id
    consent: {
      camera: null,
      microphone: null,
      recording: null, // explicit SEPARATE consent, only meaningful once recording exists
      consented_at: null,
      revoked_at: null,
    },
    recording_metadata: {
      captured: false,
      duration_ms: null,
      codec: null,
      resolution: null,
      size_bytes: null,
    },
    storage_reference: {
      provider: null, // e.g. a future object-storage provider — deliberately unset
      bucket: null,
      object_key: null,
      encrypted: null,
    },
    retention_policy: {
      retain_days: null,
      auto_delete_at: null,
      policy_version: null,
    },
    transcript: null, // would reuse the SAME transcript pipeline already used by audio mode
    evaluation: null, // would reuse the SAME content-only evaluation pipeline — never facial/appearance-based
    deletion_status: 'not_applicable_no_recording',
  }
}

// Fields explicitly OUT OF SCOPE for any evaluation logic, present and
// current or future. Kept here (not duplicated per-caller) so every layer
// that touches interview evaluation can assert against one source of truth
// if it ever wants to guard against accidentally introducing one of these.
export const FORBIDDEN_EVALUATION_SIGNALS = Object.freeze([
  'facial_analysis', 'appearance', 'attractiveness', 'race', 'ethnicity',
  'gender', 'age', 'disability', 'religion', 'accent_penalty',
])
