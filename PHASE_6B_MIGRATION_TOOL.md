# Phase 6B — Production Data Migration Tool

Status: **BUILT AND DRY-RUN TESTED AGAINST DISPOSABLE DATABASES ONLY.** No
production document has been read, inserted, updated, deleted, dumped, or
restored. No Emergent, Render, Atlas, DNS, or Clerk configuration has been
touched. Every test described in this document ran exclusively against
local, ephemeral `mongodb-memory-server` instances seeded with synthetic
fixture data — never against `jobhunter_ai_prod`, never against any Atlas
cluster, never against Emergent.

This document describes `scripts/migration/migrate.mjs` and its supporting
modules under `scripts/migration/lib/`. It builds directly on, and does not
repeat, `PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md` (the planning
document — collection classification, migration order, and the corrections
from the Phase 6A safety review) and `PHASE_6A_MIGRATION_CHECKLIST.md`. This
tool implements the mechanism that runbook describes; it does not
re-derive or override any of that runbook's analysis.

---

## 1. What this tool is, and what it deliberately is not

`migrate.mjs` is a checkpointed, resumable, staging-then-promote copy tool.
Given a source MongoDB database and a destination MongoDB database, it
copies each migratable collection into a disposable staging collection at
the destination, verifies the copy, and then either promotes the staging
collection into place (an atomic rename) or, for the three self-seeding
config collections, reconciles it document-by-document without ever
overwriting an existing destination value.

It is **not** a general-purpose ETL tool, does not transform any document
in flight (every field is copied byte-for-byte), and does not infer
relationships that aren't already explicit in
`PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md` sections 4–5. It has no
knowledge of `mongodump`/`mongorestore` and does not replace them for the
initial production backup step described in that runbook — it is the
mechanism for copying data *into* a destination once a source is reachable,
whether that source is a real (future, explicitly authorized) production
dump/replica or, as in every run described in this document, a disposable
fixture database.

Most importantly: **production migration mode is intentionally,
structurally disabled in this build.** Section 6 below explains exactly
what that means and why no combination of flags or environment variables
can change it.

---

## 2. Architecture

### 2.1 Staging-then-promote

For each collection, the tool:

1. Reads every document from the source collection and inserts it,
   unmodified, into a destination collection named
   `<collection>__staging_<runId>` (`stageCollection`). This never writes to
   the real collection name.
2. Verifies the staged copy against the source (`verifyStagedCollection`):
   document counts match; no duplicate `_id`; no duplicate application-level
   `id`; for `payment_events`, no duplicate `eventId`; a schema-shape
   fingerprint (see 2.3) matches between a sample of source documents and
   the same documents in staging; and a spot-check that `_id` and the
   application-level `id` field survived unchanged.
3. If verification passes, either:
   - **Generic collections:** `promoteCollection` renames the staging
     collection to the real collection name. If a collection already exists
     under that name at the destination, it is renamed to
     `<name>__archived_<timestamp>` first — **never dropped**. The index
     plan (2.4) is then applied to the newly-promoted collection.
   - **`pricing_plans` / `feature_registry` / `system_config`:**
     `reconcileConfigCollection` is used instead — see 2.2. These three
     never go through `promoteCollection` and never get a `__staging_`
     collection renamed into place.

Every step updates a JSON manifest (2.5) before moving to the next, so a
process killed at any point can resume from exactly where it left off
(section 9).

### 2.2 Config-collection carve-out

`pricing_plans`, `feature_registry`, and `system_config` are self-seeding —
the running application recreates their default rows on every boot
(`bootstrapEntitlements()` and friends). The Phase 6A safety review found
that a generic rename-to-promote here would silently destroy
destination-specific values that only exist at the destination and never
at the source, most importantly `pricing_plans.razorpay_plan_id`,
`razorpay_plan_synced_at`, and `razorpay_plan_mode`.

`reconcileConfigCollection` (in `migrate.mjs`) instead reads the staged
documents and, per document, keyed by `code` (`pricing_plans` /
`feature_registry`) or `key` (`system_config`):

- If no destination document with that key exists, inserts the staged
  document as-is.
- If a destination document already exists:
  - For `system_config`: makes **no change at all** and records the key
    under `untouchedExisting`. A live config value is never auto-overwritten
    by a migration.
  - For `pricing_plans` / `feature_registry`: backfills only the fields the
    destination document does not already have (`$set` on the missing keys
    only), and never touches `razorpay_plan_id`, `razorpay_plan_synced_at`,
    or `razorpay_plan_mode` even if the source has a value and the
    destination doesn't yet.

This path also carries the deprecated pricing codes forward
(`intro_7d`, `monthly`, `quarterly`, `annual`, `enterprise`) alongside the
current ones (`free`, `trial_pass`, `basic_monthly`, `premium_monthly`,
`basic_yearly`, `premium_yearly`) — reconciliation inserts whatever exists
at the source, current or deprecated, and never deletes a destination row
that the source doesn't have.

A collection using this path is recorded in the manifest as `RECONCILED`,
never `PROMOTED` — the smoke test suite asserts this distinction directly
(see section 12).

### 2.3 Fingerprinting (`lib/fingerprint.mjs`)

`fieldShape(doc)` reduces a document to a sorted list of `"field:type"`
strings (plus one level of `"field.subfield:type"` for nested plain
objects) — **never a value**. `fingerprintSample(docs)` unions the shapes
of a sample of documents and SHA-256-hashes the sorted result. This is how
`verifyStagedCollection` confirms source and staging have the same
document *shape* without ever hashing, logging, or comparing actual field
*values* (which, for encrypted resume/interview text, would be ciphertext
anyway — but the design intentionally never touches values of any kind, so
the same code path is safe for every collection uniformly).

### 2.4 Index plan (`lib/index-plan.mjs`)

`INDEX_PLAN` is a hand-transcribed copy of every `createIndex` call in
`repositories/mongo/mongo.client.js`'s `ensureIndexes()`, restructured for
programmatic diffing. It is a copy, not an import, because `ensureIndexes()`
is not exported and `mongo.client.js` is the live application's own
connection bootstrap file, which Phase 6B does not modify. `checkDrift()`
re-reads that file's raw source text (never imports/executes it) and
confirms every collection name this plan claims to index still appears as
a string literal there — a tripwire against the copy silently rotting, not
a proof the definitions are byte-identical.

`diffIndexes(name, liveIndexes)` compares the plan against a live
`collection.indexes()` result and reports `missing` (specs to create) and
`conflicting` (an index with the same key but different
`unique`/`sparse`). `applyIndexPlan(db, name)` creates only the missing,
non-conflicting indexes — it **never drops or alters an existing index**,
conflicting or not. A conflict is reported for a human to resolve.
`payment_events.eventId` is the one place in the entire schema with a
unique constraint (`unique: true, sparse: true`, name `uniq_eventId`); the
index plan and the dry-run tests both treat it as the highest-stakes single
index in the system.

### 2.5 Manifest / checkpointing (`lib/manifest.mjs`)

One JSON file per run (path: `MANIFEST_PATH`, section 7), containing:

```
{
  "runId": "...",
  "sourceDbName": "...", "destDbName": "...",   // database NAMEs only, never a connection string
  "createdAt": "...", "updatedAt": "...",
  "collections": {
    "<name>": {
      "status": "PENDING|STAGED|VERIFIED|PROMOTED|RECONCILED|FAILED",
      "attempts": 1,
      "sourceCount": 3, "stagingCount": 3,
      "fingerprint": "<sha256 hex>",
      "errorCategory": "SCHEMA_VIOLATION|VERIFICATION_FAILED|STAGE_EXCEPTION|...",
      "error": "<sanitized message>",
      "startedAt": "...", "finishedAt": "...", "durationMs": 123
    }
  }
}
```

It never contains a document's contents, a connection string, or a
credential — only collection names, counts, timestamps, a schema-shape
hash, and a sanitized error string (section 11 covers sanitization). Every
write is atomic: the tool writes to a temp file in the same directory and
`rename()`s it over the real path, so a process killed mid-write can never
leave a half-written manifest — POSIX `rename()` guarantees the file is
always either the previous complete version or the new complete version.

---

## 3. Commands

The CLI is `node scripts/migration/migrate.mjs <command> [options]`. Every
command requires `SOURCE_MONGO_URL` and `SOURCE_DB_NAME`; commands that
write to a destination additionally require `DEST_MONGO_URL` and
`DEST_DB_NAME` plus the confirmation flags in section 6.3.

| Command | Purpose | Requires `--collection=` | Writes to destination |
|---|---|---|---|
| `status` | Print the current manifest as JSON. | No | No |
| `dry-run` | Run **every** migratable collection, in runbook order, through stage → verify → promote/reconcile. | No (runs all) | Yes — staging + promote/reconcile, destination must be disposable-named (section 6.2) |
| `stage` | Stage and verify one collection only; stops before promote/reconcile. | Yes | Yes — staging collection only |
| `promote` | Stage, verify, then promote or reconcile one collection (whichever its classification requires). | Yes | Yes |
| `reconcile-config` | Identical code path to `promote`; exists as a clearer name to use when the target is `pricing_plans`/`feature_registry`/`system_config`. | Yes | Yes |
| `verify` | Re-run the read-only verification checks against a collection's already-staged data (from the manifest). Makes no new writes. | Yes | No |
| `cleanup-staging` | Drop abandoned `<name>__staging_<runId>` collections. Refuses to drop one the manifest still marks `VERIFIED` (staged, not yet promoted) unless `--force` is passed. | No (optional filter) | Yes — drops staging collections only, never a real collection |

Options: `--collection=<name>`, `--run-id=<id>` (or `RUN_ID` env var,
defaults to `default`), `--target-run-id=<id>` (for `cleanup-staging`, to
restrict cleanup to one run's staging collections), `--force` (for
`cleanup-staging` only).

`dry-run` is a full, real exercise of the entire tool — staging,
verification, promotion, and config reconciliation all genuinely execute —
run only against a destination database whose name is required to look
disposable (section 6.2). It is called "dry" with respect to the *real*
destination (it can never reach one — see section 6), not with respect to
the disposable destination it's pointed at, which it fully populates.

---

## 4. Environment variables

| Variable | Required for | Meaning |
|---|---|---|
| `SOURCE_MONGO_URL` | every command | Source connection string. Never logged, never written to the manifest. |
| `SOURCE_DB_NAME` | every command | Source database name (a name, not a secret — this is what's recorded in the manifest). |
| `DEST_MONGO_URL` | write commands | Destination connection string. Never logged, never written to the manifest. |
| `DEST_DB_NAME` | write commands | Destination database name. For `dry-run`, must match the disposable-name pattern (section 6.2). |
| `RUN_ID` | optional | Identifies one migration attempt; determines the staging-collection suffix and the default manifest filename. Defaults to `default`. Same as `--run-id=`. |
| `MANIFEST_PATH` | optional | Overrides the manifest file location. Defaults to `.migration-manifest.<RUN_ID>.json` in the current working directory. |
| `MONGO_SERVER_SELECTION_TIMEOUT_MS` | optional | Overrides the MongoDB driver's server-selection timeout (default 8000ms) — kept short deliberately so an unreachable host fails fast and loudly instead of hanging on the driver's own default. |

No other environment variable changes this tool's behavior. In particular
there is no environment variable that enables production mode — see
section 6.1.

---

## 5. Safety model

| Mode | What it can write |
|---|---|
| Default (no command, or a read command like `status`/`verify`) | Nothing. Read-only. |
| `stage` | A `__staging_<runId>` collection at the destination only. Never the real collection name. |
| `dry-run` | Staging collections **and** promotion/reconciliation — but only at a destination whose database name is required to match the disposable-name pattern. |
| `promote` / `reconcile-config` | Staging, then promotion (archive-and-rename) or document-level reconciliation, for one named collection. |
| `cleanup-staging` | Drops `__staging_` collections only. |
| Any command, any destination that looks like production | **Refused unconditionally**, before a `MongoClient` for the destination is even constructed. See section 6.1. |

Passing a Mongo URI alone is never sufficient to write anywhere. Every
write command requires two explicit confirmation flags (section 6.3) in
addition to the structural production check, and `dry-run` additionally
requires the destination database name itself to look disposable
(section 6.2) — that check runs before the confirmation-flag check, so a
wrongly-named destination is rejected even if every flag is present.

---

## 6. Safety gates in detail

### 6.1 The structural production gate

> **Update, Sept 2026 gate-enablement commit (Phase 6D):**
> `PRODUCTION_MIGRATION_ENABLED` is now `true` in `migrate.mjs`, per
> explicit, dedicated operator authorization (see git log for that
> commit). Everything below was written when it was `false` and has been
> corrected in place for the discovery that motivated the correction:
> **this flag was never actually what blocked production writes.**
> `assertNotProduction()`'s own refusal logic (quoted below) does not
> consult this flag at all in its first, always-taken branch — it refuses
> any production-shaped target unconditionally, regardless of the flag's
> value. That was true when the flag was `false` and remains true now
> that it is `true`. Flipping the flag was a real, authorized, isolated
> change — it just doesn't do what its name might suggest by itself.
> Making it functionally meaningful would require a further, separate,
> deliberate change to `assertNotProduction()`'s own logic, which has NOT
> been made.

```js
const PRODUCTION_MIGRATION_ENABLED = true
```

This constant lives only in `migrate.mjs`'s own source code. It is not read
from an environment variable, a CLI flag, or a config file — the only way
to change it is to edit that line of source code. `assertNotProduction(uri,
dbName, label)` is called on **both** the source and destination before any
write-capable `MongoClient` connects, and unconditionally refuses (exit
code 2, `MigrationSafetyError`) any target where:

- `dbName` is exactly `jobhunter_ai_prod` (the known production database
  name), or
- the connection string matches an Atlas SRV hostname pattern
  (`mongodb.net`, case-insensitive) anywhere in it.

This refusal does not check `PRODUCTION_MIGRATION_ENABLED` at all — it is
truly unconditional, not merely "on by default." There is no flag that
bypasses this. `--i-understand-this-reads-production-data` and
`--i-approve-writing-to-destination` (section 6.3) only silence a
*separate* friction check for a genuinely-intended run against a real,
non-production database (for example, a future disposable Atlas cluster
reached over the network) — neither flag, nor any combination of flags,
touches `assertNotProduction()`. Enabling real production writes would
require a further, separate, deliberate change to `assertNotProduction()`'s
own refusal logic — not to the `PRODUCTION_MIGRATION_ENABLED` constant,
which has already been flipped and demonstrably does not have that effect.
That further change is exactly what the Phase 6B brief asked to be kept
out of scope, and which this build still does not do.

### 6.2 Disposable-name requirement for `dry-run`

`dry-run` additionally requires `DEST_DB_NAME` to match
`/(^|_)dryrun(_|$)/i` — the database name must contain `dryrun` as its own
underscore-delimited token (`dryrun`, `dryrun_x`, `x_dryrun`,
`x_dryrun_y` all match; `mydryrundb` does not). This is a hard-coded
allowlist pattern in the tool's source, not a naming convention operators
are trusted to follow. It is checked before the confirmation-flag
requirement, so `--run-id=... --i-understand-this-reads-production-data
--i-approve-writing-to-destination DEST_DB_NAME=some_other_name` is still
refused.

### 6.3 Confirmation flags and anti-footgun guards

Every write command requires both:

- `--i-understand-this-reads-production-data`
- `--i-approve-writing-to-destination`

(the first is the same flag `verify-migration.mjs` already uses; the
second is new to this tool, since this tool writes and the read-only
script never does). Missing either one is a hard failure before any
connection is made.

`runAntiFootgunGuards` (shared logic pattern with `verify-migration.mjs`)
additionally, unconditionally refuses:

- A byte-identical `SOURCE_MONGO_URL`/`DEST_MONGO_URL` — no override.
- Source and destination resolving to the same host **and** the same
  database name — no override.
- Source and destination resolving to the same host with *different*
  database names, unless `--i-confirm-destination-is-a-different-cluster`
  is also passed (covers the legitimate case of two local disposable
  instances that happen to share a host).

### 6.4 Classification guard

`migrateOneCollection` refuses (before staging anything) any collection
that is not classified `MUST_MIGRATE`, `GLOBAL_CONFIG`, `OPTIONAL`, or
`EMPTY_PROVISION_ONLY` in `lib/classification.mjs`. `REGENERATE` and `SKIP`
collections (including the known `activity` naming-bug collection, section
2.4) are refused unconditionally, with no flag to override — this is the
same classification the Phase 6A runbook assigned, transcribed once and
reused everywhere rather than re-decided per call site.

### 6.5 What section 12 of the Phase 6B brief asks for, and why none of it exists yet

The brief asks that any *future* real-production-migration mode require
gates that cannot be satisfied by an ordinary `--yes`: explicit migration
mode, explicit production confirmation, expected source/destination
identity, a run ID, confirmation a backup exists, confirmation the source
freeze is active, independently-verified encryption-key parity, and
confirmation destination validation passed. **None of these gates are
implemented in this build.** As of the Sept 2026 gate-enablement commit,
`PRODUCTION_MIGRATION_ENABLED` is `true`, so the reason is no longer "the
flag is false" — it is that `assertNotProduction()` still refuses any
production-shaped target unconditionally, before any of this deeper
confirmation machinery would ever run, so there remains no code path in
`migrate.mjs` that can reach production at all. Designing and implementing
that confirmation sequence — which would necessarily start with a
deliberate change to `assertNotProduction()`'s own refusal logic — is
still explicitly out of scope (see the "USER APPROVALS REQUIRED BEFORE
PHASE 6C" section of the final report, and the Sept 2026 gate-enablement
commit message) and is called out here so it is not mistaken for an
oversight.

---

## 7. Staging strategy

Every collection's staged copy lives at `<collection>__staging_<runId>` at
the **destination** database — never at the source, and never under the
real collection name. `stageCollection`:

- Drops any pre-existing collection of the same staging name first (a
  clean slate on retry — see section 9).
- Copies documents in batches of 500 via `insertMany(..., {ordered:
  false})`, so one bad document in a large batch doesn't block the
  documents around it from being counted (though see section 10 — a
  *schema-invalid* document still halts the whole collection, deliberately).
- Explicitly calls `createCollection()` if zero documents were copied and
  no schema failure occurred — MongoDB does not materialize a collection
  on zero writes, and several real collections in the current production
  database are currently empty (per the Phase 6A runbook's own headline
  finding), so without this, promoting an empty collection would fail with
  "source does not exist" purely because it staged correctly and had
  nothing to insert.

Promotion never leaves more than one collection under the real name: a
pre-existing collection there is renamed to `<name>__archived_<timestamp>`
in the same operation that renames staging into place, so there is no
window where both the old and new data are simultaneously live under the
production name, and the old data is never lost — only renamed aside.

---

## 8. Verification

`verifyStagedCollection` runs after every staging step and before any
promotion or reconciliation, checking, purely by reading both sides:

- Document count equality (source vs. staging).
- No duplicate `_id` in staging (MongoDB itself would refuse this within a
  single collection, but a staging collection could in principle receive
  documents from more than one source read if the tool were ever changed
  carelessly, so this is checked explicitly rather than assumed).
- No duplicate application-level `id` — unlike `_id`, nothing in this
  schema enforces uniqueness on `id` at the database level, even though
  `id` (not `_id`) is the identifier every cross-collection reference
  actually uses (Phase 6A runbook section 1). This is a real, catchable
  data-quality condition, not something MongoDB already prevents.
- For `payment_events` specifically: no duplicate `eventId` — zero
  tolerance, per runbook sections 11/15.
- A schema-shape fingerprint match between a 200-document sample from each
  side (section 2.3) — catches a structural drift (missing/extra/
  retyped field) without ever comparing actual values.
- A spot-check, on the same sample, that the application-level `id` field
  on each matched document is unchanged between source and staging.

Any issue fails the whole collection (`VERIFICATION_FAILED`, recorded in
the manifest) and blocks promotion/reconciliation for it. `verify` (the
standalone command) re-runs exactly these checks against an
already-staged collection without staging anything new — safe to run
repeatedly, makes zero additional writes.

---

## 9. Retry, resume, and idempotency

The manifest is the single source of truth for what's safe to (re-)do:

- `PENDING` or `FAILED` → **eligible to (re-)attempt.** Re-staging drops
  and recreates that collection's staging copy from scratch — a clean
  slate, not an append.
- `STAGED` or `VERIFIED` → already staged and verified; a full-run `dry-run`
  does not re-stage it, but the collection has not yet reached
  `PROMOTED`/`RECONCILED`.
- `PROMOTED` or `RECONCILED` → **done.** `Manifest.isDone()` short-circuits
  `migrateOneCollection` to `ALREADY_DONE` with no reads or writes at all —
  re-running a full migration after a partial success does not touch any
  already-completed collection.

A full `dry-run` halts the *entire remaining run* on the first collection
that fails (`haltOnFailure` defaults to true in `runFullMigration`), but
leaves every other collection's own manifest state exactly as it was —
nothing is shared or rolled back between collections. Re-running the same
`dry-run` command afterward resumes from the failed collection; collections
already `PROMOTED`/`RECONCILED` before the failure are skipped
(`ALREADY_DONE`) and the run continues past the point that previously
failed once the underlying issue is fixed.

Retrying an already-`PROMOTED` collection (e.g. re-running `promote` on it
directly) is a safe no-op — `ALREADY_DONE`, no new reads, no new writes.

---

## 10. Failure behavior — fail closed

- **Schema validation halts the collection, not the run's other
  collections.** A document in a user-owned collection missing its
  ownership field (`userId`, or for `referrals`,
  `referrer_user_id`/`referred_user_id`), or a `pricing_plans`/
  `feature_registry` document missing `code`, or a `system_config`
  document missing `key`, stops that collection's staging at the first
  such document. Documents staged before the bad one are left in the
  staging collection for inspection — not rolled back, not silently
  discarded — and the collection is marked `FAILED` with `errorCategory:
  SCHEMA_VIOLATION`.
- **An unexpected extra field never blocks anything.** This schema is
  intentionally treated as open/schemaless outside the specific required
  fields above — an unrecognized field is copied through byte-for-byte,
  never stripped, never a validation failure.
- **A destination conflict (a real collection already exists under the
  target name) never blocks promotion** — the existing collection is
  archived (section 7), never dropped, and the run continues.
- **A conflicting index (same key, different `unique`/`sparse`) is
  detected and left untouched** — `applyIndexPlan` reports it in the
  result but does not create, drop, or alter anything for that index.
  Promotion itself still succeeds; only that specific index is left for a
  human to resolve.
- **An unreachable source or destination fails fast**, within
  `MONGO_SERVER_SELECTION_TIMEOUT_MS` (default 8s), with a non-zero exit
  code — never hangs on the driver's default 30s-with-retries behavior.
- **A vanished staging collection at promotion time fails loudly** (the
  `rename()` throws, surfaced as a `FAILED` status with a sanitized error
  message) rather than silently creating an empty destination collection.

---

## 11. Logging and error sanitization

Console output includes: collection names, counts, statuses, durations,
and SHA-256 fingerprint hashes — never a document's field values, never a
connection string. `sanitizeMongoErrorMessage(message, knownUris)` is
applied to every error message before it is logged or written to the
manifest: any of the process's own known connection strings are replaced
with `[REDACTED_URI]` if they appear verbatim in a driver error, and
anything shaped like `user:pass@` is replaced with
`[REDACTED_CREDENTIALS]@` regardless of source. The manifest itself
(section 2.5) only ever stores database *names*, never a URI.

---

## 12. Security model and the security test suite

`lib/redact.mjs` additionally exports `scanForSecrets(text)` /
`assertNoSecrets(text, context)` — a deliberately broader, independent
detector (not the same code path as `sanitizeMongoErrorMessage`) used by
the dry-run test suite itself to scan every log line, manifest file, and
report the tool produced during a full run, checking for: MongoDB URIs
with embedded credentials, generic `scheme://user:pass@host` URIs, AWS
access key IDs, Clerk secret/publishable keys, Razorpay keys, bearer
tokens, PEM private-key headers, email addresses (allowing only the
reserved `.test`/`.invalid`/`.example` TLDs synthetic fixtures use),
phone-number-shaped strings, and `key: "value"`/`key=value`-style
assignments named password/secret/token/api key/encryption key. This is
intentionally broader than what the tool tries to avoid emitting, so it
can catch a mistake in the tool's own code rather than just confirming the
tool's own redaction worked. Section 14 below reports this scan's actual
result.

---

## 13. Cleanup

`cleanup-staging` lists every `<name>__staging_<runId>` collection at the
destination (optionally filtered by `--collection=` and/or
`--target-run-id=`) and drops each one — **except** a staging collection
the manifest still records as `VERIFIED` for that exact collection (i.e.
verified and ready to promote, but not yet promoted), which is skipped
unless `--force` is passed. This prevents an operator from accidentally
deleting verified-but-not-yet-promoted work while cleaning up genuinely
abandoned staging collections from earlier failed attempts. It never drops
a real (non-`__staging_`) collection, archived or otherwise.

---

## 14. Testing

### 14.1 New: the migration tool's own dry-run suite

```
npm run test:migration-tool
# or: node scripts/migration/smoke-test-migration-tool.mjs
```

Starts two disposable, ephemeral, local MongoDB instances via
`mongodb-memory-server` (a real `mongod` binary, downloaded once and run
entirely locally — never Atlas, never reachable from outside the machine
running the test), seeds one with the synthetic fixture set
(`scripts/migration/fixtures/build-fixtures.mjs`), and exercises the CLI
end-to-end as a real subprocess (never by calling internal functions
directly, so the actual command-line safety gates are what's under test).
54 checks currently pass, covering: a complete full-collection migration;
an interrupted migration (injected mid-collection failure) and resume;
retrying an already-promoted collection as a safe no-op; duplicate `_id`
and duplicate application-`id` detection; duplicate `payment_events
.eventId` detection; `_id` and application-`id` preservation through
promotion; byte-identical preservation of encrypted resume/interview text;
index creation and index-conflict detection (including
`payment_events.eventId`'s unique+sparse index specifically);
`pricing_plans`/`feature_registry`/`system_config` reconciliation,
including that `razorpay_plan_id` survives a second reconcile untouched;
staging-collection cleanup; verify-only mode making zero additional
writes; the disposable-name gate on `dry-run`; fail-closed handling of a
missing required field; pass-through of an unexpected extra field;
process-termination-style failure injection both mid-collection and
between collections; an unavailable source and an unavailable destination
both failing cleanly and quickly; every production/anti-footgun/
classification guard in section 6; and the security log scan itself
(section 12). Most recent run: **54/54 checks passed** (see the Phase 6B
final report delivered alongside this document for the full run
transcript).

### 14.2 Pre-existing tests re-run for regression safety

- `npm run test:security-static` — 1/1 pass (no client-supplied-`userId`-
  override pattern found; the migration tool does not touch client-facing
  routes at all, but this confirms no regression elsewhere in the repo).
- `npm run test:security-recording-exposure` — 33/33 pass (unrelated
  subsystem; re-run to confirm this phase's changes introduced no
  regression anywhere else in the repo).
- `npm run migration:verify` (the pre-existing read-only
  `verify-migration.mjs`) — manually pointed at a disposable
  `mongodb-memory-server` instance seeded with the same fixture set
  (source-only audit mode, no destination configured) as a compatibility
  check. Ran cleanly, exit code 0, correctly reported that no `users`
  collection was present to check orphans against (consistent with the
  Phase 6A runbook's own finding about the Clerk-only-identity
  architecture) and found no integrity issues. This confirms the new tool
  and the pre-existing read-only tool remain compatible with the same
  fixture shape.
- `npm run test:security-tenant-isolation` — **not run.** This test's own
  file header states it requires a real `MONGO_URL` reachable over the
  network (the actual application database, not a migration destination)
  and is expected not to be reachable from most CI/sandbox environments.
  Running it would also mean connecting this session to the application's
  real database, which is out of scope for a document-and-tooling phase
  explicitly scoped to disposable databases only. Reported honestly as
  **NOT-TESTED**, not silently skipped.

---

## 15. Known limitations and explicit non-goals

- The index plan (`lib/index-plan.mjs`) is a manually-synced copy of
  `mongo.client.js`'s `ensureIndexes()`, guarded only by a best-effort
  string-presence drift check (`checkDrift()`), not a real parser. A
  change to an index's *options* (not just which collections are indexed)
  in `mongo.client.js` without a matching update here would not be caught
  automatically.
- `dry-run`'s halt-on-first-failure means a full run stops at the first
  collection that fails; it does not attempt every remaining collection
  and report a full list of failures in one pass. This was a deliberate
  choice (matching the runbook's own "resumable, not best-effort" design)
  rather than an oversight.
- This tool has no knowledge of the initial production backup, the source
  freeze mechanism, or the DNS/Clerk cutover steps — those remain governed
  entirely by `PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md` and
  `PRODUCTION_CUTOVER_PLAN.md`, neither of which this tool touches or
  supersedes.
- Real production migration mode (section 6.5) is not designed,
  implemented, or enabled in this build. Building it is explicitly a later,
  separately-reviewed phase.
