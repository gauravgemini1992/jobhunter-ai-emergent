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
import { getStorageProvider, MAX_SIGNED_URL_TTL_SECONDS } from '@/packages/storage/index.js'
import { transcriptionService } from './transcription.service.js'
import { encryptText, decryptText } from '@/services/security/encryption.js'
import {
  RECORDING_STATUS, assertValidTransition, validateUploadMetadata, validateUploadBytes,
  buildRecordingRecord, sanitizeClientFilename, MAX_TRANSCRIBABLE_BYTES,
  // Phase E.1
  validateAudioArtifactMetadata, validateAudioArtifactBytes, buildAudioArtifactRecord,
} from './recording-model.js'

// Phase E.2 — Step 7: how long a signed access URL returned by
// getRecordingAccess() below is valid for. Deliberately the SAME value as
// the storage provider's own hard cap (MAX_SIGNED_URL_TTL_SECONDS) rather
// than some shorter/independent number — this service has no reason to
// request less than the provider already allows, and defining it as a
// separate literal here would just be a second place Step 7's "short-lived,
// never permanent" requirement could drift out of sync with the provider's
// own enforced ceiling.
const RECORDING_ACCESS_TTL_SECONDS = MAX_SIGNED_URL_TTL_SECONDS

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
  const { storage_reference, transcript, audio_artifact, ...rest } = record
  return {
    ...rest,
    storage_reference: storage_reference ? { provider: storage_reference.provider, encrypted: storage_reference.encrypted } : null, // object_key/bucket withheld
    transcript: transcript ? decryptTranscript(transcript) : null,
    // Phase E.1 — same withholding discipline as storage_reference above:
    // the audio artifact's own object_key/bucket must never reach a
    // response either. Only presence + harmless descriptive fields are
    // exposed; a null audio_artifact (no extraction was ever attached)
    // stays null rather than becoming a misleading empty object.
    audio_artifact: audio_artifact ? {
      mime_type: audio_artifact.mime_type,
      size_bytes: audio_artifact.size_bytes,
      duration_ms: audio_artifact.duration_ms,
      uploaded_at: audio_artifact.uploaded_at,
      storage_reference: audio_artifact.storage_reference ? { provider: audio_artifact.storage_reference.provider, encrypted: audio_artifact.storage_reference.encrypted } : null,
    } : null,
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

      // Phase E.2 — Step 4: the object key is derived from the server-
      // generated recording id, never from the Clerk userId or the
      // interview session id directly (a raw Clerk id used as a storage
      // path segment is exactly what Step 4 forbids, once storage becomes
      // durable and could leak a key in a log or an error message).
      const objectKey = this._storage.generateObjectKey({ recordingId: created.id, kind: 'video' })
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
   * Phase E.1 — Step 3/4/5: attach a derived, transcription-ready audio
   * artifact to an already-uploaded recording. This is ADDITIVE ONLY — it
   * never reads, alters, or replaces the original recording's own
   * storage_reference/recording_metadata/status; it only ever writes the
   * separate audio_artifact field (see buildAudioArtifactRecord's own doc
   * comment in recording-model.js). Ownership is enforced the identical way
   * uploadRecording() enforces it above: _requireOwnedRecording resolves to
   * null (and throws recording-not-found) for both "doesn't exist" and
   * "belongs to someone else," so no existence leak either way — this
   * covers Step 6's "cross-user recording access" and "client userId
   * override" checks structurally, the same as every other method here.
   * @param {{ userId: string, recordingId: string, mimeType: string, durationMs?: number, bytes: Buffer }} params
   */
  async uploadAudioArtifact({ userId, recordingId, mimeType, durationMs, bytes }) {
    if (!userId) throw Object.assign(new Error('Authentication required.'), { code: 'unauthorized' })
    const record = await this._requireOwnedRecording(recordingId, userId)
    if (record.status === RECORDING_STATUS.DELETED) {
      throw Object.assign(new Error('Cannot attach an audio artifact to a deleted recording.'), { code: 'invalid-state-for-audio-upload' })
    }
    // Metadata first (cheap, no I/O), THEN the actual received bytes —
    // same ordering discipline as uploadRecording() above.
    validateAudioArtifactMetadata({ mimeType, durationMs })
    validateAudioArtifactBytes({ byteLength: bytes?.length })

    // Phase E.2 — Step 6/8 ordering fix: WRITE the new object first, and
    // only delete the PREVIOUS artifact's object AFTER the new one has
    // durably landed and the metadata update has succeeded. The old code
    // deleted the previous object before attempting the new putObject —
    // harmless against the in-memory provider (which never fails), but a
    // real network-backed provider (R2) can genuinely fail mid-upload
    // (Step 14: "upload interrupted", "provider unavailable"). Deleting
    // first would leave the DB record still pointing at
    // record.audio_artifact.storage_reference.object_key for an object
    // that storage had already discarded — a dangling reference a later
    // transcribeRecording() call would discover as a confusing
    // 'object-not-found', not the honest 'storage-put-failed'/network
    // error a caller of THIS method should see instead. Reordering to
    // write-then-delete keeps a re-extraction failure fully inert: the
    // previous artifact (metadata AND object) stays exactly as it was.
    //
    // A brand-new, independent object key — never the recording's own
    // object_key, so the original video's stored bytes are never at risk
    // of being overwritten by an audio-artifact write. Same recordingId-
    // based derivation as uploadRecording() above (Step 4) — no userId,
    // no interviewSessionId in the path.
    const objectKey = this._storage.generateObjectKey({ recordingId: record.id, kind: 'audio' })
    const putResult = await this._storage.putObject(objectKey, bytes, { contentType: mimeType })
    const audioArtifact = buildAudioArtifactRecord({
      mimeType, sizeBytes: bytes.length, durationMs, checksum: putResult.checksum,
      objectKey, storageProvider: this._storage.providerName,
    })
    const updated = await this._recordingRepo.update(recordingId, userId, { audio_artifact: audioArtifact })

    // Step 10 test J ("repeated extraction") — now that the NEW artifact is
    // durably stored and the metadata points at it, the PREVIOUS artifact's
    // object (if any) is removed so re-running extraction never accumulates
    // orphaned storage objects. Best-effort: a failure to delete the old
    // object must never undo or block the successful attach of the new one
    // (the metadata update above has already succeeded) — it can only ever
    // leave one harmless orphaned object behind, never a dangling pointer.
    if (record.audio_artifact?.storage_reference?.object_key) {
      await this._storage.deleteObject(record.audio_artifact.storage_reference.object_key).catch(() => {})
    }

    return updated
  }

  /**
   * Step 5/6/7 — retrieve the stored recording, run transcription, verify
   * the result, and persist it. Never transitions FAILED -> TRANSCRIBED
   * without passing through this method's own successful transcription
   * call in between (enforced structurally by assertValidTransition, not
   * by convention).
   *
   * Phase E.1 — Step 5: prefers a derived audio_artifact when one is
   * attached (small enough for the 25MB provider limit even at a full
   * 20-minute recording — see scripts/measure-real-audio-extraction.mjs),
   * falling back to the original video bytes when none exists (byte-for-
   * byte the same behavior Phase E originally shipped) — so every existing
   * caller/test that never attaches an audio artifact is completely
   * unaffected by this change.
   */
  async transcribeRecording({ userId, recordingId, language }) {
    const record = await this._requireOwnedRecording(recordingId, userId)
    assertValidTransition(record.status, RECORDING_STATUS.TRANSCRIBING) // throws if e.g. DELETED or already TRANSCRIBING
    await this._recordingRepo.update(recordingId, userId, { status: RECORDING_STATUS.TRANSCRIBING })

    // Choose the transcription SOURCE — never mutates either artifact, just
    // picks which one's bytes to read. The original recording's own fields
    // (record.storage_reference / record.recording_metadata) are read here
    // only in the fallback branch and are otherwise left completely alone.
    const usingAudioArtifact = !!record.audio_artifact
    const sourceRef = usingAudioArtifact ? record.audio_artifact.storage_reference : record.storage_reference
    const sourceSizeBytes = usingAudioArtifact ? record.audio_artifact.size_bytes : record.recording_metadata.size_bytes
    const sourceChecksum = usingAudioArtifact ? record.audio_artifact.checksum : record.recording_metadata.checksum
    const sourceMimeType = usingAudioArtifact ? record.audio_artifact.mime_type : record.recording_metadata.mime_type

    try {
      if (sourceSizeBytes > MAX_TRANSCRIBABLE_BYTES) {
        // Step 7 — explicit, never a silent truncation/chunk. AUDIO_TOO_LARGE
        // is spelled exactly as the directive's own Step 7 names it; the
        // video-fallback path keeps Phase E's original 'transcription-too-large'
        // code unchanged, for backward compatibility with existing callers.
        throw Object.assign(
          new Error(usingAudioArtifact ? 'Audio artifact exceeds the transcription provider size limit.' : 'Recording exceeds the transcription provider size limit.'),
          { code: usingAudioArtifact ? 'AUDIO_TOO_LARGE' : 'transcription-too-large' },
        )
      }
      const stored = await this._storage.getObject(sourceRef.object_key)
      // Step 7 #4 — checksum/object identity must be stable: the bytes
      // fetched back from storage must hash to the same checksum recorded
      // at upload time, or the transcript would be generated from
      // something other than the artifact the record claims to describe.
      // Applies identically whichever artifact is the source.
      if (stored.checksum !== sourceChecksum) {
        throw Object.assign(new Error('Stored artifact checksum does not match the recorded metadata — refusing to transcribe an unverifiable artifact.'), { code: 'checksum-mismatch' })
      }

      const result = await this._transcription.transcribe({
        bytes: stored.bytes,
        filename: `${recordingId}${usingAudioArtifact ? '-audio' : ''}.webm`,
        mimeType: sourceMimeType,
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

  /**
   * Phase E.2 — Step 7: server-authorized retrieval. Ownership is checked
   * HERE, before the storage layer is ever consulted — this is what makes
   * "guessed object key cannot be accessed" and "another user cannot
   * access" true by construction: a caller can only ever reach a real
   * signed URL for an object_key that THIS check already resolved via
   * their own authenticated userId, never one supplied by the client.
   * Never returns the raw object_key/bucket (only a short-lived URL) —
   * the record's own storage_reference/audio_artifact.storage_reference is
   * never handed back here, matching toPublicRecordingView's own
   * withholding discipline.
   * @param {{ userId: string, recordingId: string, kind?: 'video'|'audio' }} params
   */
  async getRecordingAccess({ userId, recordingId, kind = 'video' }) {
    if (kind !== 'video' && kind !== 'audio') {
      throw Object.assign(new Error(`Unrecognized artifact kind: ${kind}`), { code: 'invalid-artifact-kind' })
    }
    const record = await this._requireOwnedRecording(recordingId, userId)
    const ref = kind === 'audio' ? record.audio_artifact?.storage_reference : record.storage_reference
    if (!ref?.object_key) {
      throw Object.assign(new Error(`No ${kind} artifact is available for this recording.`), { code: kind === 'audio' ? 'no-audio-artifact' : 'no-video-object' })
    }
    // Step 7 — "if the current phase can avoid signed URLs entirely, that
    // is also acceptable": the memory provider (this repo's only ACTIVE
    // provider today) has no real URL concept and honestly returns null —
    // surfaced here as an explicit, typed, non-fabricated state rather
    // than a confusing null payload reaching a caller.
    const signed = await this._storage.getSignedReadUrl(ref.object_key, { expiresInSeconds: RECORDING_ACCESS_TTL_SECONDS })
    if (!signed) {
      throw Object.assign(new Error('This storage provider does not support direct signed access.'), { code: 'signed-access-unsupported' })
    }
    return { url: signed.url, expiresAt: signed.expiresAt, kind }
  }

  async listRecordingsForSession({ userId, interviewSessionId }) {
    await this._requireOwnedSession(interviewSessionId, userId)
    return this._recordingRepo.findBySession(interviewSessionId, userId)
  }

  /** Step 4/9 — deterministic deletion: both the stored bytes AND the
   * metadata record's status move together; a recording can never be left
   * "deleted" in one place and "available" in the other.
   *
   * Phase E.1 — Step 10 test I ("cleanup"): the derived audio_artifact, if
   * one was ever attached, is deleted right alongside the original — never
   * left behind as an orphaned object once its parent recording is gone. */
  async deleteRecording({ userId, recordingId }) {
    const record = await this._requireOwnedRecording(recordingId, userId)
    assertValidTransition(record.status, RECORDING_STATUS.DELETED)
    if (record.storage_reference?.object_key) {
      await this._storage.deleteObject(record.storage_reference.object_key)
    }
    if (record.audio_artifact?.storage_reference?.object_key) {
      await this._storage.deleteObject(record.audio_artifact.storage_reference.object_key)
    }
    return this._recordingRepo.update(recordingId, userId, {
      status: RECORDING_STATUS.DELETED,
      deletion_status: 'deleted',
      transcript: null,
      storage_reference: { provider: record.storage_reference?.provider || null, bucket: null, object_key: null, encrypted: false },
      audio_artifact: null,
    })
  }
}

export const recordingService = new RecordingService()
