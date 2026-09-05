# Phase 6C — Production Backup Plan

Status: **PLANNING ONLY. NOTHING IN THIS DOCUMENT HAS BEEN EXECUTED.** No
connection has been made to Emergent's production MongoDB or to any Atlas
cluster. No production document has been read, dumped, exported, copied,
modified, or deleted. This document describes the procedure for taking the
first real production backup; it does not perform that backup. Execution
requires the user's separate, explicit approval — see section M.

This document builds on, and does not repeat or override,
`PRODUCTION_DATA_MIGRATION_PLAN.md` (the mongodump/mongorestore mechanism
and `scripts/migration/verify-migration.mjs`'s read-only verification
design), `PRODUCTION_CUTOVER_PLAN.md` (the MIGRATION/CUTOVER/OBSERVATION
phases this backup feeds into), `PRODUCTION_ENV_CONTRACT.md` and
`PRODUCTION_CREDENTIAL_RECOVERY_MAP.md` (the authoritative list of which
environment variables are secret and where they currently live),
`docs/DEPLOYMENT.md` (the existing routine nightly-backup/cron baseline),
`PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md` (collection classification
and index plan), and `PHASE_6B_MIGRATION_TOOL.md` (the migration tool this
backup precedes). Where this plan's guidance depends on one of those
documents, it says so explicitly rather than re-deriving it.

---

## A. Source identity

- **System:** Emergent production MongoDB — the database currently backing
  `notcookedjobs.com` / `www.notcookedjobs.com`.
- **Database name:** `monorepo-init-1-jobhunter_ai`, confirmed by the
  Phase 5 inventory that `PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md`
  is built on (43 collections, 2,652 documents at the time of that
  inventory — a starting reference point for the anomaly check in
  section L, not an expected exact match, since real production traffic
  has continued since then).
- **Connection:** via the `MONGO_URL` environment variable, per
  `PRODUCTION_ENV_CONTRACT.md` — classified there as a **secret** value
  this agent has never held except for one already-disclosed, already
  logged exposure noted in `PRODUCTION_CREDENTIAL_RECOVERY_MAP.md` (a
  one-time, unavoidable dashboard rendering, not a chat paste). This plan
  does not request that value again in chat — see section 5 of the
  covering report and section H below.

## B. Destination identity

- **System:** MongoDB Atlas, the new cluster this engagement has built
  toward since Phase 6A.
- **Database name:** `jobhunter_ai_prod` — the same name `migrate.mjs`
  hard-codes into `KNOWN_PRODUCTION_DB_NAMES` and unconditionally refuses
  to ever write to (`PHASE_6B_MIGRATION_TOOL.md` section 6.1).
- **Important distinction this plan keeps explicit throughout:**
  `jobhunter_ai_prod` is the eventual **migration** destination — a later,
  separately-authorized phase, not this one. It is **not** where the
  backup archive itself is stored (that is section G, a plain file/object
  store, not a MongoDB database) and it is **not** written to anywhere in
  this document. Nothing in Phase 6C touches `jobhunter_ai_prod` in any
  way; it is named here only so source and destination are both on record
  in one place, per the brief's own structure.

## C. Backup mechanism

**Recommendation: `mongodump`, unfiltered, against the source.** This is
the same mechanism `PRODUCTION_DATA_MIGRATION_PLAN.md` already established
as the primary migration-copy tool and the same tool `docs/DEPLOYMENT.md`
already documents for routine nightly backups — using it here for the
*first, highest-stakes* backup reuses operational muscle the team already
has, rather than introducing a new mechanism. `mongodump` preserves every
field, BSON type, and index/collection-option definition exactly, with no
custom code in the loop that could silently mangle a document — a
meaningfully safer property for a one-time, high-consequence backup than a
hand-written document-by-document exporter would be.

```bash
# Run only in the operator's own secure execution environment — never in
# this session, never with a credential typed into chat. See section H.
mongodump \
  --uri="$SOURCE_MONGO_URL" \
  --db="monorepo-init-1-jobhunter_ai" \
  --gzip \
  --out="./ncj-production-backup-$(date -u +%Y%m%dT%H%M%SZ)"
```

No `--collection` filter, and no `--excludeCollection` — see section D for
why the backup must be unfiltered even though the migration tool itself
deliberately skips some collections.

**Atlas-native snapshot/backup**, evaluated as the brief asks: Atlas
clusters can offer continuous cloud backup / on-demand snapshots as a
platform feature (already recommended in `docs/DEPLOYMENT.md` for the
*destination* cluster's own ongoing protection once `jobhunter_ai_prod`
exists). Whether Emergent's production MongoDB is itself Atlas-hosted
underneath has never been confirmed by any audit in this repository — it
is reached only through an opaque `MONGO_URL`, and no document establishes
its backing infrastructure. This plan therefore does **not** rely on an
Atlas-native snapshot as the primary mechanism for the *source*, since its
availability cannot be assumed. If, at execution time, the operator
confirms the source is Atlas-hosted and an on-demand snapshot is available
through that project's own console, taking one is a reasonable **additional,
independent** layer of protection alongside the `mongodump` archive below —
never a replacement for it, since a platform snapshot is not portable,
not independently checksummable by us, and not restorable into an
arbitrary disposable database the way a `mongodump` archive is (section K).

## D. What is backed up

An unfiltered `mongodump` of `monorepo-init-1-jobhunter_ai` captures, for
**all 43 collections** the Phase 5/6A inventory identified — not only the
`MUST_MIGRATE`/`GLOBAL_CONFIG`/`OPTIONAL`/`EMPTY_PROVISION_ONLY` subset
`migrate.mjs` will eventually copy, and explicitly including the
`REGENERATE` (`ats_report_cache`, `ingested_company_jobs`,
`company_source_sync_state`) and `SKIP` (`activity`, `jobs`,
`mock_interview_sessions`, `resume_analyses`) collections the migration
tool itself will never touch:

- every document, byte-for-byte, including encrypted resume/interview
  ciphertext (`mongodump` never decrypts or interprets field contents —
  see section E for why this makes the backup step itself key-independent);
- every BSON type exactly as stored (ObjectId, Date, nested
  arrays/objects, etc.);
- both identifiers on every document: the native Mongo `_id` and the
  application-level `id` field (per `PHASE_6A_PRODUCTION_DATA_MIGRATION_
  RUNBOOK.md` section 1, `id` — not `_id` — is the identifier every
  cross-collection reference actually uses, so both must survive);
- every collection's index definitions and collection options, written by
  `mongodump` into each collection's `.metadata.json` alongside its
  `.bson` data file;
- every collection name, including ones the migration tool classifies
  `SKIP`/`REGENERATE` — a backup's job is complete disaster-recovery
  insurance, independent of any later decision about what gets migrated.

Deliberately backing up strictly more than what will be migrated is a
one-way door in the safe direction: it costs some extra storage (Phase
6A's own finding is that production is lightly used — 2,652 documents
total at last count — so this is not a meaningful volume concern) and
loses nothing.

## E. Encryption

The production `RESUME_ENCRYPTION_KEY` is **not needed to take this
backup**, and this plan does not request it, read it, or reference its
value anywhere. `mongodump` copies the `encrypted_text` fields on
`resumes`/`resume_versions`/`interview_sessions` exactly as stored —
ciphertext in, ciphertext out — with zero decryption involved at any point
in the backup mechanism itself. This is a safety property worth stating
explicitly: the highest-consequence secret in this entire engagement
(`PRODUCTION_CREDENTIAL_RECOVERY_MAP.md` calls it exactly that) never
needs to move, be typed, or be read by any tool this backup plan runs.

**Independent parity verification is a separate, later activity**, not
part of executing the backup, and this plan does not perform it. When it
does happen (after a real restore into a disposable database, per section
K, and with the operator's own access to both the production key and the
disposable environment), the check is: decrypt one already-known sample
ciphertext from the restored copy using the *exact* production
`RESUME_ENCRYPTION_KEY` value and confirm the plaintext matches what the
application itself would produce — proving the key that will be configured
on the new environment is byte-for-byte the same key that encrypted the
data being restored, not a different or regenerated one.
`RESUME_ENCRYPTION_KEY` must never be printed, logged, or committed at any
point in that process either — see section H.

## F. Backup integrity

Two independent integrity layers, both mechanical (not "it looked fine"):

1. **Document counts, immediately after the dump completes, before
   anything is moved or stored.** Run `scripts/migration/verify-migration.mjs`
   in its existing **source-only audit mode**
   (`SOURCE_MONGO_URL=... SOURCE_DB_NAME=monorepo-init-1-jobhunter_ai node
   scripts/migration/verify-migration.mjs`) against the *live source*
   immediately before or after the dump, and compare its per-collection
   counts against `mongodump`'s own per-collection completion log (it
   prints a document count for every collection it finishes). A mismatch
   between what the source reports and what the dump actually wrote is a
   stop condition (section L) — this reuses an already-built, already-
   tested tool rather than inventing a new counting mechanism.
2. **Archive integrity via checksums, independent of MongoDB entirely.**
   ```bash
   # Per-file manifest of the raw dump directory
   find ./ncj-production-backup-<timestamp> -type f -exec sha256sum {} \; \
     > ./ncj-production-backup-<timestamp>.sha256manifest

   # A single portable archive plus its own top-level checksum
   tar czf ncj-production-backup-<timestamp>.tar.gz ncj-production-backup-<timestamp>/
   sha256sum ncj-production-backup-<timestamp>.tar.gz \
     > ncj-production-backup-<timestamp>.tar.gz.sha256
   ```
   The per-file manifest lets a later integrity check confirm nothing in
   the dump directory was altered or truncated without needing to inspect
   document contents (a manifest of hashes and file sizes contains no
   PII — it is safe to store, share with a reviewer, or commit into an
   internal tracking issue, unlike the archive itself). The single
   archive-level checksum is the fast, cheap check to run every time the
   archive is copied or moved (section G) — if it doesn't match, stop and
   re-copy from the last known-good location rather than trusting a
   partially-transferred file.

Metadata can be inspected without exposing PII at any point: collection
names, per-collection document counts, and the `.metadata.json` index
definitions are all safe to read, log, and paste into a status report:
none of them contain a document's field *values*. The `.bson` data files
themselves are exactly where the real (encrypted, but still real) user
data lives and are handled under section G/H's access restrictions, never
pasted anywhere.

## G. Backup storage

**Recommendation:** a private, access-restricted object store the
operator already controls and that is separate from both Emergent and the
new Atlas project — for example a dedicated, non-public cloud storage
bucket (S3/R2/GCS) with server-side encryption enabled, or, at minimum,
an access-restricted directory on infrastructure the operator directly
controls (never a laptop's default Downloads folder, never a shared drive
with broad access). This repository already uses Cloudflare R2 for
recording storage (`packages/storage/*`, Phase E.2) — reusing that same
provider relationship for the backup archive (a **separate, clearly-named
bucket or prefix**, e.g. `ncj-production-backups/`, never mixed into the
recordings bucket) is a reasonable default if the operator wants to avoid
introducing a new vendor, consistent with the standing cost-control
instruction to prefer existing vendors over new ones — but this plan does
not mandate R2 specifically; any access-restricted, encrypted-at-rest
store the operator controls satisfies the requirement.

**Access restrictions:** the storage location must be reachable only by
the operator's own credentials — never made public, never given a
broadly-shared link, never granted to this agent as a standing credential.
This agent's role in storage is limited to running the `tar`/`sha256sum`
commands above and, if asked, verifying a checksum against a copy it can
reach through the same secure channel the operator uses — never holding
independent, persistent access to the bucket itself.

**Retention:** keep at minimum through the full `PRODUCTION_CUTOVER_PLAN.md`
observation window (that document recommends 7 days post-cutover) plus a
margin — a reasonable default is 30 days after cutover is confirmed
stable, then re-evaluate whether to keep it longer as a standing disaster-
recovery artifact (a small, cheap thing to keep indefinitely at this
data volume — Phase 6A's own finding is that the whole database is a few
thousand documents) versus deleting it once the new production database
has itself been running its own routine backup cadence
(`docs/DEPLOYMENT.md`'s existing nightly-cron pattern) for long enough to
be trusted on its own.

## H. Credential security

- `SOURCE_MONGO_URL` (production's real `MONGO_URL`) and any storage-
  destination access credential are supplied **only** as environment
  variables in the operator's own secure execution shell, or entered
  directly into that environment's own secret-management UI — **never**
  as a command-line argument (which would expose them in that machine's
  process listing, e.g. `ps aux`, and frequently in shell history), and
  **never** typed into this chat. **USER MUST ENTER THIS DIRECTLY IN THE
  SECURE ENVIRONMENT.**
- No credential is ever committed to this repository, written to a log
  file, included in the manifest/checksum files from section F, or pasted
  into any report this agent produces — consistent with every prior phase
  of this engagement.
- Errors from `mongodump`/`mongorestore` must be sanitized before being
  reported anywhere outside the operator's own terminal — the same
  `sanitizeMongoErrorMessage()` pattern `scripts/migration/lib/redact.mjs`
  already implements (strip a known URI verbatim, strip anything shaped
  like `user:pass@`) applies equally here; a raw, unsanitized driver error
  can otherwise leak a connection string in its text.
- Section 5 of the covering report enumerates exactly which credentials
  the eventual execution will need, without requesting any of their
  values here.

## I. Production safety

This backup procedure is **read-only against the source** in every
respect:

- `mongodump` issues only read operations against the source — it has no
  write, update, delete, or administrative command in its own mechanism.
- **No destination writes**: this plan does not restore anything into
  `jobhunter_ai_prod` or any other persistent database — the only restore
  described anywhere in this document (section K) targets a disposable,
  throwaway database created solely to prove the archive is usable, and is
  torn down afterward.
- **No DNS changes** — DNS is entirely `PRODUCTION_CUTOVER_PLAN.md`'s CUTOVER
  phase, far later and separately gated.
- **No Render changes** — no service configuration, environment variable,
  or deployment is touched.
- **No Clerk changes** — no application, domain, or key configuration is
  touched.
- **No source freeze, no maintenance mode toggle, no write-blocking action
  against Emergent** is part of this document — `PHASE_6A_PRODUCTION_
  DATA_MIGRATION_RUNBOOK.md`'s own finding (`system_config.maintenance_mode`
  is not actually enforced anywhere in code) means a freeze is a
  separate, later, and still-unresolved mechanism design question, not
  something this backup plan invokes or assumes.

## J. Backup freshness

Per `PRODUCTION_CUTOVER_PLAN.md`'s own MIGRATION and CUTOVER phases, **two
backups are advisable, not one**:

1. **This first backup** — taken as soon as it's approved, independent of
   any specific cutover date. Its purpose is to prove the entire mechanism
   (dump → checksum → store → restore-test → verify) end to end while
   there is no time pressure, exactly the same reasoning
   `PRODUCTION_DATA_MIGRATION_PLAN.md` already used for building the
   migration tool itself ("proven rather than written under time
   pressure"). This backup is *not* the one actually used for the real
   migration if meaningful time passes before cutover.
2. **A final backup immediately before cutover** — `PRODUCTION_CUTOVER_
   PLAN.md`'s CUTOVER step 2 already calls for re-running the migration/
   verification "one final time to capture any writes that happened
   between the first dump and now." The same logic applies to the backup
   itself: the archive that actually gets restored into the new
   environment at cutover should be as fresh as practically possible
   relative to the source freeze, not the same one taken during initial
   testing days or weeks earlier. This plan recommends treating the first
   backup as a **rehearsal and disaster-recovery artifact**, and always
   taking a second, final one in the same tested manner immediately ahead
   of the actual cutover window.

## K. Restore verification

The archive is proven usable **without ever restoring over production**,
by restoring into a disposable database and running the same read-only
tooling this engagement already trusts:

```bash
# Disposable destination only — never jobhunter_ai_prod, never anything
# that could be mistaken for it. A name containing "dryrun" is consistent
# with migrate.mjs's own disposable-name convention.
mongorestore \
  --uri="$DISPOSABLE_MONGO_URL" \
  --gzip \
  --nsInclude="monorepo-init-1-jobhunter_ai.*" \
  --nsFrom="monorepo-init-1-jobhunter_ai.*" \
  --nsTo="ncj_restoretest_dryrun.*" \
  ./ncj-production-backup-<timestamp>/
```

Then run the existing, already-tested, read-only
`scripts/migration/verify-migration.mjs` in source-only audit mode
pointed at the *restored disposable copy* (treating it as the "source"
for the script's own purposes, since the script only ever reads):
per-collection document counts, ownership (`userId`) counts, orphan
counts, and duplicate-`_id` counts all come back exactly as they would
against the real production source, with zero risk, because nothing in
this step ever connects to Emergent or to `jobhunter_ai_prod`. A restore
that produces the same per-collection counts `mongodump` itself logged
(section F item 1) and passes the script's own internal-consistency
checks is strong, mechanical evidence the archive is complete and
faithfully restorable — not just "the command exited 0."

The disposable restore-test database is dropped once this check completes
(`cleanup-staging`-style discipline — never left lying around as an
undocumented, forgotten copy of production-shaped data, even encrypted
and even disposable-named).

## L. Failure handling

Every step below is a **stop condition** — proceeding past any of these
on a "probably fine" basis is exactly the failure mode this plan exists to
prevent:

- **`mongodump` exits non-zero, or logs an error for any collection**:
  stop. Do not proceed to storage or restore-testing with a partial dump.
  Investigate the sanitized error (section H) before retrying.
- **A collection's dumped document count doesn't match the live source
  count from the same window** (section F item 1): stop. This can
  legitimately happen if real writes landed on production during the dump
  window (an expected, non-catastrophic case, since this is a live site
  with real users, not a case for panic) — the fix is to re-run the dump,
  not to proceed with a known-stale count difference unexplained.
- **A checksum fails at any point after transfer/storage** (section F
  item 2): stop. Do not restore-test or rely on an archive whose checksum
  doesn't match its manifest — re-copy from the last verified-good
  location and re-check before doing anything else with it.
- **The archive is incomplete** (a collection's `.bson`/`.metadata.json`
  pair is missing, `tar -tzf` fails to list the full expected file set, or
  the restore-test in section K errors partway through): stop. Treat the
  backup as failed, not partially usable, and re-run the dump from
  scratch rather than trying to patch a partial archive.
- **In every stop case**: the source (production) has not been written to
  and needs no remediation — `mongodump` never risked it. The only
  consequence of any failure here is redoing the backup, which is exactly
  why taking it well ahead of the real cutover (section J) matters.

## M. Approval gate

**Execution of this plan requires the user's separate, explicit approval
and has not been given.** Nothing in this document authorizes running any
command against Emergent's production MongoDB, against any Atlas cluster,
or against any real credential. This plan is deliverable and reviewable
as written; the earliest any command in it runs is after the user
explicitly says to proceed, in their own words, in this conversation —
not inferred from silence, from a prior approval of a different phase, or
from this document's own existence.

---

## N. Pre-flight rehearsal (2026-09-05 round)

The exact command shapes in sections C and K were rehearsed end to end,
entirely against local, ephemeral, disposable `mongodb-memory-server`
instances seeded with Phase 6B's synthetic fixture set — never against
Emergent, never against Atlas, never with a real credential. This is
evidence about the *mechanism*, not about production itself: the real
source's server version, network reachability, and actual data shape
remain unconfirmed until section 5's pre-flight identity check is
authorized and run for real.

- **Tooling installed for this rehearsal, official builds only**, direct
  from MongoDB Inc.'s own CDN (`fastdl.mongodb.org` /
  `downloads.mongodb.com`), matching this environment's OS/architecture
  (Ubuntu 24.04, x86_64): `mongodump`/`mongorestore` 100.18.0 and
  `mongosh` 2.10.0. Per the official compatibility table, 100.18.0
  supports MongoDB server 4.2 through 9.0 — a wide enough range that
  compatibility with Emergent's actual (unconfirmed) server version is
  very likely, but not itself proof of it.
- **Rehearsed and confirmed working exactly as documented**: an
  unfiltered `mongodump --gzip` of a 49-collection, 139-document synthetic
  database, producing one `.bson.gz` + `.metadata.json.gz` pair per
  collection; a SHA-256 manifest over every dump file; `mongorestore
  --gzip --nsInclude/--nsFrom/--nsTo` into a **second, separate** disposable
  instance (never the same instance as the "source"); all 49 collections
  and all 139 documents restored with exactly matching per-collection
  counts; the source instance independently confirmed untouched by the
  restore step; a real encrypted-text field
  (`resumes.encrypted_text`) byte-for-byte identical between source and
  restored copy; both the Mongo `_id` and the application-level `id` on
  the same sampled document preserved exactly; and the existing
  `scripts/migration/verify-migration.mjs`, unmodified, run in source-only
  audit mode against the restored copy, completing cleanly.
- **One bug found and fixed during this rehearsal — in the throwaway test
  script, not in this plan's documented commands.** The first rehearsal
  attempt passed `mongorestore` the dump's per-database subdirectory
  instead of the top-level dump directory `mongodump`'s `--out` had
  created; `mongorestore` silently skipped every file ("don't know what
  to do with file ... skipping", 0 documents restored) because a
  per-database subdirectory alone gives it no enclosing database name to
  infer a source namespace from. Section C's `--out` and section K's
  restore command were already written using the correct top-level
  directory throughout and required no change — this was exactly the
  kind of mistake a pre-flight rehearsal against disposable data exists
  to catch before it could ever be made against a real archive.
- Both disposable instances, the synthetic dump directory, and the
  throwaway rehearsal script itself were torn down/deleted after this
  check; nothing from it persists in this repository. `mongodump`,
  `mongorestore`, and `mongosh` remain installed in this cloud sandbox's
  own workspace for any future rehearsal, but are configured with no
  credential and connected to nothing.

---

**Reminder, per the standing instruction covering this entire phase:
Phase 6C has not been executed. No production database has been touched.
No production data has been read, copied, or changed. No backup has been
performed.**
