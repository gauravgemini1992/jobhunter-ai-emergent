// Lightweight audit log for encryption anomalies (decrypt failures, missing keys, tampering).
// Fire-and-forget insert into `encryption_audit` collection.
// Never throws — audit failure must not break the request path.
import { getDb } from '@/repositories/mongo/mongo.client.js'

export async function logEncryptionAudit(entry) {
  try {
    const db = await getDb()
    await db.collection('encryption_audit').insertOne({
      event: entry.event || 'decrypt_failed',
      reason: entry.reason || 'unknown',
      userId: entry.userId || null,
      resumeId: entry.resumeId || null,
      collection: entry.collection || null,
      cipher_prefix: entry.cipher_prefix || null, // first 24 chars only — no PII
      created_at: new Date().toISOString(),
    })
  } catch {
    // swallow — audit must never block
  }
}
