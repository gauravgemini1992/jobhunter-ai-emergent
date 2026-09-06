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
// PRODUCTION_MIGRATION_ENABLED IS true (Sept 2026 gate-enablement commit,
// explicit dedicated operator authorization) — BUT REAL PRODUCTION WRITES
// ARE STILL STRUCTURALLY BLOCKED. Read this whole comment; it is not
// leftover text from when the flag was false.
// ============================================================================
// Every write-capable command in this file calls assertNotProduction()
// before touching the destination. As currently written, that function's
// FIRST check hard-fails on any destination that looks like production
// (a known production db name, or an Atlas `mongodb.net` hostname)
// UNCONDITIONALLY — it does not consult PRODUCTION_MIGRATION_ENABLED at
// all before that first fail() call. This was confirmed empirically: a
// scratch copy of this file with the flag forced to `true` still threw
// MigrationSafetyError for a jobhunter_ai_prod-shaped destination. The
// second check a few lines below (`&& PRODUCTION_MIGRATION_ENABLED !==
// true`) can never be reached first — the function has already thrown by
// then — so today, this flag's value has NO effect on whether a real
// production write is attempted; assertNotProduction() refuses regardless.
//
// This is left exactly as-is by the same commit that flipped this flag to
// true: making the flag functionally meaningful would require a further,
// separate, deliberate change to assertNotProduction()'s own logic (the
// actual write-guard, not a documented on/off flag), which is a different
// and more consequential kind of change than enabling a flag — it was
// not requested alongside the flag enablement and has not been made.
// See PHASE_6B_MIGRATION_TOOL.md for the original design intent.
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
import { classify, isMigratable, requiresDocLevelReconcile, FULL_MIGRATION_ORDER, MIGRATION_ORDER_STEPS } from './lib/classification.mjs'
import { applyIndexPlan } from './lib/index-plan.mjs'
import { fingerprintSample } from './lib/fingerprint.mjs'
import { sanitizeMongoErrorMessage } from './lib/redact.mjs'
import * as Manifest from './lib/manifest.mjs'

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

export function assertNotProduction(uri, dbName, label) {
  if (looksLikeProduction(uri, dbName)) {
    // This check does not consult PRODUCTION_MIGRATION_ENABLED — see the
    // file header for why that is currently true and why this refusal
    // fires regardless of that flag's value. Do not restate the flag's
    // value in this message; it would be misleading about what actually
    // gates this specific refusal.
    fail(
      `REFUSED: ${label} looks like a production target (matched a known production database name or an Atlas hostname pattern). ` +
      `This function refuses any production-shaped destination unconditionally. ` +
      `No flag, environment variable, or CLI argument overrides this. See PHASE_6B_MIGRATION_TOOL.md.`
    )
  }
  // Belt-and-suspenders: even if a future edit flips the constant above,
  // require it to be literally `true`, never truthy-by-accident.
  if (looksLikeProduction(uri, dbName) && PRODUCTION_MIGRATION_ENABLED !== true) {
    fail('REFUSED: production gate is not exactly `true`.')
  }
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

function validateDocument(name, doc) {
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
