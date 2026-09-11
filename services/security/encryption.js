// AES-256-GCM PII encryption for resume text, career profile snippets, cover letters, etc.
// Requires RESUME_ENCRYPTION_KEY (32-byte hex OR base64 OR passphrase which we hash to 32 bytes).
// Records ciphertext + iv + tag as base64 fields, never raw text.
// Gracefully passes through plaintext when key is missing, but ONLY outside production (see
// encryptText()'s production guard below — added by the Sept 2026 Emergent-exit security audit,
// which flagged RESUME_ENCRYPTION_KEY as "the single highest-consequence" env var: silently
// storing plaintext PII in production because the key happened to be missing is worse than
// refusing to boot/write, so production fails closed instead of falling back.
import crypto from 'crypto'

function getKey() {
  const raw = process.env.RESUME_ENCRYPTION_KEY
  if (!raw) return null
  // Accept hex (64 chars), base64 (44 chars incl. =), or arbitrary passphrase
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex')
  try {
    const b = Buffer.from(raw, 'base64')
    if (b.length === 32) return b
  } catch {}
  // Derive 32-byte key from passphrase (SHA-256)
  return crypto.createHash('sha256').update(raw).digest()
}

const ENC_MARKER = 'ncj:aes-256-gcm:v1'

export function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(ENC_MARKER + ':')
}

export function encryptText(plaintext) {
  if (plaintext == null || plaintext === '') return plaintext
  const key = getKey()
  if (!key) {
    // Fail closed in production: never silently persist plaintext PII just because the
    // key env var happened to be unset. Outside production, keep the existing dev fallback
    // so local dev/tests never need a real key.
    if (process.env.NODE_ENV === 'production') {
      throw new Error('RESUME_ENCRYPTION_KEY is not set in production — refusing to store plaintext PII. Set RESUME_ENCRYPTION_KEY in the environment before writing resume/career data.')
    }
    return plaintext // dev fallback — gracefully store plaintext when no key set (non-production only)
  }
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${ENC_MARKER}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

// Thrown when a value LOOKS encrypted (has the marker) but decryption fails.
// Callers (typically the repository layer) catch this, log an audit event,
// and surface a meaningful error to the user without leaking crypto details.
export class DecryptionError extends Error {
  constructor(reason, cause) {
    super(`resume decryption failed: ${reason}`)
    this.name = 'DecryptionError'
    this.code = 'DECRYPTION_FAILED'
    this.reason = reason // 'missing_key' | 'corrupted' | 'bad_format'
    if (cause) this.cause = cause
  }
}

export function decryptText(value) {
  if (!isEncrypted(value)) return value // plaintext / null / non-string — passthrough (legacy support)
  const key = getKey()
  if (!key) throw new DecryptionError('missing_key')
  const parts = value.split(':')
  if (parts.length < 5) throw new DecryptionError('bad_format')
  try {
    // Format: `<MARKER>:<IV_b64>:<TAG_b64>:<CT_b64>` — last 3 parts are always IV, TAG, CT.
    const ctB64 = parts.pop(); const tagB64 = parts.pop(); const ivB64 = parts.pop()
    const iv = Buffer.from(ivB64, 'base64'); const tag = Buffer.from(tagB64, 'base64'); const ct = Buffer.from(ctB64, 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch (e) {
    // GCM auth-tag mismatch (tampering) or malformed IV/CT
    throw new DecryptionError('corrupted', e)
  }
}

// Encrypt/decrypt sensitive fields on a document with a list of field paths (top-level only).
export function encryptFields(doc, fields = []) {
  if (!doc) return doc
  const out = { ...doc }
  for (const f of fields) if (out[f]) out[f] = encryptText(typeof out[f] === 'string' ? out[f] : JSON.stringify(out[f]))
  return out
}

export function decryptFields(doc, fields = []) {
  if (!doc) return doc
  const out = { ...doc }
  for (const f of fields) if (out[f] && isEncrypted(out[f])) {
    const plain = decryptText(out[f])
    // If original was JSON — attempt to parse back
    try { out[f] = JSON.parse(plain) } catch { out[f] = plain }
  }
  return out
}

export function encryptionStatus() {
  const key = getKey()
  return { enabled: !!key, source: key ? (process.env.RESUME_ENCRYPTION_KEY?.length === 64 ? 'hex' : process.env.RESUME_ENCRYPTION_KEY?.length === 44 ? 'base64' : 'passphrase') : 'none' }
}
