// Phase 6C destination pre-flight identity check — the connection-free
// counterpart to preflight-source-identity.mjs, purpose-inverted: that file
// confirms a URI/dbName is unambiguously the Emergent SOURCE (and refuses
// anything that looks like the destination); this one confirms a
// URI/dbName is unambiguously the real `jobhunter_ai_prod` DESTINATION
// (and refuses the Emergent source name, a preview/validation environment,
// or localhost).
//
// This file never imports `mongodb` and never opens a socket, by the same
// design discipline as preflight-source-identity.mjs — see
// check-destination-connectivity.mjs for the separate, explicitly-named
// LIVE check (ping + read-only document counts) that requires a real
// connection and is never performed here.

export const EXPECTED_DESTINATION_DB_NAME = 'jobhunter_ai_prod'

// Real, known, NON-destination databases in this engagement. Listed
// explicitly (not just "isn't jobhunter_ai_prod") so a failure can name
// exactly what was mistaken for the destination, rather than a bare
// "wrong name" — mirrors preflight-source-identity.mjs's
// KNOWN_NON_SOURCE_DB_NAMES, inverted.
export const KNOWN_NON_DESTINATION_DB_NAMES = new Set([
  'monorepo-init-1-jobhunter_ai', // the Emergent backup SOURCE — never the destination
  'jobhunter_ai_preview', // this engagement's own preview Atlas cluster
  'jobhunter_ai_prod_validation', // the validation Render/Atlas environment
])

const LOCALHOST_HOST_PATTERN = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?|0\.0\.0\.0)$/i

export const IDENTITY_FAILURE = Object.freeze({
  MISSING_URI: 'MISSING_URI',
  MALFORMED_URI: 'MALFORMED_URI',
  LOCALHOST_URI: 'LOCALHOST_URI',
  MISSING_DB_NAME: 'MISSING_DB_NAME',
  KNOWN_NON_DESTINATION_DB_NAME: 'KNOWN_NON_DESTINATION_DB_NAME',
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
 * `reason` is one of IDENTITY_FAILURE's values when ok is false. Never
 * throws on bad input — a malformed/missing value is a normal, expected
 * failure mode here, not an exceptional one. Never inspects a URI's
 * userinfo (credentials), so it can never leak one even in an error path.
 */
export function checkDestinationIdentityStatic({ uri, dbName, expectedDbName = EXPECTED_DESTINATION_DB_NAME } = {}) {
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
  if (KNOWN_NON_DESTINATION_DB_NAMES.has(dbName)) {
    return { ok: false, reason: IDENTITY_FAILURE.KNOWN_NON_DESTINATION_DB_NAME, details: { dbName } }
  }
  if (parsed.pathDb && parsed.pathDb !== dbName) {
    return { ok: false, reason: IDENTITY_FAILURE.AMBIGUOUS_DB_NAME, details: { uriPathDb: parsed.pathDb, suppliedDbName: dbName } }
  }
  if (dbName !== expectedDbName) {
    return { ok: false, reason: IDENTITY_FAILURE.WRONG_DB_NAME, details: { dbName, expectedDbName } }
  }
  return { ok: true, details: { host: parsed.host, dbName } }
}
