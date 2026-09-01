# Render Blueprint Environment Setup Checklist — `notcookedjobs-prod-validation`

Prepared before the Blueprint is applied. Status right now: Blueprint has
loaded `render-production.yaml` from `milestone-1.1-preview-infra` in the
Render dashboard; **no service has been created**. This document reviews
every env var Render will prompt for, plus the items 7–9 safety checks the
round requested. No secret value appears anywhere below.

## Per-variable checklist

Columns: **Kind** (per the 6 categories requested) / **Authoritative
source** (never a value) / **Preview value safe to reuse?** / **Emergent
dependency?** / **Safe to generate fresh?**

### Database

**`MONGO_URL`**
- Kind: **must come from current production/Emergent** — no other source
  is correct here.
- Source: this is not a "retrieve a value" step, it's Priority 5's actual
  migration event. Two sub-cases: (a) if the plan is to point validation at
  a **brand-new** Atlas cluster/database that will receive migrated data
  later, you (or I, once you've created the cluster in Atlas and handed me
  nothing but confirmation it exists) generate this from Atlas's own
  "Connect" dialog for that new cluster — that's a **newly generated**
  value, not a production retrieval. (b) if the plan is to point
  validation directly at production's *existing* database (not
  recommended until migration is verified), the connection string must
  come from wherever production's current secrets live today (Emergent's
  dashboard or whoever configured it) — a genuine credential retrieval,
  which per standing rules must happen through you pasting it directly
  into Render's dashboard field, never through this chat.
- Preview value safe to reuse? **No — never.** Preview's Atlas cluster is
  a separate M0 database; pointing validation at it would let a
  validation-test write bleed into preview's data.
- Emergent dependency: only if you choose sub-case (b) above (production's
  original DB may be wherever Emergent provisioned it).
- Safe to generate fresh: **yes**, if you create a new Atlas cluster —
  this is actually the recommended default for a real "validation before
  migration" posture (see D below).

**`DB_NAME`**
- Kind: required non-secret configuration (not itself a credential, but
  `sync: false` in the Blueprint so Render still prompts for it once).
- Source: whatever you name the new database when you create it in Atlas.
- Preview value safe to reuse? **No** — `render-production.yaml`'s own
  comment explicitly warns against defaulting to `jobhunter_ai_preview` or
  any existing name.
- Emergent dependency: none.
- Safe to generate fresh: **yes** — pick any clear name, e.g.
  `jobhunter_ai_production` or `jobhunter_ai_prod_validation`.

### App URL / CORS

**`NEXT_PUBLIC_BASE_URL`**
- Kind: required non-secret configuration.
- Source: **generated locally / copied from the service itself** — Render
  assigns `notcookedjobs-prod-validation.onrender.com` on first deploy.
  Standard sequence: deploy once with a placeholder, then update this var
  to the real assigned hostname and redeploy (same pattern already used
  for the preview service).
- Preview value safe to reuse? No — preview's URL points at a different
  service.
- Emergent dependency: none.
- Safe to generate fresh: yes, trivially — it's just this service's own
  hostname.

**`CORS_ORIGINS`**
- Kind: required non-secret configuration.
- Source: set explicitly to this service's own validation hostname (e.g.
  `https://notcookedjobs-prod-validation.onrender.com`) during validation.
  `PRODUCTION_ENV_CONTRACT.md` flags that production's live `CORS_ORIGINS`
  is currently `*` — **do not carry that forward.**
- Preview value safe to reuse? No (different hostname), and preview's own
  value is `sync:false`/blank by default anyway.
- Emergent dependency: none directly, but production's current `*` setting
  is a pre-existing security looseness independent of Emergent — worth
  fixing here rather than perpetuating.
- Safe to generate fresh: yes.

**`ALLOW_IFRAME_EMBED`**
- Kind: required non-secret configuration — already hardcoded `"false"` in
  the Blueprint, not prompted.
- Source: n/a, already set correctly in the file.
- Preview value safe to reuse? Preview also uses `"false"` — matches.
- Emergent dependency: **yes, directly** — this flag's own code comment
  identifies it as existing specifically for Emergent's iframe-embedding
  mechanism; production currently runs it `true`. Confirmed already
  correct in `render-production.yaml` (hardcoded `false`) — nothing for
  you to do here, just confirming it stayed correct.
- Safe to generate fresh: n/a, already fixed.

### AI Providers

**`OPENAI_API_KEY`**
- Kind: required secret.
- Source: your own OpenAI account/dashboard (either reuse the same
  organization's key production/preview already use, or mint a new key
  scoped to this validation service — your call, both are legitimate).
- Preview value safe to reuse? **Safe, but a judgment call** — reusing
  preview's key works technically (same provider, no cross-tenant risk
  the way a shared database would have) but mixes validation traffic into
  preview's usage/billing. A separate key is cleaner but not required for
  safety.
- Emergent dependency: none — confirmed zero Emergent LLM proxy code path
  exists (Round 17 scan).
- Safe to generate fresh: yes, if you want a dedicated key.

**`GEMINI_API_KEY`**
- Same analysis as `OPENAI_API_KEY`. Optional if OpenAI alone covers your
  needs (`DEFAULT_AI_PROVIDER=openai` already set).

**`DEFAULT_AI_PROVIDER`, `OPENAI_MODEL`, `GEMINI_MODEL`**
- Kind: optional (all have code defaults) — already hardcoded in the
  Blueprint (`openai`, `gpt-4o-mini`, `gemini-2.0-flash`). Nothing for you
  to fill in.

### Clerk Authentication

**`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY`**
- Kind: **required secret**, and this is the one pair that is a genuine
  **decision**, not a lookup — flagged identically in both
  `render-production.yaml` and `CLERK_PRODUCTION_MIGRATION_PLAN.md`.
- Two paths:
  - **Path A (recommended)**: use the exact same pair production uses
    today (`living-wahoo-6.clerk.accounts.dev`). Source: wherever
    production's current `CLERK_SECRET_KEY` value lives today (Emergent's
    dashboard or whoever configured it) — a real secret retrieval, paste
    directly into Render, never into this chat. Zero user migration risk.
  - **Path B**: stand up a new production-grade Clerk application first
    (`pk_live_...`), then use its keys here. This means real users cannot
    sign in with existing accounts until a separate user-migration step
    happens — see E below.
- Preview value safe to reuse? **No, never** — preview's key
  (`complete-grackle-1515.clerk.accounts.dev`) is an entirely separate
  Clerk application with its own separate user base. Using it here would
  mean validation "authenticates" against test accounts that have nothing
  to do with any real user, which defeats the point of a production
  validation exercise.
- Emergent dependency: none directly — Clerk is a third-party service, not
  Emergent's. The *reason* this is unresolved is that production's Clerk
  instance is itself still a dev-mode instance, a pre-existing condition
  independent of Emergent.
- Safe to generate fresh: only under Path B, and only as a deliberate
  decision (see E).

**`NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `SIGN_UP_URL` / `AFTER_SIGN_IN_URL` /
`AFTER_SIGN_UP_URL`**
- Kind: optional (code defaults match) — already hardcoded correctly in
  the Blueprint (`/sign-in`, `/sign-up`, `/dashboard`, `/dashboard`).
  Nothing for you to fill in.

### Resume encryption

**`RESUME_ENCRYPTION_KEY`**
- Kind: **must come from current production** if you intend to ever
  migrate real, already-encrypted resumes into this environment. This is
  the single highest-consequence field in the entire contract.
- Source: production's actual existing key value, retrieved the same way
  as `MONGO_URL`/`CLERK_SECRET_KEY` — paste directly into Render, never
  into chat.
- Preview value safe to reuse? **Absolutely not.** Preview has its own,
  different key. Using preview's key (or generating a brand-new one) here
  while later migrating production's real encrypted resumes would make
  every one of those resumes **permanently, irreversibly unreadable** —
  there is no recovery path for a wrong encryption key on already-encrypted
  data.
- Emergent dependency: none directly.
- Safe to generate fresh: **only if you are certain no real, already-
  encrypted resume data will ever be migrated into this specific
  environment.** If there is any chance of migrating real resumes later,
  generating a fresh key now and migrating data later would be the
  mistake — get production's real value now, before any resumes are ever
  written to this environment, or leave this field unset until you're
  ready to decide.

### Admin

**`ADMIN_USER_IDS` / `ADMIN_EMAILS`**
- Kind: required secret (identifies real people, not a credential in the
  traditional sense, but still sensitive).
- Source: your own decision of who should have admin access to this
  validation environment — does not have to match production's roster
  exactly. Could be just your own Clerk user ID/email as a starting point.
- Preview value safe to reuse? Preview's own test-admin values are safe to
  reuse only in the sense that they're not sensitive production data, but
  they're probably not who you actually want as this environment's admin.
  Recommend setting your own real identifiers here.
- Emergent dependency: none.
- Safe to generate fresh: yes — this is entirely your choice, not a
  retrieval.

### Cron

**`CRON_SECRET`**
- Kind: **must be newly generated** — `render-production.yaml`'s own
  comment is explicit: never reuse preview's or production's existing
  cron secret.
- Source: generate a fresh random string (e.g. `openssl rand -hex 32`) —
  I can generate this value for you and you paste it into Render, or you
  can generate it yourself; either way it never needs to touch chat as
  a "secret to protect" the way a database or API credential does, since
  it's a brand-new value with no prior meaning, but I still won't paste it
  into chat as a matter of consistent practice.
- Preview value safe to reuse? **No** — explicitly forbidden by the
  Blueprint's own comment.
- Emergent dependency: none.
- Safe to generate fresh: **yes — this is the intended path.**

### Runtime

**`NODE_ENV`**
- Kind: optional — already hardcoded `production` in the Blueprint.
  Nothing for you to fill in.

## Items 7–9: interference and scope checks

**7. Will this Blueprint overwrite, migrate, modify, or interfere with
anything existing?**
No, on all four counts, verified directly against the file:
- `www.notcookedjobs.com` / Emergent: the service name is
  `notcookedjobs-prod-validation`, it deploys to its own Render-issued
  hostname, there is no `domains:` block anywhere in the file (re-verified
  this session — zero matches), and nothing in this Blueprint contacts
  Emergent or DNS in any way.
- Existing preview service: a completely separate `services:` entry with
  its own `name: notcookedjobs-preview` in a separate file (`render.yaml`)
  — applying `render-production.yaml` creates a **new, third** service; it
  cannot modify or replace a service defined in a different blueprint file.
- Existing preview MongoDB database: `render-production.yaml` never
  hardcodes any Mongo connection string — `MONGO_URL`/`DB_NAME` are both
  `sync: false`, meaning Render will prompt you for a value; nothing
  auto-connects to preview's Atlas cluster unless you deliberately paste
  preview's own connection string in (which the guidance above tells you
  not to do).

**8. Accidental references check (fresh grep, this session, zero live
matches beyond documentation prose):**
- `emergent` / `Emergent`: 10 hits, all inside `#`-prefixed comments
  explaining the independence design — zero in any live `value:`/`key:`
  field.
- `preview`: 8 hits, same — all comments referencing the *separate*
  preview service by name for clarity, zero live config value points at
  it.
- `localhost`: **zero hits.**
- Development Clerk (`complete-grackle-1515` / `*.clerk.accounts.dev`
  hardcoded as a literal value): **zero hits** — both Clerk Blueprint keys
  are `sync: false` (blank placeholders), not hardcoded values; the two
  mentions of `living-wahoo-6.clerk.accounts.dev` and
  `complete-grackle-1515.clerk.accounts.dev` that do appear are both inside
  the explanatory comment for the Clerk section, warning you not to use
  preview's instance — not live configuration.
- Preview MongoDB (a literal preview connection string or `DB_NAME:
  jobhunter_ai_preview` as a live value): **zero hits** — the one mention
  of `jobhunter_ai_preview` is inside the `DB_NAME` field's comment,
  explicitly telling you *not* to default to it.
- Preview URLs (`notcookedjobs-preview.onrender.com` as a live value):
  **zero hits** — only appears in comments.

**9. Is this Blueprint an isolated validation/production candidate, not
the DNS cutover?**
Confirmed yes: no `domains:` block, `NEXT_PUBLIC_BASE_URL`/`CORS_ORIGINS`
are both left for you to set to the temporary Render hostname (not
`notcookedjobs.com`), and the file's own header comment states this
explicitly three separate times. Nothing in this repository can perform a
DNS change — re-confirmed by the Round 17 readiness gate's DNS-safety
check, which passed again just now.

## A. SAFE TO PROCEED / NOT SAFE TO PROCEED

**SAFE TO PROCEED** with creating the Render service, **conditioned on**
filling in the fields in B with values you control the source of — nothing
in `render-production.yaml` itself is unsafe, and applying this Blueprint
cannot touch production, Emergent, DNS, the preview service, or preview's
database. The one field that deserves a pause before you type anything is
`RESUME_ENCRYPTION_KEY` (see D) — everything else can be filled in and
deployed today without risk of an irreversible mistake.

## B. Exact fields you need to fill in manually (in Render's dashboard, never in chat)

1. `MONGO_URL` — new Atlas cluster's connection string (see D if you'd
   rather defer this)
2. `DB_NAME` — a new name you choose
3. `OPENAI_API_KEY` (and `GEMINI_API_KEY` if you want it available)
4. `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` — Path A
   (production's existing pair) or Path B (a new Clerk app) — your
   decision (see E)
5. `RESUME_ENCRYPTION_KEY` — production's real value if resumes will ever
   be migrated here; otherwise can be deferred (see D)
6. `ADMIN_USER_IDS` / `ADMIN_EMAILS` — your own identifiers
7. `NEXT_PUBLIC_BASE_URL` / `CORS_ORIGINS` — fill with a placeholder,
   correct to the real Render-issued hostname immediately after first
   deploy

## C. Fields already correctly configured in the repository (nothing for you to do)

`ALLOW_IFRAME_EMBED=false`, `DEFAULT_AI_PROVIDER=openai`,
`OPENAI_MODEL=gpt-4o-mini`, `GEMINI_MODEL=gemini-2.0-flash`, all four
Clerk redirect-path variables, `NODE_ENV=production`, plus the service's
`plan`, `region`, `branch`, `dockerfilePath`, `healthCheckPath`, and
`autoDeployTrigger` settings.

**`CRON_SECRET`** — I can generate a fresh random value for you right now
if you'd like (a plain `openssl rand -hex 32`-style string with no prior
meaning); say the word and I'll produce one for you to paste into Render.

## D. Must wait until production data migration

`MONGO_URL`/`DB_NAME` pointing at a database containing real migrated
data, and `RESUME_ENCRYPTION_KEY` if it needs to match already-encrypted
production resumes — both are fine to leave as fresh/placeholder values
for now if your intent is to validate the *application* first and migrate
*data* later (the sequence `PRODUCTION_CUTOVER_PLAN.md` already
recommends). If you want, this service can go live today against an
empty, freshly created Atlas database purely to prove the app boots,
authenticates, and responds correctly — then be repointed at migrated data
once `scripts/migration/verify-migration.mjs` confirms a clean copy.

## E. Must wait until Clerk production setup (only if you choose Path B)

If you choose to keep using production's existing dev-mode Clerk instance
(Path A), nothing here needs to wait. If you choose Path B (a new
production-grade Clerk application), then: the new Clerk app/domain
creation, allowed-origins configuration, and the real user-migration
decision (Clerk's Backend-API import vs. forced re-signup) all need to
happen before this field can be filled in for real — see
`CLERK_PRODUCTION_MIGRATION_PLAN.md`'s Path B section for the full 9-step
list.

## F. Must wait until Emergent production access is available

Only `MONGO_URL` (if pointing directly at production's *existing*
database rather than a fresh Atlas cluster) and `CLERK_SECRET_KEY`/
`RESUME_ENCRYPTION_KEY` (if reusing production's *existing* values rather
than Path B/a fresh key) depend on retrieving a value from wherever
production's current secrets live — which may or may not require Emergent
dashboard access depending on where those secrets actually sit (unknown
from outside). Everything else in this checklist can be completed today
without any Emergent access at all.
