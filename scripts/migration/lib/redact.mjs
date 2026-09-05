// Credential/PII hygiene helpers for the migration tool.
//
// `sanitizeMongoErrorMessage` mirrors (does not import — see index-plan.mjs
// for why this tool duplicates rather than reaches into mongo.client.js)
// the app's own `sanitizeMongoErrorMessage()` pattern: strip a known raw
// URI if it appears verbatim, then strip anything shaped like
// "user:pass@" regardless of source.
//
// `scanForSecrets` is the independent detector the migration tool's own
// security test (section 10 of the Phase 6B brief) runs against every log
// line, manifest, and report file the tool produces — it is deliberately
// broader/paranoid than what the tool itself tries to avoid emitting, so
// it can catch a mistake in the tool's own code, not just confirm the
// tool's own redaction worked.

export function sanitizeMongoErrorMessage(message, knownUris = []) {
  let out = String(message ?? '')
  for (const uri of knownUris) {
    if (uri) out = out.split(uri).join('[REDACTED_URI]')
  }
  out = out.replace(/[^\s@/]+:[^\s@/]+@/g, '[REDACTED_CREDENTIALS]@')
  return out
}

// Patterns considered a leaked secret or PII if found in migration tool
// output. Each entry: { name, pattern, allow? } — `allow` is an optional
// predicate on the full match to permit a known-safe false-positive shape
// (e.g. a synthetic fixture email on a reserved test domain).
const RESERVED_TEST_EMAIL_DOMAINS = /@[a-z0-9.-]+\.(test|invalid|example)$/i

const SECRET_PATTERNS = [
  { name: 'mongodb_uri_with_credentials', pattern: /mongodb(\+srv)?:\/\/[^\s'"]*:[^\s'"]*@[^\s'"]+/gi },
  { name: 'generic_uri_with_credentials', pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s'"/@]+:[^\s'"/@]+@[^\s'"]+/gi },
  { name: 'aws_access_key_id', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'clerk_secret_key', pattern: /\bsk_(live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'clerk_publishable_key', pattern: /\bpk_(live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'razorpay_key', pattern: /\brzp_(live|test)_[A-Za-z0-9]{10,}\b/g },
  { name: 'generic_bearer_token', pattern: /\bBearer\s+[A-Za-z0-9\-_.]{20,}\b/g },
  { name: 'private_key_block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    name: 'email_address',
    pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    allow: (match) => RESERVED_TEST_EMAIL_DOMAINS.test(match),
  },
  { name: 'phone_number_like', pattern: /\+?\d[\d\s\-().]{8,}\d/g },
  {
    name: 'assignment_style_secret',
    pattern: /\b(password|passwd|api[_-]?key|secret|token|encryption[_-]?key)\b\s*[:=]\s*['"][^'"\s]{6,}['"]/gi,
  },
]

// Scans arbitrary text (a log line, a file's full contents, a JSON
// manifest serialized to string) for anything secret-or-PII-shaped.
// Returns an array of findings: { name, sample, index }. `sample` is
// truncated and never includes surrounding context, since this function's
// own output may itself end up in a test report — but it exists precisely
// to be zero findings, not to safely carry the secret forward, so callers
// must still treat a non-empty result as a failure to fix, not content to
// display.
export function scanForSecrets(text) {
  const hay = String(text ?? '')
  const findings = []
  for (const { name, pattern, allow } of SECRET_PATTERNS) {
    pattern.lastIndex = 0
    let m
    while ((m = pattern.exec(hay))) {
      const match = m[0]
      if (allow && allow(match)) continue
      findings.push({ name, sample: match.slice(0, 12) + (match.length > 12 ? '…[truncated]' : ''), index: m.index })
      if (pattern.lastIndex === m.index) pattern.lastIndex++ // guard against zero-width infinite loop
    }
  }
  return findings
}

export function assertNoSecrets(text, context) {
  const findings = scanForSecrets(text)
  if (findings.length > 0) {
    const names = [...new Set(findings.map(f => f.name))].join(', ')
    throw new Error(`Secret/PII scan failed${context ? ` (${context})` : ''}: found ${findings.length} match(es) of type(s): ${names}`)
  }
  return true
}
