#!/usr/bin/env node
// Standalone smoke test for Phase 9's shared video-interview data-model
// module (services/interview/video-session-model.js). No Next.js bundler,
// Mongo, browser, or camera/mic hardware required -- every export here is
// pure and synchronous by design. Run with:
//   node scripts/smoke-test-video-session-model.mjs

import {
  INTERVIEW_MODES, ALL_INTERVIEW_MODES, isValidInterviewMode, normalizeInterviewMode,
  buildLivePresenceRecord, describeFutureVideoInterviewSessionShape, FORBIDDEN_EVALUATION_SIGNALS,
} from '../services/interview/video-session-model.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- 1. Mode enum ----
assert(INTERVIEW_MODES.TEXT === 'text' && INTERVIEW_MODES.AUDIO === 'audio' && INTERVIEW_MODES.VIDEO === 'video',
  'INTERVIEW_MODES exposes text/audio/video', JSON.stringify(INTERVIEW_MODES))
assert(ALL_INTERVIEW_MODES.length === 3, 'ALL_INTERVIEW_MODES has exactly 3 entries', JSON.stringify(ALL_INTERVIEW_MODES))
assert(isValidInterviewMode('video') === true, 'isValidInterviewMode accepts video')
assert(isValidInterviewMode('holographic') === false, 'isValidInterviewMode rejects unknown modes')
assert(normalizeInterviewMode('video') === 'video', 'normalizeInterviewMode passes through valid modes')
assert(normalizeInterviewMode(undefined) === 'audio', 'normalizeInterviewMode defaults missing/legacy sessions to audio (never throws)', normalizeInterviewMode(undefined))
assert(normalizeInterviewMode('bogus') === 'audio', 'normalizeInterviewMode defaults unknown values to audio rather than throwing')

// ---- 2. Live presence record — the only thing actually persisted today ----
const grantedBoth = buildLivePresenceRecord({ cameraGranted: true, microphoneGranted: true })
assert(grantedBoth.presence_mode === 'live_presence_only', 'Live presence record is explicitly scoped to presence-only, not recording')
assert(grantedBoth.consent.camera === true && grantedBoth.consent.microphone === true, 'Consent booleans reflect what was actually granted', JSON.stringify(grantedBoth.consent))
assert(typeof grantedBoth.consent.consented_at === 'string' && !Number.isNaN(Date.parse(grantedBoth.consent.consented_at)), 'consented_at is a valid ISO timestamp')
assert(grantedBoth.recording.captured === false && grantedBoth.recording.uploaded === false && grantedBoth.recording.storage_reference === null,
  'Recording sub-object explicitly asserts nothing was captured/uploaded/stored', JSON.stringify(grantedBoth.recording))

const deniedMic = buildLivePresenceRecord({ cameraGranted: true, microphoneGranted: false })
assert(deniedMic.consent.camera === true && deniedMic.consent.microphone === false, 'Partial grant (camera yes, mic no) is captured accurately')

const noArgs = buildLivePresenceRecord()
assert(noArgs.consent.camera === false && noArgs.consent.microphone === false, 'Calling with no args defaults to nothing granted (safe default), never throws')

// ---- 3. Future VideoInterviewSession shape — documented, never wired to storage ----
const future = describeFutureVideoInterviewSessionShape()
assert(future._status.includes('PLANNED'), 'Future shape self-documents as planned/unimplemented')
assert('consent' in future && 'recording_metadata' in future && 'storage_reference' in future && 'retention_policy' in future && 'transcript' in future && 'evaluation' in future && 'deletion_status' in future,
  'Future shape includes every field the spec asked to future-proof (consent/recording metadata/storage reference/retention policy/transcript/evaluation/deletion status)',
  JSON.stringify(Object.keys(future)))
assert(future.storage_reference.provider === null && future.storage_reference.bucket === null,
  'Future storage_reference is entirely unset — confirms zero storage provider is wired up', JSON.stringify(future.storage_reference))
assert(future.deletion_status === 'not_applicable_no_recording', 'Future deletion_status correctly reflects that nothing is being recorded yet in this phase')

// ---- 4. Forbidden evaluation signals — guard list for future callers ----
assert(Array.isArray(FORBIDDEN_EVALUATION_SIGNALS) && FORBIDDEN_EVALUATION_SIGNALS.includes('facial_analysis') && FORBIDDEN_EVALUATION_SIGNALS.includes('race') && FORBIDDEN_EVALUATION_SIGNALS.includes('accent_penalty'),
  'FORBIDDEN_EVALUATION_SIGNALS enumerates the protected-characteristic / appearance signals evaluation must never use', JSON.stringify(FORBIDDEN_EVALUATION_SIGNALS))

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
