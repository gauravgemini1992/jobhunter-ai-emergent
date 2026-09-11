#!/usr/bin/env node
// Regression guard for the Sept 2026 Emergent-exit security audit finding: encryptText()
// (services/security/encryption.js) used to silently pass PII through as plaintext whenever
// RESUME_ENCRYPTION_KEY was missing, with no distinction between "local dev, no key needed"
// and "production, key is genuinely required." That meant a misconfigured production
// deployment (env var simply not set) would silently start storing plaintext resumes/career
// data instead of failing loudly — the worst possible failure mode for the audit's own
// "single highest-consequence" env var.
//
// The fix: encryptText() now throws when NODE_ENV === 'production' and no key is configured,
// and otherwise behaves exactly as before (dev-mode plaintext fallback outside production,
// normal AES-256-GCM round-trip whenever a key IS present, regardless of NODE_ENV).
//
// This is a real functional test (not just a static pattern match) because encryption.js is a
// small, dependency-free module (only Node's built-in `crypto`) that is cheap and safe to
// actually import and exercise directly, unlike route.js's cors() helper (see the companion
// safe-cors-default.mjs, which stays static for that reason).
//
// Usage: node tests/security/no-plaintext-resume-fallback.mjs
// Exit code 0 = all assertions passed, 1 = at least one failed.

const ORIGINAL_NODE_ENV = process.env.NODE_ENV
const ORIGINAL_KEY = process.env.RESUME_ENCRYPTION_KEY

let failures = 0
function ok(cond, label) {
  if (cond) { console.log(`ok — ${label}`) }
  else { failures++; console.error(`FAIL — ${label}`) }
}

function restoreEnv() {
  if (ORIGINAL_NODE_ENV === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = ORIGINAL_NODE_ENV
  if (ORIGINAL_KEY === undefined) delete process.env.RESUME_ENCRYPTION_KEY
  else process.env.RESUME_ENCRYPTION_KEY = ORIGINAL_KEY
}

try {
  // encryption.js reads process.env at call time (not at import time), so one dynamic import
  // can be reused across all cases below — each case just mutates env immediately before calling.
  const { encryptText, decryptText, isEncrypted, DecryptionError } = await import('../../services/security/encryption.js')

  // --- Case A: production + no key => must throw, never silently return plaintext ---
  delete process.env.RESUME_ENCRYPTION_KEY
  process.env.NODE_ENV = 'production'
  {
    let threw = false
    try { encryptText('sensitive resume text') } catch (e) { threw = true }
    ok(threw, 'production + missing RESUME_ENCRYPTION_KEY: encryptText() throws instead of returning plaintext')
  }

  // --- Case B: non-production + no key => existing dev fallback preserved ---
  delete process.env.RESUME_ENCRYPTION_KEY
  process.env.NODE_ENV = 'development'
  {
    const out = encryptText('sensitive resume text')
    ok(out === 'sensitive resume text', 'development + missing key: dev fallback still returns plaintext unchanged (no regression)')
  }
  process.env.NODE_ENV = undefined
  delete process.env.NODE_ENV
  {
    const out = encryptText('sensitive resume text')
    ok(out === 'sensitive resume text', 'NODE_ENV unset + missing key: dev fallback still returns plaintext unchanged (no regression)')
  }

  // --- Case C: production + a real key configured => normal encryption, no throw ---
  process.env.NODE_ENV = 'production'
  process.env.RESUME_ENCRYPTION_KEY = 'a'.repeat(64) // valid 32-byte hex key
  {
    let threw = false
    let encrypted
    try { encrypted = encryptText('sensitive resume text') } catch (e) { threw = true }
    ok(!threw, 'production + valid key configured: encryptText() does not throw')
    ok(typeof encrypted === 'string' && isEncrypted(encrypted), 'production + valid key: output is recognized as encrypted (ncj:aes-256-gcm:v1 marker)')
    ok(encrypted !== 'sensitive resume text', 'production + valid key: plaintext is not stored verbatim')
    const roundTrip = decryptText(encrypted)
    ok(roundTrip === 'sensitive resume text', 'production + valid key: decryptText() round-trips back to the original plaintext')
  }

  // --- Case D: round trip also works with a base64 key and a passphrase key, any NODE_ENV ---
  process.env.NODE_ENV = 'test'
  process.env.RESUME_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
  {
    const enc = encryptText('another secret value')
    ok(decryptText(enc) === 'another secret value', 'base64-format key: round trip works')
  }
  process.env.RESUME_ENCRYPTION_KEY = 'a long human passphrase, not exactly 32 bytes'
  {
    const enc = encryptText('yet another secret value')
    ok(decryptText(enc) === 'yet another secret value', 'passphrase-format key (SHA-256 derived): round trip works')
  }

  // --- Case E: tamper detection is unaffected by this change (existing behavior, locked in) ---
  process.env.RESUME_ENCRYPTION_KEY = 'a'.repeat(64)
  {
    const enc = encryptText('tamper me')
    const parts = enc.split(':')
    // Flip the last character of the ciphertext segment to corrupt it.
    const ct = parts[parts.length - 1]
    const corruptedLastChar = ct[ct.length - 1] === 'A' ? 'B' : 'A'
    parts[parts.length - 1] = ct.slice(0, -1) + corruptedLastChar
    const corrupted = parts.join(':')
    let threw = false
    let isDecryptionError = false
    try { decryptText(corrupted) } catch (e) { threw = true; isDecryptionError = e instanceof DecryptionError }
    ok(threw && isDecryptionError, 'tampered ciphertext: decryptText() throws DecryptionError (GCM auth-tag check still enforced)')
  }

  // --- Case F: empty/null/non-string values are still passed through untouched, any env ---
  process.env.NODE_ENV = 'production'
  ok(encryptText('') === '', 'production: empty string is passed through unchanged, never throws')
  ok(encryptText(null) === null, 'production: null is passed through unchanged, never throws')
  ok(encryptText(undefined) === undefined, 'production: undefined is passed through unchanged, never throws')

} catch (e) {
  console.error('Unexpected error while running this test file itself:', e)
  failures++
} finally {
  restoreEnv()
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll no-plaintext-resume-fallback assertions passed.')
process.exit(0)
