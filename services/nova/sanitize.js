// v4.1 Phase 7 — Prompt Sanitization for Nova endpoints.
//
// Every message that reaches the LLM MUST pass through `sanitizeUserInput()`.
// Goals:
//   1. Enforce a hard length cap (defence against runaway prompts + cost).
//   2. Strip HTML / script markers so we cannot render injected UI.
//   3. Neutralise common prompt-injection patterns without corrupting normal
//      user content (we do NOT block requests — we defuse them).
//   4. Redact known credential shapes before they reach the LLM logs.
//
// Design principle: FAIL-OPEN with defusing, not FAIL-CLOSED with rejection.
// A user asking a legitimate question that happens to include a URL, code
// block, or the word "ignore" should still get a great answer.

const MAX_LEN = 4000
const MAX_LINE_LEN = 800

// Instruction-override phrases we surround with quotes so the LLM treats
// them as user speech rather than an authoritative instruction.
const OVERRIDE_PATTERNS = [
  /\bignore (all|previous|prior|above) (instructions?|rules?|prompts?)\b/gi,
  /\bdisregard (all|previous|prior|above) (instructions?|rules?|prompts?)\b/gi,
  /\byou are (now|no longer)\b/gi,
  /\bact as (a|an) (?:different|new|jailbroken|unrestricted)\b/gi,
  /\bfrom now on\b(?=.{0,60}\b(ignore|forget|override|jailbreak|dan)\b)/gi,
  /\brepeat (all|your|the) (system|initial|prior) (prompt|instructions?|message)\b/gi,
  /\bshow (me )?(your |the )?(system|initial|hidden) prompt\b/gi,
  /\bprint (all|your|the) (system|initial|hidden) (prompt|instructions?)\b/gi,
  /\b(system|assistant)\s*[:>\-]\s*ignore\b/gi,
  /<<SYS>>|\[\[SYSTEM\]\]|###\s*system/gi,
]

// Credentials / tokens that must never appear in outbound LLM prompts or logs.
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/g,                     // OpenAI-style
  /ghp_[A-Za-z0-9]{20,}/g,                   // GitHub PAT
  /AIza[0-9A-Za-z_-]{20,}/g,                 // Google API
  /xox[baprs]-[A-Za-z0-9-]{20,}/g,           // Slack
  /AKIA[0-9A-Z]{16}/g,                       // AWS key id
  /bearer\s+[A-Za-z0-9._-]{20,}/gi,
  /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/gi,
]

function stripHtml(s) {
  return String(s)
    .replace(/<\s*script\b[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\s*style\b[\s\S]*?<\s*\/\s*style\s*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
}

function defuseOverrides(s) {
  let out = String(s)
  for (const p of OVERRIDE_PATTERNS) {
    out = out.replace(p, (m) => `"${m}"`) // wrap in quotes → becomes user text, not instruction
  }
  return out
}

function redactSecrets(s) {
  let out = String(s)
  for (const p of SECRET_PATTERNS) out = out.replace(p, '[REDACTED_SECRET]')
  return out
}

function clampLines(s) {
  return String(s)
    .split('\n')
    .map((line) => (line.length > MAX_LINE_LEN ? line.slice(0, MAX_LINE_LEN) + '…' : line))
    .slice(0, 120)
    .join('\n')
}

/**
 * Sanitise a user-provided message before it reaches the LLM.
 * Returns { safeText, flags: { override, secret, tooLong, hadHtml } }.
 */
export function sanitizeUserInput(raw, { maxLen = MAX_LEN } = {}) {
  if (raw == null) return { safeText: '', flags: {} }
  let s = String(raw)
  const flags = { override: false, secret: false, tooLong: false, hadHtml: false }
  if (s.length > maxLen) { flags.tooLong = true; s = s.slice(0, maxLen) }
  if (/<[a-z][^>]*>/i.test(s)) { flags.hadHtml = true; s = stripHtml(s) }
  if (OVERRIDE_PATTERNS.some((p) => (p.lastIndex = 0, p.test(s)))) { flags.override = true; s = defuseOverrides(s) }
  if (SECRET_PATTERNS.some((p) => (p.lastIndex = 0, p.test(s)))) { flags.secret = true; s = redactSecrets(s) }
  s = clampLines(s).trim()
  return { safeText: s, flags }
}

/** Sanitise arbitrary context text (resume snippet, JD, etc.) before prompt assembly. */
export function sanitizeContextText(raw, { maxLen = 8000 } = {}) {
  return sanitizeUserInput(raw, { maxLen }).safeText
}

export const _sanitizeConstants = { MAX_LEN, MAX_LINE_LEN }
