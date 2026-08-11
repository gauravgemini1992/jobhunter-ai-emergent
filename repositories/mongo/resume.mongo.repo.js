import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
import { decryptText } from '@/services/security/encryption.js'

// Auto-decrypts resume_text on every read so ANY consumer (ATS, cover-letter,
// opportunity, success-probability, career-intelligence graph, PDF export, etc.)
// gets plaintext without needing to know about encryption. Writes remain
// responsibility of the caller (resume.service encrypts on upload).
export class ResumeMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.RESUMES) }

  _decrypt(doc) {
    if (!doc) return doc
    if (doc.resume_text == null) return doc
    return { ...doc, resume_text: decryptText(doc.resume_text) }
  }

  async findById(id, userId) {
    return this._decrypt(await super.findById(id, userId))
  }

  async findByUser(userId, opt) {
    const items = await super.findByUser(userId, opt)
    return items.map(d => this._decrypt(d))
  }
}
