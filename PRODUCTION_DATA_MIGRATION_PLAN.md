# Production Data Migration Plan (Phase 3)

Status: **plan and tooling only. No production data has been read, copied,
modified, or deleted.** This cannot be executed until Phase 2's blocker
(production MongoDB access) is resolved by the user. Everything below is
buildable and testable today against non-production data (this session's
own preview Atlas cluster, or a local Mongo) precisely so that when
production access is eventually granted, the tool is already proven rather
than written under time pressure.

## Scope — every collection type in the app, cross-checked against the real repository code

Built by grepping the actual `COLLECTIONS` constant
(`packages/config/constants.js`) and every `super('<name>')` /
`collectionName` literal across `repositories/mongo/*.repo.js` and
`repositories/mongo/mongo.client.js`'s index-bootstrap list — not assumed
from the feature list alone. This produced a longer, more accurate list
than the earlier passes' feature-level guesses:

`users`, `resumes`, `resume_versions`, `ats_reports`, `jobs`,
`applications`, `application_timeline`, `application_reminders`,
`application_documents`, `offers`, `interview_sessions`,
`mock_interview_sessions`, `studio_sessions`, `career_profiles`,
`career_roadmaps`, `roadmap_items`, `coach_conversations`,
`nova_conversations`, `nova_briefings`, `nova_analytics_events`,
`nova_recommendation_state`, `favorite_jobs`, `saved_searches`,
`job_view_history`, `user_preferences`, `notifications`, `subscriptions`,
`subscription_logs`, `payments`, `payment_events`, `coupons`, `referrals`,
`referral_rewards`, `usage_history`, `feature_usage`, `ai_feedback`,
`ai_usage`, `company_matches`, `audit_logs`, `activity_log`, `visits`,
`client_perf`, `client_errors`, plus system/non-user-owned collections
`pricing_plans`, `feature_registry`, `seo_pages`, `system_config`,
`ats_report_cache`, `admin_users`, `admin_audit_log`, `encryption_audit`.

**Rather than hardcode this list into the migration script** (which would
silently drift out of date the next time a new collection is added, as
already happened between this round's list and the prior round's shorter
guess), the verification script below **auto-discovers every collection
present in the source database** via `listCollections()` and classifies
each one as user-owned or not by sampling its documents for a `userId`
field — see the script for the exact heuristic. The list above is
documentation of what to *expect* to see, useful for sanity-checking the
script's own output, not an input the script depends on.

Every user-owned collection carries a `userId` field that must be
preserved exactly through migration — per the standing instruction, **no
user data may be merged between tenants**, and ownership is the single
most important invariant to verify.

## Migration approach

**mongodump/mongorestore is the primary mechanism**, not a custom
document-by-document copier, for two reasons: (1) it's MongoDB's own
tested tool for exactly this job — preserves every field, index, and BSON
type exactly, including encrypted resume text, with no risk of a
hand-written copy loop silently mangling a field; (2) it's the same tool
`docs/DEPLOYMENT.md` already recommends for backups, so this migration
uses the same operational muscle the team will use for ongoing backups
afterward.

```bash
# 1. Dump production (read-only against the source — never write to it)
mongodump --uri="$SOURCE_MONGO_URL" --db="$SOURCE_DB_NAME" --out=./ncj-migration-dump

# 2. Restore into the new Atlas cluster, into a NEW database name first —
#    never restore directly over an existing database, even an empty one,
#    until the verification script below has passed.
mongorestore --uri="$DEST_MONGO_URL" --nsInclude="$SOURCE_DB_NAME.*" \
  --nsFrom="$SOURCE_DB_NAME.*" --nsTo="$DEST_DB_NAME.*" ./ncj-migration-dump
```

The verification script below then runs against source and destination
independently — it never assumes the restore succeeded just because the
command exited 0.

## `scripts/migration/verify-migration.mjs`

Dry-run by default. Requires `SOURCE_MONGO_URL`/`SOURCE_DB_NAME` and, once
a restore has actually been run, `DEST_MONGO_URL`/`DEST_DB_NAME`. With only
the source configured, it runs in **source-only audit mode** — useful today,
against preview or any reachable Mongo, without touching a destination at
all.

For every collection in the scope table it reports:
- **source count** — total documents.
- **destination count** — total documents (skipped, marked `N/A` in
  source-only mode).
- **ownership count** — documents with a non-null, non-empty `userId` field,
  for every collection expected to carry one.
- **orphan count** — documents whose `userId` does not match any document
  in that database's `users` collection (a real integrity signal: an
  orphan means either a deleted user whose data was never cleaned up, or a
  data-quality bug — either way, worth surfacing before cutover, not
  silently carrying forward).
- **duplicate count** — documents sharing the same `_id` more than once
  within a single collection dump (should always be zero for a correct
  Mongo export; a non-zero value means the dump/restore process itself is
  suspect and must be investigated before trusting anything else in the
  report).

The script never writes anything — it only runs `find`/`countDocuments`/
aggregation reads, against both source and destination, and refuses to run
at all in any mode other than dry-run unless `--i-understand-this-reads-
production-data` is explicitly passed (a deliberate friction point, not a
functional gate — reads are safe, but the flag makes it impossible to run
this against a real production URL by accident, e.g. via a copy-pasted
command from a different context).

See `scripts/migration/verify-migration.mjs` in this commit for the actual
implementation.

## Order of operations for the real migration, once Phase 2 is unblocked

1. **Confirm the source** — get production's real `MONGO_URL`/`DB_NAME`
   from the user (via whatever secret-retrieval flow they use — never
   pasted into chat, per the standing rule; the value only needs to reach
   an env var in the execution environment, e.g. entered directly into
   Render's dashboard or a local `.env` the user controls).
2. **Run the verification script in source-only mode first** — establishes
   the real baseline counts *before* touching anything else. This alone is
   valuable independent of the rest of the plan (it's the first real
   census of production data this engagement will have).
3. **`mongodump` production** into a local/secure location — read-only
   against the source, verified by MongoDB's own tooling, not a custom
   script.
4. **`mongorestore` into a brand-new Atlas database** (never the existing
   preview database, never an in-place overwrite of anything) — kept
   completely separate until verified.
5. **Run the verification script in full source+destination mode** —
   source count must equal destination count, per collection; ownership
   count must match between source and destination (proves no `userId`
   was dropped or altered in transit); orphan count must be identical
   between source and destination (proves no new orphans were introduced
   by the copy itself — pre-existing orphans are a separate, honestly
   reported finding, not a migration bug); duplicate count must be zero on
   both sides.
6. **Only after every check in step 5 passes**: the new Atlas cluster is
   considered a verified copy. Production's original database is
   untouched throughout this entire process — nothing is deleted or
   modified at the source, ever, as part of this migration. The cutover
   itself (pointing the live application at the new database) is a
   separate, later step in `PRODUCTION_CUTOVER_PLAN.md`, not part of this
   document.
7. **Keep the original production database live and untouched** for a
   defined observation window after cutover (see cutover plan's
   OBSERVATION phase) — this migration plan does not delete or decommission
   the source database; that decision belongs to the cutover plan's much
   later EMERGENT SHUTDOWN phase, explicitly gated on its own checklist.

This plan is intentionally **read-and-copy, never move-and-delete** — the
destructive half (removing the old database) is out of scope for this
document entirely and is gated separately.

---

## Round 15, Phase 4 addendum: collection-by-collection migration map, indexes, and constraints

Confirmed this round by reading `repositories/mongo/mongo.client.js`'s
`ensureIndexes()` function directly (the single place every index in this
application is defined) rather than inferring from feature names:

- **Exactly one unique constraint exists in the entire schema**:
  `payment_events.eventId` (`unique: true, sparse: true`) — a payment
  idempotency guard. No other collection has a uniqueness constraint at
  the database level; ownership/ID uniqueness elsewhere is enforced at
  the application layer (UUID-style `id` fields generated by the app, not
  Mongo `_id` uniqueness on a business key).
- **Zero TTL indexes exist** (`expireAfterSeconds` does not appear
  anywhere in the codebase) — nothing auto-expires at the database level.
  Any "cache" or "session" collections are managed by application logic,
  not Mongo TTL, so a migration does not need a separate strategy for
  expiring documents differently than any other collection.
- **No cross-collection foreign-key enforcement exists at the database
  level** (expected for MongoDB) — relationships (`resumeId` on
  `ats_reports`, `applicationId` on `application_timeline`/`application_
  reminders`/`application_documents`/`offers`, `resumeId` on `resume_
  versions`) are referential by convention in application code, not
  enforced by Mongo. This means the migration's orphan-detection concept
  (already built into `verify-migration.mjs` for `userId` → `users`)
  could, if wanted later, be extended to check these secondary references
  too — not built this round, since the primary ownership check
  (`userId`) is the one the standing instructions specifically require
  ("preserve ownership userId... no user data may be merged between
  tenants").

### Collection-by-collection map

Every collection auto-discovered by `verify-migration.mjs` follows the
same source→destination shape; documented here explicitly per Round 15's
request, rather than left implicit in the script's generic logic:

| Property | Value (applies uniformly to every collection) |
|---|---|
| **Source** | Production's MongoDB, once its connection string is known (Phase 2, still BLOCKED) |
| **Destination** | A brand-new MongoDB Atlas database — never an existing database, never the preview's `jobhunter_ai_preview` |
| **Ownership field** | `userId`, for every collection the auto-discovery heuristic classifies as user-owned (see `verify-migration.mjs`'s sampling logic); system/config collections (`admin_users`, `admin_audit_log`, `pricing_plans`, `feature_registry`, `seo_pages`, `system_config`, `ats_report_cache`, `encryption_audit`) are migrated as-is, with no per-tenant ownership check, since they are not tenant data |
| **Migration method** | `mongodump`/`mongorestore` (preserves every field, index definition, and BSON type exactly — see the rationale in the section above this addendum) |
| **Validation** | `npm run migration:verify` in full mode: source count = destination count, ownership count matches, orphan count unchanged (no *new* orphans introduced by the copy), duplicate count zero on both sides, for every collection |
| **Rollback strategy** | Trivial by construction: the destination is a brand-new database, never an in-place overwrite. A failed or aborted migration is rolled back by simply not cutting over — delete the new (empty-of-real-traffic) destination database and start over. The source is never modified, so there is nothing to roll back on that side, ever |
| **Risk** | Low for the copy mechanism itself (a well-tested, standard MongoDB tool); the real risk in this entire plan is entirely concentrated in getting the *source* connection string right and confirming no writes land on the old database between the final dump and cutover (`PRODUCTION_CUTOVER_PLAN.md`'s MIGRATION/CUTOVER phases already address this with a re-dump-before-cutover step) |

### The one exception worth naming explicitly: `payment_events`

Because of its unique `eventId` index, a `mongorestore` that somehow ran
twice against the same destination (operator error, not a normal path)
would fail loudly on a duplicate key rather than silently double-inserting
— this is a helpful built-in safety property of this specific collection,
not something the migration script needs to add logic for.

---

## Round 16, Phase 5 addendum: additional safety hardening

`scripts/migration/verify-migration.mjs` gained an explicit `DRY_RUN=true`
mode this round — separate from "no destination configured." Setting it
forces dry-run behavior even if `DEST_MONGO_URL`/`DEST_DB_NAME` are both
present (useful for confirming a new Atlas database is reachable and has
the expected shape without ever running the destination-side comparison
queries), and it always wins over any other flag or configuration — a
deliberate belt-and-suspenders design, not just documentation. The script
now also prints the source and (if configured) destination database
*names* — never the connection string or host — at the very start of every
run, explicitly asking the operator to confirm those names are what they
expect before anything queries either database. Re-verified this round:
`node --check` passes, and the script still fails closed with a clear
message when `SOURCE_MONGO_URL`/`SOURCE_DB_NAME` are absent, regardless of
`DRY_RUN`'s value. `scripts/pre-deploy/12-production-independence.sh`
(new this round) now permanently checks that this script contains no
write/delete database call and still requires both `SOURCE_MONGO_URL` and
the `--i-understand-this-reads-production-data` flag — a regression guard
against a future round quietly weakening this safety mechanism while
iterating quickly.
