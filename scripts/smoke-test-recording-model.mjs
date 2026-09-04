// Phase E — pure recording-model logic smoke test (CODE-LEVEL UNIT TESTS).
// Zero `@/` imports, zero I/O, zero Mongo/OpenAI — same discipline as
// scripts/smoke-test-recording-controller.mjs (Phase D) and
// services/interview/video-session-model.js.
// Run: node scripts/smoke-test-recording-model.mjs
import {
  RECORDING_STATUS, RECORDING_VALIDITY, classifyRecordingValidity,
  assertValidTransition, InvalidStateTransitionError,
  validateUploadMetadata, validateUploadBytes, sanitizeClientFilename,
  isAcceptedMimeType, isSupportedLanguageRequest, SUPPORTED_LANGUAGES, AUTO_LANGUAGE,
  buildRecordingRecord, RECORDING_MODES, MAX_UPLOAD_BYTES, MAX_TRANSCRIBABLE_BYTES,
  // Phase E.1
  validateAudioArtifactMetadata, validateAudioArtifactBytes, buildAudioArtifactRecord,
} from '../services/interview/recording-model.js'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}
function throws(fn) { try { fn(); return { threw: false } } catch (e) { return { threw: true, code: e.code, message: e.message } } }

// ---- classifyRecordingValidity (Step 8 — VALID/PARTIAL/INVALID) ----
record('VALID: non-zero size, no endedEarlyReason', classifyRecordingValidity({ sizeBytes: 1000 }) === RECORDING_VALIDITY.VALID)
record('PARTIAL: non-zero size, with endedEarlyReason', classifyRecordingValidity({ sizeBytes: 1000, endedEarlyReason: 'microphone_ended' }) === RECORDING_VALIDITY.PARTIAL)
record('INVALID: zero size', classifyRecordingValidity({ sizeBytes: 0, endedEarlyReason: null }) === RECORDING_VALIDITY.INVALID)
record('INVALID: zero size even with endedEarlyReason (empty always wins)', classifyRecordingValidity({ sizeBytes: 0, endedEarlyReason: 'video_source_ended' }) === RECORDING_VALIDITY.INVALID)
record('INVALID: missing sizeBytes entirely', classifyRecordingValidity({}) === RECORDING_VALIDITY.INVALID)

// ---- State machine (Step 4/7/8) ----
record('legal: UPLOAD_PENDING -> UPLOADING', (() => { try { assertValidTransition(RECORDING_STATUS.UPLOAD_PENDING, RECORDING_STATUS.UPLOADING); return true } catch { return false } })())
record('legal: UPLOADING -> UPLOADED', (() => { try { assertValidTransition(RECORDING_STATUS.UPLOADING, RECORDING_STATUS.UPLOADED); return true } catch { return false } })())
record('legal: UPLOADED -> TRANSCRIBING', (() => { try { assertValidTransition(RECORDING_STATUS.UPLOADED, RECORDING_STATUS.TRANSCRIBING); return true } catch { return false } })())
record('legal: TRANSCRIBING -> TRANSCRIBED', (() => { try { assertValidTransition(RECORDING_STATUS.TRANSCRIBING, RECORDING_STATUS.TRANSCRIBED); return true } catch { return false } })())
record('legal: TRANSCRIBING -> FAILED', (() => { try { assertValidTransition(RECORDING_STATUS.TRANSCRIBING, RECORDING_STATUS.FAILED); return true } catch { return false } })())
record('legal: FAILED -> TRANSCRIBING (retry)', (() => { try { assertValidTransition(RECORDING_STATUS.FAILED, RECORDING_STATUS.TRANSCRIBING); return true } catch { return false } })())
record('legal: TRANSCRIBED -> DELETED', (() => { try { assertValidTransition(RECORDING_STATUS.TRANSCRIBED, RECORDING_STATUS.DELETED); return true } catch { return false } })())

const illegalCases = [
  [RECORDING_STATUS.FAILED, RECORDING_STATUS.TRANSCRIBED, 'FAILED cannot jump straight to TRANSCRIBED (Step 8\'s central rule) without a real transcription attempt in between'],
  [RECORDING_STATUS.DELETED, RECORDING_STATUS.TRANSCRIBED, 'a deleted recording can never become available again'],
  [RECORDING_STATUS.DELETED, RECORDING_STATUS.UPLOADING, 'a deleted recording cannot be re-uploaded onto the same record'],
  [RECORDING_STATUS.UPLOAD_PENDING, RECORDING_STATUS.TRANSCRIBED, 'cannot skip straight from pending to transcribed'],
  [RECORDING_STATUS.TRANSCRIBED, RECORDING_STATUS.UPLOADING, 'cannot re-enter uploading once transcribed (must go through a fresh record)'],
]
for (const [from, to, why] of illegalCases) {
  const r = throws(() => assertValidTransition(from, to))
  record(`illegal: ${from} -> ${to} is rejected (${why})`, r.threw && r.code === 'invalid-state-transition', JSON.stringify(r))
}
record('InvalidStateTransitionError is exported and is a real Error subclass', new InvalidStateTransitionError('A', 'B') instanceof Error)

// ---- validateUploadMetadata (Step 3) ----
const validMeta = { interviewSessionId: 'sess_1', mode: RECORDING_MODES.CAMERA_MIC, compositionUsed: 'none', mimeType: 'video/webm;codecs=vp9,opus', durationMs: 120000, endedEarlyReason: null }
record('valid metadata passes', (() => { try { return validateUploadMetadata(validMeta) === true } catch { return false } })())
record('missing interviewSessionId -> missing-session-id', throws(() => validateUploadMetadata({ ...validMeta, interviewSessionId: '' })).code === 'missing-session-id')
record('bad mode -> invalid-mode', throws(() => validateUploadMetadata({ ...validMeta, mode: 'holographic_mic' })).code === 'invalid-mode')
record('bad compositionUsed -> invalid-composition', throws(() => validateUploadMetadata({ ...validMeta, compositionUsed: 'ray-traced' })).code === 'invalid-composition')
record('unsupported mime -> unsupported-mime (e.g. text/html)', throws(() => validateUploadMetadata({ ...validMeta, mimeType: 'text/html' })).code === 'unsupported-mime')
record('negative duration -> invalid-duration', throws(() => validateUploadMetadata({ ...validMeta, durationMs: -5 })).code === 'invalid-duration')
record('bad endedEarlyReason -> invalid-ended-early-reason', throws(() => validateUploadMetadata({ ...validMeta, endedEarlyReason: 'aliens' })).code === 'invalid-ended-early-reason')
for (const m of Object.values(RECORDING_MODES)) {
  record(`mode "${m}" is individually accepted`, (() => { try { return validateUploadMetadata({ ...validMeta, mode: m }) === true } catch { return false } })())
}

// ---- validateUploadBytes ----
record('empty upload (0 bytes) -> empty-upload', throws(() => validateUploadBytes({ byteLength: 0 })).code === 'empty-upload')
record('oversized upload -> upload-too-large', throws(() => validateUploadBytes({ byteLength: MAX_UPLOAD_BYTES + 1 })).code === 'upload-too-large')
record('a normal-sized upload passes', (() => { try { return validateUploadBytes({ byteLength: 5 * 1024 * 1024 }) === true } catch { return false } })())

// ---- sanitizeClientFilename — path traversal defense (Step 3/9 test I) ----
record('path traversal "../../etc/passwd" is neutralized to a bare filename', sanitizeClientFilename('../../etc/passwd') === 'passwd')
record('Windows-style path traversal "..\\\\..\\\\secrets.txt" is neutralized', sanitizeClientFilename('..\\..\\secrets.txt') === 'secrets.txt')
record('special characters are stripped, not passed through', !/[^a-zA-Z0-9._-]/.test(sanitizeClientFilename('weird "name" <script>.webm')))
record('empty/missing filename never produces an empty string', sanitizeClientFilename('') === 'recording' && sanitizeClientFilename(undefined) === 'recording')
record('an overlong filename is truncated, never used unbounded', sanitizeClientFilename('a'.repeat(500) + '.webm').length <= 120)

// ---- MIME acceptance ----
record('video/webm accepted', isAcceptedMimeType('video/webm;codecs=vp9,opus'))
record('video/mp4 accepted', isAcceptedMimeType('video/mp4'))
record('image/png rejected', !isAcceptedMimeType('image/png'))
record('application/x-msdownload rejected', !isAcceptedMimeType('application/x-msdownload'))
record('empty/undefined mime rejected, never throws', (() => { try { return isAcceptedMimeType(undefined) === false } catch { return false } })())

// ---- Language support (Step 6/9 test R) ----
for (const lang of SUPPORTED_LANGUAGES) record(`language "${lang}" is supported`, isSupportedLanguageRequest(lang))
record('all 8 required languages are present: en/de/ja/fr/es/pt/it/hi', ['en', 'de', 'ja', 'fr', 'es', 'pt', 'it', 'hi'].every((l) => SUPPORTED_LANGUAGES.includes(l)))
record('"auto" is accepted as a language request', isSupportedLanguageRequest(AUTO_LANGUAGE))
record('an unsupported language code is rejected', !isSupportedLanguageRequest('klingon'))

// ---- buildRecordingRecord shape ----
{
  const rec = buildRecordingRecord({ interviewSessionId: 's1', mode: RECORDING_MODES.SCREEN_MIC, compositionUsed: 'bundle', mimeType: 'video/webm', sizeBytes: 5000, durationMs: 9000, endedEarlyReason: null })
  record('buildRecordingRecord starts at UPLOAD_PENDING', rec.status === RECORDING_STATUS.UPLOAD_PENDING)
  record('buildRecordingRecord computes validity eagerly (VALID here)', rec.recording_metadata.validity === RECORDING_VALIDITY.VALID)
  record('buildRecordingRecord never sets storage_reference.object_key before upload', rec.storage_reference.object_key === null)
  record('buildRecordingRecord never marks encrypted:true for bytes that were never encrypted', rec.storage_reference.encrypted === false)
  record('buildRecordingRecord starts with a null transcript', rec.transcript === null)
  record('buildRecordingRecord mirrors video-session-model.js field names (storage_reference/recording_metadata/retention_policy/transcript/deletion_status)',
    'storage_reference' in rec && 'recording_metadata' in rec && 'retention_policy' in rec && 'transcript' in rec && 'deletion_status' in rec)
}
record('MAX_TRANSCRIBABLE_BYTES matches OpenAI\'s documented 25MB Whisper limit', MAX_TRANSCRIBABLE_BYTES === 25 * 1024 * 1024)

// =============================================================================
// PHASE E.1 — pure audio-artifact validation + record-shape functions.
// =============================================================================
record('validateAudioArtifactMetadata accepts a real audio MIME + non-negative duration', (() => { try { validateAudioArtifactMetadata({ mimeType: 'audio/webm;codecs=opus', durationMs: 1000 }); return true } catch { return false } })())
record('validateAudioArtifactMetadata accepts a null duration (unknown yet)', (() => { try { validateAudioArtifactMetadata({ mimeType: 'audio/webm', durationMs: null }); return true } catch { return false } })())
{
  const r = throws(() => validateAudioArtifactMetadata({ mimeType: 'application/x-msdownload', durationMs: 1000 }))
  record('validateAudioArtifactMetadata rejects an unsupported MIME type', r.threw && r.code === 'unsupported-audio-mime', JSON.stringify(r))
}
{
  const r = throws(() => validateAudioArtifactMetadata({ mimeType: 'audio/webm', durationMs: -5 }))
  record('validateAudioArtifactMetadata rejects a negative duration', r.threw && r.code === 'invalid-audio-duration', JSON.stringify(r))
}
record('validateAudioArtifactBytes accepts a real non-empty, in-limit size', (() => { try { validateAudioArtifactBytes({ byteLength: 1000 }); return true } catch { return false } })())
{
  const r = throws(() => validateAudioArtifactBytes({ byteLength: 0 }))
  record('validateAudioArtifactBytes rejects an empty (0-byte) artifact', r.threw && r.code === 'empty-audio-artifact', JSON.stringify(r))
}
{
  const r = throws(() => validateAudioArtifactBytes({ byteLength: MAX_TRANSCRIBABLE_BYTES + 1 }))
  record('validateAudioArtifactBytes rejects an oversized artifact with the literal AUDIO_TOO_LARGE code (never silently truncated)', r.threw && r.code === 'AUDIO_TOO_LARGE', JSON.stringify(r))
}
record('validateAudioArtifactBytes accepts exactly the limit (boundary is inclusive)', (() => { try { validateAudioArtifactBytes({ byteLength: MAX_TRANSCRIBABLE_BYTES }); return true } catch { return false } })())
{
  const art = buildAudioArtifactRecord({ mimeType: 'audio/webm;codecs=opus', sizeBytes: 4200, durationMs: 12000, checksum: 'abc123', objectKey: 'recordings/u1/s1/audio.bin', storageProvider: 'memory' })
  record('buildAudioArtifactRecord preserves mime/size/duration/checksum', art.mime_type === 'audio/webm;codecs=opus' && art.size_bytes === 4200 && art.duration_ms === 12000 && art.checksum === 'abc123')
  record('buildAudioArtifactRecord\'s storage_reference mirrors the video record\'s own shape (provider/bucket/object_key/encrypted)', art.storage_reference.provider === 'memory' && art.storage_reference.bucket === null && art.storage_reference.object_key === 'recordings/u1/s1/audio.bin' && art.storage_reference.encrypted === false)
  record('buildAudioArtifactRecord stamps a real uploaded_at timestamp', typeof art.uploaded_at === 'string' && !Number.isNaN(Date.parse(art.uploaded_at)))
}
record('buildRecordingRecord\'s own audio_artifact field starts null (never replaces the original recording)', buildRecordingRecord({ interviewSessionId: 's1', mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', sizeBytes: 1000 }).audio_artifact === null)
record('isAcceptedMimeType also accepts audio/ogg (Phase E.1\'s fallback audio candidate)', isAcceptedMimeType('audio/ogg;codecs=opus'))

const failed = results.filter((r) => !r.pass)
console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed ===`)
if (failed.length) { console.log('FAILURES:'); for (const f of failed) console.log(`  - ${f.name}: ${f.detail || ''}`); process.exitCode = 1 }
else process.exitCode = 0
