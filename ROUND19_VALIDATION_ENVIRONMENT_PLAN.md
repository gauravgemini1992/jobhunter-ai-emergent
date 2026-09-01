# Round 19 — Independent Validation Environment: Architecture, Setup, and Pre-Create Checklist

Status: **planning and preparation only. Nothing has been created. No
service, database, or Clerk application exists yet from this round's
work.** Existing production (`www.notcookedjobs.com`, Emergent, DNS,
Cloudflare/Spaceship records, the preview service, preview's MongoDB
database) remain completely untouched — verified below, not assumed.

## A. Final architecture

```
notcookedjobs-prod-validation (Render, new, this round's subject)
  ├─ Web service: milestone-1.1-preview-infra branch, existing Dockerfile,
  │  /api/health check, Render-issued temporary hostname only — NO custom
  │  domain, NOT www.notcookedjobs.com.
  ├─ Database: a NEW, EMPTY MongoDB Atlas cluster/database, created
  │  specifically for this environment — NOT preview's cluster, NOT
  │  production's existing database. Named so it's unmistakable
  │  (see C below).
  ├─ Auth: a NEW production-grade Clerk application (Path B) —
  │  NOT production's existing living-wahoo-6.clerk.accounts.dev dev
  │  instance, NOT preview's complete-grackle-1515 instance. This is a
  │  deliberate architectural choice: the final independent production
  │  environment will use its own real Clerk production app from day one,
  │  never inheriting the dev-mode instance.
  ├─ Resume encryption: a NEW key, distinct from production's, correct
  │  for a database that starts empty and has no encrypted data to decrypt.
  ├─ Cron: a NEW secret, distinct from both preview's and production's.
  └─ AI providers: OpenAI (+ optionally Gemini), keys of your choosing —
     not an Emergent-proxied dependency (confirmed zero code path, Round 17).

Existing systems (unchanged by anything in this round):
  ├─ www.notcookedjobs.com / Emergent production — untouched, not read
  │  from, not written to.
  ├─ DNS (Spaceship NS) / Cloudflare records — untouched.
  ├─ notcookedjobs-preview (Render) — a separate service, separate file
  │  (render.yaml), untouched.
  └─ preview's MongoDB Atlas cluster — untouched, not connected to by the
     new service.
```

This is a **validation environment for the application and its new,
independent dependencies** — not yet a production cutover target. It
proves the app boots, authenticates against a real production-grade Clerk
app, and talks to its own clean database, all while zero real user traffic
or real user data is anywhere near it.

## B. Render field-by-field setup

Re-verified directly against the current `render-production.yaml` (repo at
commit `6a0f935`, working tree clean) — every field below is either
already correct in the file or is a field Render will prompt you for:

| Field | Value | Status |
|---|---|---|
| Service name | `notcookedjobs-prod-validation` | ✅ already set, distinct from `notcookedjobs-preview` |
| Branch | `milestone-1.1-preview-infra` | ✅ already set — matches preview intentionally (this is the branch with every security fix); not `main` |
| Runtime | `docker` | ✅ already set |
| Dockerfile path | `./Dockerfile` | ✅ already set — the existing, proven Dockerfile, no duplicate build definition |
| Build context | `.` (repo root) | ✅ already set |
| Health check path | `/api/health` | ✅ already set, confirmed the route branch exists in `app/api/[[...path]]/route.js` |
| Region | `oregon` | ✅ already set |
| Plan | `starter` (paid, always-on) | ✅ already set — deliberately not `free`, since a validation environment sleeping after 15 min would give misleading results |
| Custom domain / `domains:` block | **absent** | ✅ confirmed zero matches — no custom domain will be attached at creation |
| Auto-deploy trigger | `commit` (not "after CI checks pass") | ✅ already set, with a documented rationale (see the file's own header comment) |
| Environment variables | 21 keys, 13 marked `sync: false` (secrets Render will prompt for once) | ✅ enumerated in full in section E below |

**Nothing in this section requires you to edit the YAML file** — it is
already correct. Section E lists exactly what Render's setup screen will
ask you to type in.

## C. Atlas field-by-field setup

1. **Project placement**: use the same Atlas organization/project already
   in use ("gaurav's Org - 2026-08-30" → "Project 0", confirmed to exist
   from Round 17's live check) — no need for a new organization or
   project; a new **cluster and database** within it is sufficient
   isolation, since Atlas access control is scoped per-database-user, not
   per-project-only.
2. **Cluster**: either (a) create a second, new M0 (free-tier) cluster
   specifically for this validation environment, clearly named (e.g.
   `notcookedjobs-prod-validation`), or (b) create a second **database**
   on the existing `NotCookedJobs` cluster if you'd rather not manage a
   second cluster. Recommendation: **option (a), a separate cluster** — it
   makes "which cluster is this" visually unambiguous in the Atlas UI and
   avoids any chance of a future script accidentally targeting the wrong
   database on a shared cluster (this is exactly the class of mistake
   `scripts/migration/verify-migration.mjs`'s Round 17 same-cluster guard
   was built to catch).
3. **Database name**: something unmistakably validation/production-
   candidate and never the preview name. Suggested:
   `jobhunter_ai_prod_validation`. Do not use `jobhunter_ai_preview` or
   any name resembling it.
4. **Database user**: create a **new** database user scoped to this
   database only — do not reuse preview's existing database user
   credentials. Suggested username: `ncj_prod_validation_app`.
5. **Minimum required permissions**: `readWrite` on the single new
   database only (Atlas's built-in "Read and write to any database" role
   scoped to a specific database name, not the cluster-wide
   `atlasAdmin`/`readWriteAnyDatabase` role) — the application only ever
   needs CRUD access to its own collections, never cluster administration.
6. **Network access**: Atlas requires an IP allowlist entry (or "Allow
   access from anywhere," `0.0.0.0/0`, which is the common pragmatic
   choice for a Render-hosted app whose outbound IP isn't fixed on the
   `starter` plan). Whichever you choose, this is an Atlas-side setting
   independent of anything in this repository.
7. **Connection string requirements**: use the `mongodb+srv://` format
   Atlas's own "Connect → Drivers" dialog provides for the new cluster —
   this is what becomes the `MONGO_URL` value pasted into Render (never
   into chat).
8. **TLS**: Atlas enforces TLS on all connections by default for every
   cluster tier — no additional configuration needed; the driver
   (`mongodb` npm package, already in use) negotiates it automatically
   from the `mongodb+srv://` connection string.

This does **not** use, modify, or read from the existing preview database
in any way.

## D. Clerk field-by-field setup (Path B — new production application)

1. **Application/environment to create**: a brand-new Clerk application
   (Clerk's dashboard: "Create application"), not a promotion of the
   existing `living-wahoo-6.clerk.accounts.dev` dev instance and not
   sharing anything with preview's `complete-grackle-1515.clerk.accounts.dev`.
   Name it clearly, e.g. "NotCookedJobs Production."
2. **Production domain configuration**: Clerk production instances
   typically expect a dedicated subdomain (e.g. `clerk.notcookedjobs.com`)
   with DNS CNAME records Clerk provides once the application exists. **Do
   not add this DNS record yet** — that would be a real, live DNS change
   to a domain this round explicitly must not touch. This step waits until
   the actual cutover phase in `PRODUCTION_CUTOVER_PLAN.md`. For now, the
   application can exist and be configured against the temporary Render
   validation hostname instead.
3. **Sign-in / sign-up configuration**: this codebase uses **app-hosted**
   sign-in/sign-up pages (`/sign-in`, `/sign-up`), not Clerk-hosted pages —
   confirmed by the existing `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`
   / `SIGN_UP_URL=/sign-up` configuration, already correctly set in
   `render-production.yaml` and requiring no change. Set Clerk's own
   dashboard "paths" configuration to match (Clerk's newer dashboards
   auto-detect this from the SDK's own redirect calls in most cases; worth
   a manual confirmation once the app exists).
4. **Redirect URLs**: `AFTER_SIGN_IN_URL` / `AFTER_SIGN_UP_URL` both
   `/dashboard` — already correctly set, app-internal relative paths, no
   change needed regardless of which Clerk application is behind them.
5. **Allowed origins**: add the validation service's own Render-issued
   hostname (e.g. `https://notcookedjobs-prod-validation.onrender.com`)
   to Clerk's allowed-origins list once that hostname is known (i.e. after
   the Render service's first deploy). Do **not** add
   `https://notcookedjobs.com` / `https://www.notcookedjobs.com` yet —
   that's a cutover-time action, not a validation-time one.
6. **Webhook requirements**: **none required.** Re-confirmed this
   engagement (Round 17's dependency scan): no Clerk webhook route exists
   anywhere in this codebase; user records are created lazily/on-demand on
   first authenticated request, not via a Clerk webhook. Nothing to
   configure here unless a future round deliberately adds webhook-driven
   user sync as new functionality — out of scope for this validation setup.
7. **Publishable key requirements**: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
   — Clerk issues this the moment the new application exists; it is not a
   secret (safe to be public/client-visible by Clerk's own design), but is
   still `sync: false` in the Blueprint so Render prompts for it once
   rather than it being hardcoded in git.
8. **Secret key requirements**: `CLERK_SECRET_KEY` — issued alongside the
   publishable key; this one **is** a real secret, paste directly into
   Render, never into chat.
9. **Migration considerations**: because this is a genuinely new Clerk
   application (Path B, not Path A), **zero existing users carry over
   automatically.** If/when the real cutover happens, either (a) Clerk's
   Backend-API user-import mechanism would need to be used to bring over
   `living-wahoo-6.clerk.accounts.dev`'s real users (supports pre-hashed
   passwords and OAuth-linked identities for supported algorithms — not
   yet tested against this specific instance), or (b) every existing user
   would need to sign up again on the new application. This is the
   explicit, known tradeoff of choosing Path B, already documented in
   `CLERK_PRODUCTION_MIGRATION_PLAN.md`'s "Path B" section — restated here
   because Round 19 deliberately chose Path B knowing this cost.

**No change was made to the current, existing Clerk application.** Nothing
in this round logs into Clerk, creates the new application, or touches
any Clerk dashboard setting — that remains your action (see G).

## E. Final environment variable table

No secret value appears below — only classification and source guidance.

| Variable | Classification | Source | Notes |
|---|---|---|---|
| `MONGO_URL` | **NEWLY CREATED** | New Atlas cluster's own "Connect" dialog (section C) | Never preview's, never production's existing string |
| `DB_NAME` | **NEWLY CREATED** | Your choice, e.g. `jobhunter_ai_prod_validation` | Never `jobhunter_ai_preview` |
| `NEXT_PUBLIC_BASE_URL` | REQUIRED, GENERATED | Render's own assigned hostname, filled in after first deploy | Not `notcookedjobs.com` |
| `CORS_ORIGINS` | REQUIRED, GENERATED | Same validation hostname | Not `*` — production's current looseness is not carried forward |
| `ALLOW_IFRAME_EMBED` | REQUIRED (already set) | Hardcoded `"false"` in the file | Nothing to do |
| `DEFAULT_AI_PROVIDER` | OPTIONAL (already set) | Hardcoded `openai` | Nothing to do |
| `OPENAI_API_KEY` | REQUIRED | Your OpenAI account (new or reused key, your choice) | Not an Emergent dependency |
| `OPENAI_MODEL` | OPTIONAL (already set) | Hardcoded `gpt-4o-mini` | Nothing to do |
| `GEMINI_API_KEY` | OPTIONAL | Your Gemini account, if used | — |
| `GEMINI_MODEL` | OPTIONAL (already set) | Hardcoded `gemini-2.0-flash` | Nothing to do |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | **NEWLY CREATED** | The new Path B Clerk application (section D) | Never production's or preview's existing key |
| `CLERK_SECRET_KEY` | **NEWLY CREATED** | Same new Clerk application | Real secret — paste into Render only |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` etc. (4 vars) | OPTIONAL (already set) | Hardcoded app-relative paths | Nothing to do |
| `RESUME_ENCRYPTION_KEY` | **NEWLY CREATED / GENERATED** | Freshly generated this round (delivered as a file, not in chat) | See F — this is the validation-only key, never production's |
| `ADMIN_USER_IDS` / `ADMIN_EMAILS` | REQUIRED | Your own identifiers, your choice | Not a retrieval, a decision |
| `CRON_SECRET` | **GENERATED** | Freshly generated this round (delivered as a file, not in chat) | Never reused from preview or production |
| `NODE_ENV` | OPTIONAL (already set) | Hardcoded `production` | Nothing to do |

### A. Values safe to create fresh now (all satisfied or ready)
- New validation MongoDB database — **plan given in section C, not yet created (Atlas is your action)**
- New validation resume encryption key — **generated this round, delivered via file, not in chat**
- New cron secret — **generated this round, delivered via file, not in chat**
- New production Clerk credentials, once the Clerk app is created — **will exist the moment you complete section D's step 1**

### B. Values that must NOT be invented (correctly excluded from anything generated this round)
- Existing production `RESUME_ENCRYPTION_KEY` — not touched, not regenerated, not guessed
- Existing production database credentials — not touched, this environment uses a brand-new database instead
- Existing production Clerk credentials — not touched; Path B deliberately creates a separate, new application instead of reusing or modifying them
- Any production-only secret whose current value would be required to decrypt/migrate existing data later — none of those values are needed for this validation environment, since it starts with a completely empty database and no existing encrypted data to read

## F. Migration-safety plan

- **No data migration happens in this round.** The validation database
  starts empty; nothing is copied from production or preview into it.
- When a real migration is eventually performed, `scripts/migration/
  verify-migration.mjs` (hardened in Round 17 with a read-only proxy and
  anti-footgun guards) is the tool that verifies the copy — and its
  guards would specifically catch and refuse an attempt to point this
  validation database at itself as both source and destination, or at a
  preview-look-alike name, without an explicit override flag.
- **The validation `RESUME_ENCRYPTION_KEY` generated this round must never
  be used to try to decrypt production's real resumes** — it has no
  cryptographic relationship to production's key. If real resumes are
  ever migrated into a future production environment, production's
  actual, existing `RESUME_ENCRYPTION_KEY` value must be retrieved and
  used for that environment instead (a decision explicitly deferred, not
  made in this round).
- **The new Clerk application (Path B) means zero existing users are in
  it.** Any future decision to bring real users into this architecture
  requires either Clerk's Backend-API import or a forced re-signup —
  documented in `CLERK_PRODUCTION_MIGRATION_PLAN.md`, not performed here.
- No script, workflow, or configuration change in this repository can
  perform a DNS change, a Cloudflare/Spaceship record change, an Emergent
  shutdown, or a preview-service/preview-database modification — reverified
  by the Round 17 readiness gate (`npm run production:readiness`, all 18
  checks, re-run today against commit `6a0f935` with a clean result).

## G. Final pre-create checklist

Before clicking Create/Apply in Render, complete these in order:

1. **Atlas**: create the new cluster/database per section C. Copy its
   `mongodb+srv://...` connection string — keep it out of chat, paste
   directly into Render's `MONGO_URL` field when prompted.
2. **Clerk**: create the new Path B application per section D. Copy its
   publishable key and secret key — paste directly into Render's two
   Clerk fields when prompted (the publishable key is not sensitive, but
   there's no reason to paste it into chat either).
3. **OpenAI/Gemini**: have your API key(s) ready to paste in.
4. **Admin identifiers**: decide which user ID(s)/email(s) should have
   admin access to this validation environment.
5. **Generated secrets**: use the two values from the file already sent
   to you this round (`ROUND19_GENERATED_SECRETS.txt`) for `CRON_SECRET`
   and `RESUME_ENCRYPTION_KEY` — then delete that file once copied.
6. **Click Create/Apply in Render.**
7. **After first deploy**: note the assigned `*.onrender.com` hostname,
   then update `NEXT_PUBLIC_BASE_URL` and `CORS_ORIGINS` to that hostname
   and redeploy (standard two-step pattern already used for preview).
8. **Add that hostname to Clerk's allowed origins** (section D, step 5).
9. **Test**: `GET /api/health`, then sign-in flow against the new Clerk
   app, then a basic authenticated action — this is the first real,
   live-tested evidence this independent stack actually works end to end,
   still with zero real user data anywhere near it.

None of steps 1–5 can be done from this session — they require your
action in the Atlas, Clerk, and OpenAI/Gemini dashboards respectively, or
copying the already-delivered generated-secrets file. Step 6 is the one
you explicitly asked to hold until your approval.

## SAFE TO CREATE BLUEPRINT: YES

Conditioned on completing steps 1–5 of section G first (Atlas database,
Clerk application, AI key, admin identifiers, and copying the two
generated secrets from the delivered file) — `render-production.yaml`
itself, re-verified fresh against commit `6a0f935`, contains no
Emergent/preview/localhost/production-domain reference outside comments,
no custom domain, and cannot interfere with any existing system. **Stopping
here — no Render service will be created until you give explicit
approval to click Create/Apply.**
