#!/usr/bin/env node
// Phase E — SERVICE-LEVEL VERIFIED tests for services/interview/
// recording.service.js (Steps 3/4/7/8/9's A-Q coverage, as far as this
// sandbox allows).
//
// WHAT THIS PROVES: the REAL, unmodified recording.service.js,
// recording-model.js, transcription.service.js, and packages/storage's REAL
// MemoryStorageProvider — running exactly as they would inside the Next.js
// route handler — with only three things swapped for fakes: the two Mongo
// repos (interview_sessions, interview_recordings) and the underlying AI
// provider inside TranscriptionService. This is not a reimplementation of
// the service's logic under test — it is the actual service code, given
// fake data sources instead of live ones.
//
// WHAT THIS DOES NOT PROVE: it does not exercise the real Mongo
// persistence layer (no MONGO_URL in this sandbox — the same documented,
// pre-existing limitation as tests/security/tenant-isolation.mjs), the
// real Next.js HTTP route handler (no Clerk session can be created here —
// entering credentials or creating accounts is prohibited regardless), or
// a real OpenAI transcription call (no OPENAI_API_KEY in this sandbox).
// Those three gaps are declared BLOCKED in the final report, not silently
// assumed to work.
//
// The fake repos below implement EXACTLY the same contract
// repositories/mongo/base.mongo.repo.js gives every real repo (userId-
// scoped create/findById/findByUser/update/delete, immutable-field
// stripping on write) — so recording.service.js's ownership-check code
// path is the real code path, just pointed at an in-memory Map instead of
// a real MongoDB collection.
//
// Run: node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-recording-service.mjs
import { RecordingService, toPublicRecordingView } from '../services/interview/recording.service.js'
import { TranscriptionService } from '../services/interview/transcription.service.js'
import { createFreshMemoryStorageProviderForTests, MAX_SIGNED_URL_TTL_SECONDS } from '../packages/storage/index.js'
import { RECORDING_STATUS, RECORDING_VALIDITY, RECORDING_MODES, InvalidStateTransitionError, MAX_TRANSCRIBABLE_BYTES } from '../services/interview/recording-model.js'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}
async function rejects(promise, matchCode) {
  try { await promise; return { threw: false } }
  catch (e) { return { threw: true, code: e.code, matches: matchCode ? e.code === matchCode : true, message: e.message } }
}

// ---- Fake repo — same contract as BaseMongoRepository, in-memory ----
class FakeUserScopedRepo {
  constructor() { this._docs = new Map(); this._seq = 0 }
  async create({ userId, ...data }) {
    if (!userId) throw new Error('userId is required')
    const now = new Date().toISOString()
    const id = `fake_${++this._seq}`
    const clean = { ...data }; delete clean.id; delete clean.userId; delete clean._id; delete clean.createdAt; delete clean.updatedAt
    const doc = { ...clean, id, userId, createdAt: now, updatedAt: now }
    this._docs.set(id, doc)
    return { ...doc }
  }
  async findById(id, userId) {
    const doc = this._docs.get(id)
    if (!doc || doc.userId !== userId) return null
    return { ...doc }
  }
  async findByUser(userId, { limit = 50, filter = {} } = {}) {
    return [...this._docs.values()]
      .filter((d) => d.userId === userId && Object.entries(filter).every(([k, v]) => d[k] === v))
      .slice(0, limit).map((d) => ({ ...d }))
  }
  async findBySession(interviewSessionId, userId, opts = {}) { return this.findByUser(userId, { ...opts, filter: { interview_session_id: interviewSessionId } }) }
  async update(id, userId, patch) {
    const doc = this._docs.get(id)
    if (!doc || doc.userId !== userId) return null
    const safe = { ...patch }; delete safe.id; delete safe.userId; delete safe._id; delete safe.createdAt
    const updated = { ...doc, ...safe, updatedAt: new Date().toISOString() }
    this._docs.set(id, updated)
    return { ...updated }
  }
  async delete(id, userId) {
    const doc = this._docs.get(id)
    if (!doc || doc.userId !== userId) return false
    this._docs.delete(id); return true
  }
}

// ---- Fake AI provider, injected under a REAL TranscriptionService so
// transcription.service.js's own language/size validation genuinely runs. ----
function makeFakeProvider({ result, error } = {}) {
  return {
    name: 'fake-openai',
    supportsTranscription() { return true },
    async transcribe({ bytes, filename, mimeType, language, userId }) {
      if (error) throw error
      return { text: result?.text ?? 'This is a fake transcript for testing.', language: result?.language ?? (language === 'auto' ? 'en' : language), durationSec: result?.durationSec ?? 3.2, segments: result?.segments ?? null, model: 'fake-whisper', requestedAt: new Date().toISOString() }
    },
  }
}

const USER_A = 'svc_test_user_A'
const USER_B = 'svc_test_user_B'

async function main() {
  const interviewRepo = new FakeUserScopedRepo()
  const recordingRepo = new FakeUserScopedRepo()
  const sessionA = await interviewRepo.create({ userId: USER_A, target_role: 'Backend Engineer' })
  const sessionB = await interviewRepo.create({ userId: USER_B, target_role: 'PM' })

  function freshService({ transcription } = {}) {
    const storage = createFreshMemoryStorageProviderForTests()
    const svc = new RecordingService({ recordingRepo, interviewRepo, storageProvider: storage, transcription })
    return { svc, storage }
  }
  const bytes = Buffer.from('fake-webm-bytes-'.repeat(200)) // ~3.2KB, non-zero, cheap

  // A — unauthenticated upload -> rejected
  {
    const { svc } = freshService()
    const r = await rejects(svc.uploadRecording({ userId: null, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes }), 'unauthorized')
    record('A. unauthenticated upload (no userId) is rejected', r.threw && r.matches, JSON.stringify(r))
  }

  // B — authenticated upload -> accepted
  let uploadedA
  {
    const { svc, storage } = freshService()
    uploadedA = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, compositionUsed: 'none', mimeType: 'video/webm;codecs=vp9,opus', durationMs: 4000, bytes, clientFilename: 'my-interview.webm' })
    record('B. authenticated upload is accepted and reaches UPLOADED', uploadedA.status === RECORDING_STATUS.UPLOADED, uploadedA.status)
    record('B. the created record belongs to the authenticated user, not any client-supplied identity', uploadedA.userId === USER_A)
    record('J. successful fake-storage upload is actually recorded in storage (objectExists)', await storage.objectExists(uploadedA.storage_reference.object_key))
  }

  // C — client userId override -> rejected/ignored. recording.service.js's
  // uploadRecording() signature only ever reads its OWN `userId` argument
  // (always supplied by the route handler from Clerk's auth(), never from
  // request body fields) — there is no code path anywhere in this service
  // that reads a body-supplied userId at all. Demonstrate this directly:
  // even a call that ALSO carries an unrelated identity-shaped field is
  // fully ignored, and the trusted argument always wins.
  {
    const { svc } = freshService()
    const rec2 = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes, extraneousClientClaimedUserId: 'attacker_id' })
    record('C. an extraneous client-shaped identity field never influences the stored owner', rec2.userId === USER_A && rec2.userId !== 'attacker_id')
  }

  // D — wrong interviewSessionId -> rejected
  {
    const { svc } = freshService()
    const r = await rejects(svc.uploadRecording({ userId: USER_A, interviewSessionId: 'does-not-exist', mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes }), 'session-not-found')
    record('D. a nonexistent interviewSessionId is rejected', r.threw && r.matches, JSON.stringify(r))
  }

  // E — another user's interviewSessionId -> rejected (same error as D — no leak)
  {
    const { svc } = freshService()
    const r = await rejects(svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionB.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes }), 'session-not-found')
    record('E. user A cannot upload against user B\'s interview session', r.threw && r.matches, JSON.stringify(r))
    record('E. cross-tenant rejection uses the SAME error code as "session does not exist" (no existence leak)', r.code === 'session-not-found')
  }

  // F — empty recording -> rejected
  {
    const { svc } = freshService()
    const r = await rejects(svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes: Buffer.alloc(0) }), 'empty-upload')
    record('F. an empty (0-byte) recording is rejected', r.threw && r.matches, JSON.stringify(r))
  }

  // G — oversized recording -> rejected (fake .length, never actually allocated/stored — see file header)
  {
    const { svc } = freshService()
    const oversized = { length: 300 * 1024 * 1024 + 1 }
    const r = await rejects(svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes: oversized }), 'upload-too-large')
    record('G. an oversized recording is rejected before ever touching storage', r.threw && r.matches, JSON.stringify(r))
  }

  // H — unsupported MIME -> rejected
  {
    const { svc } = freshService()
    const r = await rejects(svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'application/x-msdownload', bytes }), 'unsupported-mime')
    record('H. an unsupported MIME type is rejected', r.threw && r.matches, JSON.stringify(r))
  }

  // I — path traversal filename -> safely handled (never affects storage key or crashes)
  {
    const { svc, storage } = freshService()
    const rec3 = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes, clientFilename: '../../../etc/passwd' })
    record('I. a path-traversal filename does not crash the upload and does not leak into the storage key', rec3.status === RECORDING_STATUS.UPLOADED && !rec3.storage_reference.object_key.includes('etc/passwd'))
  }

  // K — storage failure -> correct FAILED state
  {
    const { svc } = freshService()
    const brokenStorage = { providerName: 'broken', generateObjectKey: () => 'x', putObject: async () => { throw Object.assign(new Error('disk full'), { code: 'disk-full' }) } }
    const svcBroken = new RecordingService({ recordingRepo, interviewRepo, storageProvider: brokenStorage })
    const r = await rejects(svcBroken.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes }))
    record('K. a storage-layer failure surfaces as an explicit error, not a silent success', r.threw, JSON.stringify(r))
    // Recover the record the service created before the storage call failed, and confirm it was marked FAILED (find by scanning, since we don't have its id from the thrown error).
    const allA = await recordingRepo.findByUser(USER_A, { limit: 100 })
    const failedOne = allA.find((d) => d.error_code === 'disk-full')
    record('K. the record moves to FAILED with the real error code attached, never left stuck mid-upload', !!failedOne && failedOne.status === RECORDING_STATUS.FAILED, JSON.stringify(failedOne))
  }

  // L — successful transcription fixture -> TRANSCRIBED
  let transcribedRec
  {
    const provider = makeFakeProvider({ result: { text: 'Hello, this is my answer to the question.', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc, storage } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    transcribedRec = await svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' })
    record('L. a successful transcription fixture reaches TRANSCRIBED', transcribedRec.status === RECORDING_STATUS.TRANSCRIBED, transcribedRec.status)
    const pub = toPublicRecordingView(transcribedRec)
    record('L. the public view exposes decrypted transcript text, never a raw internal storage object_key', pub.transcript?.text === 'Hello, this is my answer to the question.' && pub.storage_reference.object_key === undefined)
  }

  // M — transcription failure -> FAILED
  {
    const provider = makeFakeProvider({ error: Object.assign(new Error('provider exploded'), { code: 'transcription-failed' }) })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' }))
    const after = await svc.getRecording({ userId: USER_A, recordingId: up.id })
    record('M. a transcription-provider failure surfaces as an explicit error', r.threw, JSON.stringify(r))
    record('M. the record moves to FAILED, never left stuck in TRANSCRIBING', after.status === RECORDING_STATUS.FAILED, after.status)
  }

  // N — empty transcription -> not TRANSCRIBED
  {
    const provider = makeFakeProvider({ result: { text: '   ', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' }), 'empty-transcript')
    const after = await svc.getRecording({ userId: USER_A, recordingId: up.id })
    record('N. an empty (whitespace-only) transcript is rejected, never marked TRANSCRIBED', r.threw && r.matches && after.status === RECORDING_STATUS.FAILED, JSON.stringify({ r, status: after.status }))
  }

  // O — partial recording -> PARTIAL semantics preserved through transcription
  {
    const provider = makeFakeProvider({ result: { text: 'Partial answer before the mic dropped.', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes, endedEarlyReason: 'microphone_ended' })
    record('O. a partial (ended-early) recording is still accepted and marked PARTIAL validity', up.recording_metadata.validity === RECORDING_VALIDITY.PARTIAL)
    const done = await svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' })
    record('O. a PARTIAL recording CAN still be successfully transcribed (never auto-discarded)', done.status === RECORDING_STATUS.TRANSCRIBED)
    record('O. its validity classification is preserved (not overwritten) after transcription succeeds', done.recording_metadata.validity === RECORDING_VALIDITY.PARTIAL)
  }

  // P — deletion -> object and metadata state handled correctly. Runs its
  // own upload+transcribe (rather than reusing transcribedRec from L) so
  // this block holds the exact same storage instance the recording's bytes
  // actually live in.
  {
    const provider = makeFakeProvider({ result: { text: 'To delete.', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc, storage } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const key = up.storage_reference.object_key
    await svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' })
    const del = await svc.deleteRecording({ userId: USER_A, recordingId: up.id })
    record('P. deletion moves status to DELETED', del.status === RECORDING_STATUS.DELETED)
    record('P. deletion clears the transcript', del.transcript === null)
    record('P. deletion clears the object key (no dangling reference)', del.storage_reference.object_key === null)
    record('P. the underlying storage object is actually gone, not just unlinked in metadata', !(await storage.objectExists(key)))
    const r = await rejects(svc.deleteRecording({ userId: USER_A, recordingId: up.id }))
    record('P. deleting an already-deleted recording is rejected, not silently repeated', r.threw && r.code === 'invalid-state-transition', JSON.stringify(r))
  }

  // Q — duplicate/retry behavior -> no corrupt duplicate state
  {
    const provider = makeFakeProvider({ result: { text: 'First successful pass.', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const first = await svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' })
    record('Q. first transcription attempt succeeds', first.status === RECORDING_STATUS.TRANSCRIBED)
    const retry = await rejects(svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' }))
    record('Q. calling transcribe again on an already-TRANSCRIBED recording is rejected, not silently duplicated', retry.threw && retry.code === 'invalid-state-transition', JSON.stringify(retry))

    // Retry AFTER a genuine failure must be allowed and must not corrupt state.
    const provider2 = makeFakeProvider({ error: Object.assign(new Error('boom'), { code: 'transcription-failed' }) })
    const transcription2 = new TranscriptionService({ providerFactory: () => provider2 })
    const { svc: svc2 } = freshService({ transcription: transcription2 })
    const up2 = await svc2.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    await rejects(svc2.transcribeRecording({ userId: USER_A, recordingId: up2.id, language: 'en' }))
    // "Retry" here is service-level: a fresh RecordingService pointed at the
    // SAME repo/storage but a working transcription provider, exactly what
    // the real transcribe-retry API route would do on a second call.
    const workingProvider = makeFakeProvider({ result: { text: 'Retry succeeded.', language: 'en' } })
    const workingTranscription = new TranscriptionService({ providerFactory: () => workingProvider })
    const svcRetry = new RecordingService({ recordingRepo, interviewRepo, storageProvider: svc2._storage, transcription: workingTranscription })
    const retried = await svcRetry.transcribeRecording({ userId: USER_A, recordingId: up2.id, language: 'en' })
    record('Q. retrying after a genuine FAILED transcription is allowed and succeeds cleanly', retried.status === RECORDING_STATUS.TRANSCRIBED)
    const pub = toPublicRecordingView(retried)
    record('Q. the retried transcript reflects the retry, not a stale duplicate of the failed attempt', pub.transcript?.text === 'Retry succeeded.')
  }

  // R — language coverage (all 8 required + auto)
  {
    for (const lang of ['en', 'de', 'ja', 'fr', 'es', 'pt', 'it', 'hi', 'auto']) {
      const provider = makeFakeProvider({ result: { text: `Transcript in ${lang}`, language: lang === 'auto' ? 'fr' : lang } })
      const transcription = new TranscriptionService({ providerFactory: () => provider })
      const { svc } = freshService({ transcription })
      const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
      const done = await svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: lang })
      const pub = toPublicRecordingView(done)
      record(`R. language "${lang}" round-trips through transcribeRecording to TRANSCRIBED`, done.status === RECORDING_STATUS.TRANSCRIBED, done.status)
      if (lang === 'auto') {
        record('R. "auto" records a detectedLanguage distinct from the request, never silently translated', pub.transcript?.detectedLanguage === 'fr' && pub.transcript?.requestedLanguage === 'auto')
      } else {
        record(`R. explicit language "${lang}" is recorded as the requestedLanguage with no detectedLanguage guess`, pub.transcript?.requestedLanguage === lang && pub.transcript?.detectedLanguage === null)
      }
    }
    // Unsupported language is rejected before any network/provider call.
    const provider = makeFakeProvider({})
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'klingon' }), 'unsupported-language')
    record('R. an unsupported language code is rejected before calling the provider', r.threw && r.matches, JSON.stringify(r))
  }

  // Cross-tenant read/delete on recordings themselves (extends D/E to the recording resource, not just the session)
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.getRecording({ userId: USER_B, recordingId: up.id }), 'recording-not-found')
    record('Cross-tenant: user B reading user A\'s recording id is rejected, not leaked', r.threw && r.matches, JSON.stringify(r))
    const rDel = await rejects(svc.deleteRecording({ userId: USER_B, recordingId: up.id }), 'recording-not-found')
    record('Cross-tenant: user B deleting user A\'s recording id is rejected', rDel.threw && rDel.matches, JSON.stringify(rDel))
  }

  // =========================================================================
  // PHASE E.1 — Step 10's own A-Q coverage, for services/interview/
  // recording.service.js#uploadAudioArtifact() and the audio-preferring
  // transcribeRecording(). Uses the SAME real, unmodified service code and
  // fake repos/storage/provider infrastructure as everything above — only
  // the letters are Phase E.1's own list (distinct from Phase E's A-R
  // above, which covers video upload/transcription, not audio extraction).
  // A/K/L/M/C (real browser MediaRecorder behavior across recording modes)
  // are proven separately and for real in tests/e2e/audio-extraction.spec.js
  // — Playwright/Chromium is not available in this plain-Node script.
  // =========================================================================
  const audioBytes = Buffer.from('fake-opus-audio-bytes-'.repeat(40)) // ~920 bytes, non-zero, cheap — a real small audio artifact, unlike the larger `bytes` fixture used for video above

  // E.1-B — empty audio artifact -> rejected
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: Buffer.alloc(0) }), 'empty-audio-artifact')
    record('E.1-B. an empty (0-byte) audio artifact is rejected', r.threw && r.matches, JSON.stringify(r))
  }

  // E.1-D — unsupported audio output MIME -> rejected
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'application/x-msdownload', durationMs: 1000, bytes: audioBytes }), 'unsupported-audio-mime')
    record('E.1-D. an unsupported audio artifact MIME type is rejected', r.threw && r.matches, JSON.stringify(r))
  }

  // E.1-E — oversized audio artifact -> rejected outright, never silently
  // truncated or chunked (Step 7's explicit instruction) — AUDIO_TOO_LARGE,
  // spelled exactly as the directive names it.
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const oversizedAudio = { length: MAX_TRANSCRIBABLE_BYTES + 1 }
    const r = await rejects(svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: oversizedAudio }), 'AUDIO_TOO_LARGE')
    record('E.1-E. an oversized audio artifact is rejected with the explicit AUDIO_TOO_LARGE code, never silently truncated', r.threw && r.matches, JSON.stringify(r))
  }

  // E.1-F — duration is preserved end-to-end through upload -> public view.
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const withAudio = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm;codecs=opus', durationMs: 63000, bytes: audioBytes })
    const pub = toPublicRecordingView(withAudio)
    record('E.1-F. the audio artifact\'s duration is preserved through upload and the public view', pub.audio_artifact?.duration_ms === 63000, JSON.stringify(pub.audio_artifact))
  }

  // E.1-G — the ORIGINAL video recording is completely untouched by
  // attaching an audio artifact: same storage_reference, same checksum,
  // same bytes still fetchable.
  {
    const { svc, storage } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const videoObjectKeyBefore = up.storage_reference.object_key
    const videoChecksumBefore = up.recording_metadata.checksum
    const withAudio = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    record('E.1-G. the original recording\'s own object_key is unchanged after attaching an audio artifact', withAudio.storage_reference.object_key === videoObjectKeyBefore)
    record('E.1-G. the original recording\'s own checksum is unchanged after attaching an audio artifact', withAudio.recording_metadata.checksum === videoChecksumBefore)
    const stillStoredVideo = await storage.getObject(videoObjectKeyBefore)
    record('E.1-G. the original video bytes are still fetchable, byte-for-byte, from storage', stillStoredVideo.bytes.equals(bytes))
  }

  // E.1-H — audio artifact checksum is verified at transcription time;
  // a tampered/corrupted stored object must be caught, never silently used.
  {
    const provider = makeFakeProvider({ result: { text: 'audio transcript', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc, storage } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const withAudio = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    record('E.1-H. uploadAudioArtifact records a real checksum for the audio bytes', typeof withAudio.audio_artifact.checksum === 'string' && withAudio.audio_artifact.checksum.length === 64)
    // Corrupt the stored object's checksum surface by overwriting it under
    // the same key with different bytes, then confirm transcribeRecording
    // refuses to proceed on the mismatch rather than transcribing whatever
    // now happens to be at that key.
    await storage.putObject(withAudio.audio_artifact.storage_reference.object_key, Buffer.from('tampered-bytes'), { contentType: 'audio/webm' })
    const r = await rejects(svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' }), 'checksum-mismatch')
    record('E.1-H. a tampered audio artifact fails the checksum check and is never transcribed', r.threw && r.matches, JSON.stringify(r))
  }

  // E.1-I — cleanup: deleting a recording that has an attached audio
  // artifact must also remove the audio artifact's own stored object, never
  // leaving it orphaned in storage.
  {
    const { svc, storage } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const withAudio = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    const audioObjectKey = withAudio.audio_artifact.storage_reference.object_key
    record('E.1-I. the audio artifact object exists in storage before deletion', await storage.objectExists(audioObjectKey))
    const deleted = await svc.deleteRecording({ userId: USER_A, recordingId: up.id })
    record('E.1-I. deleting the recording also clears the audio_artifact field', deleted.audio_artifact === null, JSON.stringify(deleted.audio_artifact))
    record('E.1-I. deleting the recording also removes the audio artifact\'s stored object (no orphan left behind)', !(await storage.objectExists(audioObjectKey)))
  }

  // E.1-J — repeated extraction: uploading a second audio artifact for the
  // same recording must not orphan the first one's stored object.
  {
    const { svc, storage } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const first = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    const firstObjectKey = first.audio_artifact.storage_reference.object_key
    const second = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 2000, bytes: Buffer.concat([audioBytes, audioBytes]) })
    record('E.1-J. a second extraction attaches a NEW object key, not the same one', second.audio_artifact.storage_reference.object_key !== firstObjectKey)
    record('E.1-J. the first extraction\'s stored object is cleaned up, not left orphaned', !(await storage.objectExists(firstObjectKey)))
    record('E.1-J. the second (latest) extraction\'s object is what is actually stored', await storage.objectExists(second.audio_artifact.storage_reference.object_key))
  }

  // E.1-N — language metadata is preserved identically whether transcribing
  // from the audio artifact or the video fallback (transcription.service.js
  // treats the bytes generically either way).
  {
    const provider = makeFakeProvider({ result: { text: 'multilingual audio transcript', language: 'de' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    const done = await svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'de' })
    const pub = toPublicRecordingView(done)
    record('E.1-N. all required transcription-input language metadata survives when transcribing from the audio artifact', pub.transcript?.requestedLanguage === 'de' && pub.transcript?.detectedLanguage === null && done.status === RECORDING_STATUS.TRANSCRIBED)
  }

  // E.1-O — security ownership: user B cannot attach an audio artifact to
  // user A's recording (same non-leaking error as every other cross-tenant
  // check in this file).
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.uploadAudioArtifact({ userId: USER_B, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes }), 'recording-not-found')
    record('E.1-O. user B cannot attach an audio artifact to user A\'s recording', r.threw && r.matches, JSON.stringify(r))
  }

  // E.1-P — client userId override: an extraneous client-shaped identity
  // field passed alongside a legitimate call is fully ignored (mirrors C
  // above, for uploadAudioArtifact specifically).
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const withAudio = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes, extraneousClientClaimedUserId: 'attacker_id' })
    record('E.1-P. an extraneous client-shaped identity field never influences audio-artifact ownership', withAudio.userId === USER_A)
  }

  // E.1-Q — transcription input contract: transcribeRecording ACTUALLY uses
  // the audio artifact's bytes, not the video's, when one is attached. Proven
  // decisively: the video bytes are deliberately made too large to
  // transcribe, while the audio artifact is small — if the service used the
  // video bytes it would throw 'transcription-too-large'; using the audio
  // artifact succeeds.
  {
    const provider = makeFakeProvider({ result: { text: 'used the audio artifact', language: 'en' } })
    const transcription = new TranscriptionService({ providerFactory: () => provider })
    const { svc } = freshService({ transcription })
    const oversizedVideoBytes = { length: MAX_TRANSCRIBABLE_BYTES + 1 }
    // uploadRecording's own 300MB ceiling is well above the 25MB
    // transcription ceiling, so this oversized-for-transcription (but
    // upload-legal) fake video is accepted at upload time, exactly the
    // real-world "20-minute recording, ~90MB+" scenario this whole phase
    // exists to solve.
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes: oversizedVideoBytes })
    const withoutAudio = await rejects(svc.transcribeRecording({ userId: USER_A, recordingId: up.id, language: 'en' }), 'transcription-too-large')
    record('E.1-Q. without an audio artifact, transcribeRecording still correctly falls back to (and rejects) the oversized video', withoutAudio.threw && withoutAudio.matches, JSON.stringify(withoutAudio))

    const up2 = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes: oversizedVideoBytes })
    await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up2.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    const withAudioResult = await svc.transcribeRecording({ userId: USER_A, recordingId: up2.id, language: 'en' })
    record('E.1-Q. WITH an audio artifact attached, transcribeRecording uses it instead of the (oversized, otherwise-rejected) video — the core Step 5 contract change', withAudioResult.status === RECORDING_STATUS.TRANSCRIBED, withAudioResult.status)
    const pub2 = toPublicRecordingView(withAudioResult)
    record('E.1-Q. the resulting transcript text is the one produced from the audio artifact', pub2.transcript?.text === 'used the audio artifact')
  }

  // ---------------------------------------------------------------------
  // PHASE E.2 — durable private object storage: retrieval (Step 7),
  // upload/deletion honesty against R2-shaped failures (Step 6/8/14).
  // These use a hand-built fake storage that mimics r2-provider.js's own
  // error-code shape (code: 'storage-put-failed'/'storage-delete-failed',
  // real signed-URL return shape) rather than importing r2-provider.js
  // itself — this file has no R2 credentials and must never depend on the
  // network (Step 10), so the fake proves the SAME service-level contract
  // r2-provider.js implements, without ever making a real request.
  // ---------------------------------------------------------------------

  // A fake storage that behaves like memory storage for put/get/delete/
  // exists, but — unlike MemoryStorageProvider — actually returns a real
  // (fake-but-well-formed) signed URL, the same shape r2-provider.js's
  // getSignedReadUrl() returns. Lets getRecordingAccess()'s full
  // ownership -> resolve -> sign path be exercised end-to-end.
  function makeSigningStorage() {
    const base = createFreshMemoryStorageProviderForTests()
    let lastRequestedTtl = null
    return {
      providerName: 'fake-signing',
      generateObjectKey: (...a) => base.generateObjectKey(...a),
      putObject: (...a) => base.putObject(...a),
      getObject: (...a) => base.getObject(...a),
      objectExists: (...a) => base.objectExists(...a),
      deleteObject: (...a) => base.deleteObject(...a),
      async getSignedReadUrl(objectKey, { expiresInSeconds } = {}) {
        lastRequestedTtl = expiresInSeconds
        return { url: `https://fake-r2.example/${objectKey}?sig=fake`, expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString() }
      },
      _lastRequestedTtl: () => lastRequestedTtl,
    }
  }

  // E.2-A/B/C/D — getRecordingAccess(): owner can access; another user
  // cannot; unauthenticated cannot; a guessed/nonexistent recordingId
  // cannot — all four via the SAME non-leaking 'recording-not-found' error
  // ownership already gives every other method in this file, proving
  // ownership really is checked BEFORE storage is ever consulted.
  {
    const storage = makeSigningStorage()
    const svc = new RecordingService({ recordingRepo, interviewRepo, storageProvider: storage })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })

    const owner = await svc.getRecordingAccess({ userId: USER_A, recordingId: up.id, kind: 'video' })
    record('E.2-A. the owner can obtain a signed access URL for their own recording', !!owner.url && owner.kind === 'video', JSON.stringify(owner))

    const other = await rejects(svc.getRecordingAccess({ userId: USER_B, recordingId: up.id, kind: 'video' }), 'recording-not-found')
    record('E.2-B. another user cannot obtain access to user A\'s recording', other.threw && other.matches, JSON.stringify(other))

    const anon = await rejects(svc.getRecordingAccess({ userId: null, recordingId: up.id, kind: 'video' }), 'recording-not-found')
    record('E.2-C. an unauthenticated caller cannot obtain access', anon.threw && anon.matches, JSON.stringify(anon))

    const guessed = await rejects(svc.getRecordingAccess({ userId: USER_A, recordingId: 'guessed-recording-id-does-not-exist', kind: 'video' }), 'recording-not-found')
    record('E.2-D. a guessed/nonexistent recordingId cannot be accessed, and fails with the SAME error as cross-user access (no existence leak)', guessed.threw && guessed.matches && guessed.code === other.code, JSON.stringify(guessed))
  }

  // E.2-E — a DELETED recording's object can no longer be accessed: once
  // deleteRecording() clears storage_reference.object_key to null (Step 4's
  // existing "no dangling reference" guarantee), getRecordingAccess()
  // correctly refuses rather than trying to sign a URL for a key that no
  // longer exists.
  {
    const storage = makeSigningStorage()
    const svc = new RecordingService({ recordingRepo, interviewRepo, storageProvider: storage })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    await svc.deleteRecording({ userId: USER_A, recordingId: up.id })
    const r = await rejects(svc.getRecordingAccess({ userId: USER_A, recordingId: up.id, kind: 'video' }), 'no-video-object')
    record('E.2-E. a deleted recording\'s object can no longer be accessed', r.threw && r.matches, JSON.stringify(r))
  }

  // E.2-F — the DEFAULT active provider (memory) has no real signed-URL
  // concept: getRecordingAccess() must surface this as an explicit, typed
  // 'signed-access-unsupported' error, never a confusing null/empty
  // success payload that would look like a working access URL.
  {
    const { svc } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const r = await rejects(svc.getRecordingAccess({ userId: USER_A, recordingId: up.id, kind: 'video' }), 'signed-access-unsupported')
    record('E.2-F. the memory provider honestly reports it cannot issue signed access, rather than fabricating one', r.threw && r.matches, JSON.stringify(r))
  }

  // E.2-G — the TTL requested from the storage layer is exactly
  // MAX_SIGNED_URL_TTL_SECONDS (packages/storage's own hard cap), never an
  // unbounded/absent value — proving RECORDING_ACCESS_TTL_SECONDS really is
  // wired to that constant, not a separate, driftable literal.
  {
    const storage = makeSigningStorage()
    const svc = new RecordingService({ recordingRepo, interviewRepo, storageProvider: storage })
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    await svc.getRecordingAccess({ userId: USER_A, recordingId: up.id, kind: 'video' })
    record('E.2-G. the signed-access TTL requested equals the storage layer\'s own MAX_SIGNED_URL_TTL_SECONDS cap', storage._lastRequestedTtl() === MAX_SIGNED_URL_TTL_SECONDS, `requested=${storage._lastRequestedTtl()} max=${MAX_SIGNED_URL_TTL_SECONDS}`)
  }

  // E.2-H — Step 6/8 ordering fix: a FAILED re-extraction (second
  // uploadAudioArtifact call whose putObject throws, mimicking an R2
  // mid-upload failure) must leave the PREVIOUS, already-attached audio
  // artifact completely intact — metadata still points at an object that
  // genuinely still exists in storage, never a dangling reference to
  // something already deleted in anticipation of a new object that never
  // actually landed.
  {
    const { svc, storage } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const withAudio = await svc.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 1000, bytes: audioBytes })
    const firstAudioKey = withAudio.audio_artifact.storage_reference.object_key

    // Wrap the SAME underlying storage so put fails only for this one call,
    // while everything else (including the existing object) is untouched.
    const failingPutStorage = {
      providerName: storage.providerName,
      generateObjectKey: (...a) => storage.generateObjectKey(...a),
      putObject: async () => { throw Object.assign(new Error('R2 upload interrupted'), { code: 'storage-put-failed' }) },
      getObject: (...a) => storage.getObject(...a),
      objectExists: (...a) => storage.objectExists(...a),
      deleteObject: (...a) => storage.deleteObject(...a),
      getSignedReadUrl: (...a) => storage.getSignedReadUrl(...a),
    }
    const svcFailingReExtract = new RecordingService({ recordingRepo, interviewRepo, storageProvider: failingPutStorage })
    const r = await rejects(svcFailingReExtract.uploadAudioArtifact({ userId: USER_A, recordingId: up.id, mimeType: 'audio/webm', durationMs: 2000, bytes: audioBytes }), 'storage-put-failed')
    record('E.2-H. a failed re-extraction surfaces the real storage error, never a silent success', r.threw && r.matches, JSON.stringify(r))

    const after = await svc.getRecording({ userId: USER_A, recordingId: up.id })
    record('E.2-H. the previous audio artifact\'s metadata is completely unchanged after the failed re-extraction', after.audio_artifact.storage_reference.object_key === firstAudioKey, JSON.stringify(after.audio_artifact.storage_reference))
    record('E.2-H. the previous audio artifact\'s object still genuinely exists in storage (never pre-emptively deleted)', await storage.objectExists(firstAudioKey))
  }

  // E.2-I — upload honesty with an R2-shaped error code specifically
  // ('storage-put-failed', matching r2-provider.js's own putObject() catch
  // block) — generalizes test K above (which used a generic 'disk-full'
  // code) to the exact error shape the real provider throws, confirming
  // uploadRecording()'s catch block needs no provider-specific branching.
  {
    const r2ShapedFailingStorage = { providerName: 'r2', generateObjectKey: () => 'interviews/x/video/y.bin', putObject: async () => { throw Object.assign(new Error('Failed to upload object to R2: connection reset'), { code: 'storage-put-failed' }) } }
    const svcR2Fail = new RecordingService({ recordingRepo, interviewRepo, storageProvider: r2ShapedFailingStorage })
    const r = await rejects(svcR2Fail.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes }), 'storage-put-failed')
    record('E.2-I. an R2-shaped upload failure is never converted into a false UPLOADED state', r.threw && r.matches, JSON.stringify(r))
    const allA = await recordingRepo.findByUser(USER_A, { limit: 200 })
    const failedOne = allA.filter((d) => d.error_code === 'storage-put-failed').pop()
    record('E.2-I. the record is marked FAILED with the real R2 error code attached', !!failedOne && failedOne.status === RECORDING_STATUS.FAILED, JSON.stringify(failedOne))
  }

  // E.2-J — deletion honesty (Step 8/14): when the storage layer's delete
  // call genuinely fails, deleteRecording() must NEVER report DELETED — the
  // record must stay exactly where it was (UPLOADED), so a retry remains
  // possible and no orphaned-but-claimed-deleted object is ever produced.
  {
    const { svc, storage } = freshService()
    const up = await svc.uploadRecording({ userId: USER_A, interviewSessionId: sessionA.id, mode: RECORDING_MODES.CAMERA_MIC, mimeType: 'video/webm', bytes })
    const failingDeleteStorage = {
      providerName: storage.providerName,
      generateObjectKey: (...a) => storage.generateObjectKey(...a),
      putObject: (...a) => storage.putObject(...a),
      getObject: (...a) => storage.getObject(...a),
      objectExists: (...a) => storage.objectExists(...a),
      deleteObject: async () => { throw Object.assign(new Error('Failed to delete object from R2: bucket unavailable'), { code: 'storage-delete-failed' }) },
      getSignedReadUrl: (...a) => storage.getSignedReadUrl(...a),
    }
    const svcFailingDelete = new RecordingService({ recordingRepo, interviewRepo, storageProvider: failingDeleteStorage })
    const r = await rejects(svcFailingDelete.deleteRecording({ userId: USER_A, recordingId: up.id }), 'storage-delete-failed')
    record('E.2-J. a storage-layer deletion failure surfaces as an explicit error, never a silent success', r.threw && r.matches, JSON.stringify(r))
    const after = await svc.getRecording({ userId: USER_A, recordingId: up.id })
    record('E.2-J. the recording is NEVER marked DELETED when the underlying object deletion actually failed', after.status !== RECORDING_STATUS.DELETED, after.status)
    record('E.2-J. the object itself genuinely still exists (deletion never silently "succeeded" while orphaning nothing but claiming everything)', await storage.objectExists(up.storage_reference.object_key))
    // Retry, this time against storage that actually works — must succeed cleanly.
    const retryDel = await svc.deleteRecording({ userId: USER_A, recordingId: up.id })
    record('E.2-J. a retried deletion against working storage succeeds cleanly after the earlier failure', retryDel.status === RECORDING_STATUS.DELETED, retryDel.status)
  }

  const failed = results.filter((r) => !r.pass)
  console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed ===`)
  if (failed.length) { console.log('FAILURES:'); for (const f of failed) console.log(`  - ${f.name}: ${f.detail || ''}`); process.exitCode = 1 }
  else process.exitCode = 0
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exitCode = 2 })
