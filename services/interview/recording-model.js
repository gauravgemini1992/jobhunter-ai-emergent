// Phase E — Server-Verifiable Transcription: pure recording/transcription
// data model + validation + state-machine logic.
//
// IMPLEMENTATION DECISION NOTE (Step 1 audit, before any code was written):
//
//   1. Recording controller (packages/media/*, hooks/useMediaController.js,
//      Phase D) already exposes everything the server needs to know about a
//      finished recording: mode, compositionUsed, mimeType, sizeBytes,
//      durationMs, endedEarlyReason, chunkCount. Phase E does not touch that
//      controller — it only consumes the values it already reports as
//      upload-request metadata.
//   2. Session/data model: interview_sessions (repositories/mongo/
//      interview.mongo.repo.js, via services/interview/interview.service.js)
//      is the existing ownership root. services/interview/
//      video-session-model.js's describeFutureVideoInterviewSessionShape()
//      ALREADY specifies the target shape for storage_reference/
//      recording_metadata/retention_policy/transcript/deletion_status —
//      written in Phase 9 specifically so a later phase would fill this in
//      rather than invent a new shape. This file's RECORDING_STATES/
//      classifyRecordingValidity/buildRecordingRecord follow that shape's
//      field names.
//   3. Authenticated API convention: app/api/[[...path]]/route.js does
//      `const { userId } = await auth()` once (Clerk server SDK) after the
//      public-route early-returns, then every route below it is
//      auth-gated — userId always comes from Clerk, never the body. New
//      recording routes are added below that line, inheriting this for
//      free — no new auth mechanism invented.
//   4. userId ownership: repositories/mongo/base.mongo.repo.js already
//      enforces this for every repo (create() takes a real userId param,
//      never merges client data over it; findById/update/delete all scope
//      by {id, userId}). The new interview-recording repo extends the same
//      base — no new ownership mechanism invented, and interview-session
//      ownership is checked the exact way services/interview/
//      interview.service.js#recordVideoPresence already does it:
//      `repos.interview.findById(sessionId, userId)` — null means "not
//      yours or doesn't exist" and is rejected identically (no leak of
//      which).
//   5. Encryption: services/security/encryption.js (AES-256-GCM,
//      RESUME_ENCRYPTION_KEY) is reused as-is for transcript text — the
//      same helper already used for resume/career-profile PII.
//   6. AI provider abstraction: services/ai/providers/* (BaseAIProvider +
//      OpenAIProvider, a real `openai` SDK v4 client) is extended with a
//      transcribe() capability rather than building a second OpenAI client
//      (services/voice/provider/openai.provider.js is a SEPARATE, correct
//      thing — the Realtime WebRTC voice pipeline mints ephemeral browser
//      credentials and never touches audio server-side; it has nothing to
//      do with server-side batch transcription of an already-recorded Blob,
//      so it is not reused here, only referenced for the fact that this
//      codebase already trusts `gpt-4o-transcribe`-family models).
//   7. File-upload handling: the existing /resume/upload route
//      (`request.formData()`, `form.get('file')`, delegate to a service)
//      and services/resume/parser.js's MAX_BYTES-before-and-after-read
//      size check are the direct precedent for the new recording upload
//      route.
//   8. Request-size limits: Next.js App Router route handlers have no
//      built-in body-size cap the way pages/api did; this repo sets none
//      today. A real reverse proxy (Render's, or any CDN in front of it)
//      typically does cap request bodies well under a 20-minute
//      camera+screen recording's likely size — a real constraint, called
//      out in the final report's known limitations, not solved here
//      (chunked/streaming upload is explicitly out of scope for Phase E).
//   9. Test infrastructure: this sandbox has no MONGO_URL (documented,
//      pre-existing — see tests/security/tenant-isolation.mjs's own header)
//      and no OPENAI_API_KEY. Pure logic (this file) is Node-smoke-tested
//      directly, the same discipline as video-session-model.js and
//      media-integrity-events.js. The service layer
//      (recording.service.js) is built dependency-injectable specifically
//      so its ownership/validation/state-machine behavior can be exercised
//      end-to-end against fake repo/storage/transcription doubles without
//      a live Mongo or a real API key — see scripts/smoke-test-
//      recording-service.mjs. The real Mongo repository class itself
//      (repositories/mongo/interview-recording.mongo.repo.js) is CODE
//      VERIFIED but NOT LIVE-DB TESTED here, exactly like every other repo
//      class in this sandbox.
//  10. No existing transcription/realtime code does batch file
//      transcription — services/voice's Realtime provider is the only
//      audio-related code, and it is architecturally unrelated (see #6).
//  11. No existing storage abstraction exists anywhere in this repo before
//      this phase — packages/storage/* is new, provider-neutral, and ships
//      with only a real in-memory implementation (no cloud account exists
//      to build a live R2/S3/B2 adapter against, and Phase D/E's own rules
//      forbid creating one).
//
// This module itself is deliberately framework/DB-free (no `@/` imports),
// so it can be smoke-tested with plain `node`.

// ---------------------------------------------------------------------------
// Recording modes / composition — re-exported literal values, not an import
// of packages/media (that package is browser-only and imports `window`/
// `document` at module scope in places you would not want to load into a
// server process). Server code only ever needs the STRING values Phase D
// already sends as upload metadata.
// ---------------------------------------------------------------------------
export const RECORDING_MODES = Object.freeze({
  CAMERA_MIC: 'camera_mic',
  SCREEN_MIC: 'screen_mic',
  CAMERA_SCREEN_MIC: 'camera_screen_mic',
})
export const ALL_RECORDING_MODES = Object.freeze(Object.values(RECORDING_MODES))

export const COMPOSITION_MODES = Object.freeze({
  NONE: 'none',
  BUNDLE: 'bundle',
  CANVAS: 'canvas',
})
export const ALL_COMPOSITION_MODES = Object.freeze(Object.values(COMPOSITION_MODES))

// The only container Phase D's MediaRecorder ever actually produces in this
// codebase (see packages/media/browser-media-controller.js's
// RECORDING_MIME_CANDIDATES — every candidate is video/webm or video/mp4).
// Whisper's documented accepted formats include webm and mp4 natively, so
// no transcoding step is added here (see the module header's decision #and
// STEP 5 note in transcription.service.js) — this allow-list exists purely
// to reject anything else outright, before it ever reaches storage.
export const ACCEPTED_RECORDING_MIME_PREFIXES = Object.freeze([
  'video/webm', 'video/mp4', 'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/wav',
  // Phase E.1 — 'audio/ogg' added because packages/media/browser-media-
  // controller.js's AUDIO_MIME_CANDIDATES includes 'audio/ogg;codecs=opus'
  // as a fallback candidate for browsers that support Opus-in-Ogg but not
  // Opus-in-WebM for a bare audio-only MediaRecorder. Real-browser
  // measurement (scripts/measure-real-audio-extraction.mjs) showed Chromium
  // picks 'audio/webm;codecs=opus' first, so this fallback is currently
  // unverified in a real browser — see the Phase E.1 report's browser-
  // compatibility-limitations section.
  'audio/ogg',
])

export function isAcceptedMimeType(mimeType) {
  const m = String(mimeType || '').toLowerCase()
  return ACCEPTED_RECORDING_MIME_PREFIXES.some((p) => m.startsWith(p))
}

// ---------------------------------------------------------------------------
// Recording lifecycle states (Step 4). Named exactly as the phase directive
// specified — no renaming to fit a pre-existing enum, because none existed.
// ---------------------------------------------------------------------------
export const RECORDING_STATUS = Object.freeze({
  UPLOAD_PENDING: 'UPLOAD_PENDING',
  UPLOADING: 'UPLOADING',
  UPLOADED: 'UPLOADED',
  TRANSCRIBING: 'TRANSCRIBING',
  TRANSCRIBED: 'TRANSCRIBED',
  PARTIAL: 'PARTIAL',
  FAILED: 'FAILED',
  DELETED: 'DELETED',
})
const ALL_STATUSES = Object.freeze(Object.values(RECORDING_STATUS))
export function isValidRecordingStatus(s) { return ALL_STATUSES.includes(s) }

// Legal transitions. Deliberately explicit and exhaustive rather than
// "anything goes" — this is the mechanism behind Step 7's #9 requirement
// ("failed transcription cannot be marked TRANSCRIBED") and Step 8's
// requirement ("FAILED -> TRANSCRIBED never happens without a successful
// verified transcription artifact" — which is impossible by construction
// here, since there is no FAILED -> TRANSCRIBED edge at all).
const TRANSITIONS = {
  [RECORDING_STATUS.UPLOAD_PENDING]: [RECORDING_STATUS.UPLOADING, RECORDING_STATUS.FAILED],
  [RECORDING_STATUS.UPLOADING]: [RECORDING_STATUS.UPLOADED, RECORDING_STATUS.FAILED],
  [RECORDING_STATUS.UPLOADED]: [RECORDING_STATUS.TRANSCRIBING, RECORDING_STATUS.DELETED, RECORDING_STATUS.FAILED],
  [RECORDING_STATUS.TRANSCRIBING]: [RECORDING_STATUS.TRANSCRIBED, RECORDING_STATUS.PARTIAL, RECORDING_STATUS.FAILED],
  [RECORDING_STATUS.TRANSCRIBED]: [RECORDING_STATUS.DELETED],
  [RECORDING_STATUS.PARTIAL]: [RECORDING_STATUS.DELETED, RECORDING_STATUS.TRANSCRIBING],
  [RECORDING_STATUS.FAILED]: [RECORDING_STATUS.DELETED, RECORDING_STATUS.TRANSCRIBING, RECORDING_STATUS.UPLOADING],
  [RECORDING_STATUS.DELETED]: [],
}

export class InvalidStateTransitionError extends Error {
  constructor(from, to) {
    super(`Cannot transition recording status from ${from} to ${to}`)
    this.name = 'InvalidStateTransitionError'
    this.code = 'invalid-state-transition'
    this.from = from
    this.to = to
  }
}

// Pure guard — throws rather than silently allowing an illegal transition.
// Callers (recording.service.js) call this BEFORE writing to the repo, so a
// bad transition never reaches storage, live or fake.
export function assertValidTransition(from, to) {
  if (!isValidRecordingStatus(from) || !isValidRecordingStatus(to)) {
    throw new InvalidStateTransitionError(from, to)
  }
  if (!(TRANSITIONS[from] || []).includes(to)) throw new InvalidStateTransitionError(from, to)
  return true
}

// ---------------------------------------------------------------------------
// VALID / PARTIAL / INVALID — Step 8's explicit carry-forward of Phase D's
// own recording-validity semantics (Phase D's endedEarlyReason field, never
// discarded, never reinterpreted as "cheating" — same rule restated here).
// ---------------------------------------------------------------------------
export const RECORDING_VALIDITY = Object.freeze({ VALID: 'VALID', PARTIAL: 'PARTIAL', INVALID: 'INVALID' })

export function classifyRecordingValidity({ sizeBytes, endedEarlyReason } = {}) {
  const size = Number(sizeBytes) || 0
  if (size <= 0) return RECORDING_VALIDITY.INVALID
  return endedEarlyReason ? RECORDING_VALIDITY.PARTIAL : RECORDING_VALIDITY.VALID
}

// ---------------------------------------------------------------------------
// Upload validation (Step 3). Pure — takes plain values (not a Next.js
// Request/File), so it is fully unit-testable without formData()/Clerk/Mongo.
// Every failure is a typed error with a stable .code, matching Phase D's
// error-taxonomy discipline (never a raw exception surfaced to a caller).
// ---------------------------------------------------------------------------
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_RECORDING_UPLOAD_BYTES) || 300 * 1024 * 1024 // 300MB local ceiling — see final report's known limitations re: real reverse-proxy body-size caps
export const MAX_TRANSCRIBABLE_BYTES = 25 * 1024 * 1024 // OpenAI Whisper's documented hard per-file limit

function fail(code, message) { return Object.assign(new Error(message), { code }) }

// filenames are NEVER trusted for anything (Step 3: "never trust
// filename/path from client") — this only exists to produce a safe,
// human-meaningless label for logs; it is never used to build a storage
// path or a filesystem path.
export function sanitizeClientFilename(name) {
  const base = String(name || 'recording').split(/[\\/]/).pop() // strip any path components (path-traversal defense)
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'recording'
}

/**
 * Validate an incoming recording-upload request's METADATA (not the bytes —
 * byte-level checks are `validateUploadBytes`, run separately once the file
 * is actually read, per Step 3's "verify required tracks/size AFTER the
 * fact, never trust a client-declared size").
 */
export function validateUploadMetadata({ interviewSessionId, mode, compositionUsed, mimeType, durationMs, endedEarlyReason }) {
  if (!interviewSessionId || typeof interviewSessionId !== 'string') throw fail('missing-session-id', 'interviewSessionId is required.')
  if (!ALL_RECORDING_MODES.includes(mode)) throw fail('invalid-mode', `Unrecognized recording mode: ${mode}`)
  if (compositionUsed != null && !ALL_COMPOSITION_MODES.includes(compositionUsed)) throw fail('invalid-composition', `Unrecognized composition mode: ${compositionUsed}`)
  if (!isAcceptedMimeType(mimeType)) throw fail('unsupported-mime', `Unsupported recording MIME type: ${mimeType}`)
  if (durationMs != null && (!Number.isFinite(Number(durationMs)) || Number(durationMs) < 0)) throw fail('invalid-duration', 'durationMs must be a non-negative number.')
  if (endedEarlyReason != null && !['microphone_ended', 'video_source_ended', 'max_duration_reached'].includes(endedEarlyReason)) {
    throw fail('invalid-ended-early-reason', `Unrecognized endedEarlyReason: ${endedEarlyReason}`)
  }
  return true
}

/** Validate the ACTUAL bytes received — never trust a client-declared size. */
export function validateUploadBytes({ byteLength }) {
  const size = Number(byteLength) || 0
  if (size <= 0) throw fail('empty-upload', 'The uploaded recording is empty.')
  if (size > MAX_UPLOAD_BYTES) throw fail('upload-too-large', `Recording exceeds the ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB upload limit.`)
  return true
}

// ---------------------------------------------------------------------------
// Language support (Step 6). ISO-639-1 codes — these are also exactly the
// codes OpenAI's transcription API's `language` parameter documents
// accepting, so no translation table is needed between "our" codes and
// "the provider's" codes.
// ---------------------------------------------------------------------------
export const SUPPORTED_LANGUAGES = Object.freeze(['en', 'de', 'ja', 'fr', 'es', 'pt', 'it', 'hi'])
export const AUTO_LANGUAGE = 'auto'

export function isSupportedLanguageRequest(lang) {
  return lang === AUTO_LANGUAGE || SUPPORTED_LANGUAGES.includes(lang)
}

// ---------------------------------------------------------------------------
// Recording metadata record shape (Step 4) — deliberately mirrors
// video-session-model.js's describeFutureVideoInterviewSessionShape() field
// names (storage_reference / recording_metadata / retention_policy /
// transcript / deletion_status) rather than inventing new ones, per that
// file's own "a later phase can add real recording+storage by filling in
// this shape" comment.
// ---------------------------------------------------------------------------
export function buildRecordingRecord({
  interviewSessionId, mode, compositionUsed, mimeType, sizeBytes, durationMs,
  endedEarlyReason, checksum, objectKey, storageProvider,
}) {
  const validity = classifyRecordingValidity({ sizeBytes, endedEarlyReason })
  return {
    interview_session_id: interviewSessionId,
    // userId is intentionally NOT set here — the caller (recording.service.js)
    // always supplies it directly to the repo's create(), the same way every
    // other repo in this codebase takes userId as a first-class create()
    // argument rather than a spreadable body field (see base.mongo.repo.js).
    recording_metadata: {
      captured: true,
      mode,
      composition_used: compositionUsed || null,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      duration_ms: durationMs ?? null,
      checksum: checksum || null,
      ended_early_reason: endedEarlyReason || null,
      validity, // VALID | PARTIAL | INVALID — Step 8
    },
    storage_reference: {
      provider: storageProvider || null,
      bucket: null, // memory provider has no bucket concept; set by a future real adapter
      object_key: objectKey || null,
      encrypted: false, // the recording bytes themselves are not encrypted in this phase — see final report's known limitations
    },
    // -----------------------------------------------------------------
    // STEP 9 — RETENTION DESIGN RECORD (Phase E.2)
    // -----------------------------------------------------------------
    // The shape below (retain_days / auto_delete_at / policy_version) is
    // DESIGNED, not ACTIVATED — every field is null, and nothing in this
    // codebase reads retain_days or auto_delete_at to actually expire or
    // delete anything today. Step 9 explicitly asks for the options to be
    // documented, and the actual product policy to be left as an open
    // decision gate rather than invented here. The options considered:
    //
    //   1. Candidate-controlled deletion — the candidate (the recording's
    //      owner) can delete their own recording/transcript at any time
    //      via the existing deleteRecording() (already implemented,
    //      already ownership-checked). This is available TODAY,
    //      independent of any retention policy decision.
    //   2. Employer/review-window retention — keep a recording available
    //      for some fixed window after an interview (e.g. "while the
    //      hiring process for this role is open") so an employer/reviewer
    //      can revisit it, then auto-expire. Requires a real business
    //      decision about what "the hiring process is open" means and how
    //      it's tracked — not something this phase invents.
    //   3. Automatic expiration — a flat retention window from upload
    //      (e.g. "N days after recording"), independent of any hiring
    //      workflow state, implemented as a scheduled job that reads
    //      retain_days/auto_delete_at and calls the existing
    //      deleteRecording() path (so it reuses the same
    //      video+audio+metadata deterministic deletion Step 8 already
    //      implements — no new deletion code path would be needed).
    //
    // None of these has been chosen. retain_days is deliberately left
    // null rather than defaulted to some invented number (e.g. "90 days")
    // — Step 9 explicitly says not to invent a business retention period.
    // Turning this on in a future phase means: (a) product picks one of
    // the above (or a combination), (b) a scheduled job is added that
    // acts on retain_days/auto_delete_at through deleteRecording(), and
    // (c) this comment is updated to record that decision the same way
    // Step 5's encryption decision is recorded in r2-provider.js.
    // -----------------------------------------------------------------
    retention_policy: {
      retain_days: null, // not decided in this phase — see the retention design record above and the final report's cost analysis
      auto_delete_at: null,
      policy_version: null,
    },
    transcript: null, // filled in by transcription.service.js once available
    // ONE unified pipeline-stage field, using every value from
    // RECORDING_STATUS as one flat state machine (Step 4's own example list
    // reads as a single progression, not two parallel ones) — kept
    // deliberately distinct from recording_metadata.validity above, which
    // is a different axis (Phase D's VALID/PARTIAL/INVALID completeness
    // classification, carried forward per Step 8, and never overwritten by
    // pipeline-stage transitions).
    status: RECORDING_STATUS.UPLOAD_PENDING,
    error_code: null,
    deletion_status: 'not_deleted',
    // Phase E.1 — a DERIVED, OPTIONAL transcription input, distinct from
    // the original recording above in every respect: it has its own
    // storage_reference (own object_key — never reuses the video's), its
    // own mime_type/size_bytes/duration_ms/checksum, and its presence or
    // absence never changes recording_metadata, storage_reference, status,
    // or validity above. null until (if ever) uploadAudioArtifact() is
    // called (services/interview/recording.service.js). The original video
    // recording remains the authoritative interview artifact at all times;
    // this field exists purely so transcribeRecording() has something
    // small enough to feed the 25MB-limited provider (see
    // MAX_TRANSCRIBABLE_BYTES below) without ever replacing or deleting
    // the original.
    audio_artifact: null,
  }
}

// ---------------------------------------------------------------------------
// Phase E.1 — audio artifact validation + record shape (Step 5/7). Mirrors
// the discipline of validateUploadMetadata/validateUploadBytes above:
// metadata is checked first (cheap, no I/O), then the ACTUAL bytes received
// are checked separately, never trusting a client-declared size. Every
// failure is a typed error with a stable .code — 'AUDIO_TOO_LARGE' is
// spelled exactly as the directive's own Step 7 names it (the one
// deliberate departure from this file's usual kebab-case codes, so a caller
// can match on the literal string the directive specifies).
// ---------------------------------------------------------------------------

/** Metadata-only checks — no I/O, run before the bytes are even read. */
export function validateAudioArtifactMetadata({ mimeType, durationMs }) {
  if (!isAcceptedMimeType(mimeType)) throw fail('unsupported-audio-mime', `Unsupported audio artifact MIME type: ${mimeType}`)
  if (durationMs != null && (!Number.isFinite(Number(durationMs)) || Number(durationMs) < 0)) {
    throw fail('invalid-audio-duration', 'Audio artifact durationMs must be a non-negative number.')
  }
  return true
}

/**
 * Validate the ACTUAL audio bytes received. Never silently truncates or
 * chunks an oversized artifact (Step 7's explicit instruction) — an
 * over-limit audio artifact is rejected outright with AUDIO_TOO_LARGE, the
 * same way an oversized video upload is rejected outright by
 * validateUploadBytes above, never partially accepted.
 */
export function validateAudioArtifactBytes({ byteLength }) {
  const size = Number(byteLength) || 0
  if (size <= 0) throw fail('empty-audio-artifact', 'The extracted audio artifact is empty.')
  if (size > MAX_TRANSCRIBABLE_BYTES) {
    throw fail('AUDIO_TOO_LARGE', `Audio artifact (${Math.round(size / 1024 / 1024)}MB) exceeds the transcription provider's ${Math.round(MAX_TRANSCRIBABLE_BYTES / 1024 / 1024)}MB per-file limit.`)
  }
  return true
}

/**
 * Build the audio_artifact sub-record attached to an existing recording via
 * services/interview/recording.service.js#uploadAudioArtifact(). Deliberately
 * mirrors buildRecordingRecord()'s storage_reference shape (provider/bucket/
 * object_key/encrypted) so both artifacts are read the same way by
 * transcribeRecording(), but is otherwise a SEPARATE object — attaching one
 * never mutates recording_metadata or storage_reference above.
 */
export function buildAudioArtifactRecord({ mimeType, sizeBytes, durationMs, checksum, objectKey, storageProvider }) {
  return {
    mime_type: mimeType,
    size_bytes: sizeBytes,
    duration_ms: durationMs ?? null,
    checksum: checksum || null,
    storage_reference: {
      provider: storageProvider || null,
      bucket: null,
      object_key: objectKey || null,
      encrypted: false,
    },
    uploaded_at: new Date().toISOString(),
  }
}
