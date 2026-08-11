import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
import { decryptText, DecryptionError } from '@/services/security/encryption.js'
import { logEncryptionAudit } from '@/services/security/audit.js'

// Auto-decrypts resume_text on every read.
// Design contract:
//   - Encrypted value  → decrypted plaintext returned as normal
//   - Legacy plaintext → passed through unchanged (migration-safe)
//   - Corrupted / bad-format / missing-key on encrypted value:
//        * audit-logged (encryption_audit collection)
//        * doc returned with resume_text=null + _encryption_error flag
//        * caller can detect and refuse to process rather than analysing garbage
//   - No crash. No partial data. No silent leakage of ciphertext downstream.
export class ResumeMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.RESUMES) }

  async _decrypt(doc) {
    if (!doc) return doc
    if (doc.resume_text == null) return doc
    try {
      return { ...doc, resume_text: decryptText(doc.resume_text) }
    } catch (e) {
      if (e instanceof DecryptionError) {
        // audit and return safe shape (fire-and-forget)
        logEncryptionAudit({
          event: 'resume_decrypt_failed',
          reason: e.reason,
          userId: doc.userId,
          resumeId: doc.id,
          collection: 'resumes',
          cipher_prefix: typeof doc.resume_text === 'string' ? doc.resume_text.slice(0, 24) : null,
        })
        return {
          ...doc,
          resume_text: null,
          _encryption_error: e.reason, // 'missing_key' | 'corrupted' | 'bad_format'
          _encryption_error_message: 'Resume data integrity check failed. Please re-upload the resume.',
        }
      }
      // unknown error — re-throw so callers see it (safer than silent)
      throw e
    }
  }

  async findById(id, userId) {
    return this._decrypt(await super.findById(id, userId))
  }

  async findByUser(userId, opt) {
    const items = await super.findByUser(userId, opt)
    return Promise.all(items.map(d => this._decrypt(d)))
  }
}
