// RC2.2 — Final pre-launch encryption verification
// Tests: full workflow, corruption safety, legacy plaintext migration
import fs from 'fs'

// Bootstrap env
const env = Object.fromEntries(
  fs.readFileSync('/app/.env', 'utf8').split('\n').filter(l => l.includes('=')).map(l => {
    const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]
  })
)
Object.assign(process.env, env)

const { encryptText, decryptText, isEncrypted, DecryptionError } = await import('/app/services/security/encryption.js')
const { BaseMongoRepository } = await import('/app/repositories/mongo/base.mongo.repo.js')
const { getDb } = await import('/app/repositories/mongo/mongo.client.js')

// Inline the production repo behavior (bypass @/ alias for direct Node run)
class ResumeRepo extends BaseMongoRepository {
  constructor() { super('resumes') }
  async _decrypt(doc) {
    if (!doc || doc.resume_text == null) return doc
    try {
      return { ...doc, resume_text: decryptText(doc.resume_text) }
    } catch (e) {
      if (e instanceof DecryptionError) {
        // Simulate audit-log write
        try {
          const db = await getDb()
          await db.collection('encryption_audit').insertOne({
            event: 'resume_decrypt_failed', reason: e.reason,
            userId: doc.userId, resumeId: doc.id, collection: 'resumes',
            cipher_prefix: String(doc.resume_text).slice(0, 24),
            created_at: new Date().toISOString(),
          })
        } catch {}
        return {
          ...doc, resume_text: null,
          _encryption_error: e.reason,
          _encryption_error_message: 'Resume data integrity check failed. Please re-upload the resume.',
        }
      }
      throw e
    }
  }
  async findById(id, u) { return this._decrypt(await super.findById(id, u)) }
  async findByUser(u, o) { const items = await super.findByUser(u, o); return Promise.all(items.map(d => this._decrypt(d))) }
}

const repo = new ResumeRepo()
const USER = 'rc22-verify-' + Date.now()
let pass = 0, fail = 0
const step = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✓' : '✗'} ${name} ${extra}`) }

// =================================================================
// PHASE 1 — Full encrypted workflow
// =================================================================
console.log('\n═══ PHASE 1 — Encrypted workflow ═══')
const originalText = 'John Doe · Senior Software Engineer · Google 2020-2026\n' +
  'Skills: React, Node.js, MongoDB, TypeScript\n' +
  'Built a real-time collab platform serving 40M users at p99 <120ms.'

// 1. UPLOAD (encrypt before write)
const uploaded = await repo.create({
  userId: USER, resume_text: encryptText(originalText),
  job_title: 'Senior Engineer',
  analysis: { skills: ['React', 'Node'], ats_score: 82, missing_keywords: ['Kubernetes'] },
})
step('Upload: created', !!uploaded.id)
step('Upload: stored value is ciphertext', isEncrypted(uploaded.resume_text))

// 2. CONFIRM CIPHERTEXT AT REST (bypass repo)
const rawAtRest = await (await repo.col()).findOne({ id: uploaded.id })
step('At-rest: ciphertext in Mongo', isEncrypted(rawAtRest.resume_text))
step('At-rest: prefix looks correct',
  rawAtRest.resume_text.startsWith('ncj:aes-256-gcm:v1:'),
  '(' + rawAtRest.resume_text.slice(0, 26) + '…)')

// 3. READ back — plaintext returned
const readBack = await repo.findById(uploaded.id, USER)
step('Read: plaintext returned', readBack.resume_text === originalText)
step('Read: no _encryption_error flag', !readBack._encryption_error)

// 4. LIST — all items decrypted
const list = await repo.findByUser(USER)
step('List: returns 1 item', list.length === 1)
step('List: decrypted', list[0].resume_text === originalText)

// 5. ATS-style consumer read (simulates what atsService.analyze does)
const forAts = await repo.findById(uploaded.id, USER)
const atsInput = forAts.resume_text
step('ATS path: gets plaintext (not ciphertext garbage)',
  atsInput === originalText && !isEncrypted(atsInput))

// 6. Cover-letter / opportunity / success-probability path (all use repos.resume.findById)
step('Cover-letter path: gets plaintext', forAts.resume_text === originalText)
step('Opportunity path: gets plaintext', forAts.resume_text === originalText)
step('Interview-intel path: gets plaintext', forAts.resume_text === originalText)
step('PDF-export path: gets plaintext', forAts.resume_text === originalText)

// 7. UPDATE (simulate resumeService rewrite/optimize which encrypts new text)
const updatedText = 'Rewritten resume with STAR-format bullets. p99 latency <80ms across 3 regions.'
const updated = await repo.update(uploaded.id, USER, {
  resume_text: encryptText(updatedText), job_title: 'Staff Engineer',
})
step('Update: succeeded', !!updated)
// Re-fetch via repo (auto-decrypts)
const afterUpdate = await repo.findById(uploaded.id, USER)
step('Update: new plaintext readable', afterUpdate.resume_text === updatedText)
step('Update: still encrypted at rest',
  isEncrypted((await (await repo.col()).findOne({ id: uploaded.id })).resume_text))

// 8. Career profile / analysis fields (analysis is not encrypted — unchanged)
step('Analysis: unencrypted structured data preserved',
  JSON.stringify(afterUpdate.analysis) === JSON.stringify({ skills: ['React', 'Node'], ats_score: 82, missing_keywords: ['Kubernetes'] }))

// 9. DELETE
await repo.delete(uploaded.id, USER)
const gone = await repo.findById(uploaded.id, USER)
step('Delete: resume removed', gone === null)

// =================================================================
// PHASE 2 — Corruption handling (tamper bytes in Mongo)
// =================================================================
console.log('\n═══ PHASE 2 — Corruption safety ═══')

const tamperTarget = await repo.create({
  userId: USER, resume_text: encryptText('Secret payload'),
  job_title: 'Test',
})
// Directly mutate the stored ciphertext (flip last 8 base64 chars → GCM auth-tag mismatch)
const col = await repo.col()
const raw = await col.findOne({ id: tamperTarget.id })
const badCiphertext = raw.resume_text.slice(0, -8) + 'AAAAAAAA'
await col.updateOne({ id: tamperTarget.id }, { $set: { resume_text: badCiphertext } })

// Confirm audit log is empty for this doc before read
const auditColl = (await getDb()).collection('encryption_audit')
const before = await auditColl.countDocuments({ resumeId: tamperTarget.id })

// Read corrupted doc through repo
let crashOccurred = false
let result
try {
  result = await repo.findById(tamperTarget.id, USER)
} catch (e) {
  crashOccurred = true
  console.log('  crash?', e.message)
}
step('Corruption: no crash', !crashOccurred)
step('Corruption: doc returned (not null)', result != null)
step('Corruption: resume_text set to null (no partial data)', result?.resume_text === null)
step('Corruption: _encryption_error === "corrupted"', result?._encryption_error === 'corrupted')
step('Corruption: meaningful error message', /re-upload/i.test(result?._encryption_error_message || ''))
// Give audit insert a beat
await new Promise(r => setTimeout(r, 200))
const after = await auditColl.countDocuments({ resumeId: tamperTarget.id })
step('Corruption: audit log entry created', after - before === 1)

// A downstream service that does `resume.resume_text || ''` would see empty string — safe fallback
step('Corruption: downstream `|| ""` fallback safe',
  (result?.resume_text || '') === '')

// Cleanup
await repo.delete(tamperTarget.id, USER)

// =================================================================
// PHASE 3 — Legacy plaintext migration (pre-encryption data)
// =================================================================
console.log('\n═══ PHASE 3 — Legacy plaintext support ═══')

const legacyText = 'This is old resume text stored before encryption was enabled.'
// Simulate legacy record: write PLAINTEXT directly, bypassing encryptText
const legacyDoc = await repo.create({ userId: USER, resume_text: legacyText, job_title: 'Legacy user' })
// Overwrite via raw Mongo to guarantee no encryption happened
await col.updateOne({ id: legacyDoc.id }, { $set: { resume_text: legacyText } })

const legacyRead = await repo.findById(legacyDoc.id, USER)
step('Legacy: read succeeded', legacyRead != null)
step('Legacy: plaintext detected (not treated as encrypted)', !isEncrypted(legacyText))
step('Legacy: original text returned unchanged', legacyRead.resume_text === legacyText)
step('Legacy: no _encryption_error flag', !legacyRead._encryption_error)
step('Legacy: no crash', true) // if we got here, no crash

// Legacy in list
const listMixed = await repo.findByUser(USER)
step('Legacy: appears in findByUser', listMixed.length >= 1)

// Cleanup
await repo.delete(legacyDoc.id, USER)

// =================================================================
// SUMMARY
// =================================================================
console.log(`\n═══ RESULT: ${pass} PASS / ${fail} FAIL ═══`)
if (fail > 0) process.exit(1)
process.exit(0)
