# Phase 6A — Production Data Migration Runbook

Status: **PLANNING ONLY.** Nothing in this document has been executed. No
production document has been inserted, updated, deleted, dumped, or
restored. No index has been created. No Emergent, Render, Atlas, DNS, or
Clerk configuration has been touched. This document exists so another
engineer (or a future round of this engagement) can execute the migration
safely, without re-deriving the analysis that produced it.

This document builds directly on, and does not repeat, three existing
documents: `PRODUCTION_DATA_MIGRATION_PLAN.md` (the mongodump/mongorestore
mechanism and the original `verify-migration.mjs` design),
`PRODUCTION_CUTOVER_PLAN.md` (DNS, Clerk domains, Cloudflare, webhook, and
Emergent-shutdown mechanics), and `docs/DEPLOYMENT.md` (baseline backup/cron
guidance). Where this runbook's guidance depends on those documents it says
so explicitly rather than re-deriving it.

---

## 1. Executive summary

Phase 5 (complete) inventoried the real production database
(`monorepo-init-1-jobhunter_ai`, 43 collections, 2,652 documents) and
classified every collection the codebase knows about. The headline finding
that shapes this entire runbook: **production is very lightly used**. Of
the 43 live collections, the large majority currently hold zero or a
handful of documents; the real volume is concentrated in a few places
(`seo_pages` 1,369, `visits` 647, `nova_analytics_events` 262, `ai_usage`
181, `pricing_plans`/`system_config`/`feature_registry` as small,
self-seeding config sets). No real payment, subscription, or job-application
data exists yet (`payments`, `payment_events`, `subscriptions`,
`applications` all currently read 0 documents). This does not lower the
care this runbook takes — the mechanism must be correct regardless of
volume, and the *next* real user's data must be handled exactly as
carefully as the current, mostly-empty state — but it does mean the actual
data-copy step, when it runs, is small and fast, and the bulk of the real
engineering risk here is in getting the *mechanism, ordering, and
verification* right, not in moving a large volume of data.

Two structural facts discovered during this planning pass materially change
the practical migration effort and are worth stating up front rather than
buried in section 7/8:

1. **Every document in this schema carries two different identifiers**: a
   native MongoDB `_id` (an `ObjectId`, assigned by the driver, never read
   by any application code) and an application-level `id` field (a UUIDv4
   string, assigned by `BaseMongoRepository.create()`). Every cross-collection
   reference in this codebase (`resumeId`, `applicationId`,
   `userId`, `interview_session_id`, etc.) points at the `id` field, never
   at `_id`. `BaseMongoRepository._clean()` strips `_id` from every document
   the application ever reads. This means the instruction to preserve `_id`
   is easy to satisfy (mongodump/mongorestore preserves it automatically,
   with no extra work) but is not the identifier that actually matters for
   correctness — the `id` field is. Both must survive, and mongodump/
   mongorestore preserves both by default, so there is no actual tension
   here — but any future engineer tempted to write a document-by-document
   copy script instead of using mongodump/mongorestore must understand this
   distinction, because a naive re-insert that lets the driver assign a new
   `_id` is harmless, while one that regenerates `id` would silently break
   every foreign-key reference in the database.

2. **`pricing_plans`, `feature_registry`, and `system_config` are already
   self-seeding.** `repositories/mongo/mongo.client.js`'s `getDb()` calls
   `bootstrapEntitlements()` (`services/entitlements/bootstrap.js`) on the
   first database access after every process boot, which idempotently runs
   `seedPlans()`, `seedFeatureRegistry()`, and
   `systemConfigService.ensureDefaults()`. This is almost certainly *why*
   the destination Atlas database already shows exactly 6 `pricing_plans`
   documents (the current canonical plan set) even though no migration has
   run yet — the already-connected Render production service booted at
   least once and self-seeded them. Practically, this means "migrating"
   these three collections is less about copying documents and more about
   *reconciling the deltas* the auto-seed does not know about (the 5
   deprecated pricing codes, any admin-edited `feature_registry`/
   `system_config` values, `coupons`). Section 8 and section 7 give the
   exact reconciliation for each.

## 2. Current source/destination state

| | Source | Destination |
|---|---|---|
| Platform | Emergent-hosted MongoDB | MongoDB Atlas |
| Database | `monorepo-init-1-jobhunter_ai` | `jobhunter_ai_prod` |
| Collections | 43 (live-counted, Phase 5) | 36 (Phase 4 finding — mostly bootstrap/seed data) |
| Documents | 2,652 | Configuration/seed data only; no real user data migrated |
| Application | — | Render independent production service, already deployed, already connected to this Atlas database (per this task's own brief — not independently re-verified live this round) |
| Reachability this session | Read-only, via the user-entered MongoDB Viewer session (Phase 4/5) | Read-only, via authenticated Atlas Data Explorer (Phase 4) |

Nothing about this state changes as a result of this planning pass.

## 3. Migration scope

In scope: every collection the Phase 5 inventory found or the codebase
defines (57 names total — 43 live in source, plus 14 the codebase expects
but that do not currently exist in the source database). Out of scope for
Phase 6A specifically (planning only): DNS, Clerk configuration, Render
service configuration beyond what's needed to point at the verified
destination, and Emergent decommissioning — all governed by
`PRODUCTION_CUTOVER_PLAN.md` and, for Emergent shutdown specifically,
`EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md`, neither of which this document
supersedes.

## 4. Collection classification

Reproduced exactly as handed down from Phase 5 — **not** re-derived or
altered here, per instruction. Where this planning pass surfaced a reason
to reconsider one, it is flagged separately below the table rather than
silently changed.

**MUST MIGRATE:** `activity_log`, `admin_audit_log`, `admin_users`,
`ai_usage`, `ats_reports`, `audit_logs`, `career_profiles`, `feature_usage`,
`interview_sessions`, `notifications`, `nova_briefings`,
`nova_recommendation_state`, `resumes`, `studio_sessions`, `usage_history`,
`user_preferences`

**GLOBAL CONFIG:** `coupons`, `feature_registry`, `pricing_plans`,
`seo_pages`, `system_config`

**OPTIONAL:** `client_errors`, `client_perf`, `nova_analytics_events`,
`perf_samples`, `visits`, `users`

**REGENERATE:** `ats_report_cache`, `ingested_company_jobs`,
`company_source_sync_state`

**SKIP:** `activity`, `jobs`, `mock_interview_sessions`, `resume_analyses`

**EMPTY — PROVISION ONLY:** `ai_feedback`, `application_documents`,
`application_reminders`, `application_timeline`, `applications`,
`company_matches`, `offers`, `payment_events`, `payments`,
`referral_rewards`, `referrals`, `resume_versions`, `subscription_logs`,
`subscriptions`, `career_roadmaps`, `roadmap_items`, `favorite_jobs`,
`saved_searches`, `job_view_history`, `interview_recordings`,
`coach_conversations`, `nova_conversations`, `encryption_audit`

**Flagged for reconsideration (not changed):**
- `payment_events` and `payments` are classified EMPTY — PROVISION ONLY,
  which is correct for *data* (there is none), but they carry the schema's
  one unique index (`payment_events.eventId`) and should be treated with
  MUST-MIGRATE *urgency* for index/schema provisioning specifically —
  see section 6. Provisioning them correctly is not optional just because
  the bucket name says "optional-sounding."
- `users` is OPTIONAL per Phase 5 (no write path in current code). Worth a
  one-time confirmation before Phase 6B that nothing in the Render
  production environment (e.g. an admin script, a support tool) expects
  this collection to exist — the codebase itself does not, but this
  runbook can't see tooling outside this repository.

## 5. Migration order

Ordering matters here for two reasons, neither of which is a hard MongoDB
constraint (there is no foreign-key enforcement anywhere in this schema —
confirmed in `PRODUCTION_DATA_MIGRATION_PLAN.md`'s Round 15 addendum): it
keeps `verify-migration.mjs`'s orphan-detection meaningful at every
intermediate step (a child collection migrated before its parent would
show 100% orphans transiently, which is confusing even though harmless),
and it matches how a real engineer would want to debug a partial failure
(config before data, parents before children).

**Relationships identified** (from `ensureIndexes()`'s compound indexes and
the repository/service code read in Phase 5):

- Parent → child: `applications` → `application_timeline`,
  `application_reminders`, `application_documents` (all three keyed by
  `applicationId`); `resumes` → `resume_versions` (keyed by `resumeId`);
  `interview_sessions` → `interview_recordings` (keyed by
  `interview_session_id`); `applications`/`interview_sessions` →
  `offers` (keyed by `applicationId`) and → `interview_sessions` itself
  carries an `applicationId` reference.
- User-owned (every document carries a server-derived `userId`, per
  `BaseMongoRepository`): all MUST MIGRATE and EMPTY — PROVISION ONLY
  collections except the admin/global ones below.
- Payment/subscription: `subscriptions` references `pricing_plans` by
  `plan_code` (a string code, not an `_id`/`id` reference);
  `subscription_logs` references `subscriptions` by `subscription_id`;
  `payments`/`payment_events` reference provider-side ids
  (`provider_payment_id`, `provider_order_id`, `eventId`) rather than an
  internal `id` — their only internal link is `userId`.
- Referral: `referrals` references two users (`referrer_user_id`,
  `referred_user_id`) — self-referential against `users`/Clerk identity,
  not a parent/child pair within `referrals` itself; `referral_rewards`
  references `userId` only.
- Admin/audit: `admin_audit_log`, `audit_logs`, `encryption_audit` reference
  `userId` (whose action triggered the entry) but have no children of their
  own and nothing depends on them existing first.

**Caveat on "user-owned" and `userId`**: this application has no local
`users` collection write path anywhere in the current codebase (Phase 5
finding) — Clerk is the sole identity store, and every `userId` field
above is a raw Clerk user-ID string, not a foreign key into a local
document. "Migrate `users` before its dependents" in the ordering below is
therefore not a real constraint for *this* codebase the way it would be
in a schema with a genuine `users` table — `users` is OPTIONAL and can be
migrated (or not) independently of everything else without breaking any
actual reference. It's kept as step 2 below only for parity with
`verify-migration.mjs`'s existing `userId`→`users` check (section 11)
and because a future support tool outside this repository might expect
the collection to exist (section 4's flagged reconsideration) — not
because any in-repo code resolves `userId` against it.

**Explicit order:**

1. **Global config** (`pricing_plans`, `feature_registry`, `coupons`,
   `seo_pages`, `system_config`) — see sections 7–8 for the specific
   reconcile-vs-copy treatment of each. Do this first so that anything
   which looks up a plan code or feature code while the migration is in
   flight sees a complete config set, not a partial one.
2. **Root user-owned collections with no internal FK dependency**: `users`
   (if migrated at all — OPTIONAL), `resumes`, `career_profiles`,
   `user_preferences`, `interview_sessions`, `notifications`,
   `activity_log`, `studio_sessions`, `ai_usage`, `ai_feedback`,
   `nova_briefings`, `nova_recommendation_state`, `nova_conversations`,
   `coach_conversations`, `career_roadmaps`, `favorite_jobs`,
   `saved_searches`, `job_view_history`, `company_matches`,
   `roadmap_items` (global admin content — safe here or in step 1).
3. **First-level dependents**: `resume_versions` (needs `resumes`),
   `ats_reports` (needs `resumes`), `applications` (needs `users`),
   `interview_recordings` (needs `interview_sessions`), `referrals`,
   `referral_rewards`, `subscriptions` (needs `pricing_plans`),
   `feature_usage`, `usage_history` (need `feature_registry`).
4. **Second-level dependents**: `application_timeline`,
   `application_reminders`, `application_documents`, `offers` (all need
   `applications`), `payments`, `payment_events`, `subscription_logs`
   (need `subscriptions`/`users`).
5. **Admin/audit trail** (no dependents, can run anywhere but placed last
   so it captures a complete picture): `admin_audit_log`, `admin_users`,
   `audit_logs`, `encryption_audit`.

**On `_id`/`id` preservation**: per section 1's finding, `mongodump`/
`mongorestore` (the mechanism this plan uses — see section 14) preserves
both identifiers automatically, for every collection, with zero extra
configuration. No step in this order requires ID regeneration at any
point. This is stated once here rather than repeated in every stage table
below.

## 6. Backup strategy

**Design (not executed):**

1. **`mongodump` of the entire source database**, run against a read-only
   role if the Atlas/Emergent-side user permissions support one (worth
   checking at execution time — this sandbox cannot inspect Emergent's
   database-user permission model), immediately before any destination
   write. `mongodump --uri="$SOURCE_MONGO_URL" --db=monorepo-init-1-jobhunter_ai --out=./ncj-source-backup-<UTC-timestamp>` —
   exactly the mechanism `docs/DEPLOYMENT.md` already documents for
   routine backups, reused here for a pre-migration snapshot specifically.
   `mongodump` against a source is a read operation; nothing on the source
   is modified by taking this backup.
2. **Where it's stored**: never this sandbox's own ephemeral filesystem
   (gone when the session ends) and never committed to git (2,652
   documents of real user data, including encrypted resume text and PII,
   must never enter version control). It belongs in encrypted-at-rest
   object storage the user controls (e.g. a private S3/R2 bucket, or
   Atlas's own backup storage if using its native snapshot feature
   instead — see point 4), with access scoped to whoever is executing the
   migration, not broadly shared.
3. **How it's protected**: encrypt the dump directory at rest (e.g.
   `tar` + `age`/`gpg` before upload, or rely on the destination bucket's
   server-side encryption) and restrict bucket/IAM access to the
   migration operator. The resume text inside this dump is already
   AES-256-GCM ciphertext (see section 9) — the backup does not decrypt
   it, so a second layer of encryption at rest is defense-in-depth, not
   the only thing standing between the dump and plaintext PII.
4. **Atlas-native alternative**: if the *destination* Atlas cluster's tier
   supports Cloud Backup / continuous snapshots, enabling that
   independently of this migration is still worth doing (per
   `docs/DEPLOYMENT.md`'s existing recommendation) — but it protects the
   *destination* going forward, not the source snapshot this section is
   about, so it's a complement, not a substitute.
5. **Backup integrity verification**: after `mongodump` completes, run
   `mongorestore --dryRun` (a real flag — validates the dump's BSON
   structure without writing anything) against it, and separately compare
   `mongodump`'s own per-collection document counts (printed to its
   stderr summary) against the live Phase 5 counts for every collection —
   any mismatch means the dump is incomplete and must not be trusted as a
   restore point.
6. **Checksums**: compute a SHA-256 of each collection's `.bson` file in
   the dump directory and store the manifest of hashes alongside the
   backup (not in git — see point 2). This gives a tamper/corruption
   check for the backup file itself, independent of the document-level
   fingerprints section 9 defines for the *migrated data*.
7. **Restore-capability confirmation**: prove the backup is actually
   restorable *before* trusting it as the safety net — `mongorestore` it
   into a disposable, throwaway Atlas database (never the real
   destination, never the source) and run `verify-migration.mjs` in
   source-only-equivalent mode against that throwaway restore to confirm
   its counts match the original dump. This is the only step in this
   section that writes anything, and it writes to a database created
   solely for this test, deleted afterward.
8. **Credential/PII hygiene for the backup process itself**: `mongodump`'s
   own command line contains the source connection string — never let
   that command line be logged by CI or a shell history that leaves the
   operator's machine (run it interactively, or via a secrets-injected CI
   step whose logs are configured not to echo the command line). The
   migration tool (section 14) must never construct or print this command
   with the URI inlined in anything that gets logged — pass it via
   environment variable, matching `verify-migration.mjs`'s own existing
   pattern of reading `SOURCE_MONGO_URL` from the environment and never
   printing it.

Nothing in this section has been executed. The backup is a precondition for
stage B in section 15 below, not something this planning document performs.

## 7. `system_config` strategy

`services/config/system.config.service.js` defines every key this
application actually reads — 13 keys, which is not a coincidence: it
matches the live source collection's document count exactly, meaning the
source's `system_config` collection contains no keys beyond what this file
already documents. That closes the ambiguity the earlier audit round
flagged (worry about "leftover Emergent-preview-only settings" turned out
not to apply to *this* collection — `ALLOW_IFRAME_EMBED`, the example that
prompted the original caution, is a plain `process.env` variable read in
`next.config.js`, not a `system_config` document at all).

Because `bootstrapEntitlements()` calls `systemConfigService.ensureDefaults()`
on every boot, the destination will already have all 13 keys at their
*code-default* values the moment the Render production service starts
against it — recreation, not copying, is the safe default. What needs
explicit review is only the handful of keys whose *value* may have been
deliberately tuned away from the default in production and would matter if
silently reset:

| Key | Default | Classification | Action |
|---|---|---|---|
| `payment_provider` | `'mock'` | **Production-required, highest risk** | Must confirm the source's actual value (almost certainly `'razorpay'` given `services/payments/providers/razorpay/*` exists) and set it explicitly at the destination — never leave this at the `'mock'` default in a production environment. |
| `maintenance_mode` | `false` | Production-required | Must confirm the source value is `false` before cutover; if it were ever `true` on the source that is itself a finding worth surfacing, not silently carrying forward. |
| `ai_usage_monthly_cap` | `500` | Environment-specific | Confirm the source's live value; if an admin changed it, that's a deliberate operational decision worth preserving. |
| `referral_reward_paise` | `10000` | Environment-specific | Same — confirm rather than assume the default is still correct. |
| `feature_flags` | `{}` | Environment-specific | Inspect the actual live object (not documented further here since its contents are runtime-defined, not enumerated in code) — this is the one key most likely to carry an experiment or rollout flag worth preserving. |
| `trial_duration_days` | `7` | Validation-only | Matches `plan.registry.js`'s `trial_pass` plan (`duration_days: 7`) — low risk, but confirm they still agree. |
| `entitlements_auto_seed` | `true` | Validation-only | Governs the very bootstrap behavior described above; should remain `true` (or match source) so the destination keeps self-healing config the same way. |
| `plan_pricing_editable`, `quota_limits_editable`, `coupon_max_stack`, `platform_max_upload_mb`, `api_rate_limit_per_min`, `admin_editable_features` | various | Safe to recreate | Pure operational toggles with no evidence of being customized; the code default is a reasonable production value for all six unless a review of the source's live values says otherwise. |

None of these are Emergent-specific or obsolete — every key in the source's
13 documents is accounted for by current code. **Recommended destination
configuration**: let the Render production service's own boot naturally
provision all 13 at defaults (already happened, per section 1), then
explicitly `set()` the five "confirm" rows above to match the source's
actual live values once read (read-only against source, a normal
`system.config.service.get()` call is safe and is not a production write).
No blind copy of the raw 13 documents is recommended, precisely because 8
of the 13 are safe defaults and blind-copying would also carry forward
anything genuinely Emergent-preview-specific that a future key might
introduce.

## 8. Global config strategy

**`pricing_plans`**: preserve the 6 canonical current codes (`free`,
`trial_pass`, `basic_monthly`, `premium_monthly`, `basic_yearly`,
`premium_yearly`) — already present at the destination via the same
auto-seed mechanism, confirmed identical in code (`plan.registry.js`'s
`SEED_PLANS`) between source and destination since both run the same
codebase. **Do not duplicate them** — before inserting anything, check
each code with `findByCode()` (exactly the idempotency check
`seedPlans()` itself already performs) and skip any that already exist.
The 5 deprecated codes (`intro_7d`, `monthly`, `quarterly`, `annual`,
`enterprise`) are **not** auto-seeded (they are deliberately excluded from
`SEED_PLANS`) — these must be copied explicitly if they are to exist at
the destination at all. Given Phase 5's finding that zero real
subscriptions currently exist in the source, there is currently no
subscriber whose plan resolution depends on these 5 documents being
present — migrating them is a low-urgency, low-risk convenience (protects
against a future migrated subscription referencing one) rather than a
hard requirement. Recommendation: migrate them anyway, since the cost is
five small documents and the benefit is not having to remember to do it
later if a subscription migration ever needs them. **ID preservation**:
these documents use the application's own `id`/`_id` pattern like every
other collection — mongodump/mongorestore preserves both; no plan
document needs a new identifier.

**`feature_registry`**: same self-seeding mechanism
(`seedFeatureRegistry()`, not read in full this round but invoked by the
same `bootstrapEntitlements()` path) — confirm at execution time whether
it has the same idempotent-skip-if-exists behavior `seedPlans()` has
(reasonable to expect, given the shared bootstrap pattern, but not
independently verified this round) before assuming a blind copy is safe.

**`coupons`**: not auto-seeded, currently 0 documents in the source, so
there is nothing to reconcile today. Provision the collection (via its
existing index definitions — section 20, index plan) so it's ready for
the first admin-created coupon at the destination.

**`seo_pages`**: the largest collection in the source (1,369 documents),
purely public content with no user ownership. Straightforward `mongodump`/
`mongorestore` copy, no reconciliation logic needed — there is no
destination-side auto-seed to collide with.

No writes have been made to any of these four collections or to
`system_config` as part of producing this section.

## 9. Encryption strategy

**What's confirmed from code** (unchanged from the Phase 4/5 audit,
restated here because this section depends on it):
`services/security/encryption.js` implements AES-256-GCM, keyed solely by
`RESUME_ENCRYPTION_KEY` (the only environment variable that file reads).
Ciphertext is a self-describing string
(`ncj:aes-256-gcm:v1:<iv_b64>:<tag_b64>:<ct_b64>`). Confirmed call sites:
resume text (`services/resume/resume.service.js`), resume variants
(`services/resume/variant.service.js`), and interview transcripts
(`services/interview/recording.service.js`). Because ciphertext is a plain
string, MongoDB has no awareness it's encrypted — a byte-for-byte document
copy via mongodump/mongorestore neither decrypts nor re-encrypts anything,
so the copy mechanism itself carries zero encryption risk. **The entire
risk is external to the copy**: the destination application must be
configured with the exact same `RESUME_ENCRYPTION_KEY` value as production,
or every migrated ciphertext field becomes permanently, irreversibly
unreadable. There is no way to detect a wrong key from the ciphertext
string alone — decryption with the wrong key either throws or (rare, for
AES-GCM) fails its auth tag check, which `resume.mongo.repo.js` already
catches and audit-logs rather than crashing (see `encryption_audit` in
section 4).

**Validation method (design only — not run yet):**

1. **Pre-migration, without touching real data**: prove parity the same
   way `mongoUriDiagnostics()` proves connection-string structure without
   exposing it — compute a SHA-256 fingerprint of `RESUME_ENCRYPTION_KEY`
   in both the source (Emergent) and destination (Render) runtime
   environments independently (a one-line script run *inside* each
   environment, never through this session, never through chat) and
   compare only the two hashes. Equal hashes prove byte-for-byte identical
   keys without either value ever leaving its own environment or being
   seen by this agent. This is the single highest-value, lowest-risk check
   in this whole section and should happen before any real resume is
   migrated.
2. **Post-migration, functional proof (requires one real migrated
   document)**: after `resumes` migrates, decrypt exactly one real
   migrated resume through the destination application's own normal UI
   path (not a script, not this session) — i.e. an authorized person signs
   in as that resume's real owner (or a designated test/admin flow) and
   views it. A successful, readable render is the only proof that
   actually matters; a byte-length or format check on the ciphertext
   string proves nothing about decryptability.
3. **Resume variants**: same method, against `resume_versions` once
   migrated — `variant.service.js`'s decrypt path is separate code from
   `resume.service.js`'s, so passing (2) does not automatically prove (3);
   both must be checked.
4. **Interview transcripts**: same method, against any migrated
   `interview_sessions`/`interview_recordings` documents containing
   transcript ciphertext — currently 0 real documents in the source for
   `interview_recordings`, so this check has nothing to validate against
   yet; re-run it the first time a real interview recording exists in
   production, not as a one-time gate that's later forgotten.
5. **No key rotation during migration**: the safest guarantee is
   procedural, not technical — do not rotate `RESUME_ENCRYPTION_KEY` on
   either environment between the pre-migration hash check (step 1) and
   the post-migration functional proof (steps 2–4). If a rotation is
   genuinely needed, it must happen *before* step 1 or well *after* step 4,
   never in between, and step 1 must be re-run after any rotation.

**Honesty statement, per the standing instruction**: encryption-key
equality has **not** been programmatically proven by any session in this
engagement to date. This is a **required pre-cutover verification**, not a
completed one — nothing in this document should be read as claiming
otherwise. It is listed explicitly as a go/no-go item in section 17.

No key value, hash, or ciphertext content has been printed, logged, or
requested anywhere in producing this document.

## 10. Dry-run strategy

The dry run must run against an isolated target — **never** production,
**never** the real destination `jobhunter_ai_prod` (a dry run that writes
into the real destination isn't a dry run). Two viable targets, in order of
preference:

1. **A fresh, throwaway Atlas database** in the same project as the
   validation/preview infrastructure already described in
   `PRODUCTION_CUTOVER_PLAN.md` (e.g. a new, clearly-named database like
   `jobhunter_ai_migration_dryrun`, deleted after the dry run completes).
   This is the same pattern section 6's backup-restore-verification step
   already uses, and reuses the same Atlas project/credentials the team
   already has.
2. **The existing `jobhunter_ai_preview` database**, only if it can be
   temporarily and safely used without disturbing the actual preview
   environment's own data (risk: the preview Render service is actively
   using this database — a dry run writing into it could corrupt a live,
   working environment). Option 1 avoids this risk entirely and is
   preferred.

The dry run exercises the **actual migration tool** (section 14) end to
end, not a simulation of it, so that passing the dry run means the tool
itself is proven, not just the plan:

- Full collection ordering (section 5), run for real against the dry-run
  target.
- `_id`/`id` preservation, spot-checked by comparing a sample of source
  document `id` values against the same documents' `id` values at the
  dry-run destination.
- Encryption: copy a **synthetic, clearly-fake** encrypted resume
  (produced with a disposable, dry-run-only encryption key — never
  `RESUME_ENCRYPTION_KEY`, never a real user's data) through the same code
  path, and confirm it decrypts correctly at the dry-run destination. This
  proves the *mechanism* preserves ciphertext correctly without ever using
  real production data or the real key in a test environment — directly
  satisfying section 10/11's "never use fake resumes against real
  authenticated sessions" and "never insert fixtures into production"
  constraints, because this fixture goes into the disposable dry-run
  database, never production.
- Indexes: confirm every index in section 20 (index plan) is created on
  the dry-run target exactly as specified, using
  `db.collection.getIndexes()` to compare against the specification
  table — do not assume `mongorestore`'s index copy silently worked;
  section 20 recommends re-invoking the application's own
  `ensureIndexes()` after promotion specifically because index-copy-on-
  restore is not the mechanism this plan relies on.
- Counts: full `verify-migration.mjs` run in its existing full mode
  (`SOURCE_*` = the real source read-only, `DEST_*` = the dry-run target)
  — this is exactly the tool's intended use case and requires no
  modification to exercise here.
- Relationships: extend `verify-migration.mjs`'s existing `userId` →
  `users` orphan check (already built) to also spot-check
  `resumeId` → `resumes`, `applicationId` → `applications`, and
  `interview_session_id` → `interview_sessions` on the dry-run copies —
  new logic, scoped small, described in section 14.
- Application startup, authentication, resume access, ATS history,
  interview history, notifications, admin/audit records: point a
  **disposable, non-production instance** of the application (e.g. a
  local `docker compose` run, or a scratch Render preview environment —
  never the real production Render service) at the dry-run database with
  its own disposable Clerk test instance and disposable encryption key,
  and walk through: sign-in, resume view, ATS report view, interview
  session list, notifications list, and one admin-panel audit-log view.
  This is the same kind of authenticated walkthrough
  `PRODUCTION_CUTOVER_PLAN.md`'s VALIDATION phase already prescribes for
  the *application* cutover — reused here at smaller scale, against
  synthetic accounts only, specifically to prove the *migrated data*
  renders correctly through real application code paths, not just that
  the raw documents look right in a database viewer.

The dry run's pass/fail criteria are identical to the real migration's
(sections 15.G/H/I/J below) — if a check would block the real cutover, it
blocks declaring the dry run successful too.

## 11. Integrity validation

Exact checks, all read-only against both source and destination once data
exists to compare:

| Check | Method | Pass criteria |
|---|---|---|
| Source vs destination total count | `verify-migration.mjs` (existing) | Equal, per collection |
| Per-collection counts | Same tool's existing per-collection loop | Equal for every migrated collection |
| `_id` preservation | Sample N documents per collection, compare `_id` between source and destination | 100% match on the sample |
| `id` preservation (the one that actually matters — section 1) | Same sample, compare application-level `id` field | 100% match |
| Duplicate detection | `verify-migration.mjs`'s existing duplicate-`_id`-within-collection check | Zero on both sides |
| Orphan detection | Existing `userId`→`users` check, extended per section 10 to `resumeId`, `applicationId`, `interview_session_id` | Orphan count at destination equals orphan count at source (pre-existing orphans are a data-quality finding to report, not a migration bug; *new* orphans introduced by the copy are a migration bug) |
| User ownership consistency | Existing ownership-count check (documents with non-null `userId`) | Equal between source and destination |
| Timestamps | Compare `createdAt`/`updatedAt` (or collection-specific equivalents like `created_at`) on the same sample | Byte-identical ISO strings — mongodump/restore does not alter field values |
| Encrypted-field integrity | See section 9 — functional decryption proof, not a byte-comparison (ciphertext should be byte-identical too, but that alone doesn't prove decryptability) | Ciphertext string byte-identical AND successful decryption |
| Nested-object integrity | Deep-equal the `analysis`/`entitlements`/`details`-style nested objects on the same document sample | Deep-equal, source vs destination |
| Array integrity | Same sample, deep-equal any array fields (e.g. `features`, tags) | Deep-equal |
| Null/missing-field behavior | Confirm a field absent on the source document is also absent (not coerced to `null`) at the destination | Field presence/absence matches exactly — `mongorestore` does not add fields |
| Payment history | Count + `eventId` uniqueness check on `payment_events`; count check on `payments` | Equal counts; zero duplicate `eventId` at destination |
| Subscription history | Count check on `subscriptions`/`subscription_logs`; spot-check `plan_code` resolves to a real destination `pricing_plans` document | Equal counts; 100% of sampled `plan_code`s resolve |
| Interview history | Count check on `interview_sessions`/`interview_recordings`; encrypted-transcript functional check (section 9) | Equal counts; transcripts decrypt |
| Resume history | Count check on `resumes`/`resume_versions`/`ats_reports`; encrypted-field functional check (section 9) | Equal counts; resumes decrypt |
| Audit history | Count check on `admin_audit_log`/`audit_logs`/`encryption_audit` | Equal counts |

**Caveat on the orphan-detection row specifically**: because of the
Clerk-only-identity fact restated in section 5, `verify-migration.mjs`'s
existing `userId`→`users` check will report **close to 100% of every
user-owned collection's documents as "orphaned"** against an empty or
near-empty `users` collection — on both source and destination, before
and after migration. That is expected and structural, **not a
data-integrity problem**: do not treat a high orphan percentage as a
migration bug, do not attempt to "fix" it by fabricating `users`
documents, and do not block promotion on it. The pass criterion already
stated above ("orphan count at destination equals orphan count at
source") remains the correct check — it still catches a *new* orphan
introduced by the copy itself (e.g. a `userId` value that silently
changed in transit), it just doesn't mean what its name implies about
real user existence. The `resumeId` / `applicationId` /
`interview_session_id` extensions (section 10) are genuine foreign-key
checks against collections that really do exist and are not affected by
this caveat — only the original `userId`→`users` leg is.

**Deterministic collection-level fingerprints without exposing document
contents**: extend `verify-migration.mjs` with a per-collection fingerprint
that hashes only field *names and types*, never values — for each sampled
document, build a stable string of `sorted(field_name:typeof(value))` pairs
(recursing one level into nested objects, e.g. `entitlements` → its 14 sub-
keys' names/types, matching the same "field names only" pattern already
used safely during Phase 5's `resume_analyses` investigation), SHA-256 that
string, and compare the resulting hash between source and destination. A
matching hash across every sampled document proves identical schema shape
without the fingerprint itself ever containing a value, a name, an email,
or any ciphertext. This is new logic (not present in `verify-migration.mjs`
today) — scoped and described further in section 14.

## 12. Security / test-data controls

Explicit, non-negotiable rules for the migration tooling (binding on
section 14's design, not just aspirational):

- Migration tooling must never create synthetic users, upload synthetic
  resumes, or insert any fixture into the **production** destination
  (`jobhunter_ai_prod`) or the **production** source. Every synthetic
  fixture this runbook calls for (section 10's dry-run resume, section 6's
  restore-capability test) targets a disposable, clearly-named,
  non-production database only.
- No browser test (Playwright or otherwise) may run against production —
  the encryption functional proof and application-validation walkthroughs
  in sections 9 and 10 are explicitly manual/authenticated-human actions
  or dry-run-target-only automation, never scripted browser automation
  against the real production URL.
- No production credential (Mongo URI, `RESUME_ENCRYPTION_KEY`, Clerk
  secret key, Razorpay key) may appear in an automated test fixture, a
  committed file, or tool output. The migration tool must source every
  credential from environment variables at run time, exactly as
  `verify-migration.mjs` already does, and must sanitize any driver error
  message the same way `mongo.client.js`'s `sanitizeMongoErrorMessage()`
  already does before it reaches a log.
- The migration tool must never print resume contents, job description
  contents, interview transcripts, or any other document's PII-bearing
  fields — its normal output is counts, hashes, and pass/fail status only,
  matching the pattern already established across every phase of this
  engagement.
- All migration validation is read-only after the copy step completes,
  unless a specific, explicitly-approved remediation write is needed (e.g.
  correcting one bad document found by validation) — and even then, that
  write requires the same explicit-approval gate as any other production
  write in this plan (section 17).

## 13. Migration tool design

**Recommendation: option C (checkpointed, collection-by-collection),
combined with D/E/F/G/H (dry-run, verify-only, resume, manifest, log) —
agreed, for the reason you gave: a single irreversible script is the wrong
shape for a schema this varied, spanning financial data, encrypted PII, and
config in the same pass.**

Concretely, this **extends** `scripts/migration/verify-migration.mjs`
rather than replacing it — that script already implements the read-only
Proxy guard, the anti-footgun same-URI/same-host checks, the
`--i-understand-this-reads-production-data` friction flag, and the
ownership/orphan/duplicate counting logic this section would otherwise
have to rebuild from scratch. What's missing, and what a new
`scripts/migration/migrate.mjs` needs to add, is the actual *copy*
mechanism plus checkpointing:

**Per-collection copy, staged, never a direct overwrite:**

1. `mongodump --uri="$SOURCE_MONGO_URL" --db=<source_db> --collection=<name> --out=<local staging dir>` (read-only against source).
2. `mongorestore --uri="$DEST_MONGO_URL" --db=<dest_db> --nsFrom="<source_db>.<name>" --nsTo="<dest_db>.<name>__staging_<run_id>"` — restores into a **disposable, uniquely-named staging collection**, never the real collection name. This is the core safety property: a failed or partial restore only ever leaves behind a disposable collection that hasn't been "promoted" yet — the real collection name is never touched by this step.
3. Run every check in section 11 with the staging collection as `DEST`.
4. On PASS: record the collection as verified in the migration manifest
   (see below) and stop — **do not** auto-promote. Promotion (an atomic
   `renameCollection` from `<name>__staging_<run_id>` to `<name>`,
   dropping/archiving whatever the destination already had under that
   name) is a separate, explicit, individually-approved step, run only
   after every MUST-MIGRATE and GLOBAL-CONFIG collection in a batch has
   independently passed verification. This directly satisfies "never
   overwrite unexpectedly" — **except for `pricing_plans`,
   `feature_registry`, and `system_config`, which never use this
   rename-based promotion at all; see the carve-out immediately below.**
5. On FAIL: halt that collection, leave the staging collection in place for
   inspection, and do not proceed to promotion for it — other collections
   already queued can still complete their own copy+verify step
   independently (they don't share state), but nothing promotes until a
   human has looked at the failure.

**Carve-out — `pricing_plans`, `feature_registry`, `system_config` never
use rename-to-promote.** Step 4's generic promotion is safe for every
collection where the destination's existing data is empty or itself
disposable. It is **not** safe for these three, because — as section 1
and section 8 already establish — the destination's copies are not empty
placeholders; they are live, independently-evolving, self-seeded
documents that can carry destination-only state a source dump does not
have and must not overwrite. Concretely: `syncPlans()`
(`services/payments/providers/razorpay/sync-plans.js`) writes a
destination-specific `razorpay_plan_id` / `razorpay_plan_synced_at` /
`razorpay_plan_mode` onto a live `pricing_plans` document the first time
that plan is synced to the destination's *own* Razorpay account. A naive
rename-promotion from a source-side dump would silently erase or replace
that linkage — the source's dump either has no `razorpay_plan_id` at all,
or (worse) carries the *source/Emergent* environment's own distinct
Razorpay plan ID, pointing at the wrong Razorpay account entirely. The
practical failure mode is a subscription created after such a promotion
resolving to, or reporting billing history against, the wrong Razorpay
plan — a silent financial-data-integrity bug, not a loud one. The same
reasoning protects `seedPlans()`'s own merge logic (its `patch` covers
only *missing* top-level fields and never overwrites an existing one —
see `services/entitlements/plan.registry.js`) and whatever admin
customization sections 7/8 already describe for `feature_registry`/
`system_config`. **For these three collections specifically, the
migration tool must never call `--promote=<name>`.** Staging is still
used to get the source's data somewhere inspectable (steps 1–2 run
unchanged), but the "verify" and "promote" steps are replaced by the
document-level reconciliation section 7 (`system_config`) and section 8
(`pricing_plans`/`feature_registry`) already specify — a per-document
`findByCode()`-or-equivalent check, upserting only what's missing or
explicitly approved, never a bulk overwrite. The staging collection for
these three is inspected, then dropped, never renamed into place.
`coupons` and `seo_pages` are not self-seeded and are unaffected by this
carve-out — the generic promote mechanism in steps 4–5 is correct for
both.

**Checkpointing/resume**: the manifest (a JSON file, no credentials or PII
in it — only collection names, timestamps, counts, hashes, and PASS/FAIL
status) is the source of truth for what's done. Re-running the tool skips
any collection already marked verified-and-promoted in the manifest, and
re-attempts (from a clean `mongodump`, not a partial resume mid-dump —
mongodump/restore don't support partial resume, and a fresh redo of one
collection is cheap given production's current volume) any collection
marked FAILED or not yet attempted. This gives collection-level
checkpointing, which is the right granularity here — document-level resume
within a single collection would add real complexity for a schema where
even the largest collection (`seo_pages`, 1,369 documents) is small enough
that a full redo costs seconds, not hours.

**Modes:**
- `--dry-run`: performs steps 1–3 against the dry-run target (section 10),
  never against the real destination, regardless of what `DEST_MONGO_URL`
  is set to during a dry run (a hard-coded target-name allowlist, not just
  operator discipline, matching `verify-migration.mjs`'s existing
  same-URI/same-host fatal-error pattern).
- `--verify-only`: runs step 3 alone against an already-populated staging
  or promoted collection, without dumping/restoring anything — this is
  exactly what the extended `verify-migration.mjs` already is.
- Real run: requires the same `--i-understand-this-reads-production-data`
  flag `verify-migration.mjs` already requires, **plus** a new
  `--i-approve-writing-to-destination` flag (this tool writes; the
  existing script never does), **plus** an explicit `--promote=<name>`
  flag to run the promotion step for one already-verified collection — no
  flag combination promotes automatically as a side effect of copying.

**Required behaviors, all binding:**
- Preserve `_id` and `id` (automatic via mongodump/mongorestore — no code
  needs to actively do this, but the tool must never fall back to a
  document-by-document re-insert path that would lose this property).
- Never overwrite unexpectedly (satisfied by the staging+promote design).
- Dry-run and verify-only modes as above.
- Resume via the manifest.
- Produce counts and the field-name/type fingerprints from section 11.
- Redact credentials (reuse `sanitizeMongoErrorMessage()`; never construct
  a log line containing a full connection string).
- Avoid PII in logs (only counts/hashes/status, per section 12).
- Fail closed on unexpected schema — if a document in a MUST-MIGRATE
  collection doesn't have the expected shape (e.g. missing `userId` on a
  collection classified as user-owned), the tool halts that collection
  rather than silently copying a malformed document, and reports exactly
  what was unexpected.
- Require explicit confirmation before any production write — the two
  flags above, plus (recommended, not yet built) an interactive
  confirmation prompt printing the source/destination database *names*
  (never connection strings) and requiring the operator to type the
  destination name back, mirroring the friction `verify-migration.mjs`
  already uses for its own destructive-adjacent flags.

**Migration log**: every run appends to an append-only log file (collection
name, mode, start/end time, outcome, counts) — separate from the manifest
(which reflects current state) so a full audit trail survives even across
manifest edits.

## 14. Cutover procedure

This section is deliberately thin — `PRODUCTION_CUTOVER_PLAN.md` already
covers DNS, Cloudflare, Clerk domain/OAuth configuration, webhook URLs, and
the Emergent-shutdown gate in detail, and this runbook does not repeat that
analysis. What follows is the **data-migration-specific** slice of cutover
that document doesn't cover at the collection level:

- **Final source freeze**: because the Render production service already
  exists and is connected to the destination Atlas database (per this
  task's brief), the "freeze" that matters is on the **source** — the
  Emergent-hosted application must stop taking writes before the final
  incremental copy, or the copy will be stale the moment it finishes.
  **Verified this round: `system_config.maintenance_mode` is defined and
  defaults to `false` (`services/config/system.config.service.js`) but is
  not read or enforced anywhere else in the codebase** — a repo-wide
  search finds it nowhere but its own key/default definition, meaning no
  middleware, route, or page currently blocks or 503s writes when it is
  set to `true`. Setting this flag today would have **zero effect** on
  source write traffic. Until enforcement code exists, the freeze must
  rely on a platform-level pause instead (suspending/stopping the Emergent
  deployment, or blocking traffic to it at the platform or DNS level) —
  the flag should not be relied on as the freeze mechanism as currently
  written. This needs the user's access to Emergent to arrange and is
  flagged here as a requirement, not assumed away — same caveat
  `PRODUCTION_CUTOVER_PLAN.md`'s own CUTOVER section 1 already makes about
  needing a real freeze mechanism; this adds the specific, code-verified
  reason the obvious application-level flag doesn't work.
- **Final incremental copy**: re-run the full migration tool (section 13)
  one more time immediately before cutover, to capture any writes that
  landed on the source between the dry-run/first-pass migration and now.
  Because the tool is idempotent per collection (re-dump, re-verify,
  re-promote), this is a normal re-run, not a special code path.
- **Validation window**: run every check in section 11, plus the
  authenticated walkthrough `PRODUCTION_CUTOVER_PLAN.md`'s VALIDATION phase
  already specifies, against the now-fully-migrated real destination,
  before DNS moves.
- **DNS, Clerk, cookies/sessions, HTTPS/custom domain, CDN/cache, cron**:
  governed entirely by `PRODUCTION_CUTOVER_PLAN.md`'s existing DNS section
  — no new guidance needed here. One data-migration-specific addition:
  confirm `ENTITLEMENTS_AUTO_SEED` has not silently re-run
  `seedPlans({force: true})` between migration and cutover in a way that
  could overwrite an intentionally-migrated deprecated plan code — the
  default `force` is `false` (preserves existing documents), so this is a
  low risk, worth a single log check rather than a design change.
- **Rollback trigger**: see section 15. Emergent remains live, unmodified,
  and serving as the rollback target throughout — this runbook does not
  change `PRODUCTION_CUTOVER_PLAN.md`'s OBSERVATION or EMERGENT SHUTDOWN
  phases in any way.

## 15. Rollback procedure

| Trigger | Action | Restore target | Verification |
|---|---|---|---|
| Authentication failure on the new production service | Point DNS back to the old host (or, pre-DNS-cutover, simply don't proceed) | Emergent (unmodified, still live) | Sign-in succeeds against the old host |
| Users cannot see their resumes | Halt cutover; do not promote further collections | Emergent | Spot-check resume list against a known test account on the old host |
| Resume decryption failure | Halt immediately — this is the encryption-key-parity risk from section 9 materializing | Emergent; do not attempt to "fix forward" by re-encrypting anything | Section 9's functional decrypt check, re-run and passing, before any retry |
| ATS history mismatch | Halt; re-run section 11's count/orphan checks on `ats_reports`/`resumes` | Emergent | Counts match before retry |
| Interview history mismatch | Halt; re-run section 11's checks on `interview_sessions`/`interview_recordings` | Emergent | Counts match, transcripts decrypt, before retry |
| Payment/subscription mismatch | Halt immediately — financial data, zero tolerance for silent discrepancy | Emergent | `payment_events.eventId` uniqueness and count checks pass before retry |
| Unexpected 5xx rate on the new production service | Roll DNS back | Emergent | Render's own error-rate dashboard back to baseline on the old host after rollback |
| MongoDB performance issue on destination | Investigate Atlas-side (indexes, tier) without rolling back if the application is otherwise correct — a performance issue is not automatically a data-integrity rollback trigger | N/A unless it becomes an availability issue | Atlas performance metrics back to normal |
| Data-count mismatch (any collection) | Halt that collection's promotion; do not cut over until resolved | Source of truth remains the source database (untouched) | Recount matches after investigation |
| Index failure (e.g. `payment_events.eventId` unique constraint violated on insert) | Halt; this indicates a data problem in the source or a bug in the copy, not something to work around by dropping the index | Source database (still authoritative) | Duplicate `eventId` values identified and explained before retry |
| Corrupted records (fails nested-object/array integrity check) | Halt that collection | Source database | Deep-equal check passes on a fresh re-copy |

**Emergent remains available and unmodified until rollback confidence is
established** — this is not a new rule invented here, it restates
`PRODUCTION_CUTOVER_PLAN.md`'s existing OBSERVATION-phase requirement
(minimum 7-day window) and the standing instruction not to decommission
Emergent until its own separate checklist is fully satisfied. Every
rollback row above assumes Emergent is still there to roll back to; none of
this plan's steps put that assumption at risk.

**Open gap, stated plainly rather than papered over**: every row above
restores by pointing DNS back at Emergent — which is a clean rollback only
for the read side. It does not address **real writes the new production
service accepts between cutover and a later-discovered rollback trigger**.
If a user signs up, updates a resume, or completes a payment on the new
system on day 3 of the observation window and day-4 monitoring then finds
a reason to roll back, DNS-back-to-Emergent silently loses that write —
Emergent's database was never receiving traffic during the window, so it
has no way to know about it. This plan does not have a validated solution
to this; a plausible direction (dual-write-back to Emergent during the
observation window, or a reverse-sync job) is exactly the kind of
invented-sounding fix this review should not silently bless without
proving it, and none of section 6/13/14's existing mechanisms are built
for a reverse direction. **This is recorded here as a real, unresolved
risk for whoever runs cutover to make an explicit, informed decision
about** — for example, accepting a bounded data-loss window during
OBSERVATION as a deliberate tradeoff, shortening the window, or building a
reverse-sync mechanism before cutover — **not as something this
documentation edit has solved.**

## 16. Go/no-go checklist

Nothing below has been checked off by this planning pass — it is the list
to run through before Phase 6B (building the tool) and Phase 6C
(executing it) begin:

- [ ] Backup taken (section 6) and restore-capability independently proven
- [ ] `RESUME_ENCRYPTION_KEY` hash-equality confirmed between source and
      destination environments (section 9) — **currently unverified**
- [ ] `system_config`'s five "confirm" keys (section 7) read from the live
      source and reconciled at the destination
- [ ] `payment_provider` confirmed as the real provider (not `'mock'`) at
      the destination
- [ ] Dry run (section 10) completed successfully against a disposable
      target, using the actual migration tool, not a simulation
- [ ] Migration tool (section 13) built, and itself covered by tests the
      same way `verify-migration.mjs` already is
- [ ] `resume_analyses` and the pricing-plans reconciliation closed per
      Phase 5's final decision (already done — see that phase's closure
      report; restated here only so this checklist is self-contained)
- [ ] Render production service's environment variables independently
      confirmed complete (per `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`),
      entered by the user directly, never through this session
- [ ] `ENTITLEMENTS_AUTO_SEED` behavior understood and accounted for at
      migration time (section 7/14)
- [ ] Source freeze mechanism identified and agreed with the user
      (section 14 — needs Emergent access this session doesn't have)

## 17. Exact conditions requiring user approval

- Running the actual `mongodump` against production (section 6) — a read
  against production, low risk, but still a live action against the real
  source this planning phase has not taken.
- Any write to the destination Atlas database, including the disposable
  staging collections in section 13 — even though staging collections are
  designed to be safe/reversible, they are still a write to the real
  `jobhunter_ai_prod` cluster and should not happen without an explicit go.
- The promotion step (renaming a staging collection to its real name) —
  the one genuinely hard-to-casually-reverse action in this entire design,
  and the point at which "planning" ends and "migration" begins for that
  collection.
- Reading and reconciling the five `system_config` keys (section 7)
  against live source values, since it involves reading production
  configuration and, eventually, writing a reconciled value to the
  destination.
- Any decision to migrate the 5 deprecated `pricing_plans` codes (section
  8) — low-stakes, but still a destination write.
- Entering any Render environment variable, including
  `RESUME_ENCRYPTION_KEY` or `payment_provider` — always done by the user
  directly in Render's dashboard, never through this session, per the
  standing rule.
- The source-freeze/maintenance-mode action in section 14 — a production
  application-behavior change, not just a data operation.
- Everything in `PRODUCTION_CUTOVER_PLAN.md`'s own approval-gated list
  (DNS, Clerk domain changes, Emergent shutdown) — unchanged by this
  document.

## 18. Known unknowns

- Whether Emergent's database-user permissions support a genuinely
  read-only role for the backup step (section 6) — not inspectable from
  this sandbox.
- The live values of `system_config`'s five "confirm" keys, `feature_flags`'
  actual contents, and whether `feature_registry` has admin-edited entries
  beyond its seed — all require a live, authorized read this planning pass
  did not perform (out of scope: this phase is planning only).
- Whether `seedFeatureRegistry()` has the same idempotent-skip behavior
  `seedPlans()` does — not read this round; assumed by pattern, not
  confirmed.
- Whether anything outside this repository (a support tool, an internal
  script) depends on the `users` collection existing, despite no
  application code depending on it (Phase 5 finding).
- The exact mechanism for freezing/pausing writes on the Emergent-hosted
  source (section 14) — depends on Emergent platform capabilities this
  session has only browsed, not administered.
- Whether the destination Render production service's current boot has
  already run `seedFeatureRegistry()`/`ensureDefaults()` with `force`
  semantics that could complicate a later reconciliation — not observable
  without a live, authorized read.
- RESUME_ENCRYPTION_KEY equality — explicitly unverified (section 9/16),
  listed here again because it is the single highest-consequence unknown
  in this entire plan.
- **Staging-collection cleanup/idempotency**: section 13 leaves a FAILED
  collection's `<name>__staging_<run_id>` in place for inspection but
  defines no explicit cleanup step for after that inspection, nor for
  staging collections left behind by an earlier aborted run before a
  retry creates a new `run_id`. At this application's current data volume
  this is a low-stakes storage/clutter issue, not a correctness one (a
  stale staging collection is never read by the application — only real
  collection names are), but it should be closed before Phase 6B builds
  the tool: either an explicit `--cleanup-staging` mode, or a documented
  manual step, so abandoned staging collections don't silently accumulate
  in the destination database.
- **Backup freshness relative to cutover timing**: section 6's `mongodump`
  snapshot is taken once, before migration begins; section 14's "final
  incremental copy" re-runs the migration *tool* right before cutover but
  does not re-run the *backup*. In practice this is low-risk because the
  rollback mechanism (section 15) restores by pointing back at the
  still-live, untouched source, not by restoring from the section-6 backup
  file — but if that backup is ever actually needed as a restore point
  (e.g. the source itself is damaged), it will reflect the source's state
  as of section 6's step 1, not as of cutover. Worth a fresh `mongodump`
  immediately before the final freeze if the gap between the two has been
  more than a few hours.
- **Cron/job-ingestion target reconciliation during cutover**: the hourly
  GitHub Action that drives `ingestAll()`
  (`services/jobs/sources/company-source.service.js`, writing
  `ingested_company_jobs`/`company_source_sync_state`) targets whichever
  URL it's configured with, independent of this migration. Since both
  collections are classified REGENERATE (never migrated — see section 4),
  there's nothing for the ingestion job to conflict with at the data
  level; the only thing worth confirming at cutover time is which host
  (Emergent or the new destination) that GitHub Action's target URL points
  at, so ingestion isn't accidentally still hitting a frozen/decommissioned
  source after cutover, or split across both during the observation
  window.
- **`system_config.maintenance_mode` is not enforced by any application
  code** (verified this round — see section 14) — the single most
  concrete, code-confirmed finding this review resolved rather than left
  open; restated here because it changes section 14's freeze plan, not
  just this list.
- **Post-cutover rollback write loss** (section 15) — recorded there in
  full; restated here only as a pointer because it's the single largest
  unresolved risk in this entire runbook and belongs in both places.

## 19. Post-migration validation

Identical to section 11's integrity validation, re-run in full against the
real (promoted, not staging) destination collections after cutover,
plus:

- The full authenticated walkthrough from `PRODUCTION_CUTOVER_PLAN.md`'s
  VALIDATION phase, now against real migrated data rather than a fresh
  test account.
- `npm run test:security-static` and the tenant-isolation test, green
  against the real destination.
- `GET /admin/security-audit` and `GET /admin/beta-readiness`, both 200
  with zero FAIL.
- Continued monitoring through the full OBSERVATION window
  `PRODUCTION_CUTOVER_PLAN.md` already specifies (minimum 7 days) before
  any Emergent-shutdown conversation begins.

## 20. Index plan

**This section was missing from the original draft of this runbook** —
sections 8 and 10 both referenced it ("section 6/index plan below",
"section 11 below") before it existed. Both references have been
corrected to point here. Nothing below was executed to produce this
table; it is a direct transcription of `ensureIndexes()`
(`repositories/mongo/mongo.client.js`, lines 130–177), cross-referenced
against the 57-collection classification in section 4.

**How these actually get created at the destination — read this before
the table.** Every index below is defined in code and created
idempotently (`createIndex` is a no-op if the index already exists) the
first time any process calls `getDb()` after boot — which the Render
production service has already done against the destination, per section
1. **The destination already has every index below, right now**, on
whatever collection names currently exist there; migration does not need
to create any of them from scratch. The one thing migration *can* get
wrong is a rename-based promotion (section 13) landing data onto a real
collection name while relying on `mongorestore`'s own index copy (which
reproduces the *source's* indexes as they existed in the dump, not
necessarily the destination code's current set). **Recommended action,
stated once here rather than in every row**: after each batch of
promotions in section 13, explicitly re-invoke the application's own
`ensureIndexes(db)` against the destination database, rather than relying
on `mongorestore` alone to have carried the right indexes across the
rename. This is a zero-new-code action — it reuses the exact function
already running in production — and it guarantees the destination's real
collections end up with the current, code-defined index set regardless of
what the source's own indexes looked like.

**Headline facts confirmed while building this table** (restated from
Phase 5, now placed in full context): exactly **one** unique constraint
exists anywhere in this schema (`payment_events.eventId`, unique+sparse,
named `uniq_eventId`), and **zero** TTL indexes exist anywhere in this
schema — nothing in this database ever auto-expires. Of the 57 in-scope
collections, **32 carry a custom index definition today (84 individual
index specifications in total)**; the remaining **25 rely on MongoDB's
default `_id` index only**, which requires no special handling from
either `mongodump`/`mongorestore` or `ensureIndexes()`.

**Pre-existing code bug, confirmed again while building this table (not
introduced by, and not fixable within, this migration)**: `ensureIndexes()`'s
plan array indexes a collection literally named `activity` — but
`packages/config/constants.js`'s `COLLECTIONS.ACTIVITY` constant, and
every real write path in the application, use `'activity_log'`. The
result: the real, live `activity_log` collection (classified MUST
MIGRATE) has never had a custom index built on either environment, while
an index silently sits on a dead collection nothing writes to. A straight
source→destination copy (or a destination `ensureIndexes()` re-run)
faithfully reproduces this same bug on the destination — consistent, but
not a fix. **Recommendation: file this as its own code-fix ticket**
(change `'activity'` to `'activity_log'` in the `plans` array) — separate
from, and not blocking, this migration; `activity_log` functions
correctly today, just via full collection scans instead of an index.

### MUST MIGRATE

| Collection | Index | Unique? | Sparse? | TTL? | Purpose | Action |
|---|---|---|---|---|---|---|
| `activity_log` | *(none — see bug note above)* | – | – | – | – | **Do not copy the `activity` index onto this collection.** No action needed today; track the code-fix ticket separately. |
| `admin_audit_log` | `{createdAt:-1}` | No | No | No | Sort audit entries by recency | Recreate automatically (`ensureIndexes`) |
| `admin_audit_log` | `{userId:1}` | No | No | No | Filter by acting user | Recreate automatically |
| `admin_audit_log` | `{action:1}` | No | No | No | Filter by action type | Recreate automatically |
| `admin_users` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `ai_usage` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `ats_reports` | `{userId:1, createdAt:-1}` | No | No | No | Per-user report list, sorted by recency | Recreate automatically |
| `audit_logs` | `{userId:1, created_at:-1}` | No | No | No | Per-user audit trail, sorted | Recreate automatically |
| `audit_logs` | `{event:1, created_at:-1}` | No | No | No | Filter by event type, sorted | Recreate automatically |
| `career_profiles` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `feature_usage` | `{userId:1, feature:1, bucket:1}` | No | No | No | Per-user/feature/bucket usage lookup | Recreate automatically |
| `feature_usage` | `{userId:1, feature:1}` | No | No | No | Per-user/feature usage lookup | Recreate automatically |
| `interview_sessions` | `{userId:1, updated_at:-1}` | No | No | No | Per-user session list, sorted | Recreate automatically |
| `interview_sessions` | `{userId:1, category:1}` | No | No | No | Filter by category | Recreate automatically |
| `interview_sessions` | `{userId:1, target_role:1}` | No | No | No | Filter by target role | Recreate automatically |
| `interview_sessions` | `{userId:1, applicationId:1}` | No | No | No | Link session to an application | Recreate automatically |
| `interview_sessions` | `{id:1}` | No | No | No | Lookup by application-level `id` | Recreate automatically |
| `notifications` | `{userId:1, createdAt:-1}` | No | No | No | Per-user notification list, sorted | Recreate automatically |
| `notifications` | `{userId:1, read:1}` | No | No | No | Filter read/unread | Recreate automatically |
| `notifications` | `{userId:1, dedupeKey:1}` | No | No | No | De-duplicate notifications | Recreate automatically |
| `nova_briefings` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `nova_recommendation_state` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `resumes` | `{userId:1, createdAt:-1}` | No | No | No | Per-user resume list, sorted | Recreate automatically |
| `studio_sessions` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `usage_history` | `{userId:1, feature:1, created_at:-1}` | No | No | No | Per-user/feature usage history | Recreate automatically |
| `usage_history` | `{created_at:-1}` | No | No | No | Sort by recency | Recreate automatically |
| `user_preferences` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |

### GLOBAL CONFIG

| Collection | Index | Unique? | Sparse? | TTL? | Purpose | Action |
|---|---|---|---|---|---|---|
| `coupons` | `{code:1}` | No | No | No | Lookup coupon by code | Recreate automatically |
| `coupons` | `{active:1}` | No | No | No | Filter active coupons | Recreate automatically |
| `feature_registry` | `{code:1}` | No | No | No | Lookup feature by code | Recreate automatically |
| `feature_registry` | `{displayOrder:1}` | No | No | No | Sort for display | Recreate automatically |
| `pricing_plans` | `{code:1}` | No | No | No | Lookup plan by code (used by `findByCode()`) | Recreate automatically |
| `pricing_plans` | `{active:1}` | No | No | No | Filter active plans | Recreate automatically |
| `pricing_plans` | `{display_order:1}` | No | No | No | Sort for display | Recreate automatically |
| `pricing_plans` | `{razorpay_plan_id:1}` | No | No | No | Lookup by Razorpay plan id | Recreate automatically; **the field itself is never overwritten by migration — see the section 13 carve-out** |
| `seo_pages` | `{category:1, slug:1}` | No | No | No | Page lookup by category+slug | Recreate automatically |
| `seo_pages` | `{updatedAt:-1}` | No | No | No | Sort by recency | Recreate automatically |
| `system_config` | `{key:1}` | No | No | No | Lookup config value by key | Recreate automatically |

### OPTIONAL

| Collection | Index | Unique? | Sparse? | TTL? | Purpose | Action |
|---|---|---|---|---|---|---|
| `client_errors` | `{createdAt:-1}` | No | No | No | Sort by recency | Recreate automatically |
| `client_errors` | `{userId:1}` | No | No | No | Filter by user | Recreate automatically |
| `client_perf` | `{createdAt:-1}` | No | No | No | Sort by recency | Recreate automatically |
| `client_perf` | `{name:1}` | No | No | No | Filter by metric name | Recreate automatically |
| `client_perf` | `{path:1}` | No | No | No | Filter by route path | Recreate automatically |
| `nova_analytics_events` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `perf_samples` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `visits` | `{createdAt:-1}` | No | No | No | Sort by recency | Recreate automatically |
| `visits` | `{path:1}` | No | No | No | Filter by route path | Recreate automatically |
| `visits` | `{userId:1}` | No | No | No | Filter by user | Recreate automatically |
| `visits` | `{anonId:1}` | No | No | No | Filter by anonymous visitor id | Recreate automatically |
| `users` | *(none — default `_id` only)* | – | – | – | – | Consistent with the no-write-path finding (sections 4/5) |

### REGENERATE

| Collection | Index | Unique? | Sparse? | TTL? | Purpose | Action |
|---|---|---|---|---|---|---|
| `ats_report_cache` | `{'report.engine_version':1}` | No | No | No | Cache lookup by engine version | Not migrated; recreated automatically once the destination writes to it |
| `ingested_company_jobs` | *(none — default `_id` only)* | – | – | – | – | Not migrated — see section 4 |
| `company_source_sync_state` | *(none — default `_id` only)* | – | – | – | – | Not migrated — see section 4 |

### SKIP

| Collection | Index | Unique? | Sparse? | TTL? | Purpose | Action |
|---|---|---|---|---|---|---|
| `activity` | `{userId:1, createdAt:-1}` | No | No | No | *(dead collection — see bug note above; nothing writes here)* | Not migrated; this index exists today only because of the `activity`/`activity_log` naming bug |
| `jobs` | *(none — default `_id` only)* | – | – | – | – | Not migrated — legacy, superseded by `favorite_jobs`/`saved_searches`/`job_view_history` |
| `mock_interview_sessions` | *(none — default `_id` only)* | – | – | – | – | Not migrated — Round 25 consolidation (`next.config.js`) |
| `resume_analyses` | *(none — default `_id` only)* | – | – | – | – | Not migrated — Phase 5 closure |

### EMPTY — PROVISION ONLY

| Collection | Index | Unique? | Sparse? | TTL? | Purpose | Action |
|---|---|---|---|---|---|---|
| `ai_feedback` | `{userId:1, createdAt:-1}` | No | No | No | Per-user feedback, sorted | Recreate automatically |
| `ai_feedback` | `{feature:1}` | No | No | No | Filter by feature | Recreate automatically |
| `ai_feedback` | `{rating:1}` | No | No | No | Filter by rating | Recreate automatically |
| `ai_feedback` | `{provider:1}` | No | No | No | Filter by AI provider | Recreate automatically |
| `ai_feedback` | `{createdAt:-1}` | No | No | No | Sort by recency | Recreate automatically |
| `application_documents` | `{applicationId:1, createdAt:-1}` | No | No | No | Documents for one application, sorted | Recreate automatically |
| `application_documents` | `{userId:1, createdAt:-1}` | No | No | No | Per-user documents, sorted | Recreate automatically |
| `application_documents` | `{id:1}` | No | No | No | Lookup by application-level `id` | Recreate automatically |
| `application_reminders` | `{userId:1, due_at:1}` | No | No | No | Per-user reminders by due date | Recreate automatically |
| `application_reminders` | `{userId:1, state:1}` | No | No | No | Filter by reminder state | Recreate automatically |
| `application_reminders` | `{applicationId:1, due_at:1}` | No | No | No | Reminders for one application, by due date | Recreate automatically |
| `application_reminders` | `{id:1}` | No | No | No | Lookup by application-level `id` | Recreate automatically |
| `application_timeline` | `{applicationId:1, at:-1}` | No | No | No | Timeline for one application, sorted | Recreate automatically |
| `application_timeline` | `{userId:1, at:-1}` | No | No | No | Per-user timeline, sorted | Recreate automatically |
| `application_timeline` | `{userId:1, type:1}` | No | No | No | Filter by event type | Recreate automatically |
| `applications` | `{userId:1, createdAt:-1}` | No | No | No | Per-user application list, sorted | Recreate automatically |
| `applications` | `{userId:1, status:1}` | No | No | No | Filter by pipeline status | Recreate automatically |
| `career_roadmaps` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `coach_conversations` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `company_matches` | `{userId:1, companySlug:1}` | No | No | No | Per-user match lookup by company | Recreate automatically |
| `encryption_audit` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `favorite_jobs` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `interview_recordings` | *(none — default `_id` only)* | – | – | – | – | **Re-check this row the first time a real recording exists** — currently 0 real documents, so absence of a custom index has never been exercised under real load |
| `job_view_history` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `nova_conversations` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `offers` | `{userId:1, createdAt:-1}` | No | No | No | Per-user offer list, sorted | Recreate automatically |
| `offers` | `{userId:1, status:1}` | No | No | No | Filter by offer status | Recreate automatically |
| `offers` | `{applicationId:1, createdAt:-1}` | No | No | No | Offers for one application, sorted | Recreate automatically |
| `offers` | `{id:1}` | No | No | No | Lookup by application-level `id` | Recreate automatically |
| `payment_events` | `{eventId:1}` | **Yes** | **Yes** | No | Prevent duplicate webhook/event processing | **The one DB-level uniqueness constraint in this entire schema (named `uniq_eventId`). Zero tolerance for a duplicate `eventId` surviving promotion — see sections 11/15.** |
| `payment_events` | `{event:1, created_at:-1}` | No | No | No | Filter by event type, sorted | Recreate automatically |
| `payment_events` | `{provider:1}` | No | No | No | Filter by payment provider | Recreate automatically |
| `payments` | `{userId:1, createdAt:-1}` | No | No | No | Per-user payment list, sorted | Recreate automatically |
| `payments` | `{provider_payment_id:1}` | No | No | No | Lookup by provider's payment id | Recreate automatically |
| `payments` | `{provider_order_id:1}` | No | No | No | Lookup by provider's order id | Recreate automatically |
| `payments` | `{status:1}` | No | No | No | Filter by payment status | Recreate automatically |
| `referral_rewards` | `{userId:1, created_at:-1}` | No | No | No | Per-user reward history, sorted | Recreate automatically |
| `referrals` | `{referrer_user_id:1}` | No | No | No | Lookup by referring user | Recreate automatically |
| `referrals` | `{referred_user_id:1}` | No | No | No | Lookup by referred user | Recreate automatically |
| `referrals` | `{code:1}` | No | No | No | Lookup by referral code | Recreate automatically |
| `resume_versions` | `{userId:1, resumeId:1, created_at:-1}` | No | No | No | Versions for one resume, sorted | Recreate automatically |
| `resume_versions` | `{id:1}` | No | No | No | Lookup by application-level `id` | Recreate automatically |
| `resume_versions` | `{userId:1, status:1}` | No | No | No | Filter by version status | Recreate automatically |
| `roadmap_items` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `saved_searches` | *(none — default `_id` only)* | – | – | – | – | Nothing to do |
| `subscription_logs` | `{userId:1, created_at:-1}` | No | No | No | Per-user subscription log, sorted | Recreate automatically |
| `subscription_logs` | `{subscription_id:1}` | No | No | No | Lookup by subscription | Recreate automatically |
| `subscriptions` | `{userId:1, status:1}` | No | No | No | Per-user active/inactive lookup | Recreate automatically |
| `subscriptions` | `{userId:1, createdAt:-1}` | No | No | No | Per-user subscription list, sorted | Recreate automatically |
| `subscriptions` | `{plan_code:1}` | No | No | No | Lookup by plan code (references `pricing_plans.code`, not an `_id`/`id` FK — see section 5) | Recreate automatically |
| `subscriptions` | `{provider_subscription_id:1}` | No | No | No | Lookup by provider's subscription id | Recreate automatically |
| `subscriptions` | `{provider_payment_id:1}` | No | No | No | Lookup by provider's payment id | Recreate automatically |

No index has been created, dropped, or altered — on any database — in the
course of producing this table.

---

No production document has been created, modified, or deleted in the
course of writing this document. No backup was executed. No index was
created. No migration ran. No DNS, Render, Atlas, Clerk, or Emergent
configuration was changed.
