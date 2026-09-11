// Emergent "Database Manager" JSON export adapter — Phase 6C.
//
// Bridges a flattened-JSON production export (one `<collection>.json` file
// per collection, an array of plain-object documents per file — the shape
// produced by Emergent's own export feature, confirmed empirically against
// a real export dated 2026-09-06) into the EXISTING Phase 6B migration
// tooling (scripts/migration/migrate.mjs, verify-migration.mjs,
// lib/classification.mjs, lib/index-plan.mjs) without modifying any of it.
//
// This module has exactly one job: get the export's documents into a real,
// disposable MongoDB instance, faithfully and without transformation, so
// the existing tooling can then treat that instance as its `SOURCE_MONGO_URL`
// / `sourceDb`. It performs NO classification decisions of its own beyond
// what lib/classification.mjs already defines, NO staging, NO promotion, NO
// verification beyond basic structural sanity (a document must be a plain
// object with a non-empty `_id` to be insertable at all) — all of that is
// the existing tool's job, reused unchanged.
//
// Explicit non-goals, per the standing Phase 6C instructions:
//   - Never decrypts, re-encrypts, transforms, or normalizes any field
//     value. Every value from the export is inserted byte-for-byte as
//     JSON.parse produced it, with exactly one exception: ISO-8601 date
//     STRINGS are revived to real `Date` objects (see reviveDates below) —
//     required for the destination to have correctly-typed date fields at
//     all, since JSON has no native date type. This never touches a field
//     that isn't shaped like `YYYY-MM-DDTHH:MM:SS[.sss]Z`, so an encrypted
//     ciphertext string (which always starts with the literal marker
//     `ncj:aes-256-gcm:v1:`) can never match and is never touched.
//   - Never generates a replacement `_id`. A document's `_id` from the
//     export (a plain string in this export format, not BSON extended
//     JSON) is inserted exactly as given. Whether a later, real production
//     restore should cast these hex-looking strings back to BSON ObjectId
//     is an open question deliberately left to whoever approves that later,
//     separate step — see PHASE_6C note in verify-emergent-import.mjs.
//   - Never imports a collection "because it exists in the export" — every
//     collection is routed through lib/classification.mjs's `classify()`;
//     anything not classified MUST_MIGRATE / GLOBAL_CONFIG / OPTIONAL /
//     EMPTY_PROVISION_ONLY (i.e. not `isMigratable()`) is reported and
//     skipped, never inserted anywhere.

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { classify, isMigratable, ALL_KNOWN_COLLECTIONS } from './classification.mjs'

// The encrypted-field marker prefix (see services/security/encryption or
// wherever the app's own AES-256-GCM field encryption lives) that every
// non-empty `resume_text` ciphertext value starts with. Exported here (a
// pure, no-I/O module both verify-emergent-import.mjs and the newer
// database-free verify-emergent-export-static.mjs import from) so both can
// check "does this look like ciphertext" against the exact same literal,
// rather than each keeping their own private copy that could drift.
export const ENC_MARKER_PREFIX = 'ncj:aes-256-gcm:v1:'

// Strict ISO-8601 UTC timestamp, milliseconds optional — exactly the shape
// `Date.prototype.toJSON()` / `JSON.stringify(new Date())` produces, which
// is what this export's own createdAt/updatedAt/etc. fields look like.
// Deliberately narrow: won't match a ciphertext string, a UUID, or a bare
// date, so it can never misfire on a non-date field.
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

export function looksLikeIsoDate(value) {
  return typeof value === 'string' && ISO_DATE_RE.test(value)
}

// Recursively revives ISO-date-shaped strings to real Date objects, at any
// depth, through plain objects and arrays. Never touches a non-matching
// string, a number, a boolean, or null. Returns a new structure; never
// mutates its input.
export function reviveDates(value) {
  if (Array.isArray(value)) return value.map(reviveDates)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = reviveDates(v)
    return out
  }
  if (looksLikeIsoDate(value)) return new Date(value)
  return value
}

// A document is insertable as-is only if it's a plain object carrying a
// non-empty `_id`. Anything else is reported as malformed and excluded —
// inserting it would either fail outright (non-object) or force MongoDB to
// generate a replacement `_id`, which requirement 3 forbids.
export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function checkDocumentShape(doc) {
  if (!isPlainObject(doc)) return { ok: false, reason: `not a plain object (got ${Array.isArray(doc) ? 'array' : typeof doc})` }
  if (doc._id === undefined || doc._id === null || doc._id === '') return { ok: false, reason: 'missing non-empty _id' }
  return { ok: true }
}

// Reads every `<name>.json` file directly inside `dirPath` (no recursion —
// this matches the export's own flat layout exactly). Returns:
//   {
//     [collectionName]: {
//       rawCount: number,              // length of the parsed JSON array
//       documents: object[],           // well-formed docs, dates revived
//       malformed: { index, reason }[] // excluded entries, never inserted
//     }
//   }
// Throws only on a file that isn't valid JSON or isn't a top-level array —
// both would indicate this isn't actually an Emergent export in the shape
// this adapter was built for, and guessing at a different shape is exactly
// what "do not guess" rules out; the caller should stop and report instead
// of proceeding on an assumption.
export function loadEmergentExportDir(dirPath) {
  const entries = readdirSync(dirPath, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith('.json'))
    .map(e => e.name)
    .sort()

  const result = {}
  for (const fileName of entries) {
    const collectionName = fileName.slice(0, -'.json'.length)
    const fullPath = path.join(dirPath, fileName)
    const raw = readFileSync(fullPath, 'utf8')
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (e) {
      throw new Error(`${fileName}: not valid JSON (${e.message}) — refusing to guess at its structure.`)
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`${fileName}: expected a top-level JSON array of documents, got ${typeof parsed}. This adapter only understands Emergent's flat per-collection-array export shape.`)
    }

    const malformed = []
    const documents = []
    parsed.forEach((doc, index) => {
      const shape = checkDocumentShape(doc)
      if (!shape.ok) { malformed.push({ index, reason: shape.reason }); return }
      documents.push(reviveDates(doc))
    })

    result[collectionName] = { rawCount: parsed.length, documents, malformed }
  }
  return result
}

// Classifies every collection found in the export against the SAME
// lib/classification.mjs used by migrate.mjs — the single source of truth,
// never re-derived here. Returns:
//   {
//     toImport:  [{ name, bucket, rawCount, documentCount, malformedCount }],
//     excluded:  [{ name, bucket, reason }],   // REGENERATE / SKIP — correct, expected
//     unknown:   [{ name, rawCount }],         // not in ALL_KNOWN_COLLECTIONS at all
//   }
// Nothing in `excluded` or `unknown` is ever passed to importIntoDatabase.
export function planImport(exportData) {
  const toImport = []
  const excluded = []
  const unknown = []

  for (const [name, entry] of Object.entries(exportData)) {
    const bucket = classify(name)
    if (bucket === null) {
      unknown.push({ name, rawCount: entry.rawCount })
      continue
    }
    if (!isMigratable(name)) {
      excluded.push({ name, bucket, reason: `classified ${bucket} — never imported by design (see lib/classification.mjs)` })
      continue
    }
    toImport.push({
      name, bucket,
      rawCount: entry.rawCount,
      documentCount: entry.documents.length,
      malformedCount: entry.malformed.length,
    })
  }

  return { toImport, excluded, unknown }
}

// Lower-level form of the same check: given just the set of collection
// NAMES known to be present (never needing parsed documents), returns
// every MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL/EMPTY_PROVISION_ONLY collection
// missing from that set. migratableCollectionsAbsentFromExport() below (for
// callers that already have a parsed exportData object) delegates to this
// exact function, and so does run-local-production-restore.mjs's own
// reportExportStructure() (which only ever has raw *.json file NAMES, at a
// point before anything is parsed) — "what's absent" is therefore computed
// identically everywhere it's asked, never re-derived per call site.
export function migratableCollectionsAbsentFromNames(presentNames) {
  const presentSet = presentNames instanceof Set ? presentNames : new Set(presentNames)
  return ALL_KNOWN_COLLECTIONS.filter(name => isMigratable(name) && !presentSet.has(name))
}

// Every MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL/EMPTY_PROVISION_ONLY collection
// that the export doesn't contain at all (e.g. because it has zero
// documents in production, per the earlier MongoDB Viewer inventory) — not
// an error, just worth reporting so "26 files in, 26 files accounted for"
// doesn't get confused with "every known collection was present."
export function migratableCollectionsAbsentFromExport(exportData) {
  return migratableCollectionsAbsentFromNames(Object.keys(exportData))
}

// Splits an absent-but-migratable collection name list (from either helper
// above) by how concerning each absence actually is, using
// lib/classification.mjs's own bucket semantics — never a private
// re-derivation of what each bucket means:
//   - expectedEmpty (EMPTY_PROVISION_ONLY): never exported by design --
//     always expected to be absent. (Pre-existing distinction, unchanged.)
//   - optional (OPTIONAL): the bucket's own name says it -- the runbook
//     classifies these as optional, so their absence is valid BY
//     DEFINITION, not a sign of an incomplete export.
//   - safeToLeaveUntouched (GLOBAL_CONFIG): absence here is structurally
//     safe regardless of whether a collection with this name would use
//     doc-level reconcile (lib/classification.mjs's CONFIG_RECONCILE_ONLY,
//     which — as of this comment — is pricing_plans/feature_registry/
//     system_config only, NOT coupons or seo_pages) or the standard
//     promote path if it WERE present in a future export -- planImport()
//     (above) and the real restore's orderedToImport
//     (emergent-production-restore-gate.mjs's confirmAndExecuteRestore())
//     are both driven ONLY by which *.json files actually exist this run.
//     A collection with no file is never staged, verified, promoted, or
//     reconciled -- its existing destination data (if any) is left
//     exactly as it already is. Nothing is fabricated or invented for it;
//     it's simply never touched.
//   - worthChecking (MUST_MIGRATE): the one bucket where absence is
//     genuinely worth a human's attention before proceeding -- the runbook
//     says these MUST be present in a legitimate, complete export.
export function categorizeAbsentCollections(names) {
  const out = { expectedEmpty: [], optional: [], safeToLeaveUntouched: [], worthChecking: [] }
  for (const name of names) {
    const bucket = classify(name)
    if (bucket === 'EMPTY_PROVISION_ONLY') out.expectedEmpty.push(name)
    else if (bucket === 'OPTIONAL') out.optional.push(name)
    else if (bucket === 'GLOBAL_CONFIG') out.safeToLeaveUntouched.push(name)
    else out.worthChecking.push(name) // only MUST_MIGRATE remains among migratable buckets
  }
  return out
}

// Inserts exactly the collections named in `plan.toImport` into `db`
// (a real, disposable MongoClient Db handle — never validated here to be
// non-production; callers must do that themselves, same as migrate.mjs's
// own CLI does before calling stageCollection()). Batched insertMany,
// unordered (matches migrate.mjs's stageCollection() batching choice), so
// one bad document doesn't block the rest from a structural-insert
// perspective — required-field business validation is deliberately NOT
// this function's job; that's migrate.mjs's stageCollection()/
// verifyStagedCollection(), run against this database as its `sourceDb`.
export async function importIntoDatabase(db, exportData, plan, { batchSize = 500 } = {}) {
  const inserted = {}
  for (const { name } of plan.toImport) {
    const docs = exportData[name].documents
    await db.collection(name).drop().catch(() => {}) // clean slate if re-run
    let count = 0
    for (let i = 0; i < docs.length; i += batchSize) {
      const batch = docs.slice(i, i + batchSize)
      if (batch.length) {
        await db.collection(name).insertMany(batch, { ordered: false })
        count += batch.length
      }
    }
    if (count === 0) {
      // Same reasoning as stageCollection(): a zero-document source
      // collection must still exist so downstream tooling can find it.
      await db.createCollection(name).catch(() => {})
    }
    inserted[name] = count
  }
  return inserted
}
