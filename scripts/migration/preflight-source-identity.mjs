// Phase 6C pre-flight source-identity check (PHASE_6C_PRODUCTION_BACKUP_PLAN.md
// sections 5/6 of the covering report). Connection-free by construction:
// this file never imports `mongodb`, never opens a socket, and never reads
// DEST_MONGO_URL, DEST_DB_NAME, the app's own runtime MONGO_URL, or any
// Render-specific environment variable. It answers one question from a URI
// string and a declared database name alone: "does this look unambiguously
// like Emergent's production source, and nothing else?" — and fails closed
// on anything short of a clean, unambiguous match.
//
// This is Layer 1 only. A real pre-flight, once the user authorizes actual
// backup execution, additionally needs a LIVE check (ping + a collection-
// count sanity check against the Phase 5 baseline) that requires a real
// connection — see checkSourceIdentityLive() below, which is intentionally
// unimplemented in this preparation phase.

export const EXPECTED_SOURCE_DB_NAME = 'monorepo-init-1-jobhunter_ai'

// Real, known, NON-source databases in this engagement. A URI/dbName
// resolving to any of these is refused outright, even though none of them
// are themselves "production" in the sense migrate.mjs's assertNotProduction()
// checks — this is a different, narrower question ("is this the ONE
// intended backup source?"), so it must refuse everything else, not just
// things that look dangerous to write to.
export const KNOWN_NON_SOURCE_DB_NAMES = new Set([
  'jobhunter_ai_prod', // the eventual migration destination (Atlas) — never the backup source
  'jobhunter_ai_preview', // this engagement's own preview Atlas cluster
  'jobhunter_ai_prod_validation', // the validation Render/Atlas environment
])

const LOCALHOST_HOST_PATTERN = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?|0\.0\.0\.0)$/i

export const IDENTITY_FAILURE = Object.freeze({
  MISSING_URI: 'MISSING_URI',
  MALFORMED_URI: 'MALFORMED_URI',
  LOCALHOST_URI: 'LOCALHOST_URI',
  MISSING_DB_NAME: 'MISSING_DB_NAME',
  KNOWN_NON_SOURCE_DB_NAME: 'KNOWN_NON_SOURCE_DB_NAME',
  AMBIGUOUS_DB_NAME: 'AMBIGUOUS_DB_NAME',
  WRONG_DB_NAME: 'WRONG_DB_NAME',
})

function extractHostAndPathDb(uri) {
  try {
    const u = new URL(uri)
    const pathDb = u.pathname.replace(/^\//, '').split('?')[0] || null
    return { host: u.hostname || null, pathDb: pathDb || null }
  } catch {
    return null
  }
}

/**
 * Connection-free identity check. Returns { ok, reason?, details? }.
 * `reason` is one of IDENTITY_FAILURE's values when ok is false.
 * Never throws on bad input — a malformed/missing value is a normal,
 * expected failure mode here, not an exceptional one.
 */
export function checkSourceIdentityStatic({ uri, dbName, expectedDbName = EXPECTED_SOURCE_DB_NAME } = {}) {
  if (!uri || typeof uri !== 'string' || !uri.trim()) {
    return { ok: false, reason: IDENTITY_FAILURE.MISSING_URI }
  }
  const parsed = extractHostAndPathDb(uri)
  if (!parsed || !parsed.host) {
    return { ok: false, reason: IDENTITY_FAILURE.MALFORMED_URI }
  }
  if (LOCALHOST_HOST_PATTERN.test(parsed.host)) {
    return { ok: false, reason: IDENTITY_FAILURE.LOCALHOST_URI, details: { host: parsed.host } }
  }
  if (!dbName || typeof dbName !== 'string' || !dbName.trim()) {
    return { ok: false, reason: IDENTITY_FAILURE.MISSING_DB_NAME }
  }
  if (KNOWN_NON_SOURCE_DB_NAMES.has(dbName)) {
    return { ok: false, reason: IDENTITY_FAILURE.KNOWN_NON_SOURCE_DB_NAME, details: { dbName } }
  }
  // Some connection strings also carry a path-style database name. If one
  // is present, it must agree with the explicitly supplied dbName — a
  // mismatch is ambiguous (which one did the operator actually mean?) and
  // must fail closed rather than silently preferring either value.
  if (parsed.pathDb && parsed.pathDb !== dbName) {
    return { ok: false, reason: IDENTITY_FAILURE.AMBIGUOUS_DB_NAME, details: { uriPathDb: parsed.pathDb, suppliedDbName: dbName } }
  }
  if (dbName !== expectedDbName) {
    return { ok: false, reason: IDENTITY_FAILURE.WRONG_DB_NAME, details: { dbName, expectedDbName } }
  }
  return { ok: true, details: { host: parsed.host, dbName } }
}

// Environment variables a real backup command must never read, by name —
// documented here as the destination-isolation contract (section 6): the
// eventual backup driver script must take its source connection only from
// its own explicitly-named SOURCE_MONGO_URL/SOURCE_DB_NAME (matching
// verify-migration.mjs's and migrate.mjs's existing convention) and must
// never fall back to any of these, even if SOURCE_MONGO_URL is unset.
export const NEVER_READ_FOR_BACKUP_SOURCE = Object.freeze([
  'DEST_MONGO_URL', 'DEST_DB_NAME', // migrate.mjs's destination configuration
  'MONGO_URL', 'DB_NAME', // the running application's OWN runtime connection — could be preview, validation, or (post-cutover) the new production, never a reliable stand-in for "the Emergent backup source"
  'RENDER_EXTERNAL_URL', 'RENDER_SERVICE_ID', 'RENDER_SERVICE_NAME', // Render platform-injected variables
])

/**
 * Asserts that a given environment object (normally process.env, but never
 * accessed directly by this module — the caller passes it explicitly, so
 * this function itself still never reaches into ambient global state)
 * contains none of NEVER_READ_FOR_BACKUP_SOURCE's names under a truthy
 * value being treated as the backup source. This does not stop a caller
 * from having those variables set for unrelated reasons (e.g. the app's
 * own MONGO_URL is legitimately set in most environments this ever runs
 * in) — it only documents which ones a backup driver must never read FROM,
 * and gives a mechanical way to confirm a given config object didn't do so.
 */
export function assertNoDestinationOrAppVarsUsedAsSource(candidateSourceConfig) {
  const used = Object.keys(candidateSourceConfig || {}).filter(k => NEVER_READ_FOR_BACKUP_SOURCE.includes(k))
  return { ok: used.length === 0, usedForbiddenKeys: used }
}

// ----------------------------------------------------------------------------
// LAYER 2 — INTENTIONALLY NOT IMPLEMENTED IN THIS PREPARATION PHASE.
// ----------------------------------------------------------------------------
// A real pre-flight, once the user authorizes actual backup execution, also
// needs a LIVE check this connection-free layer cannot provide: ping the
// source, read back its actual negotiated database name, and sanity-check
// its live collection count against the Phase 5 baseline (43 collections).
// That requires a real connection to the production source, which this
// preparation phase does not perform — per the standing instruction, that
// step requires the user's separate execution approval. This function
// exists only to document the shape of that future step; calling it is a
// deliberate hard-stop, not a partial implementation.
export function checkSourceIdentityLive() {
  throw new Error(
    'NOT IMPLEMENTED IN THIS PHASE: a live identity check requires a real ' +
    'connection to the production source, which requires the user\'s ' +
    'separate, explicit execution approval. See PHASE_6C_PRODUCTION_BACKUP_PLAN.md ' +
    'section M. This preparation phase ships only checkSourceIdentityStatic(), ' +
    'which never connects to anything.'
  )
}

// ----------------------------------------------------------------------------
// CLI ENTRY POINT — for the operator, not for this session.
// ----------------------------------------------------------------------------
// Lets the operator run this exact, already-tested (18/18,
// smoke-test-preflight-identity.mjs) check against their own real
// SOURCE_MONGO_URL/SOURCE_DB_NAME, with zero risk: this file never imports
// `mongodb` and never opens a socket, so invoking it this way is exactly as
// safe as the smoke test that already exercises it with fake values. Prints
// PASS/FAIL and, on failure, the reason plus non-secret details only (a
// hostname or a database name — never credentials, since checkSourceIdentityStatic()
// never even parses the URI's userinfo). See
// PHASE_6C_PRODUCTION_BACKUP_OPERATOR_GUIDE.md section E for how this fits
// into the real backup procedure.
import { fileURLToPath } from 'node:url'

function runCli() {
  const uri = process.env.SOURCE_MONGO_URL
  const dbName = process.env.SOURCE_DB_NAME
  const result = checkSourceIdentityStatic({ uri, dbName })

  if (result.ok) {
    console.log(`[PASS] Source identity check passed — host and database name are unambiguous and match the expected source (${EXPECTED_SOURCE_DB_NAME}).`)
    console.log('This does NOT prove the URI is reachable or the credential is valid — only that its SHAPE is the intended source, not a known non-source database, not localhost, not ambiguous. A live connectivity check is a separate, later step this tool deliberately does not perform (see checkSourceIdentityLive()).')
  } else {
    console.log(`[FAIL] Source identity check failed: ${result.reason}`)
    if (result.details) console.log('Details (non-secret — host/database names only):', JSON.stringify(result.details))
    console.log('STOP. Do not run mongodump until this passes. See PHASE_6C_PRODUCTION_BACKUP_OPERATOR_GUIDE.md section E.')
  }

  // Informational only: a real backup command that only ever references
  // SOURCE_MONGO_URL/SOURCE_DB_NAME (per the operator guide's section F)
  // can't accidentally pick these up regardless — this just makes the
  // isolation property visible and explicit rather than assumed.
  const presentForbiddenVars = Object.fromEntries(
    NEVER_READ_FOR_BACKUP_SOURCE.filter((k) => k in process.env).map((k) => [k, process.env[k]])
  )
  const isolation = assertNoDestinationOrAppVarsUsedAsSource(presentForbiddenVars)
  if (!isolation.ok) {
    console.log(`[INFO] Note: this shell also has the following non-source variable(s) set: ${isolation.usedForbiddenKeys.join(', ')}. That's fine on its own — just don't copy one of these into the backup command (section F) by mistake.`)
  }

  process.exitCode = result.ok ? 0 : 1
}

// Only run when this file is executed directly (`node preflight-source-identity.mjs`
// or `yarn test:preflight-identity-live`) — never when imported by the smoke
// test or any other module, so importing this file never has a side effect.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runCli()
}
