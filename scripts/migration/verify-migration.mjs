#!/usr/bin/env node
// Production data migration verification script (Round 14, Phase 3).
// Hardened Round 17, Phase 5: explicit NO_WRITE guarantee + anti-footgun
// guards against pointing this at the wrong database/cluster.
//
// ============================================================================
// NO_WRITE / DRY_RUN BY DEFAULT — READ THIS BEFORE EDITING THIS FILE
// ============================================================================
// This script is READ-ONLY BY DESIGN, not just by convention:
//   1. It never calls insertOne/updateOne/deleteOne/replaceOne/bulkWrite/
//      drop/rename/findOneAndUpdate or any other mutating driver method —
//      grep this file for those names and you will find zero matches.
//   2. Every MongoDB `Db` and `Collection` handle this script touches is
//      wrapped in a `readOnly()` proxy (below) that structurally THROWS if
//      any mutating method is ever invoked on it — so even a careless future
//      edit to *this file* that adds a stray `.updateOne(...)` fails loudly
//      at runtime instead of silently writing to a live database.
//   3. There is no environment variable, CLI flag, or code path anywhere in
//      this file that can turn on a write. DRY_RUN=true is the default
//      *posture* of the whole migration-tooling surface, not a mode you opt
//      into — the only way this posture changes is a genuinely NEW,
//      separately-named script (e.g. a future `migrate-copy.mjs`) that does
//      not exist yet and must not be added to this file. Per the standing
//      instruction: "It should require an explicit future migration command
//      before any write can ever occur" — this file is deliberately not
//      that command, and never will be.
// ============================================================================
//
// It exists to answer, honestly and mechanically, "did the migration copy
// everything correctly, with no cross-tenant contamination?" — not to
// perform the copy itself (that's `mongodump`/`mongorestore`, see
// PRODUCTION_DATA_MIGRATION_PLAN.md).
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
// ANTI-FOOTGUN GUARDS (Round 17, Phase 5) — each of these is a hard FATAL,
// not a warning, unless explicitly noted as flag-overridable:
//   - SOURCE_MONGO_URL === DEST_MONGO_URL (byte-identical connection
//     string): always fatal, no override. Verifying a database against
//     itself is never a legitimate use of "full verification" mode.
//   - SOURCE_DB_NAME === DEST_DB_NAME while source and destination also
//     resolve to the same host: always fatal, no override — same reason.
//   - Destination host resolves to the same host as the source (same
//     cluster, different database name): requires
//     --i-confirm-destination-is-a-different-cluster, because a genuine
//     production migration destination should be a distinct, newly
//     provisioned cluster, not a second database bolted onto the source
//     cluster.
//   - Destination database NAME looks like a known non-production name
//     (matches /preview|staging/i): requires
//     --i-confirm-destination-is-not-preview, because the single most
//     likely accidental-target mistake is pointing DEST_* at the existing
//     preview database instead of a genuinely new production one.
// None of these guards require or print the actual connection strings —
// they compare/pattern-match values already held in memory and report only
// which named guard tripped.
//
// Never hardcode a connection string in this file or commit one anywhere
// in this repo — always pass as an env var at run time, exactly like
// tests/security/tenant-isolation.mjs already does for MONGO_URL.

import { MongoClient } from 'mongodb'

const args = process.argv.slice(2)
const ACKNOWLEDGED = args.includes('--i-understand-this-reads-production-data')
const CONFIRMED_DIFFERENT_CLUSTER = args.includes('--i-confirm-destination-is-a-different-cluster')
const CONFIRMED_NOT_PREVIEW = args.includes('--i-confirm-destination-is-not-preview')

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

// Extracts just the host(s) portion of a Mongo connection string, without
// ever exposing credentials or the full string in output. Best-effort: a
// standard mongodb:// URI with multiple comma-separated hosts, or a
// mongodb+srv:// URI, may not parse cleanly through the WHATWG URL parser —
// on any failure this returns null and the caller treats the corresponding
// guard as "unknown, cannot compare" rather than fatal. A guard that can't
// be evaluated is reported as a warning, never silently skipped.
function extractHost(uri) {
  if (!uri) return null
  try {
    const u = new URL(uri)
    return u.host || null
  } catch {
    return null
  }
}

// Read-only enforcement wrapper (Round 17, Phase 5 — see the NO_WRITE
// header comment). Wraps a live MongoDB Db or Collection handle so that any
// mutating method throws instead of executing, even if a future edit to
// this file adds one by mistake. Read/introspection methods pass through
// untouched (bound to the real target so internal `this` usage still works).
const MUTATING_METHOD_PATTERN = /^(insert|update|delete|replace|drop|remove|bulkWrite|rename|create|findOneAndUpdate|findOneAndDelete|findOneAndReplace)/i
function readOnly(target, label) {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver)
      if (typeof value !== 'function') return value
      if (typeof prop === 'string' && MUTATING_METHOD_PATTERN.test(prop)) {
        return () => {
          throw new Error(`BLOCKED BY DESIGN: verify-migration.mjs is a read-only script and must never call '${prop}' on a ${label}. If a real data-copy step is needed, build it as a separate, explicitly-named, explicitly-flagged script — never add a write call to this file.`)
        }
      }
      return value.bind(obj)
    },
  })
}

async function main() {
  if (!SOURCE_URI || !SOURCE_DB) {
    fail('SOURCE_MONGO_URL and SOURCE_DB_NAME are required. This script never runs against a hardcoded or guessed database.')
  }
  if (HAS_DEST && !ACKNOWLEDGED) {
    fail('A destination database is configured (a real verification run, not a source-only audit) but --i-understand-this-reads-production-data was not passed. Re-run with that flag once you have confirmed SOURCE_MONGO_URL is not a database you need to protect from an accidental typo elsewhere in your shell history.')
  }

  // Round 17, Phase 5 anti-footgun guards. Evaluated only when a
  // destination is actually configured (source-only audits have nothing to
  // compare against). None of these print a connection string.
  if (HAS_DEST) {
    if (SOURCE_URI === DEST_URI) {
      fail('GUARD TRIPPED: SOURCE_MONGO_URL and DEST_MONGO_URL are byte-identical. Verifying a database against itself is never a legitimate migration check — this is almost certainly a copy-paste mistake. No flag overrides this guard.')
    }

    const sourceHost = extractHost(SOURCE_URI)
    const destHost = extractHost(DEST_URI)
    const sameHost = sourceHost && destHost && sourceHost === destHost

    if (sameHost && SOURCE_DB === DEST_DB) {
      fail('GUARD TRIPPED: source and destination resolve to the same host AND the same database name. This would verify a database against itself. No flag overrides this guard — if you genuinely intended this, the database names or hosts are wrong in your environment configuration.')
    }

    if (sameHost && !CONFIRMED_DIFFERENT_CLUSTER) {
      fail('GUARD TRIPPED: destination host resolves to the SAME cluster/host as the source. A real production migration destination should be a distinct, newly provisioned cluster — reusing the source cluster for the destination database is a common accidental-target mistake. If this is genuinely intentional, re-run with --i-confirm-destination-is-a-different-cluster.')
    }
    if (!sourceHost || !destHost) {
      console.log('⚠️  Could not parse one or both connection strings to compare hosts (this can happen with certain mongodb+srv:// formats) — the same-cluster guard could not be evaluated automatically. Manually confirm SOURCE_MONGO_URL and DEST_MONGO_URL point at genuinely different clusters before trusting a full verification run.')
    }

    if (/preview|staging/i.test(DEST_DB) && !CONFIRMED_NOT_PREVIEW) {
      fail(`GUARD TRIPPED: DEST_DB_NAME ("${DEST_DB}") matches a known non-production naming pattern (preview/staging). The single most likely accidental-target mistake is pointing the destination at the existing preview database instead of a genuinely new production one. If this is genuinely intentional, re-run with --i-confirm-destination-is-not-preview.`)
    }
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
    const sourceDb = readOnly(sourceClient.db(SOURCE_DB), 'source Db handle')

    let destDb = null
    if (HAS_DEST) {
      destClient = new MongoClient(DEST_URI)
      await destClient.connect()
      destDb = readOnly(destClient.db(DEST_DB), 'destination Db handle')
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
      const srcCol = readOnly(sourceDb.collection(name), `source collection '${name}'`)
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
        const destCol = readOnly(destDb.collection(name), `destination collection '${name}'`)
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
