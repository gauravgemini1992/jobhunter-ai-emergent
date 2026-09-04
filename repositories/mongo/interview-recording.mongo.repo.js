// Phase E — recording metadata repository. Extends BaseMongoRepository the
// exact same way every other repo in this codebase does (see
// repositories/mongo/interview.mongo.repo.js) — userId-scoped create/
// findById/update/delete come for free from the base class, which already
// strips any client-supplied id/userId/_id/createdAt/updatedAt on write
// (see base.mongo.repo.js's sanitize()) and always filters reads/writes by
// {id, userId} together. No new ownership mechanism is introduced here.
//
// Stores METADATA ONLY — recording_metadata, storage_reference (an object
// key, never the bytes), retention_policy, transcript text (encrypted, see
// recording.service.js), and status fields. The recording bytes themselves
// live in the object-storage abstraction (packages/storage), never in this
// collection — per Step 4's explicit "Do NOT store recording binary in
// MongoDB."
//
// CODE VERIFIED, NOT LIVE-DB TESTED in this sandbox: there is no MONGO_URL
// here (same documented, pre-existing limitation as
// tests/security/tenant-isolation.mjs). The ownership/validation/
// state-machine logic this repo is used by is instead verified against a
// fake repo with an identical contract — see
// scripts/smoke-test-recording-service.mjs.
import { BaseMongoRepository } from './base.mongo.repo.js'

export class InterviewRecordingMongoRepository extends BaseMongoRepository {
  constructor() { super('interview_recordings') }

  // Convenience — recordings are almost always looked up by their owning
  // interview session, not just by their own id. Still userId-scoped (SEC-002
  // discipline: hardcoded literal filter field, userId spread last).
  async findBySession(interviewSessionId, userId, { limit = 20 } = {}) {
    return this.findByUser(userId, { limit, filter: { interview_session_id: interviewSessionId } })
  }
}
