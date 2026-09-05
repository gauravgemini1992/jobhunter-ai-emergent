# Production Data Migration Audit

Status: **read-only investigation only. No production MongoDB was modified. No
data was migrated or copied. No DNS, Emergent, Render, or secret configuration
was changed. No credential was rotated. No application code was modified.**
This document is the complete response to the "PRODUCTION DATA MIGRATION
AUDIT" instruction — it is an inventory and a plan, not an execution.

## Read this first: the capability gap that shapes this whole report

This session has **no live connection to either database** named in the
brief — not the real Emergent production MongoDB, and not the destination
Atlas database `jobhunter_ai_prod`. Concretely, this round confirmed:

- No MongoDB/Atlas MCP connector is connected in this session. The MCP
  connector registry does list an official **"MongoDB Atlas"** connector
  (read/write cluster management + `aggregate`/`aggregate-db` query tools),
  currently **not installed**, plus a generic "Natoma" internal-tools
  connector that also exposes `list-collections`/`list-databases`/
  `collection-indexes`. Neither is connected today.
- The Claude-in-Chrome browser extension is not connected.
- The built-in browser pane is available, but its session against
  `cloud.mongodb.com` is logged out (confirmed by navigating there and
  reading the page text: "You have successfully logged out"). Per standing
  instructions, no login was attempted.
- This sandbox's own checked-out repo has a `.env` file, and I ran this
  codebase's own safe, non-secret-revealing diagnostic function
  (`mongoUriDiagnostics()` from `repositories/mongo/mongo.client.js`) against
  it after correctly loading the file (a first attempt without loading `.env`
  wrongly reported `present: false` — fixed by parsing `.env` myself with a
  same-line-only regex, the same fix this engagement has used before for
  this exact class of bug). The corrected, safe result:

  ```
  present: true
  length: 25
  starts_with_mongodb_standard: true   (mongodb://, not mongodb+srv://)
  at_symbol_count: 0                    (no embedded credentials)
  parsed_hostname: null                 (no @ separator at all)
  ```

  A 25-character `mongodb://` URI with zero `@` characters is conclusively
  consistent with the literal, unmodified `.env.example` default,
  `mongodb://localhost:27017` (which is exactly 25 characters). It is
  structurally **not** an Atlas SRV URI (those start `mongodb+srv://`,
  contain credentials before an `@`, and end in `...mongodb.net`). **This
  sandbox's own environment has no path to either the real Emergent source
  or the `jobhunter_ai_prod` destination.** No value was printed to reach
  this conclusion — only presence, length, scheme, and character-class
  checks, exactly as this function was designed to allow.

Everything below Phase 1's identity questions is therefore split cleanly
into two kinds of finding: **code-verified** (read directly from this
repository's own source this round, high confidence, reproducible by
anyone with repo access) and **blocked** (requires a live connection or
dashboard session this agent does not have, and must not attempt to obtain
by asking for credentials in chat — see item 13).

## Methodology

Same discipline as every prior round in this engagement: no secret value
was printed, requested, or typed into any field. Every collection name,
field name, and relationship below was read directly from source files in
`/home/claude/ncj-repo` (`repositories/mongo/*.js`, `packages/config/
constants.js`, `services/security/encryption.js`, `middleware.js`,
`app/api/[[...path]]/route.js`) this round, plus three historical audit
documents already in the repo that this round cross-referenced for the
Clerk/Atlas/credential topology: `PRODUCTION_CREDENTIAL_RECOVERY_MAP.md`
(dated 2026-09-02, three days old), `ROUND21_CLERK_APPLICATION_CREATED.md`,
and `CLERK_PRODUCTION_MIGRATION_PLAN.md`. Anything carried forward from
those documents rather than re-verified live this round is labeled
"carried forward" rather than presented as freshly confirmed.

---

## FINAL REPORT

### 1. SOURCE DATABASE

**BLOCKED (not independently re-verified live this session) — best
available evidence carried forward from `PRODUCTION_CREDENTIAL_RECOVERY_MAP.md`
(2026-09-02):**

- Emergent's own Secrets/Custom Keys page shows `MONGO_URL` **present** (a
  real, working connection string — already, unavoidably, disclosed to a
  prior session once via Emergent's dashboard rendering it in plaintext on
  the Manage Publishing overview page; not re-fetched or re-displayed this
  round or any round since).
- `DB_NAME` is **absent** as an explicit Custom Key on Emergent. Because
  this codebase's `mongo.client.js` calls `.db(process.env.DB_NAME)`
  explicitly, an absent `DB_NAME` means the driver falls back to whatever
  database name (if any) is embedded in the connection string's own path
  segment, or to MongoDB's own default database, `test`, if the connection
  string has no path segment either. The prior round's own code-level
  analysis concluded production is **very likely running on the default
  `test` database** — this has still not been independently confirmed
  against a live connection or Emergent's "System Keys" section by any
  round, including this one.
- Hosting fingerprint (re-confirmed this engagement, most recently in
  `PRODUCTION_DISCOVERY_REPORT.md`): the live `notcookedjobs.com` site is
  still served through Emergent's platform (Google-fronted infrastructure
  behind Cloudflare, `__emg_vid`/`__emg_sid` cookies, `ALLOW_IFRAME_EMBED`-
  driven headers) and confirmed running this same application codebase
  (byte-identical `/api/health` response). So "the source" is: whatever
  MongoDB deployment Emergent's own `MONGO_URL` Custom Key points to,
  almost certainly database name `test` (unconfirmed), reached only from
  inside Emergent's own hosting environment or its dashboard.

**What would close this gap**: live access to Emergent's own dashboard
(Secrets/Custom Keys page, already viewed read-only in a prior round) or a
`mongoLiveDiagnostics()`-style read-only ping run from *inside* that
environment — neither is reachable from this sandbox.

### 2. DESTINATION DATABASE

**PARTIALLY BLOCKED.** The destination name, `jobhunter_ai_prod`, comes
directly from your own instruction this round — I have not independently
confirmed it exists, what it contains, or which Atlas project it lives in,
because this session has no Atlas access (see capability gap above).

One important distinction worth flagging explicitly: this repository's own
history documents a **different**, separately-named Atlas database,
`jobhunter_ai_prod_validation` (used by the `notcookedjobs-prod-validation`
Render service, part of a staging/validation exercise in Rounds 18–22). As
of the last round that checked it (Round 21), that validation project's
Atlas cluster **did not exist yet** ("zero clusters," reconfirmed five
times that round) — only one pre-existing cluster, named "NotCookedJobs,"
existed in the whole Atlas account, in a different project. `jobhunter_ai_prod`
(no `_validation` suffix) is not mentioned anywhere in this repository's
own committed history — like `notcookedjobs-production.onrender.com`
itself (confirmed live in an earlier round via direct `curl` despite never
appearing in this repo's own `render-production.yaml` or git history), it
appears to have been created through actions outside this repo's commit
trail. **I cannot tell you from code or repo history whether `jobhunter_ai_prod`
is empty, partially populated, or already has data in it** — that is a live
Atlas question this session cannot answer.

### 3. COMPLETE COLLECTION INVENTORY

**Code-verified** (this round, by reading every constructor in
`repositories/mongo/*.js` plus `packages/config/constants.js`). This is the
definitive list of collections the current milestone codebase creates,
reads, or writes. It corrects and completes the partial list carried into
this round from before: two of the three previously-flagged "possible
naming overlaps" are now resolved with certainty, and one is confirmed as a
real issue.

**User-owned (documents carry a server-derived `userId` field, scoped via
`BaseMongoRepository`)**:

`resumes`, `resume_versions`, `ats_reports`, `jobs`, `applications`,
`coach_conversations`, `career_profiles`, `favorite_jobs`,
`job_view_history`, `interview_sessions`, `interview_recordings`,
`mock_interview_sessions`, `studio_sessions`, `career_roadmaps`,
`saved_searches`, `notifications`, `nova_briefings`,
`nova_recommendation_state`, `nova_analytics_events`, `nova_conversations`,
`offers`, `user_preferences`, `ai_usage`, `ai_feedback`, `company_matches`,
`feature_usage`, `usage_history`, `payments`, `payment_events`,
`subscription_logs`, `subscriptions`, `referrals`, `referral_rewards`,
`audit_logs`, `activity_log`.

**Global / not user-scoped (confirmed by explicit code comment or by a
repository class that never takes a `userId` parameter)**:

`pricing_plans` (explicit source comment: "Pricing plans are GLOBAL (not
user-scoped). Custom base repo" — keyed by a `code` field, not `userId`/`id`),
`feature_registry`, `coupons`, `seo_pages`, `ingested_company_jobs`
(explicit source comment: "Global, non-user-scoped... a persisted, aging
inventory of jobs ingested directly from company ATS platforms"),
`company_source_sync_state` (same comment, per-company sync bookkeeping),
and very likely `roadmap_items` (see note below).

**Present only in `mongo.client.js`'s `ensureIndexes()` index-creation list
— no dedicated repository class was found for these in this pass**:
`visits`, `client_perf`, `client_errors`, `admin_audit_log`,
`ats_report_cache`, `system_config`, `application_timeline`,
`application_reminders`, `application_documents`, plus (see below) a
literal `activity` collection distinct from the real `activity_log`. Their
read/write code, if any, was not traced further this round (most look like
either operational telemetry or `applications`-linked child records by
naming convention) — flagged rather than guessed at.

**`users`** — defined as a constant (`COLLECTIONS.USERS = 'users'`) but
**confirmed this round to have no write path anywhere in the current
milestone codebase.** An exhaustive source-wide search for
`collection('users')`, `COLLECTIONS.USERS`, and every plausible
get-or-create/upsert-user helper name found exactly five call sites, all in
`services/admin/admin.service.js` and `services/intelligence/momentum.service.js`,
and all reads (`countDocuments`, `find`) — every one wrapped defensively in
`.catch(() => 0)` / `.catch(() => [])`, which itself suggests the code
doesn't assume this collection is reliably populated. There is also no
Clerk webhook route and no `svix` dependency anywhere in the codebase
(confirmed by grep and by checking `package.json`), so user records are not
synced from Clerk automatically either. **If this collection has real
documents in the source database, they were almost certainly written by an
earlier, pre-milestone version of the app** — the current codebase only
ever reads it, for two admin-dashboard statistics (total user count,
signups in the last 14 days) and a paginated admin user list.

**Two confirmed naming issues, found by reading every `super(...)` call
directly (both were previously flagged only as suspicions; both are now
resolved)**:

1. **Real collision, confirmed**: `AiFeedbackMongoRepository`
   (`repositories/mongo/company-match.mongo.repo.js`) and
   `FeedbackMongoRepository` (`repositories/mongo/feedback.mongo.repo.js`)
   are two **different repository classes that both target the literal
   collection `ai_feedback`**. Two separate parts of the app read and write
   the same collection under different class names — worth checking that
   their document shapes don't collide before treating `ai_feedback` as a
   single simple schema during migration.
2. **Not a collision — resolved**: the earlier suspicion that `subscriptions`
   was shared between `pricing.mongo.repo.js` and the "subscription suite"
   file was checked directly this round and is **false**.
   `subscription-suite.repos.js` defines ten repositories
   (`feature_registry`, `feature_usage`, `usage_history`, `payments`,
   `payment_events`, `subscription_logs`, `coupons`, `referrals`,
   `referral_rewards`, `audit_logs`) — none of them is named `subscriptions`.
   Only `pricing.mongo.repo.js`'s `SubscriptionMongoRepository` uses that
   collection. No overlap.
3. **Confirmed index bug, newly found this round**: the repository class
   for activity records (`ActivityMongoRepository`) correctly uses
   `COLLECTIONS.ACTIVITY`, whose literal value is `'activity_log'`. But
   `mongo.client.js`'s own `ensureIndexes()` function creates its
   `{ userId: 1, createdAt: -1 }` index on a **different, literal
   collection name: `'activity'`** (no `_log` suffix). This means the
   application's own index-bootstrap code has never actually indexed the
   collection it writes activity records to — either a copy-paste
   collection-name bug in `ensureIndexes()`, or evidence of a much older
   `activity` collection that's now dead code. Relevant to Final Report
   item 9 below: don't assume the source `activity_log` collection has this
   index today, and make sure the destination gets the index on the
   *correct* name.

**Two collections that share a file but are not related**: `seo.mongo.repo.js`
defines both `SeoPageMongoRepository` (`seo_pages`, global) and a second
class, `RoadmapMongoRepositoryPublic`, targeting `roadmap_items` — a
*different* collection from `career_roadmaps` (the per-user roadmap
collection in `roadmap.mongo.repo.js`). The "Public" naming and its
co-location with the global `seo_pages` class both suggest `roadmap_items`
is a shared template/content catalog (e.g., a library of roadmap steps
users' roadmaps are built from) rather than per-user data, but this was not
independently confirmed by reading a caller — worth a quick check before
migration, since it changes whether it belongs in the "global" or
"user-owned" bucket.

**Recording media note**: `interview_recordings` documents (metadata,
per the recording pipeline built in Phase F.1 of this engagement) do not
contain the actual video/audio bytes — those are written to object storage
via `packages/storage/*` and referenced by key/URL. **A MongoDB-only copy
does not move the underlying recording files.** If any real interviews have
been recorded against production, the migration plan needs an explicit
object-storage migration step alongside the Mongo migration, or recordings
will have valid-looking database rows pointing at files that don't exist at
the destination's storage location.

### 4. SOURCE vs DESTINATION COMPARISON

**BLOCKED for the numeric columns** — no live query has been run against
either database this session. Producing counts here would mean fabricating
numbers, which I won't do. The table below carries the classification
columns, which are code-derived and available now; the count columns are
explicitly marked so the gap is visible rather than silently absent.

| Collection | Source Count | Destination Count | Migration Required | Risk | Notes |
|---|---|---|---|---|---|
| resumes | NOT AVAILABLE (blocked) | NOT AVAILABLE (blocked) | Yes | High | Encrypted `resume_text`; see item 7 |
| resume_versions | blocked | blocked | Yes | Medium | Child of resumes (resumeId+userId scoped) |
| ats_reports | blocked | blocked | Yes | Medium | References resumes/jobs |
| jobs | blocked | blocked | Yes | Medium | Code-inferred user-scoped (see item 3); confirm before treating as catalog data |
| applications | blocked | blocked | Yes | High | Central pipeline entity; 13-stage status; parent of timeline/reminders/documents |
| application_timeline / _reminders / _documents | blocked | blocked | Yes | Medium | No dedicated repo class found; migrate alongside applications |
| coach_conversations | blocked | blocked | Yes | Low-Medium | AI chat history |
| career_profiles | blocked | blocked | Yes | Medium | Possible additional PII fields beyond resumes |
| interview_sessions / interview_recordings | blocked | blocked | Yes | High | Encrypted transcript; **media files live outside Mongo — see item 3** |
| mock_interview_sessions | blocked | blocked | Yes | Low-Medium | Separate feature from interview_sessions |
| favorite_jobs / job_view_history / saved_searches | blocked | blocked | Yes | Low | User convenience data, not mission-critical |
| studio_sessions | blocked | blocked | Yes | Low-Medium | References resumeId |
| career_roadmaps | blocked | blocked | Yes | Low-Medium | Per-user |
| roadmap_items | blocked | blocked | Verify first | Low | Likely shared template catalog, not per-user (unconfirmed) |
| ai_feedback | blocked | blocked | Yes | Medium | **Two different repo classes write here — verify shape consistency first** |
| company_matches | blocked | blocked | Yes | Low-Medium | AI matching results |
| notifications | blocked | blocked | Yes | Low | Often fine to leave stale notifications behind; judgment call |
| nova_briefings / nova_recommendation_state / nova_analytics_events / nova_conversations | blocked | blocked | Yes | Low-Medium | "Nova" assistant feature state |
| offers | blocked | blocked | Yes | Medium | References applicationId |
| user_preferences | blocked | blocked | Yes | Low | Settings |
| ai_usage / feature_usage / usage_history | blocked | blocked | Yes, if usage history matters for billing/entitlements | Medium | Otherwise optional |
| payments / payment_events / subscription_logs / subscriptions / referrals / referral_rewards | blocked | blocked | Yes | **Critical** | Real financial/PII history if any real transactions occurred |
| audit_logs | blocked | blocked | Yes | Medium | Compliance trail |
| activity_log | blocked | blocked | Yes | Low | **Index bug — see item 3 and item 9** |
| users | blocked | blocked | Optional | Low | No write path in current code (see item 3); affects only admin stats if skipped |
| pricing_plans / feature_registry / coupons | blocked | blocked | Yes, but review values | Medium | Product config, not personal data — verify current values are intended for production rather than copying test/stale entries |
| seo_pages | blocked | blocked | Yes | Low | Public content |
| ingested_company_jobs / company_source_sync_state | blocked | blocked | Optional | Low | Explicitly a regeneratable cache/sync-state per its own source comment; migrate only for convenience |
| system_config | blocked | blocked | No — recreate deliberately | Medium | Global runtime config; don't blindly copy Emergent-specific values forward |
| ats_report_cache | blocked | blocked | No | Low | Cache of derived/recomputable data |
| visits / client_perf / client_errors | blocked | blocked | No | Low | Frontend telemetry/RUM, not user data |
| admin_audit_log | blocked | blocked | Optional | Low-Medium | Distinct from `audit_logs` above — verify it's not meant to be the same thing before deciding |

### 5. DATA THAT MUST BE MIGRATED

Every collection marked "Yes" in the table above — in short: all real
per-user product data (resumes and every collection that references a
resume, applications and its child collections, interview data,
career/coaching/roadmap/studio data, notifications and Nova assistant
state, offers, preferences, and — most importantly, given real money may be
involved — the entire payments/subscriptions/referrals/audit-log family).
Product-configuration collections that the app needs to function
(`pricing_plans`, `feature_registry`, `coupons`, `seo_pages`) also need to
exist at the destination, either by migration or deliberate recreation —
but they should be **reviewed**, not blindly copied, since they may contain
stale or test values from validation-round experiments.

### 6. DATA THAT SHOULD NOT BE MIGRATED

`ats_report_cache` (recomputable), `visits`/`client_perf`/`client_errors`
(operational telemetry), and `system_config` (should be deliberately
re-authored for the new environment rather than carried forward — this is
exactly the category that includes leftover Emergent-preview-only settings
like `ALLOW_IFRAME_EMBED`, which `PRODUCTION_CREDENTIAL_RECOVERY_MAP.md`
already flagged as something that must **not** carry forward to new
production). `ingested_company_jobs`/`company_source_sync_state` are safe
to skip too, since the app can regenerate them by re-running its own sync
process — migrating them is a convenience, not a requirement.

### 7. ENCRYPTION COMPATIBILITY RESULT

**Code-verified, high confidence:**

- `services/security/encryption.js` implements AES-256-GCM, keyed
  exclusively by `RESUME_ENCRYPTION_KEY` (accepts 64-char hex, 44-char
  base64, or an arbitrary passphrase SHA-256'd to 32 bytes). Ciphertext is
  stored as a portable, self-describing string:
  `` ncj:aes-256-gcm:v1:<iv_b64>:<tag_b64>:<ct_b64> ``. Confirmed this round:
  this is the **only** environment variable `encryption.js` reads —
  `grep -n "process.env" services/security/encryption.js` returns exactly
  one match.
- Confirmed call sites for the single-field `encryptText`/`decryptText`
  helpers: `services/resume/resume.service.js`, `services/resume/variant.service.js`
  (resume variants), and `services/interview/recording.service.js`
  (interview transcripts). `repositories/mongo/resume.mongo.repo.js`
  auto-decrypts on every read, explicitly supports legacy plaintext
  documents pre-dating encryption (passed through unchanged), and
  audit-logs rather than crashes on a decryption failure.
- The generic multi-field `encryptFields`/`decryptFields` helpers also
  exist in `encryption.js`, but this round's source-wide search (excluding
  build output) found **zero callers anywhere in the actual source** — they
  are currently unused. (An earlier pass in this engagement saw what looked
  like a broader-scope reference to "career profile snippets, cover
  letters" — that text only exists as a comment inside a compiled `.next`
  build bundle, not in any source file, and does not correspond to an
  actual call site. Encryption in the current codebase is scoped to resume
  text, resume variants, and interview transcripts — not career profiles or
  cover letters.)
- Because the ciphertext format is a self-contained string (not a binary
  blob requiring driver-specific handling), a byte-for-byte copy of these
  fields during migration is safe by construction — MongoDB has no
  awareness that the string is encrypted, so copying the document verbatim
  neither decrypts nor re-encrypts anything. **The one hard requirement**:
  the destination application must be configured with the **exact same**
  `RESUME_ENCRYPTION_KEY` value as production, or every migrated ciphertext
  field becomes permanently unreadable (this is exactly the "critical,
  irreversible if mishandled" item flagged in
  `PRODUCTION_CREDENTIAL_RECOVERY_MAP.md`). **This session cannot verify
  live whether the destination Render service actually has this key set**
  — that requires Render dashboard access this session doesn't have. No
  key rotation is implied or required by a copy-only migration.

### 8. USER/CLERK ID COMPATIBILITY

**Code-verified, high confidence.** `middleware.js` uses Clerk's
`clerkMiddleware`; `app/api/[[...path]]/route.js` imports
`{ auth, currentUser } from '@clerk/nextjs/server'` and derives identity
uniformly via `const { userId } = await auth()` (or the equivalent
`(await auth())?.userId` pattern, used consistently across every route
checked). This `userId` is Clerk's own server-verified user ID — it is
never taken from the request body (confirmed both here and previously in
`base.mongo.repo.js`, whose `create()`/`findByUser()`/`count()` methods
always set or scope by a server-supplied `userId`, spread **last** in every
query object specifically to prevent a client-supplied field from
overriding it — an explicit anti-regression comment there references a
past incident, "commit d388207").

Because every per-user MongoDB document's `userId` field is literally
Clerk's own user ID string, and because the Clerk rotation work already
completed this engagement preserved the **same Clerk application**
(`living-wahoo-6`, only its secret key was rotated — the application/instance
and all its user IDs are untouched), **migrated documents' `userId` values
will continue to resolve to the correct real users with no transformation
needed**, as long as the destination continues authenticating against
`living-wahoo-6` (which it already does, per your own confirmation that the
rotated secret was applied to the Render production service). This is the
one Phase-6/8 question this audit can answer with full confidence and no
live access required.

### 9. INDEX/REFERENCE REQUIREMENTS

MongoDB has no enforced foreign keys, so nothing will *fail* to insert
regardless of order — but referenced IDs are plain fields
(e.g. `offers.applicationId` → `applications.id`, `studio_sessions.resumeId`
→ `resumes.id`, `resume_versions.resumeId` → `resumes.id`,
`interview_recordings` scoped by `interview_session_id` →
`interview_sessions.id`), all matched against the app-level `id` (a uuidv4
string), never MongoDB's own `_id`. Preserve `id` values exactly as-is
during migration or every cross-collection reference silently breaks.

`mongo.client.js`'s `ensureIndexes()` function contains a complete,
hardcoded index plan for around 30 collections and runs automatically the
first time the app calls `getDb()` — so in principle the destination gets
correct indexes "for free" the first time the new production app starts up
successfully, **except** for the confirmed `activity`/`activity_log`
mismatch described in item 3: don't rely on `ensureIndexes()` to index the
real `activity_log` collection; create `{ userId: 1, createdAt: -1 }` on it
explicitly, or fix the mismatch in code first (a one-line change, but per
your own standing instruction this round not to alter application code
without stopping to report first — flagging it here rather than fixing it).

### 10. BACKUP REQUIREMENTS

**Partially blocked** — actual backup/snapshot capability on either side
requires dashboard access this session doesn't have (Atlas's own backup
tier depends on the destination cluster's pricing tier — a free M0 cluster,
if that's what `jobhunter_ai_prod` runs on, has no continuous Cloud Backup
option). What can be said without live access: take an explicit
`mongodump`-style export/snapshot of the source immediately before any
copy, regardless of what Atlas backup tier is available, since that gives a
concrete rollback point independent of any dashboard setting. Per your own
standing instruction elsewhere in this engagement, Emergent should remain
running unchanged as the ultimate rollback environment until the new,
independent production deployment has passed full acceptance testing — this
audit doesn't change that.

### 11. PROPOSED MIGRATION ORDER

Not executed — proposed only, per your instruction. Following the pipeline
you specified (source → export/snapshot → validation/staging → destination
→ indexes → integrity verification → application verification → DNS
cutover), a sensible collection-level ordering, grouped by dependency
rather than strict requirement (since Mongo won't reject an out-of-order
insert):

1. Global/config collections first: `pricing_plans`, `feature_registry`,
   `coupons`, `seo_pages` (reviewed for stale/test values, not copied
   blindly).
2. Independent per-user parent collections: `resumes`, `career_profiles`,
   `jobs`, `user_preferences`, `notifications`.
3. Collections that reference the parents above: `resume_versions`,
   `ats_reports`, `studio_sessions`, `favorite_jobs`, `job_view_history`,
   `saved_searches`, `career_roadmaps`.
4. `applications` and its children: `application_timeline`,
   `application_reminders`, `application_documents`, `offers`.
5. Interview/coaching/assistant data: `interview_sessions`,
   `interview_recordings` (**plus the corresponding object-storage files —
   see item 3**), `mock_interview_sessions`, `coach_conversations`,
   `nova_briefings`, `nova_recommendation_state`, `nova_analytics_events`,
   `nova_conversations`, `company_matches`, `ai_feedback` (verify shape
   consistency between its two writer classes first).
6. Financial/compliance data, migrated with the most care and verification:
   `subscriptions`, `payments`, `payment_events`, `subscription_logs`,
   `referrals`, `referral_rewards`, `audit_logs`, `ai_usage`,
   `feature_usage`, `usage_history`.
7. Optional: `users` (admin-stats convenience only), `ingested_company_jobs`,
   `company_source_sync_state` (both regeneratable).
8. After all data is copied: verify `ensureIndexes()` ran successfully
   against the destination (or create the `activity_log` index explicitly,
   per item 9), then run application-level integrity verification (spot-check
   a handful of real accounts' data end-to-end) before any DNS cutover.

### 12. RISKS/BLOCKERS

- **Blocker**: no live access to source (Emergent) or destination
  (`jobhunter_ai_prod`) Mongo this session — every count, size, existing-index,
  and "has migration already happened" question in Phases 2–4 is
  unanswered pending one of the options in item 13.
- **Blocker**: whether Render's `notcookedjobs-production` service is
  actually configured to point at `jobhunter_ai_prod` (vs. still pointing
  at nothing, a placeholder, or accidentally at Emergent's database) has
  not been independently verified this session or any prior round — it
  rests on your own account of the setup, not on anything I've confirmed
  myself.
- **Risk**: `ai_feedback` is written by two different repository classes —
  verify their document shapes don't conflict before treating it as one
  simple collection.
- **Risk**: the `activity_log`/`activity` index-name mismatch means the
  real activity collection may be unindexed at the source today, which
  could make a large `activity_log` export slow — worth checking row count
  before exporting.
- **Risk**: interview recording *files* live outside MongoDB; a Mongo-only
  migration plan will produce a destination with valid-looking
  `interview_recordings` rows pointing at storage locations that don't
  exist yet at the destination, unless object storage is migrated in
  parallel.
- **Risk**: `jobs`' user-scoping is a strong code-pattern inference (no
  method overrides the base class's per-user behavior), not a directly
  observed service-layer confirmation — low risk of being wrong, but worth
  a fast sanity check before finalizing its classification.
- **Open question, not a blocker**: whether `roadmap_items` is genuinely a
  shared template catalog or per-user data was not conclusively resolved.

### 13. EXACT NEXT STEP

This audit cannot progress past code-derived findings without closing the
live-access gap described at the top of this document. Three ways to close
it, none of which require putting a credential in this chat:

1. **Connect the official MongoDB Atlas MCP connector** (found in the
   connector registry this round, not currently installed) from your
   Claude settings. Once connected, its authentication happens entirely on
   your side — I would only ever see the results of read-only calls like
   `list-collections`/`aggregate` against `jobhunter_ai_prod`, never a
   connection string. This is the most direct way to get real counts for
   Phases 2–4.
2. **Log into `cloud.mongodb.com` yourself in the built-in browser pane**
   (already open in this session, currently logged out) — once you're
   signed in there, I can read the Collections-overview screens read-only,
   the same way this engagement has read Clerk's and Render's dashboards in
   prior rounds, without ever handling your Atlas credentials myself.
3. **Run the equivalent read-only queries yourself** (e.g.
   `db.runCommand({dbStats:1})` and a `countDocuments()` per collection, in
   Atlas's own browser-based query tool or `mongosh`) and share back just
   the safe aggregate numbers — no connection string, no document contents.

Whichever you choose, once source and destination counts are available I
can complete Phases 2–4 and the numeric parts of items 3–4 above, and this
remains a read-only exercise right up until you separately, explicitly
authorize an actual copy. **No migration will be performed in this or any
future task without that explicit authorization.**
