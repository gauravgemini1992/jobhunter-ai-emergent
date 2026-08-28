// v4.1 Phase 7 — PII redaction for logs.
// Security audit (SEC-004) hardened version — see notes at bottom.

const SECRET_KEYS = new Set([
  'password', 'passcode', 'pin', 'otp', 'secret', 'token', 'accesstoken',
  'refreshtoken', 'apikey', 'api_key', 'authorization', 'cookie',
  'session', 'sessionid', 'session_id', 'x-api-key', 'x-clerk-auth',
  'clerk_session', 'bearer', 'jwt',
])

const EMAIL_RE = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*(@)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE_RE = /\+?\d[\d\s\-().]{8,}\d/g
const LONG_TOKEN_RE = /\b[A-Za-z0-9_-]{40,}\b/g
// Common short secret shapes we still want to catch.
const OPENAI_RE  = /sk-[A-Za-z0-9]{10,}/g
const AWS_RE     = /AKIA[0-9A-Z]{16}/g
const BEARER_RE  = /bearer\s+[A-Za-z0-9._-]{16,}/gi
const RESUME_KEYS = new Set(['resume_text', 'resumetext', 'resume', 'jobdescription', 'jd', 'raw_text'])

export function redactString(s) {
  if (typeof s !== 'string' || !s) return s
  return s
    .replace(EMAIL_RE, (_m, a) => `${a}***@***.***`)
    .replace(OPENAI_RE, '[REDACTED_SECRET]')
    .replace(AWS_RE, '[REDACTED_SECRET]')
    .replace(BEARER_RE, 'Bearer [REDACTED]')
    .replace(LONG_TOKEN_RE, (m) => `[TOKEN:${m.length}]`)
    .replace(PHONE_RE, (m) => m.replace(/\d/g, '*'))
}

export function redactMeta(meta, { maxDepth = 3 } = {}) {
  if (!meta || typeof meta !== 'object') return meta
  const walk = (val, depth) => {
    if (depth > maxDepth) return '[Truncated]'
    if (val == null) return val
    if (Array.isArray(val)) return val.slice(0, 20).map((v) => walk(v, depth + 1))
    if (typeof val === 'string') return redactString(val)
    if (typeof val === 'object') {
      const out = {}
      for (const [k, v] of Object.entries(val)) {
        const kl = String(k).toLowerCase()
        if (SECRET_KEYS.has(kl)) { out[k] = '[REDACTED]'; continue }
        if (RESUME_KEYS.has(kl)) {
          // SEC-004: drop resume content entirely — even a 40-char head can leak name/email.
          const s = typeof v === 'string' ? v : ''
          out[k] = s ? `[RESUME_TEXT len=${s.length}]` : v
          continue
        }
        out[k] = walk(v, depth + 1)
      }
      return out
    }
    return val
  }
  return walk(meta, 0)
}
