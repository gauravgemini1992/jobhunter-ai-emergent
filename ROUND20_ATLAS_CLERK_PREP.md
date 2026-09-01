# Round 20 — Atlas + Clerk Preparation for the Independent Environment

Status: **blocked at the earliest possible step for both Atlas and Clerk —
session authentication — before any inspection or creation was
attempted.** Nothing was created. No login was attempted on the user's
behalf (prohibited under all circumstances). This document records exactly
what was found and exactly what the user needs to do to unblock the next
attempt.

## Part 1 — MongoDB Atlas: BLOCKED at login

Live-checked this round via the browser pane: navigating to
`https://cloud.mongodb.com` redirected to `https://account.mongodb.com`,
which displayed **"Log in to your account"** with the explicit banner
**"You have successfully logged out."** This is a change from Round 17,
where this same browser session was authenticated and could read the
account's project/cluster structure (org "gaurav's Org - 2026-08-30",
project "Project 0", cluster "NotCookedJobs"). Something logged this
session out of Atlas between Round 17 and now — not something this agent
did, and not something it can undo, since logging in requires either a
password or an OAuth consent click that would itself be authenticating on
the user's behalf.

**Nothing was inspected, nothing was created.** The planned sequence
(check whether a second free-tier cluster is feasible in the same project
vs. needs a new project; create the validation database; create a scoped
database user; configure network access) could not begin, because it all
depends on being logged in first.

**Exact action required from you**: open the browser pane (or your own
browser) and log back into `cloud.mongodb.com` with your usual method. No
need to navigate anywhere further — once logged in, tell me to continue
and I'll pick this up from the same point.

## Part 2 — Clerk: BLOCKED at login

Live-checked this round for the first time in this engagement (prior
rounds only ever checked Atlas and Render dashboards, never Clerk's own
dashboard): navigating to `https://dashboard.clerk.com` showed
**"Sign in to Clerk"** — GitHub/Google/email+password/passkey options, no
active session. Unlike Atlas, there's no prior round to compare against
for a "was this ever logged in" baseline — this is simply not
authenticated right now.

**Nothing was inspected, nothing was created.** The planned sequence
(confirm whether creating a new application requires a billing/identity
gate; create the new Path B production application; configure allowed
origins/redirect paths; stop before any secret-key reveal) could not
begin.

**Exact action required from you**: log into `dashboard.clerk.com` with
whichever account owns the existing `living-wahoo-6.clerk.accounts.dev`
application (so the new Path B application is created in the same Clerk
account/organization, not a stray unrelated one). Then tell me to
continue.

## Part 3 — OpenAI / Gemini: MANUAL INPUT REQUIRED

Checked this sandbox's own environment for an existing `OPENAI_API_KEY` /
`GEMINI_API_KEY` that could be confirmed "already available through an
authorized secure environment" — **neither is present here.** This
sandbox has no access to whatever secrets store currently holds
production's or preview's AI provider keys (consistent with every prior
round — this agent has never had, and does not now have, access to any
existing secret value anywhere in this engagement).

This means: whichever OpenAI (and optionally Gemini) key you want this
validation service to use — reusing an existing key or minting a new one
— you'll paste it directly into Render's `OPENAI_API_KEY` /
`GEMINI_API_KEY` fields yourself, the same way as every other secret in
this checklist. Nothing was rotated, exposed, or committed.

## Part 4 — Generated secrets: unchanged from Round 19, still valid

The `CRON_SECRET` and validation-only `RESUME_ENCRYPTION_KEY` generated
and delivered to you as a file in Round 19 remain valid — nothing in this
round required regenerating them, and nothing invalidates them. If you
already copied them into Render's fields (or still have the file), no
further action is needed here. If you deleted the file before copying the
values, tell me and I'll generate a fresh pair the same way (new file,
never in chat) — the old, unused values are simply discarded, not a
security issue since they were never used anywhere.

## Part 5 — Render variables status (re-checked against what actually exists)

Because Parts 1 and 2 could not proceed past login, no new Atlas database
and no new Clerk application exist yet. Status is therefore mostly
unchanged from Round 19, restated precisely:

| Variable | Status |
|---|---|
| `MONGO_URL` | **WAIT** — no validation database exists yet (blocked on Atlas login) |
| `DB_NAME` | **WAIT** — same reason |
| `NEXT_PUBLIC_BASE_URL` | **WAIT** — depends on the Render service's own assigned hostname, which doesn't exist until first deploy |
| `CORS_ORIGINS` | **WAIT** — same reason as above |
| `OPENAI_API_KEY` | **MANUAL INPUT REQUIRED** — no key available from any authorized source in this session; paste your own |
| `GEMINI_API_KEY` | **NOT REQUIRED** (optional) unless you want Gemini available alongside OpenAI |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | **WAIT** — no Path B Clerk application exists yet (blocked on Clerk login) |
| `CLERK_SECRET_KEY` | **WAIT** — same reason |
| `RESUME_ENCRYPTION_KEY` | **READY** — generated in Round 19, delivered via file, not in chat |
| `ADMIN_USER_IDS` | **MANUAL INPUT REQUIRED** — your own identifiers, a decision not a retrieval |
| `ADMIN_EMAILS` | **MANUAL INPUT REQUIRED** — same |
| `CRON_SECRET` | **READY** — generated in Round 19, delivered via file, not in chat |

## Part 6 — Safety check (fully verifiable without Atlas/Clerk access, re-confirmed live this round)

This section does not depend on Atlas or Clerk login — it's entirely
about what this repository's code and configuration can and cannot do,
verified fresh against the current commit (`66ef92d`, clean working
tree):

- **Cannot modify www.notcookedjobs.com**: `render-production.yaml`
  re-confirmed to contain no `domains:` block and no non-comment
  `notcookedjobs.com` reference (checks 16/18 of `npm run
  production:readiness`, re-run this round, both passed).
- **Cannot modify Emergent**: zero runtime/build/deployment dependency on
  any Emergent-specific env var or API (check 12, re-run, passed; full
  detail in `ROUND17_DEPENDENCY_SCAN.md`).
- **Cannot modify the existing preview service**: `render-production.yaml`
  and `render.yaml` are two separate Blueprint files defining two
  separate `services:` entries with different `name:` values
  (`notcookedjobs-prod-validation` vs. `notcookedjobs-preview`) — applying
  one cannot alter a service defined only in the other file.
- **Cannot modify preview's MongoDB**: `MONGO_URL`/`DB_NAME` are both
  `sync: false` placeholders with no value committed anywhere in git —
  nothing auto-connects to preview's Atlas cluster; a connection only
  happens if a human deliberately pastes preview's own connection string
  into this service's dashboard field, which every planning document in
  this engagement explicitly instructs against.
- **Cannot modify current production Clerk**: same reasoning — the Clerk
  key fields are blank placeholders; Path B's entire premise is a
  *separate, new* application, not a modification of the existing one,
  and nothing in this repository can programmatically change an existing
  Clerk application's settings (this codebase only ever reads Clerk env
  vars at runtime, never calls Clerk's management API to alter
  application configuration).
- **Cannot change DNS**: re-confirmed by check 17 of the readiness gate —
  no script or workflow anywhere in this repository performs or is
  capable of performing a DNS change; the DNS cutover step is, by design,
  a manual, explicitly-approved dashboard action documented separately in
  `PRODUCTION_CUTOVER_PLAN.md`, never something this repo's automation
  can trigger.
- **Cannot migrate data automatically**: `scripts/migration/
  verify-migration.mjs` is read-only by construction (a structural
  `readOnly()` proxy blocks every mutating MongoDB call, verified in
  Round 17), and nothing in this repository or in `render-production.yaml`
  invokes it automatically — it only ever runs when a human explicitly
  executes it from a terminal with explicit flags.
- **Cannot overwrite production secrets**: this repository never reads,
  writes, or has access to any of production's actual secret values in
  the first place — every secret field in `render-production.yaml` is
  `sync: false` (Render prompts a human for it once; nothing is
  committed), so there is no stored value here that could overwrite
  anything, and this session has no credential to any of Atlas, Clerk, or
  Render that would let it act on the user's account even if it wanted to
  (both Atlas and Clerk sessions are logged out entirely, and Render was
  already unauthenticated in every prior round).

All eight guarantees hold **independent of whether Atlas or Clerk are
logged in** — they're properties of this repository's code and
configuration, not of any live session state.

## Part 7 — Do not create Render yet

Confirmed: no Render Blueprint has been created or applied. No Atlas
resource was created. No Clerk application was created. Nothing was
clicked past a sign-in page on either platform.
