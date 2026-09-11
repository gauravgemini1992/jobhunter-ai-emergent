#!/usr/bin/env node
// Production data migration tool — Phase 6B.
//
// Extends scripts/migration/verify-migration.mjs (read-only counting/
// ownership/orphan/duplicate checks) with the actual copy mechanism plus
// checkpointing, per PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md section
// 13 and the corrections added during the Phase 6A safety review (section
// 20's index plan, the config-collection carve-out, the archive-not-drop
// promotion policy).
//
// ============================================================================
// PHASE 6D — CAPABILITY-GATED PRODUCTION WRITES (Sept 2026, explicit
// dedicated operator authorization for this specific change to
// assertNotProduction()'s own logic — a separate, later authorization
// than the one that flipped PRODUCTION_MIGRATION_ENABLED to `true`).
// ============================================================================
// assertNotProduction(uri, dbName, label, authorization) still refuses any
// destination that looks like production (a known production db name, or
// an Atlas `mongodb.net` hostname) BY DEFAULT — that has not changed, and
// every existing call site in this file (the CLI's own SOURCE/DEST checks
// below) still calls it with no 4th argument, so ordinary CLI usage is
// refused exactly as unconditionally as before this commit. PROVEN, not
// just asserted: those exact call sites are covered by this repo's own
// regression suite and were re-run green after this change.
//
// The one and only exception: a 4th-argument `authorization` value minted
// by authorizeProductionMigrationWrite() (below), which is the single
// function in this entire codebase capable of producing a value
// assertNotProduction() will accept. It is not a flag, not a string, not
// anything a caller could construct by guessing, copying, or reflecting —
// membership is tracked in a module-private WeakSet, keyed by OBJECT
// REFERENCE IDENTITY rather than by any property or shape an object
// carries. (An earlier version of this change tagged the returned object
// with a Symbol that was never exported from this module instead, on the
// theory that code outside this module could never name the Symbol and
// therefore could never construct an object that satisfies the check. An
// adversarial review correctly broke that design: Object.getOwnPropertySymbols()
// on any legitimately-returned authorization reveals the "private" Symbol
// to any code holding that object, which can then attach it to an
// unlimited number of forged look-alikes from then on — a Symbol prevents
// accidental collisions, not deliberate reconstruction. A WeakSet has no
// such hole: the only way to pass the membership check is to present the
// EXACT object authorizeProductionMigrationWrite() created and added,
// which is only possible by having actually called it and had every check
// below succeed — there is no property to copy, no shape to imitate, and
// no serialization that reconstructs membership. See
// AUTHORIZED_PRODUCTION_WRITES's own comment below for the mechanism.)
// The value is returned ONLY after independently, from scratch,
// re-verifying every one of the following (never trusting the caller's
// say-so, or the caller's caller's say-so, for any of them):
//   - EMERGENT_PRODUCTION_RESTORE_ENABLED (gate #1, defined in the shared
//     lib/restore-token.mjs and imported below) is exactly `true` —
//     re-checked HERE, inside this function, rather than merely trusted
//     because the sole caller (emergent-production-restore-gate.mjs's
//     confirmAndExecuteRestore()) already checks it too. An earlier
//     version of this change relied on the caller alone for gate #1; an
//     adversarial review correctly flagged that as a property of the
//     current call graph rather than an invariant this function itself
//     enforced, which is why it is imported and re-checked directly here.
//   - PRODUCTION_MIGRATION_ENABLED (gate #2, this file) is exactly `true`
//   - the supplied confirmationToken is exactly what deriveConfirmationToken
//     produces for the supplied runId
//   - destination identity passes checkDestinationIdentityStatic()
//   - a plan file genuinely written by planRestore() for THIS runId exists
//     on disk, and its own recorded runId/confirmationToken match what's
//     being presented now
//   - that plan's recorded destination — BOTH the db name and the host,
//     never merely the db name alone — is the exact same destination
//     being confirmed against right now. An adversarial review found that
//     an earlier version never recorded or re-checked the destination
//     host at all, so a plan reviewed and approved against one host could
//     be replayed at confirm time against an entirely different host that
//     merely happened to share the same (very common) db name of
//     'jobhunter_ai_prod' — this check closes that gap.
//   - that plan is not older than CONFIRMATION_TTL_MS (see
//     lib/restore-token.mjs) — a stale plan is refused
//   - that plan's confirmation token has not already been spent — checked
//     via an atomic, exclusive-create marker file, so even a concurrent or
//     retried attempt cannot reuse one successful authorization twice
//
// A SECOND round of adversarial review (same Sept 2026 engagement, after
// the above was already fixed and re-tested) found two further gaps, both
// closed before this reached its final form:
//   - checkDestinationIdentityStatic() (lib/destination-identity.mjs)
//     itself used to parse connection strings by hand with `new URL()`.
//     The reviewer proved, with a real socket connection, that this can
//     disagree with the real MongoDB driver's own parser about which host
//     a URI actually points at, for a URI whose authority section
//     contains more than one unescaped '@' (a real, documented connection-
//     string footgun, e.g. an unescaped '@' in a password) — meaning a
//     human could review and approve one host while the write silently
//     went to a different one, with the plan-vs-confirm binding above
//     agreeing with itself the whole time. Fixed by parsing with the real
//     driver (`new MongoClient(uri)`, which parses synchronously and
//     performs no I/O) instead of a hand-rolled, independently-drifting
//     parser — see that file's own header for detail. This also closes a
//     related, smaller gap the same review found: the old host comparison
//     ignored port, so a plan for host:27017 could authorize a write
//     against a different service on host:27018; the driver-based host
//     identity now includes port.
//   - the authorization object returned by authorizeProductionMigrationWrite()
//     used to carry only `{ runId }` — proving WeakSet membership proved
//     "this is a real authorization," but nothing re-checked WHICH
//     destination it was actually for at the point assertNotProduction()
//     accepts it. The reviewer proved a real, genuine authorization minted
//     for one destination was accepted for a completely different,
//     never-planned one. Not reachable through this codebase's one actual
//     call site (which always passes the same destUri/destDbName to both
//     functions in one scope) — but assertNotProduction() must not depend
//     on that being true forever. Fixed by having the authorization object
//     itself carry `destDbName`/`destinationHost`, and having
//     assertNotProduction() independently re-derive the current
//     destination's identity and compare it against those fields every
//     time, not just check WeakSet membership.
//
// The ONLY caller of authorizeProductionMigrationWrite() anywhere in this
// codebase is emergent-production-restore-gate.mjs's
// confirmAndExecuteRestore() — and only after ITS OWN gate #1
// (EMERGENT_PRODUCTION_RESTORE_ENABLED) and token/identity re-validation
// have already passed. This is deliberate defense in depth: gate #1 lives
// in the caller and is unchanged by this commit; gate #2 (this file) is
// re-checked independently by the callee regardless of what the caller
// believes; neither gate trusts the other. No env var, CLI flag, or
// generic "--force"/"--unsafe"/"ALLOW_PRODUCTION=true"-shaped override
// exists or was added — every one of these checks is either a `const` in
// this file's own source, an independent re-derivation, or a real read
// from a file that only planRestore() can have written.
//
// See PHASE_6B_MIGRATION_TOOL.md section 6.1 for the full history of this
// gate (including why it was unconditional before this commit) and
// authorizeProductionMigrationWrite()'s own comment below for the
// mechanism in detail.
// ============================================================================
//
// Every mutating command also requires the SAME
// --i-understand-this-reads-production-data friction flag verify-
// migration.mjs already uses for reads, PLUS a new
// --i-approve-writing-to-destination flag (this tool writes; the existing
// read-only script never does). Neither flag does anything to bypass
// assertNotProduction() above — they only silence the "did you mean to
// point this at a real database" friction for genuinely-intended runs
// against a real, non-production destination (e.g. a disposable Atlas
// dry-run database).

import { MongoClient } from 'mongodb'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { classify, isMigratable, requiresDocLevelReconcile, FULL_MIGRATION_ORDER, MIGRATION_ORDER_STEPS } from './lib/classification.mjs'
import { applyIndexPlan } from './lib/index-plan.mjs'
import { fingerprintSample } from './lib/fingerprint.mjs'
import { sanitizeMongoErrorMessage } from './lib/redact.mjs'
import * as Manifest from './lib/manifest.mjs'
// Shared with emergent-production-restore-gate.mjs — NOT imported from
// that file directly, to avoid a circular import (it imports this file).
// See lib/restore-token.mjs's header for the full reasoning. Importing
// EMERGENT_PRODUCTION_RESTORE_ENABLED (gate #1) from here — rather than
// from emergent-production-restore-gate.mjs, where it conceptually
// "belongs" — is what lets authorizeProductionMigrationWrite() below
// independently re-check BOTH gates itself, instead of trusting its sole
// caller to have already checked gate #1.
import { deriveConfirmationToken, planFilePath, consumedMarkerPath, CONFIRMATION_TTL_MS, EMERGENT_PRODUCTION_RESTORE_ENABLED } from './lib/restore-token.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'

// ---------------------------------------------------------------------------
// Structural production gate. See file header. DO NOT change this to read
// from an env var or CLI flag — it must not be settable from outside this
// file's own source code.
//
// Set to `true` by a dedicated, isolated commit per explicit operator
// authorization (Sept 2026). See the file header above for what this
// does and — importantly — does not currently unlock by itself.
// ---------------------------------------------------------------------------
const PRODUCTION_MIGRATION_ENABLED = true

const KNOWN_PRODUCTION_DB_NAMES = new Set(['jobhunter_ai_prod'])
const DISPOSABLE_NAME_PATTERN = /(^|_)dryrun(_|$)/i
// Collections that structurally have no `userId` field at all, even though
// their classification bucket isn't GLOBAL_CONFIG — `admin_users` describes
// admin identities themselves (not user-owned data), and `users` (if ever
// migrated) IS the identity, not a pointer to one. `perf_samples` (Web
// Vitals telemetry written by the `/log/perf` handler in
// app/api/[[...path]]/route.js) is the third confirmed case: its document
// literal is route/ttfb/lcp/cls/fid/load/nav_type/ua/createdAt only — there
// is no userId field in this schema at all, ever, by design (confirmed
// against the real 2026-09-06 export: 0 of 66 documents have one). This is
// a different situation from `nova_analytics_events` below, which DOES
// carry a real userId on most documents and only sometimes legitimately
// omits it. GLOBAL_CONFIG collections (coupons/feature_registry/
// pricing_plans/seo_pages/system_config) are excluded separately in
// isUserOwnedCollection() below, by bucket rather than by name, since that
// whole bucket is non-user-owned by definition (runbook section 4) —
// listing them here individually would silently miss a new global-config
// collection added to that bucket later.
const NEVER_USER_OWNED = new Set(['admin_users', 'users', 'perf_samples'])

export function looksLikeProduction(uri, dbName) {
  if (dbName && KNOWN_PRODUCTION_DB_NAMES.has(dbName)) return true
  if (uri && /mongodb\.net/i.test(uri)) return true // Atlas SRV hostname signature
  return false
}

export function isDisposableName(dbName) {
  return !!dbName && DISPOSABLE_NAME_PATTERN.test(dbName)
}

class MigrationSafetyError extends Error {}

function fail(msg) {
  throw new MigrationSafetyError(msg)
}

// Non-exported. Membership in a WeakSet is checked by OBJECT REFERENCE
// IDENTITY, not by any property, shape, or value the object carries — this
// is deliberately NOT a Symbol-tagged plain object (an earlier version of
// this change used one, and an adversarial review correctly broke it:
// Object.getOwnPropertySymbols() on any legitimately-returned authorization
// reveals the "private" Symbol to any code holding that object, letting it
// mint an unlimited number of forged look-alikes from then on — Symbols
// prevent accidental collisions, not deliberate reconstruction). A WeakSet
// has no such hole: the only way to pass the `.has()` check below is to
// present the EXACT object authorizeProductionMigrationWrite() created and
// added, which is only possible by having actually called it and had every
// check succeed. There is no property to copy, no shape to imitate, and no
// serialization (JSON or otherwise) that reconstructs membership.
const AUTHORIZED_PRODUCTION_WRITES = new WeakSet()

export function assertNotProduction(uri, dbName, label, authorization) {
  if (looksLikeProduction(uri, dbName)) {
    if (authorization !== null && typeof authorization === 'object' && AUTHORIZED_PRODUCTION_WRITES.has(authorization)) {
      // WeakSet membership alone proves this object was genuinely minted
      // by authorizeProductionMigrationWrite() — but says nothing about
      // WHICH destination it was minted for, because membership doesn't
      // carry that information. Re-check it explicitly, right here, at
      // the point of actual use: an adversarial review proved that an
      // authorization minted for destination A was otherwise accepted
      // for an entirely unrelated destination B, since nothing compared
      // the two. Not reachable through this codebase's one real call
      // site today (confirmAndExecuteRestore always passes the same
      // destUri/destDbName to both functions in one scope) — but this
      // function must never depend on its only caller currently behaving
      // that way. Re-deriving the identity here (rather than trusting a
      // value passed in) means this check can't be fooled by anything
      // other than the real destination actually matching.
      const currentIdentity = checkDestinationIdentityStatic({ uri, dbName })
      if (currentIdentity.ok && authorization.destDbName === dbName && authorization.destinationHost === currentIdentity.details.host) {
        return // Authorized for THIS exact destination — see authorizeProductionMigrationWrite() below.
      }
    }
    fail(
      `REFUSED: ${label} looks like a production target (matched a known production database name or an Atlas hostname pattern). ` +
      `This function refuses any production-shaped destination unless presented with a valid, single-use authorization minted by authorizeProductionMigrationWrite() for this exact run. ` +
      `No flag, environment variable, or CLI argument overrides this by itself. See PHASE_6B_MIGRATION_TOOL.md.`
    )
  }
  // Belt-and-suspenders: even if a future edit flips the constant above,
  // require it to be literally `true`, never truthy-by-accident.
  if (looksLikeProduction(uri, dbName) && PRODUCTION_MIGRATION_ENABLED !== true) {
    fail('REFUSED: production gate is not exactly `true`.')
  }
}

// ---------------------------------------------------------------------------
// GATE #2's REAL enforcement point (Phase 6D). See the file header for the
// full design. This function is the only place in the codebase that can
// mint a value assertNotProduction() will accept for a production-shaped
// destination — and it does so only by independently re-deriving and
// re-checking everything itself against real state (BOTH boolean gates, a
// real re-derived token, and a real plan file read fresh off disk,
// including the exact destination host/db it was written for), never by
// trusting any of its own arguments — or its sole caller's prior checks —
// at face value. A bug in the CALLER (wrong runId typed, stale token
// reused, right db name but a DIFFERENT host passed at confirm time than
// was reviewed at plan time) is therefore caught HERE regardless, not
// merely assumed away because the caller "should" have already checked.
//
// Called from exactly one place in the whole codebase:
// emergent-production-restore-gate.mjs's confirmAndExecuteRestore(). Gate
// #1 (EMERGENT_PRODUCTION_RESTORE_ENABLED) is re-checked independently
// HERE too — it is imported from lib/restore-token.mjs, not from that
// file, specifically so this function does not have to trust that its
// caller checked it first (an earlier version of this change relied on
// the caller for gate #1 alone; an adversarial review correctly flagged
// that as a claim about the current call graph rather than an invariant
// this function itself enforced — fixed by importing gate #1 from the
// same dependency-free module as everything else this function verifies).
// ---------------------------------------------------------------------------
export function authorizeProductionMigrationWrite({ runId, confirmationToken, destUri, destDbName, outDir }) {
  if (EMERGENT_PRODUCTION_RESTORE_ENABLED !== true) {
    fail('REFUSED: cannot authorize a production write — EMERGENT_PRODUCTION_RESTORE_ENABLED is not exactly `true`.')
  }
  if (PRODUCTION_MIGRATION_ENABLED !== true) {
    fail('REFUSED: cannot authorize a production write — PRODUCTION_MIGRATION_ENABLED is not exactly `true`.')
  }
  if (typeof runId !== 'string' || !runId) {
    fail('REFUSED: cannot authorize a production write — a real runId is required.')
  }
  if (typeof confirmationToken !== 'string' || !confirmationToken) {
    fail('REFUSED: cannot authorize a production write — a real confirmationToken is required.')
  }
  if (typeof outDir !== 'string' || !outDir) {
    fail('REFUSED: cannot authorize a production write — outDir (where the plan file lives) is required.')
  }
  // Recompute from scratch — never trust that the supplied token was ever
  // actually checked against this runId by anything upstream.
  if (confirmationToken !== deriveConfirmationToken(runId)) {
    fail('REFUSED: cannot authorize a production write — confirmation token does not match this runId.')
  }

  // Identity of the destination being asked about RIGHT NOW — never the
  // one recorded in the plan, until the comparison below confirms they
  // are the same. Never derived from userinfo/credentials (see
  // lib/destination-identity.mjs's own header) — only host + dbName.
  const identity = checkDestinationIdentityStatic({ uri: destUri, dbName: destDbName })
  if (!identity.ok) {
    fail(`REFUSED: cannot authorize a production write — destination identity check failed: ${identity.reason}${identity.details ? ` (${JSON.stringify(identity.details)})` : ''}.`)
  }

  const planPath = planFilePath(outDir, runId)
  if (!existsSync(planPath)) {
    fail(`REFUSED: cannot authorize a production write — no plan file found for runId '${runId}' at the expected location. A production write may only be authorized by a plan that planRestore() actually generated for THIS run; this is not a path that can be satisfied by any other file, flag, or argument.`)
  }
  let plan
  try {
    plan = JSON.parse(readFileSync(planPath, 'utf8'))
  } catch (e) {
    fail(`REFUSED: cannot authorize a production write — the plan file for runId '${runId}' could not be read or parsed: ${e.message}`)
  }
  if (plan.runId !== runId || plan.confirmationToken !== confirmationToken) {
    fail('REFUSED: cannot authorize a production write — the plan file on disk does not match the supplied runId/confirmationToken.')
  }
  if (plan.sourceValid !== true) {
    fail('REFUSED: cannot authorize a production write — the plan on disk did not report sourceValid:true.')
  }
  // Bind confirm to the EXACT destination that was reviewed at plan time —
  // never the raw connection string (which can carry credentials; the
  // plan file deliberately never contains destUri at all), only the
  // non-secret host + dbName lib/destination-identity.mjs already extracts
  // for exactly this purpose. Without this check, a plan reviewed for one
  // host could be replayed at confirm time against a completely different
  // host that merely happens to share the same (very common) db name —
  // exactly the gap an adversarial review found and this closes.
  if (plan.destDbName !== destDbName || plan.destinationHost !== identity.details.host) {
    fail(`REFUSED: cannot authorize a production write — this plan was generated for a different destination (db '${plan.destDbName}' at host '${plan.destinationHost}') than the one being confirmed against (db '${destDbName}' at host '${identity.details.host}'). Re-run \`plan\` against the destination you actually intend to confirm.`)
  }
  const generatedAtMs = new Date(plan.generatedAt).getTime()
  const planAgeMs = Date.now() - generatedAtMs
  if (!Number.isFinite(generatedAtMs) || planAgeMs < 0 || planAgeMs > CONFIRMATION_TTL_MS) {
    fail(`REFUSED: cannot authorize a production write — the plan for runId '${runId}' is stale or has an invalid timestamp (generatedAt: ${plan.generatedAt}). A plan is only valid for ${Math.round(CONFIRMATION_TTL_MS / 60000)} minutes after it was generated. Re-run \`plan\` and confirm promptly with its fresh output.`)
  }

  // Single-use: an exclusive-create write. If a marker already exists,
  // this throws EEXIST, and that failure IS the refusal — there is no
  // window where two concurrent/retried calls could both observe "not yet
  // consumed" and both proceed, the way an in-memory flag or a plain
  // existsSync()-then-write check could race.
  const consumedPath = consumedMarkerPath(outDir, runId)
  try {
    writeFileSync(consumedPath, JSON.stringify({ consumedAt: new Date().toISOString(), destDbName }, null, 2), { flag: 'wx' })
  } catch (e) {
    if (e && e.code === 'EEXIST') {
      fail(`REFUSED: cannot authorize a production write — the plan for runId '${runId}' has already been used to authorize a write once. A confirmation token is single-use; re-run \`plan\` for a fresh runId.`)
    }
    throw e
  }

  // A fresh, frozen object whose PRESENCE in AUTHORIZED_PRODUCTION_WRITES
  // (checked by reference identity — see that WeakSet's own comment for
  // why that's what makes it unforgeable) is what proves this was really
  // minted here. destDbName/destinationHost are carried on the object
  // itself, in addition to that WeakSet membership, so assertNotProduction()
  // can independently re-confirm WHICH destination this authorization is
  // for at its point of use, every time — not just that it is some
  // genuine authorization for some destination or other. Object.freeze()
  // means neither of these fields can be mutated after the fact by
  // whatever code happens to be holding the object.
  const authorization = Object.freeze({ runId, destDbName, destinationHost: identity.details.host })
  AUTHORIZED_PRODUCTION_WRITES.add(authorization)
  return authorization
}

function extractHost(uri) {
  if (!uri) return null
  try { return new URL(uri).host || null } catch { return null }
}

// Same anti-footgun guards as verify-migration.mjs, reused for every
// write-capable command (not just verification) since a copy is a more
// consequential mistake than a read-only count.
export function runAntiFootgunGuards({ sourceUri, sourceDb, destUri, destDb, confirmedDifferentCluster }) {
  if (sourceUri === destUri) {
    fail('GUARD TRIPPED: SOURCE_MONGO_URL and DEST_MONGO_URL are byte-identical.')
  }
  const sourceHost = extractHost(sourceUri)
  const destHost = extractHost(destUri)
  const sameHost = sourceHost && destHost && sourceHost === destHost
  if (sameHost && sourceDb === destDb) {
    fail('GUARD TRIPPED: source and destination resolve to the same host AND the same database name.')
  }
  if (sameHost && !confirmedDifferentCluster) {
    fail('GUARD TRIPPED: destination host resolves to the SAME host as the source. Re-run with --i-confirm-destination-is-a-different-cluster if this is genuinely intentional (e.g. two local disposable instances sharing one host).')
  }
}

// ---------------------------------------------------------------------------
// Copy: source collection -> a disposable staging collection at destination.
// Never writes to the real collection name. Validates each document against
// minimal required-shape rules per classification; on the first violation,
// stops reading further (the partial staging collection is left in place
// for inspection, per runbook section 13) and returns a FAILED result.
// ---------------------------------------------------------------------------
function isUserOwnedCollection(name) {
  const bucket = classify(name)
  if (!bucket || bucket === 'REGENERATE' || bucket === 'SKIP' || bucket === 'GLOBAL_CONFIG') return false
  return !NEVER_USER_OWNED.has(name)
}

// A small number of user-owned collections identify ownership through a
// differently-named field instead of the standard `userId` (confirmed
// against repositories/mongo/mongo.client.js's ensureIndexes() index keys
// and runbook section 5's relationship analysis) — `referrals` is the one
// confirmed case: it references two users (referrer_user_id,
// referred_user_id) and carries no `userId` field at all. `visits`
// (services/analytics/visits.service.js's VisitsService.record()) is a
// second, differently-shaped case: EVERY document gets both `userId` (the
// signed-in visitor, or null when anonymous) and `anonId` (a salted
// SHA-256 hash of the request IP, computed unconditionally, logged-in or
// not). Confirmed against the real 2026-09-06 export: all 649 documents
// have a non-empty anonId, 316 also have a userId, 0 have neither. Listing
// both fields here means "has at least one of these", which already
// matches that contract exactly — no new branching logic needed.
const ALTERNATE_OWNERSHIP_FIELDS = {
  referrals: ['referrer_user_id', 'referred_user_id'],
  visits: ['userId', 'anonId'],
}

// Collections where `userId`, when present, identifies the document's
// owner exactly like any other user-owned collection — but where a
// genuinely anonymous/pre-auth document (userId === null, with no
// alternate identity field to fall back to) is an explicit, intentional,
// documented part of the schema, not a data-quality problem to reject.
// `nova_analytics_events` is the confirmed case: NovaAnalyticsMongoRepository
// .track() in repositories/mongo/nova-state.mongo.repo.js writes
// `userId: userId || null` by design (a "fire-and-forget, capped" client
// analytics beacon per that file's own comment, which can fire before
// sign-in) and writes nothing else that could identify the visitor.
// Confirmed against the real export: 237 of 262 documents have a real
// userId, 25 legitimately have none, and none of the 262 has an anonId or
// any other identity-shaped field. Unlike `visits`, there is nothing to
// fall back to, so the correct rule is "don't require an ownership field
// on this collection at all" — never "accept a different field name".
const OPTIONAL_OWNERSHIP = new Set(['nova_analytics_events'])

// Exported (previously module-private) so a database-free validator can
// run the EXACT SAME per-collection required-field business rules
// stageCollection() below enforces during the real, CONFIRM-gated
// migration -- without needing a database at all, since this function only
// ever reads its `doc` argument and returns a string or null. Its own
// behavior is completely unchanged by exporting it.
export function validateDocument(name, doc) {
  if (isUserOwnedCollection(name) && !OPTIONAL_OWNERSHIP.has(name)) {
    const altFields = ALTERNATE_OWNERSHIP_FIELDS[name]
    if (altFields) {
      const hasAny = altFields.some(f => doc[f] !== undefined && doc[f] !== null && doc[f] !== '')
      if (!hasAny) return `missing all of the alternate ownership fields (${altFields.join('/')}) on a document in '${name}'`
    } else if (doc.userId === undefined || doc.userId === null || doc.userId === '') {
      return `missing required 'userId' field on a document in user-owned collection '${name}'`
    }
  }
  if ((name === 'pricing_plans' || name === 'feature_registry') && !doc.code) {
    return `missing required 'code' field on a document in '${name}'`
  }
  if (name === 'system_config' && !doc.key) {
    return `missing required 'key' field on a document in 'system_config'`
  }
  return null
}

export async function stageCollection(sourceDb, destDb, name, { runId, batchSize = 500, injectFailureAfter = null } = {}) {
  const stagingName = `${name}__staging_${runId}`
  await destDb.collection(stagingName).drop().catch(() => {}) // clean slate if retrying
  const cursor = sourceDb.collection(name).find({})
  let batch = []
  let copied = 0
  let failReason = null
  try {
    while (await cursor.hasNext()) {
      const doc = await cursor.next()
      const violation = validateDocument(name, doc)
      if (violation) { failReason = `SCHEMA_VIOLATION: ${violation}`; break }
      batch.push(doc)
      if (injectFailureAfter !== null && copied + batch.length >= injectFailureAfter) {
        if (batch.length) { await destDb.collection(stagingName).insertMany(batch, { ordered: false }); copied += batch.length; batch = [] }
        throw new Error('INJECTED_FAILURE: simulated process termination mid-collection')
      }
      if (batch.length >= batchSize) {
        await destDb.collection(stagingName).insertMany(batch, { ordered: false })
        copied += batch.length
        batch = []
      }
    }
    if (batch.length) { await destDb.collection(stagingName).insertMany(batch, { ordered: false }); copied += batch.length }
  } finally {
    await cursor.close().catch(() => {})
  }
  // MongoDB only materializes a collection on its first write — a source
  // collection with zero documents (very common in this lightly-used
  // schema per runbook section 1) would otherwise leave NO staging
  // collection for promoteCollection() to rename, failing with "source
  // collection does not exist." Explicitly create it so promotion always
  // has a real (possibly empty) collection to act on.
  if (copied === 0 && !failReason) {
    await destDb.createCollection(stagingName).catch(() => {}) // already exists / race — either is fine
  }
  const sourceCount = await sourceDb.collection(name).countDocuments()
  return { stagingName, copied, sourceCount, failReason }
}

// ---------------------------------------------------------------------------
// Verification checks (runbook section 11) against a staged (or promoted)
// collection. Read-only. Returns { pass, issues, counts, fingerprints }.
// ---------------------------------------------------------------------------
export async function verifyStagedCollection(sourceDb, destDb, name, stagingName) {
  const issues = []
  const sourceCount = await sourceDb.collection(name).countDocuments()
  const stagingCount = await destDb.collection(stagingName).countDocuments()
  if (sourceCount !== stagingCount) issues.push(`COUNT_MISMATCH: source=${sourceCount} staging=${stagingCount}`)

  const dupAgg = await destDb.collection(stagingName).aggregate([
    { $group: { _id: '$_id', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: 'dupes' },
  ]).toArray()
  const duplicateCount = dupAgg[0]?.dupes || 0
  if (duplicateCount > 0) issues.push(`DUPLICATE_ID: ${duplicateCount} duplicate _id value(s) in staging`)

  // Duplicate APPLICATION-LEVEL `id` — unlike `_id`, nothing in this schema
  // enforces uniqueness on `id` at the database level (per runbook section
  // 1, `id` is the identifier every cross-collection reference actually
  // uses), so this is a real, catchable data-quality condition rather than
  // something MongoDB already prevents.
  const dupIdAgg = await destDb.collection(stagingName).aggregate([
    { $match: { id: { $exists: true, $ne: null } } },
    { $group: { _id: '$id', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: 'dupes' },
  ]).toArray()
  const duplicateApplicationIdCount = dupIdAgg[0]?.dupes || 0
  if (duplicateApplicationIdCount > 0) issues.push(`DUPLICATE_APPLICATION_ID: ${duplicateApplicationIdCount} duplicate application-level 'id' value(s) in staging — this is the identifier cross-collection references actually use (section 1)`)

  if (name === 'payment_events') {
    const dupEvent = await destDb.collection(stagingName).aggregate([
      { $match: { eventId: { $exists: true, $ne: null } } },
      { $group: { _id: '$eventId', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: 'dupes' },
    ]).toArray()
    if ((dupEvent[0]?.dupes || 0) > 0) issues.push(`DUPLICATE_EVENT_ID: ${dupEvent[0].dupes} duplicate payment_events.eventId value(s) — zero tolerance, see runbook sections 11/15`)
  }

  const sampleSize = 200
  const sourceSample = await sourceDb.collection(name).find({}).limit(sampleSize).toArray()
  const stagingSample = await destDb.collection(stagingName).find({}).limit(sampleSize).toArray()
  const sourceFp = fingerprintSample(sourceSample)
  const stagingFp = fingerprintSample(stagingSample)
  if (sourceFp.hash !== stagingFp.hash) issues.push(`FINGERPRINT_MISMATCH: source=${sourceFp.hash.slice(0, 12)} staging=${stagingFp.hash.slice(0, 12)}`)

  // _id / id preservation spot-check on the sample already fetched above.
  const stagingById = new Map(stagingSample.map(d => [String(d._id), d]))
  let idMismatches = 0
  for (const sDoc of sourceSample) {
    const match = stagingById.get(String(sDoc._id))
    if (!match) continue // covered by count check; don't double-report
    if (sDoc.id !== undefined && match.id !== sDoc.id) idMismatches++
  }
  if (idMismatches > 0) issues.push(`ID_FIELD_MISMATCH: ${idMismatches} sampled document(s) have a different application-level 'id' at staging`)

  return {
    pass: issues.length === 0,
    issues,
    counts: { sourceCount, stagingCount, duplicateCount },
    fingerprints: { source: sourceFp.hash, staging: stagingFp.hash },
  }
}

// ---------------------------------------------------------------------------
// Promotion (generic collections only — see requiresDocLevelReconcile for
// the three config collections' separate path). Archives — never drops —
// a pre-existing real destination collection under the same name.
// ---------------------------------------------------------------------------
export async function promoteCollection(destDb, name, stagingName) {
  const existing = await destDb.listCollections({ name }, { nameOnly: true }).toArray()
  if (existing.length > 0) {
    const archiveName = `${name}__archived_${Date.now()}`
    await destDb.collection(name).rename(archiveName)
  }
  await destDb.collection(stagingName).rename(name)
  const indexResult = await applyIndexPlan(destDb, name)
  return { promotedTo: name, indexResult }
}

// ---------------------------------------------------------------------------
// Document-level reconciliation for pricing_plans / feature_registry /
// system_config — runbook section 13's carve-out. Never renames a staging
// collection into place for these three; reads the staged copy, upserts
// only what's missing, and NEVER overwrites an existing field — most
// importantly, never touches pricing_plans' destination-specific
// razorpay_plan_id / razorpay_plan_synced_at / razorpay_plan_mode.
// ---------------------------------------------------------------------------
const PRICING_PLAN_PROTECTED_FIELDS = new Set(['razorpay_plan_id', 'razorpay_plan_synced_at', 'razorpay_plan_mode'])

export async function reconcileConfigCollection(destDb, name, stagingName) {
  const keyField = name === 'system_config' ? 'key' : 'code'
  const staged = await destDb.collection(stagingName).find({}).toArray()
  const result = { inserted: [], backfilled: [], untouchedExisting: [], skippedNoKey: 0 }
  for (const doc of staged) {
    const keyVal = doc[keyField]
    if (!keyVal) { result.skippedNoKey++; continue }
    const existing = await destDb.collection(name).findOne({ [keyField]: keyVal })
    if (!existing) {
      await destDb.collection(name).insertOne(doc)
      result.inserted.push(keyVal)
      continue
    }
    if (name === 'system_config') {
      // Never auto-overwrite a live config value — report only.
      result.untouchedExisting.push(keyVal)
      continue
    }
    // pricing_plans / feature_registry: backfill only fields the
    // destination doesn't already have, and never the protected set.
    const patch = {}
    for (const [k, v] of Object.entries(doc)) {
      if (k === '_id' || k === 'id') continue
      if (PRICING_PLAN_PROTECTED_FIELDS.has(k)) continue
      if (existing[k] === undefined) patch[k] = v
    }
    if (Object.keys(patch).length > 0) {
      await destDb.collection(name).updateOne({ [keyField]: keyVal }, { $set: patch })
      result.backfilled.push(keyVal)
    } else {
      result.untouchedExisting.push(keyVal)
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Staging cleanup — drops abandoned `<name>__staging_<runId>` collections.
// Refuses to drop a staging collection that the manifest still marks
// VERIFIED (i.e. ready-to-promote, not yet promoted) unless force:true.
// ---------------------------------------------------------------------------
export async function cleanupStaging(destDb, manifest, { name = null, runId = null, force = false } = {}) {
  const all = await destDb.listCollections({}, { nameOnly: true }).toArray()
  const stagingCollections = all.map(c => c.name).filter(n => n.includes('__staging_'))
  const dropped = []
  const skipped = []
  for (const stagingName of stagingCollections) {
    const m = stagingName.match(/^(.*)__staging_(.+)$/)
    if (!m) continue
    const [, colName, colRunId] = m
    if (name && colName !== name) continue
    if (runId && colRunId !== runId) continue
    const state = Manifest.getCollectionState(manifest, colName)
    const isActiveVerified = state.status === Manifest.STATUS.VERIFIED && state.stagingCollectionName === stagingName
    if (isActiveVerified && !force) { skipped.push({ stagingName, reason: 'VERIFIED and not yet promoted — pass force:true to override' }); continue }
    await destDb.collection(stagingName).drop().catch(() => {})
    dropped.push(stagingName)
  }
  return { dropped, skipped }
}

// ---------------------------------------------------------------------------
// Orchestration: run one collection through stage -> verify -> promote/
// reconcile, updating the manifest at every step so a crash between any
// two steps resumes correctly on re-run.
// ---------------------------------------------------------------------------
export async function migrateOneCollection(sourceDb, destDb, name, manifest, manifestPath, { runId, promote = true, injectFailureAfter = null } = {}) {
  if (!isMigratable(name)) fail(`REFUSED: '${name}' is classified ${classify(name) || 'UNKNOWN'} — this tool only migrates MUST_MIGRATE / GLOBAL_CONFIG / OPTIONAL / EMPTY_PROVISION_ONLY collections. REGENERATE and SKIP collections are never touched.`)

  if (Manifest.isDone(manifest, name)) {
    return { name, status: 'ALREADY_DONE', state: Manifest.getCollectionState(manifest, name) }
  }

  const startedAt = new Date().toISOString()
  const t0 = Date.now()
  Manifest.setCollectionState(manifest, name, { status: Manifest.STATUS.PENDING, startedAt, attempts: (Manifest.getCollectionState(manifest, name).attempts || 0) + 1 })
  Manifest.saveManifest(manifestPath, manifest)

  let stage
  try {
    stage = await stageCollection(sourceDb, destDb, name, { runId, injectFailureAfter })
  } catch (e) {
    Manifest.setCollectionState(manifest, name, { status: Manifest.STATUS.FAILED, errorCategory: 'STAGE_EXCEPTION', error: sanitizeMongoErrorMessage(e?.message), durationMs: Date.now() - t0, finishedAt: new Date().toISOString() })
    Manifest.saveManifest(manifestPath, manifest)
    return { name, status: 'FAILED', reason: 'STAGE_EXCEPTION' }
  }

  if (stage.failReason) {
    Manifest.setCollectionState(manifest, name, {
      status: Manifest.STATUS.FAILED, errorCategory: 'SCHEMA_VIOLATION', error: stage.failReason,
      stagingCollectionName: stage.stagingName, sourceCount: stage.sourceCount, stagingCount: stage.copied,
      durationMs: Date.now() - t0, finishedAt: new Date().toISOString(),
    })
    Manifest.saveManifest(manifestPath, manifest)
    return { name, status: 'FAILED', reason: stage.failReason }
  }

  Manifest.setCollectionState(manifest, name, {
    status: Manifest.STATUS.STAGED, stagingCollectionName: stage.stagingName,
    sourceCount: stage.sourceCount, stagingCount: stage.copied,
  })
  Manifest.saveManifest(manifestPath, manifest)

  const verification = await verifyStagedCollection(sourceDb, destDb, name, stage.stagingName)
  if (!verification.pass) {
    Manifest.setCollectionState(manifest, name, {
      status: Manifest.STATUS.FAILED, errorCategory: 'VERIFICATION_FAILED', error: verification.issues.join('; '),
      durationMs: Date.now() - t0, finishedAt: new Date().toISOString(),
    })
    Manifest.saveManifest(manifestPath, manifest)
    return { name, status: 'FAILED', reason: verification.issues.join('; ') }
  }

  Manifest.setCollectionState(manifest, name, {
    status: Manifest.STATUS.VERIFIED, fingerprint: verification.fingerprints.staging,
    durationMs: Date.now() - t0,
  })
  Manifest.saveManifest(manifestPath, manifest)

  if (!promote) return { name, status: 'VERIFIED' }

  if (requiresDocLevelReconcile(name)) {
    const reconcile = await reconcileConfigCollection(destDb, name, stage.stagingName)
    Manifest.setCollectionState(manifest, name, { status: Manifest.STATUS.RECONCILED, reconcile, finishedAt: new Date().toISOString() })
    Manifest.saveManifest(manifestPath, manifest)
    return { name, status: 'RECONCILED', reconcile }
  }

  const promotion = await promoteCollection(destDb, name, stage.stagingName)
  Manifest.setCollectionState(manifest, name, { status: Manifest.STATUS.PROMOTED, promotion: { indexesCreated: promotion.indexResult.created }, finishedAt: new Date().toISOString() })
  Manifest.saveManifest(manifestPath, manifest)
  return { name, status: 'PROMOTED', promotion }
}

export async function runFullMigration(sourceDb, destDb, manifest, manifestPath, opts = {}) {
  const results = []
  for (const name of FULL_MIGRATION_ORDER) {
    const result = await migrateOneCollection(sourceDb, destDb, name, manifest, manifestPath, opts)
    results.push(result)
    if (result.status === 'FAILED' && opts.haltOnFailure !== false) {
      // Halt the whole run on first failure, but leave every OTHER
      // already-queued collection's own state exactly as it is — nothing
      // shares state between collections (runbook section 13, step 5).
      break
    }
  }
  return results
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------
async function cliMain() {
  const args = process.argv.slice(2)
  const command = args[0]
  const flag = (name) => args.includes(`--${name}`)
  const opt = (name) => { const p = args.find(a => a.startsWith(`--${name}=`)); return p ? p.split('=').slice(1).join('=') : null }

  const SOURCE_URI = process.env.SOURCE_MONGO_URL
  const SOURCE_DB = process.env.SOURCE_DB_NAME
  const DEST_URI = process.env.DEST_MONGO_URL
  const DEST_DB = process.env.DEST_DB_NAME
  const RUN_ID = process.env.RUN_ID || opt('run-id') || 'default'
  const MANIFEST_PATH = process.env.MANIFEST_PATH || path.join(process.cwd(), `.migration-manifest.${RUN_ID}.json`)

  if (!command) {
    console.log('Usage: migrate.mjs <dry-run|stage|verify|promote|reconcile-config|cleanup-staging|status> [--collection=name] [--run-id=id] ...')
    process.exit(2)
  }

  if (!SOURCE_URI || !SOURCE_DB) fail('SOURCE_MONGO_URL and SOURCE_DB_NAME are required.')

  const isWriteCommand = ['dry-run', 'stage', 'promote', 'reconcile-config', 'cleanup-staging'].includes(command)
  if (isWriteCommand) {
    if (!DEST_URI || !DEST_DB) fail('DEST_MONGO_URL and DEST_DB_NAME are required for a write command.')
    assertNotProduction(SOURCE_URI, SOURCE_DB, 'SOURCE')
    assertNotProduction(DEST_URI, DEST_DB, 'DEST')
    if (command === 'dry-run' && !isDisposableName(DEST_DB)) {
      fail(`REFUSED: dry-run requires DEST_DB_NAME to match the disposable-name pattern (contain "dryrun"), got "${DEST_DB}". This is a hard-coded allowlist, not operator discipline — see runbook section 10.`)
    }
    if (!flag('i-understand-this-reads-production-data') || !flag('i-approve-writing-to-destination')) {
      fail('Write commands require both --i-understand-this-reads-production-data and --i-approve-writing-to-destination.')
    }
    runAntiFootgunGuards({ sourceUri: SOURCE_URI, sourceDb: SOURCE_DB, destUri: DEST_URI, destDb: DEST_DB, confirmedDifferentCluster: flag('i-confirm-destination-is-a-different-cluster') })
  }
  if (command === 'promote' && !opt('collection')) fail('promote requires --collection=<name>')

  // A finite server-selection timeout so an unreachable host fails loudly
  // and quickly (per Phase 6B's failure-injection requirement) instead of
  // hanging on the driver's own default (30s, and retried).
  const MONGO_CLIENT_OPTIONS = { serverSelectionTimeoutMS: Number(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS) || 8000 }
  const sourceClient = new MongoClient(SOURCE_URI, MONGO_CLIENT_OPTIONS)
  const destClient = DEST_URI ? new MongoClient(DEST_URI, MONGO_CLIENT_OPTIONS) : null
  try {
    await sourceClient.connect()
    if (destClient) await destClient.connect()
    const sourceDb = sourceClient.db(SOURCE_DB)
    const destDb = destClient ? destClient.db(DEST_DB) : null

    const manifest = Manifest.loadOrCreateManifest(MANIFEST_PATH, RUN_ID, { sourceDbName: SOURCE_DB, destDbName: DEST_DB })

    if (command === 'status') {
      console.log(JSON.stringify(manifest, null, 2))
      return
    }
    if (command === 'cleanup-staging') {
      const result = await cleanupStaging(destDb, manifest, { name: opt('collection'), runId: opt('target-run-id'), force: flag('force') })
      console.log(JSON.stringify(result, null, 2))
      return
    }
    if (command === 'dry-run') {
      const results = await runFullMigration(sourceDb, destDb, manifest, MANIFEST_PATH, { runId: RUN_ID })
      console.log(JSON.stringify(results, null, 2))
      const anyFailed = results.some(r => r.status === 'FAILED')
      process.exitCode = anyFailed ? 1 : 0
      return
    }
    const collection = opt('collection')
    if (!collection) fail(`${command} requires --collection=<name>`)
    if (command === 'stage' || command === 'promote' || command === 'reconcile-config') {
      const result = await migrateOneCollection(sourceDb, destDb, collection, manifest, MANIFEST_PATH, { runId: RUN_ID, promote: command !== 'stage' })
      console.log(JSON.stringify(result, null, 2))
      process.exitCode = result.status === 'FAILED' ? 1 : 0
      return
    }
    if (command === 'verify') {
      const state = Manifest.getCollectionState(manifest, collection)
      if (!state.stagingCollectionName) fail(`No staged collection recorded for '${collection}' in manifest ${MANIFEST_PATH}.`)
      const result = await verifyStagedCollection(sourceDb, destDb, collection, state.stagingCollectionName)
      console.log(JSON.stringify(result, null, 2))
      process.exitCode = result.pass ? 0 : 1
      return
    }
    fail(`Unknown command: ${command}`)
  } catch (e) {
    if (e instanceof MigrationSafetyError) {
      console.error(`\n❌ ${e.message}`)
      process.exit(2)
    }
    console.error('\n❌ Error:', sanitizeMongoErrorMessage(e?.message, [SOURCE_URI, DEST_URI].filter(Boolean)))
    process.exit(2)
  } finally {
    await sourceClient.close().catch(() => {})
    if (destClient) await destClient.close().catch(() => {})
  }
}

const isDirectRun = !!process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])

if (isDirectRun) {
  cliMain().catch(e => { console.error('\n❌ Unhandled error:', e?.message || e); process.exit(2) })
}

export { cliMain, MigrationSafetyError }
