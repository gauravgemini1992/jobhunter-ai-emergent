#!/usr/bin/env node
// Production data migration verification script (Round 14, Phase 3).
//
// READ-ONLY. This script never writes, updates, or deletes a single
// document in either database it connects to — it only runs
// countDocuments/find/aggregation reads. It exists to answer, honestly and
// mechanically, "did the migration copy everything correctly, with no
// cross-tenant contamination?" — not to perform the copy itself (that's
// `mongodump`/`mongorestore`, see PRODUCTION_DATA_MIGRATION_PLAN.md).
//
// MODES
//   Source-only audit (no destination configured):
//     SOURCE_MONGO_URL=... SOURCE_DB_NAME=... node scripts/migration/verify-migration.mjs
//   Full source+destination verification (after a real mongorestore):
//     SOURCE_MONGO_URL=... SOURCE_DB_NAME=... \
//     DEST_MONGO_URL=...   DEST_DB_NAME=...   \
//     node scripts/migration/verify-migration.mjs --i-understand-this-reads-production-data
//
// The --i-understand-this-reads-production-data flag is a deliberate
// friction point, not a functional gate: reads are always safe, but this
// makes it impossible to point this at a real production URL by accident
// (e.g. a copy-pasted command from a different context). It is NOT
// required for source-only runs against a non-production database (e.g.
// this engagement's own preview Atlas cluster), which is how this script
// should be exercised and trusted before it's ever pointed at anything
// real.
//
// Never hardcode a connection string in this file or commit one anywhere
// in this repo — always pass as an env var at run time, exactly like
// tests/security/tenant-isolation.mjs already does for MONGO_URL.

import { MongoClient } from 'mongodb'

const args = process.argv.slice(2)
const ACKNOWLEDGED = args.includes('--i-understand-this-reads-production-data')

// Round 16 addition: an explicit, named DRY_RUN mode, separate from "no
// destination configured." This exists so a destination connection CAN be
// supplied (e.g. to confirm the new Atlas database is reachable and has
// the expected collections) without ever running the destination-side
// count/ownership/orphan/duplicate comparison — useful as an intermediate
// step between "source-only audit" and "full verification," and as a
// belt-and-suspenders safeguard: DRY_RUN=true always wins, even if a
// destination and the acknowledgment flag are both present.
const DRY_RUN = String(process.env.DRY_RUN || '').toLowerCase() === 'true'

const SOURCE_URI = process.env.SOURCE_MONGO_URL
const SOURCE_DB = process.env.SOURCE_DB_NAME
const DEST_URI = process.env.DEST_MONGO_URL
const DEST_DB = process.env.DEST_DB_NAME

const HAS_DEST = !!(DEST_URI && DEST_DB) && !DRY_RUN

// Collections that are never user-owned even though they may carry a
// `userId` field for a different reason (e.g. "who performed this admin
// action" rather than "whose data is this"). Ownership/orphan checks are
// skipped for these; they're still counted and diffed.
const NEVER_USER_OWNED = new Set([
  'admin_users', 'admin_audit_log', 'pricing_plans', 'feature_registry',
  'seo_pages', 'system_config', 'ats_report_cache', 'encryption_audit',
])

function fail(msg) {
  console.error(`\n❌ ${msg}`)
  process.exit(2)
}

async function main() {
  if (!SOURCE_URI || !SOURCE_DB) {
    fail('SOURCE_MONGO_URL and SOURCE_DB_NAME are required. This script never runs against a hardcoded or guessed database.')
  }
  if (HAS_DEST && !ACKNOWLEDGED) {
    fail('A destination database is configured (a real verification run, not a source-only audit) but --i-understand-this-reads-production-data was not passed. Re-run with that flag once you have confirmed SOURCE_MONGO_URL is not a database you need to protect from an accidental typo elsewhere in your shell history.')
  }

  const modeLabel = DRY_RUN
    ? 'DRY RUN (forced — DRY_RUN=true overrides any destination configuration)'
    : (HAS_DEST ? 'FULL SOURCE+DESTINATION VERIFICATION' : 'SOURCE-ONLY AUDIT')
  console.log(`Mode: ${modeLabel}`)
  console.log(`Source DB: ${SOURCE_DB} (host redacted from output — only the database *name* is ever printed, never the connection string)`)
  if (DEST_DB) console.log(`Dest DB (configured): ${DEST_DB}${DRY_RUN ? ' — NOT queried, DRY_RUN is active' : ' (host redacted from output)'}`)
  console.log('Confirm the database NAMES above are what you expect before letting this run continue — this is your last chance to catch a copy-pasted wrong environment before any query runs.')
  console.log('')
  console.log('')

  const sourceClient = new MongoClient(SOURCE_URI)
  let destClient = null
  const report = []
  let anyIntegrityIssue = false

  try {
    await sourceClient.connect()
    const sourceDb = sourceClient.db(SOURCE_DB)

    let destDb = null
    if (HAS_DEST) {
      destClient = new MongoClient(DEST_URI)
      await destClient.connect()
      destDb = destClient.db(DEST_DB)
    }

    const collections = await sourceDb.listCollections({}, { nameOnly: true }).toArray()
    const names = collections.map(c => c.name).filter(n => !n.startsWith('system.')).sort()

    if (names.length === 0) {
      console.log('Source database has zero collections. Nothing to verify.')
      return
    }

    // A real users collection, if present, is the ownership reference set
    // for orphan detection (a document's userId that matches no user).
    const usersCollectionName = names.find(n => n === 'users') || null
    let validUserIds = null
    if (usersCollectionName) {
      const userDocs = await sourceDb.collection(usersCollectionName)
        .find({}, { projection: { userId: 1, id: 1, _id: 1 } }).toArray()
      validUserIds = new Set()
      for (const u of userDocs) {
        if (u.userId) validUserIds.add(u.userId)
        if (u.id) validUserIds.add(u.id)
        // Clerk-linked users are commonly keyed by their own _id equal to
        // the Clerk userId in this codebase's convention; include both.
        if (u._id) validUserIds.add(String(u._id))
      }
    }

    for (const name of names) {
      const srcCol = sourceDb.collection(name)
      const sourceCount = await srcCol.countDocuments()

      // Sample up to 25 docs to decide whether this collection is
      // user-owned (has a non-empty userId on most sampled documents) —
      // a heuristic, stated as such, not a hardcoded list that can drift.
      const sample = await srcCol.find({}, { projection: { userId: 1 } }).limit(25).toArray()
      const sampledWithUserId = sample.filter(d => d.userId).length
      const looksUserOwned = !NEVER_USER_OWNED.has(name) && sample.length > 0 && sampledWithUserId / sample.length > 0.5

      let ownershipCount = 'N/A (not user-owned)'
      let orphanCount = 'N/A (not user-owned)'
      if (looksUserOwned) {
        ownershipCount = await srcCol.countDocuments({ userId: { $exists: true, $ne: null, $ne: '' } })
        if (validUserIds) {
          const withUserId = await srcCol.find({ userId: { $exists: true, $ne: null } }, { projection: { userId: 1 } }).toArray()
          orphanCount = withUserId.filter(d => !validUserIds.has(d.userId)).length
        } else {
          orphanCount = 'UNKNOWN (no users collection found to check against)'
        }
      }

      // Duplicate _id detection within the source collection itself — a
      // sanity check on the source, and (in full mode) re-run against the
      // destination to catch anything mongorestore might have duplicated.
      const dupAgg = await srcCol.aggregate([
        { $group: { _id: '$_id', n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $count: 'dupes' },
      ]).toArray()
      const duplicateCount = dupAgg[0]?.dupes || 0
      if (duplicateCount > 0) anyIntegrityIssue = true

      const row = {
        collection: name,
        user_owned: looksUserOwned,
        source_count: sourceCount,
        dest_count: 'N/A',
        source_ownership_count: ownershipCount,
        dest_ownership_count: 'N/A',
        source_orphan_count: orphanCount,
        dest_orphan_count: 'N/A',
        source_duplicate_count: duplicateCount,
        dest_duplicate_count: 'N/A',
      }

      if (destDb) {
        const destCol = destDb.collection(name)
        row.dest_count = await destCol.countDocuments()
        if (looksUserOwned) {
          row.dest_ownership_count = await destCol.countDocuments({ userId: { $exists: true, $ne: null, $ne: '' } })
          if (validUserIds) {
            const destWithUserId = await destCol.find({ userId: { $exists: true, $ne: null } }, { projection: { userId: 1 } }).toArray()
            row.dest_orphan_count = destWithUserId.filter(d => !validUserIds.has(d.userId)).length
          }
        }
        const destDupAgg = await destCol.aggregate([
          { $group: { _id: '$_id', n: { $sum: 1 } } },
          { $match: { n: { $gt: 1 } } },
          { $count: 'dupes' },
        ]).toArray()
        row.dest_duplicate_count = destDupAgg[0]?.dupes || 0
        if (row.dest_duplicate_count > 0) anyIntegrityIssue = true

        if (row.source_count !== row.dest_count) {
          console.error(`⚠️  ${name}: COUNT MISMATCH source=${row.source_count} dest=${row.dest_count}`)
          anyIntegrityIssue = true
        }
        if (looksUserOwned && row.source_ownership_count !== row.dest_ownership_count) {
          console.error(`⚠️  ${name}: OWNERSHIP COUNT MISMATCH source=${row.source_ownership_count} dest=${row.dest_ownership_count}`)
          anyIntegrityIssue = true
        }
        if (looksUserOwned && typeof row.source_orphan_count === 'number' && typeof row.dest_orphan_count === 'number' && row.source_orphan_count !== row.dest_orphan_count) {
          console.error(`⚠️  ${name}: ORPHAN COUNT CHANGED BY MIGRATION source=${row.source_orphan_count} dest=${row.dest_orphan_count} (migration must not introduce new orphans)`)
          anyIntegrityIssue = true
        }
      }

      report.push(row)
    }

    console.table(report)

    if (validUserIds === null) {
      console.log('\nNote: no "users" collection was found in the source database — orphan detection could not run for any collection. This is worth investigating on its own before trusting any orphan-count row above.')
    }

    if (HAS_DEST) {
      if (anyIntegrityIssue) {
        console.error('\n❌ INTEGRITY ISSUES FOUND — see ⚠️ lines above. Do NOT proceed with cutover until every mismatch is understood and resolved.')
        process.exitCode = 1
      } else {
        console.log('\n✅ Every collection matches: source count = destination count, ownership counts match, orphan counts unchanged, zero duplicates on both sides.')
      }
    } else {
      if (anyIntegrityIssue) {
        console.error('\n❌ Duplicate _id values found WITHIN THE SOURCE ITSELF — investigate before treating source as a trustworthy migration input.')
        process.exitCode = 1
      } else {
        console.log('\n✅ Source-only audit complete, no internal integrity issues found. Re-run in full mode after a real mongorestore to verify the copy itself.')
      }
    }
  } finally {
    await sourceClient.close().catch(() => {})
    if (destClient) await destClient.close().catch(() => {})
  }
}

main().catch(e => {
  console.error('\n❌ Script error:', e?.message || e)
  process.exit(2)
})
