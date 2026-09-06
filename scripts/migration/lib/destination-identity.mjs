// Phase 6C destination pre-flight identity check — the connection-free
// counterpart to preflight-source-identity.mjs, purpose-inverted: that file
// confirms a URI/dbName is unambiguously the Emergent SOURCE (and refuses
// anything that looks like the destination); this one confirms a
// URI/dbName is unambiguously the real `jobhunter_ai_prod` DESTINATION
// (and refuses the Emergent source name, a preview/validation environment,
// or localhost).
//
// This file never CONNECTS to anything — no socket is ever opened, no
// DNS/SRV lookup is ever performed — see check-destination-connectivity.mjs
// for the separate, explicitly-named LIVE check that does that.
//
// It DOES import `mongodb` (a change from this file's original design,
// which parsed connection strings by hand with `new URL()` instead). That
// changed on purpose: a Sept 2026 adversarial review proved, with a real
// socket connection, that `new URL(uri).hostname` can name a materially
// different host than the one the real MongoDB driver actually connects
// to, for a URI whose authority section contains more than one unescaped
// '@' — a real, documented MongoDB connection-string footgun (e.g. an
// unescaped '@' in a password), not just a contrived attack string. Since
// this file's whole job is "tell a human, and later re-check in code,
// which destination a URI actually points at," re-implementing connection-
// string parsing by hand was the root cause — the fix is to ask the real
// driver's own parser (via `new MongoClient(uri)`, which parses the
// connection string synchronously in its constructor and performs no I/O
// at all — confirmed empirically: constructing 200 unconnected clients
// completes in well under a second with nothing left running afterward)
// instead of maintaining a second, parallel implementation that can
// silently disagree with it. See parseRealHosts() below.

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

import { MongoClient } from 'mongodb'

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

// Path-only extraction, kept exactly as before — NOT used for host
// identity any more (see parseRealHosts() below for that), only for the
// advisory "did the URI's own path disagree with the dbName you told me"
// check. This is advisory, not a security boundary: every real write in
// this codebase calls `.db(dbName)` with an explicit dbName argument, so
// the URI's path-embedded db name (if any) is never what a write actually
// uses — unlike the host, which the driver truly does derive from parsing
// the URI, with no explicit-argument override available.
function extractPathDb(uri) {
  try {
    const u = new URL(uri)
    const pathDb = u.pathname.replace(/^\//, '').split('?')[0] || null
    return pathDb || null
  } catch {
    return null
  }
}

// Parses a connection string using the REAL MongoDB driver's own parser
// (via the MongoClient constructor, which parses synchronously and
// performs no I/O — no socket, no DNS/SRV lookup; empirically confirmed:
// constructing 200 unconnected clients completes in well under a second
// with nothing left running afterward, so no close() is needed for
// instances that are never connected). Returns:
//   { kind: 'srv', srvHost }              for mongodb+srv:// URIs — the
//                                          real per-host list is only
//                                          knowable after a live SRV DNS
//                                          lookup, which this
//                                          connection-free check
//                                          deliberately never performs;
//                                          the srvHost name is exactly
//                                          what the driver will look that
//                                          up against, so it is the
//                                          correct unit of identity here.
//   { kind: 'direct', hosts: [{host,port}] } for mongodb:// URIs — every
//                                          host AND its port, in the
//                                          exact order the driver parsed
//                                          them.
//   null                                  if the driver itself cannot
//                                          parse this as a connection
//                                          string at all.
function parseRealHosts(uri) {
  let client
  try {
    client = new MongoClient(uri)
  } catch {
    return null
  }
  if (client.options.srvHost) {
    return { kind: 'srv', srvHost: client.options.srvHost }
  }
  if (!client.options.hosts || client.options.hosts.length === 0) {
    return null
  }
  return { kind: 'direct', hosts: client.options.hosts.map((h) => ({ host: h.host, port: h.port })) }
}

function isLocalhostReal(parsedHosts) {
  if (parsedHosts.kind === 'srv') return LOCALHOST_HOST_PATTERN.test(parsedHosts.srvHost)
  return parsedHosts.hosts.some((h) => LOCALHOST_HOST_PATTERN.test(h.host))
}

// The string recorded as `details.host` — in plan files, in log/error
// messages, and compared byte-for-byte between plan time and confirm time
// (see migrate.mjs's authorizeProductionMigrationWrite() and
// assertNotProduction()). Includes port for the direct (non-SRV) case —
// an adversarial review found an earlier, hostname-only comparison let a
// plan for host:27017 authorize a write against a different service on
// host:27018 of the same host name — and never silently collapses,
// reorders, or drops a multi-host seed list.
function hostIdentityString(parsedHosts) {
  if (parsedHosts.kind === 'srv') return `srv:${parsedHosts.srvHost}`
  return JSON.stringify(parsedHosts.hosts)
}

/**
 * Connection-free identity check. Returns { ok, reason?, details? }.
 * `reason` is one of IDENTITY_FAILURE's values when ok is false. Never
 * throws on bad input — a malformed/missing value is a normal, expected
 * failure mode here, not an exceptional one. Never inspects a URI's
 * userinfo (credentials), so it can never leak one even in an error path
 * — parseRealHosts() above reads only `.options.srvHost`/`.options.hosts`
 * off the driver's parsed result, never `.options.credentials` or
 * anything else userinfo-derived.
 */
export function checkDestinationIdentityStatic({ uri, dbName, expectedDbName = EXPECTED_DESTINATION_DB_NAME } = {}) {
  if (!uri || typeof uri !== 'string' || !uri.trim()) {
    return { ok: false, reason: IDENTITY_FAILURE.MISSING_URI }
  }
  const parsedHosts = parseRealHosts(uri)
  if (!parsedHosts) {
    return { ok: false, reason: IDENTITY_FAILURE.MALFORMED_URI }
  }
  if (isLocalhostReal(parsedHosts)) {
    return { ok: false, reason: IDENTITY_FAILURE.LOCALHOST_URI, details: { host: hostIdentityString(parsedHosts) } }
  }
  if (!dbName || typeof dbName !== 'string' || !dbName.trim()) {
    return { ok: false, reason: IDENTITY_FAILURE.MISSING_DB_NAME }
  }
  if (KNOWN_NON_DESTINATION_DB_NAMES.has(dbName)) {
    return { ok: false, reason: IDENTITY_FAILURE.KNOWN_NON_DESTINATION_DB_NAME, details: { dbName } }
  }
  const pathDb = extractPathDb(uri)
  if (pathDb && pathDb !== dbName) {
    return { ok: false, reason: IDENTITY_FAILURE.AMBIGUOUS_DB_NAME, details: { uriPathDb: pathDb, suppliedDbName: dbName } }
  }
  if (dbName !== expectedDbName) {
    return { ok: false, reason: IDENTITY_FAILURE.WRONG_DB_NAME, details: { dbName, expectedDbName } }
  }
  return { ok: true, details: { host: hostIdentityString(parsedHosts), dbName } }
}
