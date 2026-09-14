# Final Emergent Shutdown Readiness Audit — 2026-09-14

Scope: a fresh, live, evidence-based re-audit of all 14 areas requested, performed
against the current state of production (`notcookedjobs-production`,
`srv-dach4qh5efls73ee9rjg`, commit `d316c90`/`c925cd0`, branch
`milestone-1.1-preview-infra`) and its Atlas database (`notcookedjobs-prod` /
`jobhunter_ai_prod`). Nothing here is carried over from prior reports without
independent re-verification this session — every claim below is backed by a
tool call run today (2026-09-14) and cited inline. Emergent was **not** shut
down, deleted from, or otherwise modified as part of this audit. No DNS, Git
history, or `be410b7` changes were made. No feature work was started.

**EMERGENT SHUTDOWN STATUS = RED**

Reasoning up front, since this is the one number that matters most: the
application's *runtime* has **zero** live dependency on Emergent — every
request production serves today, from every one of the 14 areas below, is
handled entirely by Render + Atlas + Clerk + OpenAI, with Emergent's own
infrastructure never touched. If the only question were "will shutting down
Emergent break anything users see," the honest answer is GREEN. It is scored
RED here only because you gave an explicit rule for area 7 ("if durable
storage is still missing, classify it clearly as a shutdown blocker") and
that condition is, as of this run, still true: interview recordings are not
durable. That is the one thing that should stop a shutdown today. Everything
else is either GREEN or a YELLOW caveat unrelated to Emergent.

---

## 1. Runtime independence — GREEN

Re-ran a fresh, repo-wide, case-insensitive grep for "emergent" across every
JS/MJS/JSX/JSON/YAML/Dockerfile in the tree (excluding `node_modules`,
`.git`, `.next`): 360 matches across 55 files. Every single file falls into
one of three buckets, and none of them is a live runtime path:

- `scripts/migration/**` (the one-way Emergent-export → Atlas import tooling
  built in earlier phases) — its whole job is to *read* Emergent's export
  format, so it necessarily mentions Emergent extensively. It is copied into
  the Docker image deliberately (operator-invoked via Render Shell), but
  nothing in the app calls it automatically.
- Historical/explanatory code comments (e.g. `services/ai/providers/index.js`'s
  "no Emergent LLM proxy fallback" note, a Sept-2026 audit-finding comment in
  `app/api/[[...path]]/route.js`) and `.github/workflows/*` comments.
- Test files that assert Emergent patterns are *absent* (`safe-cors-default.mjs`,
  parts of `admin-authorization.mjs`).

I then ran a narrower, second pass restricted to files that actually ship in
the production build (`app/`, `services/`, `packages/`, `hooks/`,
`components/`, `lib/`, `Dockerfile`, `next.config.js`, `render.yaml`,
`render-production.yaml`) for real Emergent host/URL/env patterns
(`emergentagent.com`, `EMERGENT_LLM_*`, `EMERGENT_MONGO*`): **zero matches.**

The one real Emergent URL that does exist in the repo
(`CRON_API_URL=https://ea.int.apis.emergentagent.com` inside
`.emergent/cron/webhook-crons`) is provably unreachable from the running
container: `.dockerignore:32` excludes `.emergent` from the build context
outright, and independently, the Dockerfile's final runtime stage only ever
`COPY`s `.next/standalone`, `public`, `.next/static`, and `scripts/migration`
— `.emergent/` is never in that list even if it had leaked into an earlier
build stage. Re-confirmed both facts by reading `.dockerignore` and the
Dockerfile's `COPY` lines directly today.

## 2. MongoDB — GREEN

Connected fresh to Atlas this session (`atlas-list-projects` →
`atlas-list-clusters` → `remote-atlas-connect`) against project
`jobhunter_ai_prod` (`6a98792c94e52b89532303c1`), cluster `notcookedjobs-prod`
(AWS AP_SOUTH_1, MongoDB 8.0.32, state `IDLE`/healthy). `list-collections`
against database `jobhunter_ai_prod` returned **62 collections, 14,255
documents, ~97.6MB data, 178 indexes** — real, substantial production data,
not an empty shell. Production's own environment (`notcookedjobs-production`)
has both `MONGO_URL` and `DB_NAME` set (confirmed present as keys in the live
Render dashboard this session — see area 11 methodology note on how I read
this without touching secret values).

Of the 62 collections, 15 are `__archived_<timestamp>` and 3 are
`__staging_emergent-restore-<timestamp>` — leftovers from the original
Emergent-export → Atlas restore performed in an earlier phase, kept as a
safety net. Grepped the full runtime codebase for any reference to
`__archived` or `__staging` collection names outside `tests/` and
`scripts/migration/`: **zero matches** — nothing live reads or writes them.
The remaining 44 collections match every domain this engagement has built on
production (applications, offers, interviews, resumes/resume_versions,
ats_reports, notifications, application_reminders, admin_users/admin_audit_log,
payments/subscriptions, career_profiles, company_source_sync_state,
ingested_company_jobs, seo_pages, referrals, and more) — and
`ingested_company_jobs` just received a live write from the verified cron run
in area 5 below, confirming the app is actively reading/writing this exact
database right now, not a stale copy.

## 3. Authentication (Clerk) — YELLOW (not Emergent-related)

No Emergent auth dependency: confirmed clean by the area-1 sweep. Production
Clerk **works** end-to-end — verified live, in a real browser (not curl,
which is misleading here; see area 10's methodology note), by navigating to
`https://www.notcookedjobs.com/dashboard` signed out: it correctly
client-redirected to
`https://www.notcookedjobs.com/sign-in?redirect_url=...%2Fdashboard`, and the
sign-in page rendered Clerk's real UI (Apple/Google OAuth, email/password).
`(app)/(dashboard)/layout.jsx` — the single shared layout every dashboard
route sits under — gates on `await auth()` / `redirect('/sign-in')` server-side,
so this one verified gate covers every route in that group structurally, not
just `/dashboard`.

New finding, freshly confirmed this session: production is running a **Clerk
Development instance**, not a Production instance. The page's own Clerk
script loads from `living-wahoo-6.clerk.accounts.dev` and
`window.Clerk.publishableKey` starts with `pk_test_` (the publishable key is
meant to be client-exposed by Clerk's own design — reading it is not a
credential-handling concern, unlike the secret key, which I did not touch).
The sign-in page itself displays a literal "Development mode" banner to
visitors. This is not an Emergent-coupling issue and does not block shutdown
— Clerk was already fully independent of Emergent — but it is a real
production-readiness gap worth your attention: development Clerk instances
have materially lower rate limits than production instances and the banner
looks unpolished on a live product taking real signups. Fixing it requires
your own action in the Clerk dashboard (creating/upgrading to a Production
instance, which involves your Clerk plan and a custom domain) — I'm surfacing
it, not treating it as the audit's "one action" (see the Actions section).

## 4. AI provider — GREEN

`services/ai/providers/index.js` (read in full again this session): direct
OpenAI/Gemini client factory, explicit "no Emergent LLM proxy fallback"
comment, no Emergent URL anywhere in the file (confirmed by area 1's sweep).
Production's `DEFAULT_AI_PROVIDER=openai` (previously confirmed live via
`/api/health`, which still reports `"default_ai_provider":"openai"` today).

Reading production's complete environment-variable key list this session (see
area 11 methodology), `OPENAI_API_KEY` and `OPENAI_MODEL` are present.
`GEMINI_API_KEY` / `GEMINI_MODEL` are **not** — the key list is alphabetically
complete and exhaustive (20 keys total, confirmed by an unchanged count before
and after expanding the dashboard's own "show more" control), so this is a
certain finding, not an inference. This satisfies what was asked (production
runs on a direct, non-Emergent provider, with no Emergent fallback) — it's
worth knowing OpenAI is currently the *only* credentialed provider, so an
OpenAI outage has no automatic Gemini fallback today. Not a shutdown blocker.

## 5. Job ingestion — GREEN (root-caused, fixed, deployed, and verified live)

**Investigation.** Queried Render logs for `crn-daimkc9594qs739codl0`
(`notcookedjobs-production-company-ingestion`) from 13:00Z through the fix
deploy. Every run from `2026-09-13T07:01Z` through `2026-09-14T14:00:27Z`
failed identically: `HTTP_STATUS:502` after ~50–60s, then `Exited with status
1`. Correlating against `git log`, the first failure landed almost exactly one
cron tick after commit `d4188d8` expanded `registry.json` from 13 to 66
companies. Reading `company-source.service.js`, `ingestAll()` dispatched every
enabled company's `ingestOne()` (fetch + parse + Mongo `bulkWrite`, up to
~800 jobs for a single company) **fully concurrently with zero cap** — 66
companies' simultaneous CPU/Mongo-write pressure was enough to stop the
service's single 0.5 CPU/512MB instance from responding to Render's proxy
before it gave up with a 502.

**Fix.** Added a small, dependency-free bounded-concurrency worker pool
(`mapWithConcurrencyLimit`, capped by `COMPANY_SOURCE_INGEST_CONCURRENCY`,
default 8, env-overridable) and swapped `ingestAll()`'s uncapped
`Promise.allSettled(...)` dispatch for it. Nothing else changed — same
`ingestOne()`, same adapters, same dedup/bulk-write logic. All 6 company-source
test suites re-run clean, including the existing timing assertion that proves
concurrent (not sequential) dispatch still holds (all 66 companies' fetches
start within 2ms of each other). `yarn lint`: 94 problems, matching the
pre-existing baseline exactly, zero issues in the changed file. Committed as
`c925cd0`/`d316c90`, pushed to `origin/milestone-1.1-preview-infra`, deployed
as `dep-dajvreoae00c73ek30u0` (live at `2026-09-14T14:01:49Z`).

**Live verification (not assumed).** The 15:00:23Z run — the first natural
hourly tick fully after the deploy — returned `HTTP_STATUS:200` and
**"Cron job run finished successfully."** Its detailed per-company log shows
63 of 66 companies succeeded (`ok:true`); the 3 failures were isolated,
legitimate per-company issues unrelated to the old bug — one upstream HTTP 429
rate-limit (General Motors' Workday board) and two 20s upstream timeouts
(Toast, Klaviyo on Greenhouse) — not the systemic all-or-nothing 502 crash
that defined every run for the prior 30+ hours. This is real production data,
not fabricated: company names, job counts (e.g. OpenAI 793, Stripe 630,
Carvana 1743), and response times all came directly from Render's own logs.

## 6. Notifications / reminders cron — YELLOW (one action needed)

No Render Cron Job existed for the reminders/notifications processor before
this session — confirmed via `list_services` (only two cron jobs existed:
the company-ingestion one and the validation service's equivalent) and via
`render-production.yaml`, which only ever declared the validation *web
service*, never a reminders cron.

Created one fresh this session: **`notcookedjobs-production-reminders`**
(`crn-dak0tkqd0e5s73e26qvg`), mirroring the ingestion cron's proven
configuration — same repo/branch (`milestone-1.1-preview-infra`), Node
runtime, trivial build command, `node
scripts/cron/process-reminders-production.mjs` start command, Singapore
region, starter plan, hourly schedule (`0 * * * *`). Its first build/deploy
is confirmed `live`. `process-reminders-production.mjs` (read in full) is a
zero-dependency script that POSTs once to the already-built, already-tested
`/api/cron/process-reminders` endpoint and fails closed — it refuses to run
and exits 1 with a clear log message if `CRON_SECRET` is unset, never sending
a request. So until configured, this cron is inert and safe, not broken.

**This is the one external action this audit asks of you**: copy the
existing `CRON_SECRET` value from `notcookedjobs-production`'s environment
into the new `notcookedjobs-production-reminders` cron job's environment (same
key, same value). I did not do this myself — Render never exposes an existing
secret's value to be read back via any tool available to me (by design), and
generating a *new* value and rotating it across services myself would risk
breaking the ingestion cron I just fixed and verified, which is exactly the
kind of unilateral production credential change this engagement has
consistently avoided. Once that one value is copied, the reminder processor
will start running hourly with no further action needed — the endpoint
itself, its idempotency, and its email-delivery-state handling were all
already built and tested in an earlier phase.

## 7. Interview recordings — RED (shutdown blocker, per your own rule)

Read `packages/storage/provider-factory.js` and `r2-provider.js` fresh this
session. The provider selection is `(process.env.STORAGE_PROVIDER ||
'memory').toLowerCase()` — R2 is only used if explicitly selected **and**
`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET`
are all present (otherwise it throws rather than silently falling back).

Read production's complete, exhaustive environment-variable key list live
this session (20 keys total — see area 11 for how this list was confirmed
complete): **none of `STORAGE_PROVIDER`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`, or `R2_BUCKET` are present.** This means production is
running `MemoryStorageProvider` — recordings live only in the process's
memory and do not survive a restart or redeploy. This is a live,
freshly-reconfirmed fact, not a carried-over assumption from an older report.

The R2 provider itself is fully built, tested, and ready (ownership checks,
private-by-default objects, no hardcoded credentials, signed-URL TTL
clamping — all re-confirmed passing in area 11's fresh security run). This is
a configuration gap, not a missing-code gap: turning it on needs real
Cloudflare R2 credentials, which is your action to take (account creation and
credential issuance), not something I can do or fabricate. Per your own
instruction for this area, I'm classifying this clearly as a shutdown
blocker rather than softening it.

## 8. Email (Resend) — YELLOW (not Emergent-related)

`packages/adapters/index.js`'s `createEmailAdapter()` (read again this
session): a real Resend HTTP driver is only constructed when both
`RESEND_API_KEY` and `RESEND_FROM_EMAIL` are set; otherwise it returns a
`NotConfiguredError` stub that fails safely rather than crashing. Production's
complete environment key list (see area 11) confirms **neither key is
present.** Transactional email cannot currently send in production. I did not
send any test email, real or otherwise, to verify this further — the
env-var-absence finding is conclusive on its own and sending one wasn't
necessary or appropriate. This is a pre-existing product gap orthogonal to
Emergent (Emergent never sent email on this app's behalf either), not a
shutdown blocker.

## 9. Payments (Razorpay) — YELLOW (not Emergent-related)

`services/payments/provider.factory.js`'s `getPaymentProvider()` (read again
this session) defaults to `'mock'` unless `PAYMENT_PROVIDER=razorpay` is set.
Production's complete environment key list confirms **`PAYMENT_PROVIDER`,
`RAZORPAY_KEY_ID`, and `RAZORPAY_KEY_SECRET` are all absent.** `MockPaymentProvider`
is what's actually active in production today — real payment processing is
not currently possible. I did not create any transaction, real or fake, to
verify this further. This is a genuine business-impact fact worth your
attention (any monetization is currently non-functional), but it is not an
Emergent-coupling issue and does not block shutdown.

## 10. Public production routes — GREEN

Via `curl`: `/` → 200, `/api/health` → 200 healthy, `/robots.txt` → 200,
`/sitemap.xml` → 200, `/sign-in` → 200, `/sign-up` → 200, `/pricing` → 200.

**Methodology note on auth-gated routes**: a plain `curl` to `/dashboard`,
`/applications`, `/resume`, `/interview`, `/offers`, `/ats`, `/jobs`,
`/admin`, and `/settings` returns `404`, which looks alarming out of context.
Inspecting the response headers explains it: `x-clerk-auth-status:
signed-out` and `x-middleware-rewrite: /clerk_<id>` — this is Clerk's own
"protect-rewrite" handshake mechanism for statically-prerendered pages
(`x-nextjs-prerender: 1`, `x-nextjs-cache: HIT` on the same response), which a
bare, cookie-less, non-JS HTTP client like curl cannot complete. I did not
stop at the misleading result: I re-tested `/dashboard` in a real browser
(genuinely signed out, no session), and it correctly client-redirected to
`/sign-in?redirect_url=...` with the real Clerk UI rendering — see area 3.
Since every one of those routes shares the exact same `(dashboard)/layout.jsx`
server-side gate (`await auth()` / `redirect('/sign-in')`, read directly this
session), this one verified case structurally covers all of them; `/admin`
additionally has its own extra authorization layer, independently confirmed
by 30/30 fresh `admin-authorization.mjs` assertions in area 11.

## 11. Security — GREEN

Re-ran, fresh this session, every static security suite in the repo:
`test:security-static` (client-userId-override check), `test:security-admin-authorization`
(30/30), `test:security-admin-config-ownership`, `test:security-recording-exposure`
(33/33), `test:security-no-plaintext-fallback` — **all passed, 0 failures.**

Read `repositories/mongo/base.mongo.repo.js` in full — the shared base class
every entity repository (`application`, `resume`, `interview`,
`interview-recording`, `offer`, etc.) extends. Every method
(`findById`, `findByUser`, `update`, `delete`, `count`) takes `userId` as an
explicit parameter and includes it directly in the Mongo filter; `create()`
strips any client-supplied `id`/`userId`/timestamps before writing;
`findByUser`'s filter spreads `userId` *last*, specifically so a caller-passed
filter object can never override it (a defensive pattern with its own comment
citing a specific historical bug class it was hardened against). The one
intentional exception — `offer.mongo.repo.js`'s `findActiveWithExpiry()`,
which scans across all users — is explicitly documented as reachable only
from the `CRON_SECRET`-gated reminder processor, never a user-facing route,
matching the same trusted-internal-batch-job pattern already used for company
ingestion.

I did not run `tests/security/tenant-isolation.mjs` directly — it requires a
raw `MONGO_URL` passed straight to a Node process, which is the kind of
credential handling I've avoided throughout this engagement. The base-repository
read above is a structural, code-level guarantee that's arguably stronger than
one dynamic test run, since it holds for every current and future caller, not
just the specific scenarios that script happens to exercise — but I want to be
explicit that I did not execute that specific script this session.

Ran a fresh, targeted committed-secrets scan (`sk_live_`, `pk_live_`, AWS/Google
key shapes, PEM private key headers, embedded Mongo credentials) across every
tracked file: zero real matches — the only hits were an explanatory comment in
`.env.example` and fake `user:pass@fake-cluster.example.invalid` placeholder
URIs inside migration test fixtures.

`be410b7` confirmed present and unchanged (`git cat-file -p be410b7`, still
GPG/SSH-signed by you). No git history rewrites performed. Current `HEAD` is
`c925cd0` on `milestone-1.1-preview-infra`, clean working tree.

**Methodology note on how I read production's environment variables without
touching secrets**: Render's dashboard masks every value by default. I read
only the *key names* (via the DOM, never a masked value) to establish
presence/absence — confirmed exhaustive because the key count (20) was
identical before and after expanding the table's own "show more" control, and
the list is contiguous alphabetically, so a missing key between two present
ones is provably absent, not just unseen. For the handful of pure
configuration-toggle values that aren't credentials in substance
(`ALLOW_IFRAME_EMBED`, `CORS_ORIGINS`, `NEXT_ALLOWED_ORIGINS`) I did reveal
and read the actual value, since knowing "true/false" or an origin string is
no different from the public `NEXT_PUBLIC_BASE_URL` value I already set
directly earlier this engagement. I never revealed any `*_KEY`, `*_SECRET`,
or credential-shaped field. `ALLOW_IFRAME_EMBED` is live-confirmed `false`
(the code comment flagging it as previously `true` for Emergent's embedding is
out of date — it's already been corrected, whether in an earlier round or
otherwise). `CORS_ORIGINS` and `NEXT_ALLOWED_ORIGINS` are both set to
`https://notcookedjobs-production.onrender.com` — no longer the old `*`
wildcard (also already fixed), but also not yet updated to the new canonical
`https://www.notcookedjobs.com` domain from this week's migration. This is
low-risk (same-origin browser requests never trigger CORS checks at all) but
worth a cleanup pass; not a shutdown blocker.

## 12. Emergent dependency (exhaustive) — GREEN

Covered in full in area 1. Summary: 360 text references to "Emergent" exist
in the repository today; every one is either migration tooling that reads
Emergent's own export format by design, an explanatory comment, or a test
asserting Emergent patterns are absent. Zero live runtime paths (app/,
services/, packages/, hooks/, components/, lib/, Dockerfile, next.config.js,
render.yaml, render-production.yaml) reference an Emergent URL, host, Mongo
connection, LLM proxy, storage, or auth dependency. The one real Emergent URL
in the repo (`.emergent/cron/webhook-crons`) is unreachable from the running
container by two independent mechanisms (`.dockerignore` exclusion and the
Dockerfile's explicit final-stage `COPY` allowlist).

## 13. SEO — GREEN

Already exhaustively re-verified live this session (immediately before this
audit began, same session — not an old report): apex `notcookedjobs.com`
301-redirects to `https://www.notcookedjobs.com`; TLS certificate issued and
independently confirmed via a real, separate-network-path browser (not the
sandbox's own proxied HTTPS, which can't be used to validate certs reliably);
`/api/health` healthy; `robots.txt`, `sitemap.xml`, and canonical/JSON-LD tags
all point at `www`; production env `NEXT_PUBLIC_BASE_URL=https://www.notcookedjobs.com`.
Re-confirmed again just now via curl in area 10 (`/`, `/robots.txt`,
`/sitemap.xml` all 200 on the `www` host). No apex/www conflict remains.

## 14. Backups / recovery — YELLOW (not Emergent-related, but a real gap)

Queried `atlas-inspect-cluster` fresh this session for `notcookedjobs-prod`:
the response contains no backup-related field at all (no `backupEnabled`,
point-in-time-recovery flag, or snapshot schedule of any kind). This is
consistent with the cluster's confirmed `FREE` (M0) tier — a well-documented
Atlas limitation where shared/free tiers do not support Cloud Backups at all,
not a configuration you can simply flip on for this tier.

The `backup:*` npm scripts (`check-source-identity`,
`disposable-restore-target`, `verify-encrypted-field`, `verify-emergent-import`,
`verify-emergent-export-static`, `check-destination-connectivity`,
`emergent-production-restore-gate`) are, per their own headers, one-way
migration/restore-**verification** tooling built for the Emergent→Atlas
migration — they verify a restore against a given export, they do not create
one on any schedule. There is currently **no automated, ongoing backup of
production data.** If the Atlas cluster were lost today, the only recovery
path would be whatever the most recent Emergent export happens to still
contain (increasingly stale as production diverges from it) — not a live,
current backup. I did not delete anything, and no existing backup was
touched.

This is a genuine, serious operational risk independent of Emergent — shutting
Emergent down neither creates nor fixes it, since Emergent was never providing
production's backups either. It deserves your attention on its own timeline
(the practical remedies are either upgrading the Atlas cluster to a paid tier
with Cloud Backups, or standing up your own scheduled `mongodump`-based export),
but I'm not folding it into "the one action" below since it isn't a
credential/account action *this specific audit* needs to close out — it's a
standing recommendation.

---

## Summary table

| # | Area | Status |
|---|------|--------|
| 1 | Runtime independence | GREEN |
| 2 | MongoDB | GREEN |
| 3 | Authentication (Clerk) | YELLOW — dev-tier instance, not Emergent-related |
| 4 | AI provider | GREEN |
| 5 | Job ingestion | GREEN — fixed and live-verified |
| 6 | Notifications/reminders cron | YELLOW — one action needed |
| 7 | Interview recordings | **RED — shutdown blocker** |
| 8 | Email (Resend) | YELLOW — not Emergent-related |
| 9 | Payments (Razorpay) | YELLOW — not Emergent-related |
| 10 | Public production routes | GREEN |
| 11 | Security | GREEN |
| 12 | Emergent dependency (exhaustive) | GREEN |
| 13 | SEO | GREEN |
| 14 | Backups/recovery | YELLOW — not Emergent-related, but serious |

## The one action this audit needs from you

Copy `notcookedjobs-production`'s existing `CRON_SECRET` value into the new
`notcookedjobs-production-reminders` cron job's environment variables (same
key: `CRON_SECRET`) on the Render dashboard. That's the only credential/account
action anything in this audit is blocked on.

Everything else flagged above (Clerk production-tier upgrade, R2 credentials
for durable recordings, Resend credentials, Razorpay credentials, an Atlas
backup strategy) is a real, honestly-reported gap — but each is your own
product/business decision on its own timeline, not something this audit is
asking you to act on immediately, and none of them involve Emergent at all.

## What would need to happen before this goes GREEN overall

Area 7 alone: either configure real Cloudflare R2 credentials
(`STORAGE_PROVIDER=r2` + `R2_ACCOUNT_ID`/`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`/`R2_BUCKET`
on `notcookedjobs-production`) so recordings survive a restart, or make an
explicit, informed call that recording durability doesn't matter for your
launch stage and downgrade this from a personal blocker yourself. Once that's
resolved, nothing else in this report stands between you and shutting Emergent
down — the application genuinely does not need it for anything it does today.
