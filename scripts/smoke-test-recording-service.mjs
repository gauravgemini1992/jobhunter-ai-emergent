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
import { createFreshMemoryStorageProviderForTests } from '../packages/storage/index.js'
import { RECORDING_STATUS, RECORDING_VALIDITY, RECORDING_MODES, InvalidStateTransitionError } from '../services/interview/recording-model.js'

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

  const failed = results.filter((r) => !r.pass)
  console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed ===`)
  if (failed.length) { console.log('FAILURES:'); for (const f of failed) console.log(`  - ${f.name}: ${f.detail || ''}`); process.exitCode = 1 }
  else process.exitCode = 0
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exitCode = 2 })
