// Phase E — recording upload / transcription / deletion orchestration.
// "Thin API controller — delegates to services. NO business logic here."
// (route.js's own header comment) applies in reverse too: ALL the actual
// decision logic lives here and in recording-model.js, so the route handler
// added to app/api/[[...path]]/route.js is a few lines of formData()
// parsing + calling this service.
//
// Every public method is dependency-injectable (repo/interviewRepo/storage/
// transcription can all be swapped) specifically so this file's real
// ownership + validation + state-machine logic can be exercised end-to-end
// in scripts/smoke-test-recording-service.mjs without a live Mongo or a
// real OpenAI key — see that file's header for what "SERVICE-LEVEL
// VERIFIED" means and does not mean.
import { repos } from '@/repositories'
import { getStorageProvider } from '@/packages/storage/index.js'
import { transcriptionService } from './transcription.service.js'
import { encryptText, decryptText } from '@/services/security/encryption.js'
import {
  RECORDING_STATUS, assertValidTransition, validateUploadMetadata, validateUploadBytes,
  buildRecordingRecord, sanitizeClientFilename, MAX_TRANSCRIBABLE_BYTES,
} from './recording-model.js'

// Ownership-check failures are deliberately reported with the SAME message
// whether the interview session doesn't exist at all or belongs to another
// user — never distinguishing the two (the same non-leaking behavior
// repos.interview.findById(id, userId) already gives every other feature
// in this codebase, since it returns null in both cases).
function sessionNotFoundError() {
  return Object.assign(new Error('Interview session not found.'), { code: 'session-not-found' })
}
function recordingNotFoundError() {
  return Object.assign(new Error('Recording not found.'), { code: 'recording-not-found' })
}

function encryptTranscript(transcript) {
  if (!transcript) return null
  return encryptText(JSON.stringify(transcript))
}
function decryptTranscript(value) {
  if (!value) return null
  try { return JSON.parse(decryptText(value)) } catch { return null }
}

// Strips internal-only fields before a record ever leaves this service
// toward an API response — Step 3/11: "do not expose raw internal storage
// keys", "no public recording URLs". Kept as a separate, obvious function
// (not a route-layer afterthought) so every call site uses it.
export function toPublicRecordingView(record) {
  if (!record) return null
  const { storage_reference, transcript, ...rest } = record
  return {
    ...rest,
    storage_reference: storage_reference ? { provider: storage_reference.provider, encrypted: storage_reference.encrypted } : null, // object_key/bucket withheld
    transcript: transcript ? decryptTranscript(transcript) : null,
  }
}

export class RecordingService {
  constructor({
    recordingRepo = repos.interviewRecording,
    interviewRepo = repos.interview,
    storageProvider = getStorageProvider(),
    transcription = transcriptionService,
  } = {}) {
    this._recordingRepo = recordingRepo
    this._interviewRepo = interviewRepo
    this._storage = storageProvider
    this._transcription = transcription
  }

  async _requireOwnedSession(interviewSessionId, userId) {
    const session = await this._interviewRepo.findById(interviewSessionId, userId)
    if (!session) throw sessionNotFoundError()
    return session
  }

  async _requireOwnedRecording(recordingId, userId) {
    const record = await this._recordingRepo.findById(recordingId, userId)
    if (!record) throw recordingNotFoundError()
    return record
  }

  /**
   * Step 3 — secure upload contract.
   * @param {{ userId: string, interviewSessionId: string, mode: string, compositionUsed?: string, mimeType: string, durationMs?: number, endedEarlyReason?: string, bytes: Buffer, clientFilename?: string }} params
   */
  async uploadRecording({ userId, interviewSessionId, mode, compositionUsed, mimeType, durationMs, endedEarlyReason, bytes, clientFilename }) {
    if (!userId) throw Object.assign(new Error('Authentication required.'), { code: 'unauthorized' })
    // Metadata shape checked BEFORE touching the DB or storage — fail fast,
    // cheaply, on the parts that don't need any I/O at all.
    validateUploadMetadata({ interviewSessionId, mode, compositionUsed, mimeType, durationMs, endedEarlyReason })
    // Ownership — the interview session must exist AND belong to this
    // authenticated user. client-supplied userId is never consulted for
    // this: `userId` here always comes from the caller (the route handler,
    // which takes it only from Clerk's auth()), never from the request body.
    await this._requireOwnedSession(interviewSessionId, userId)
    // Byte-level checks against what was ACTUALLY received, never a
    // client-declared Content-Length.
    validateUploadBytes({ byteLength: bytes?.length })

    const safeName = sanitizeClientFilename(clientFilename) // log/debug label only — never a storage path
    const record = buildRecordingRecord({ interviewSessionId, mode, compositionUsed, mimeType, sizeBytes: bytes.length, durationMs, endedEarlyReason })
    // Trusted `userId` spread LAST — same defensive ordering discipline as
    // repositories/mongo/base.mongo.repo.js's own create(), and the exact
    // bug class tests/security/no-client-userid-override.mjs exists to
    // catch (buildRecordingRecord() never actually sets a userId field, so
    // this was not exploitable either way, but the ordering is kept
    // consistent everywhere on principle, not case-by-case judgment).
    let created = await this._recordingRepo.create({ ...record, userId })

    try {
      assertValidTransition(created.status, RECORDING_STATUS.UPLOADING)
      created = await this._recordingRepo.update(created.id, userId, { status: RECORDING_STATUS.UPLOADING })

      const objectKey = this._storage.generateObjectKey({ userId, interviewSessionId })
      const putResult = await this._storage.putObject(objectKey, bytes, { contentType: mimeType })

      assertValidTransition(RECORDING_STATUS.UPLOADING, RECORDING_STATUS.UPLOADED)
      // Nested fields are replaced whole (never a Mongo dot-path $set
      // trick) so the exact same update() call works identically against
      // the real Mongo repo AND the plain-object fake repo used in tests —
      // no Mongo-specific behavior is relied on anywhere in this file.
      const finalized = await this._recordingRepo.update(created.id, userId, {
        status: RECORDING_STATUS.UPLOADED,
        storage_reference: { provider: this._storage.providerName, bucket: null, object_key: objectKey, encrypted: false },
        recording_metadata: { ...created.recording_metadata, checksum: putResult.checksum },
      })
      return finalized
    } catch (e) {
      await this._recordingRepo.update(created.id, userId, { status: RECORDING_STATUS.FAILED, error_code: e.code || 'upload-failed' }).catch(() => {})
      throw e
    } finally {
      void safeName // reserved for future audit logging — never used to build a path
    }
  }

  /**
   * Step 5/6/7 — retrieve the stored recording, run transcription, verify
   * the result, and persist it. Never transitions FAILED -> TRANSCRIBED
   * without passing through this method's own successful transcription
   * call in between (enforced structurally by assertValidTransition, not
   * by convention).
   */
  async transcribeRecording({ userId, recordingId, language }) {
    const record = await this._requireOwnedRecording(recordingId, userId)
    assertValidTransition(record.status, RECORDING_STATUS.TRANSCRIBING) // throws if e.g. DELETED or already TRANSCRIBING
    await this._recordingRepo.update(recordingId, userId, { status: RECORDING_STATUS.TRANSCRIBING })

    try {
      if (record.recording_metadata.size_bytes > MAX_TRANSCRIBABLE_BYTES) {
        throw Object.assign(new Error('Recording exceeds the transcription provider size limit.'), { code: 'transcription-too-large' })
      }
      const stored = await this._storage.getObject(record.storage_reference.object_key)
      // Step 7 #4 — recording checksum/object identity must be stable: the
      // bytes fetched back from storage must hash to the same checksum
      // recorded at upload time, or the transcript would be generated from
      // something other than the artifact the record claims to describe.
      if (stored.checksum !== record.recording_metadata.checksum) {
        throw Object.assign(new Error('Stored recording checksum does not match the recorded metadata — refusing to transcribe an unverifiable artifact.'), { code: 'checksum-mismatch' })
      }

      const result = await this._transcription.transcribe({
        bytes: stored.bytes,
        filename: `${recordingId}.webm`,
        mimeType: record.recording_metadata.mime_type,
        language,
        userId,
      })

      if (!result.text || !result.text.trim()) {
        // Step 9 test N — empty transcription must never become TRANSCRIBED.
        throw Object.assign(new Error('Transcription returned no text.'), { code: 'empty-transcript' })
      }

      assertValidTransition(RECORDING_STATUS.TRANSCRIBING, RECORDING_STATUS.TRANSCRIBED)
      return await this._recordingRepo.update(recordingId, userId, {
        status: RECORDING_STATUS.TRANSCRIBED,
        transcript: encryptTranscript(result),
        error_code: null,
      })
    } catch (e) {
      assertValidTransition(RECORDING_STATUS.TRANSCRIBING, RECORDING_STATUS.FAILED)
      await this._recordingRepo.update(recordingId, userId, { status: RECORDING_STATUS.FAILED, error_code: e.code || 'transcription-failed' })
      throw e
    }
  }

  async getRecording({ userId, recordingId }) {
    return this._requireOwnedRecording(recordingId, userId)
  }

  async listRecordingsForSession({ userId, interviewSessionId }) {
    await this._requireOwnedSession(interviewSessionId, userId)
    return this._recordingRepo.findBySession(interviewSessionId, userId)
  }

  /** Step 4/9 — deterministic deletion: both the stored bytes AND the
   * metadata record's status move together; a recording can never be left
   * "deleted" in one place and "available" in the other. */
  async deleteRecording({ userId, recordingId }) {
    const record = await this._requireOwnedRecording(recordingId, userId)
    assertValidTransition(record.status, RECORDING_STATUS.DELETED)
    if (record.storage_reference?.object_key) {
      await this._storage.deleteObject(record.storage_reference.object_key)
    }
    return this._recordingRepo.update(recordingId, userId, {
      status: RECORDING_STATUS.DELETED,
      deletion_status: 'deleted',
      transcript: null,
      storage_reference: { provider: record.storage_reference?.provider || null, bucket: null, object_key: null, encrypted: false },
    })
  }
}

export const recordingService = new RecordingService()
