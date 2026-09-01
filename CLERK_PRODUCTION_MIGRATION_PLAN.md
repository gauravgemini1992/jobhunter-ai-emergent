# Clerk Production Migration Plan (Round 16, Phase 4; restructured Round 17, Priority 6)

Status: **plan only. Production's current Clerk instance
(`living-wahoo-6.clerk.accounts.dev`) has not been touched, modified, or
disabled. No user has been migrated. No authentication behavior has
changed.**

## Round 17, Priority 6 — required summary, in the exact requested structure

*(This section is a compact index into the full detail below, which is
unchanged from Round 16 and remains the authoritative version of every
claim summarized here.)*

**CURRENT**: Production runs a Clerk **development-mode** instance,
`living-wahoo-6.clerk.accounts.dev`, identified via the publicly-embedded
(non-secret) `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. Fully functional — not
broken, not insecure — but operating under Clerk's dev-tier limits/branding
(shared rate-limit pool, dev UI watermarks, no custom email/SMS branding).
Preview uses a separate, distinct dev instance
(`complete-grackle-1515.clerk.accounts.dev`) — confirmed no shared user
accounts between the two environments.

**FUTURE**: Two paths, see "Two paths, laid out honestly" below for full
detail. **Path A (recommended)**: the independent Render production
service uses the identical existing key pair — zero Clerk-side change, zero
user migration. **Path B (optional upgrade, not required for the Emergent
exit)**: a genuine `pk_live_...` production Clerk application with a custom
domain — real user-migration cost, detailed below.

**MIGRATION STEPS**: For Path A: none beyond retrieving the existing
`CLERK_SECRET_KEY` value from wherever it is stored today and setting it in
the new Render service's environment — no Clerk dashboard action at all.
For Path B: the 9 numbered steps under "Path B" below (new
application/domain → custom domain + DNS → allowed origins → redirect URLs
→ sign-in/sign-up URL → session config → webhooks → production keys → user
migration) — none performed this round; documented only.

**USER MIGRATION RISK**: **Zero under Path A** (same Clerk application,
different host — this is the primary reason Path A is the default
recommendation). **Real and non-trivial under Path B**: Clerk does not
share a user database between two separate applications automatically.
Every existing `living-wahoo-6.clerk.accounts.dev` user would need either
Clerk's documented Backend-API user-import mechanism (supports pre-hashed
passwords and OAuth-linked identities for supported algorithms — not yet
tested against this production instance, not claimed to work without
verification) or a forced re-signup — a genuine customer-facing cost. This
is exactly why Path A avoids bundling an optional Clerk-tier upgrade into
the Emergent-exit risk window.

**REDIRECT URL REQUIREMENTS**: Unchanged either way —
`NEXT_PUBLIC_CLERK_SIGN_IN_URL`/`SIGN_UP_URL`/`AFTER_SIGN_IN_URL`/
`AFTER_SIGN_UP_URL` are already app-internal relative routes (`/sign-in`,
`/sign-up`, `/dashboard`) in this codebase's own configuration, not
Clerk-hosted pages — Path B only adds allowed-origins entries for
`https://notcookedjobs.com` / `https://www.notcookedjobs.com` (and the
temporary Render validation hostname during testing), it does not change
any redirect URL value itself.

**WEBHOOK REQUIREMENTS**: **None exist today, for either path.** Re-checked
this round (Round 17, Priority 4 — see `ROUND17_DEPENDENCY_SCAN.md`'s
`webhook` section): the only implemented webhook route anywhere in
`app/api/[[...path]]/route.js` is `/webhooks/razorpay`; there is no
`/api/webhooks/clerk` route and no svix/Clerk-signature-verification code.
The `admin/users/page.jsx` UI string mentioning "Clerk webhook" is
UI copy, not a real endpoint (flagged as a stale-copy item, not a
dependency). If Path B is ever pursued and the user wants a Clerk-driven
user-sync webhook instead of the current on-demand/lazy user-record
creation, that would be new code, not a migration of existing code — out
of scope for this document.

## What Round 15 found, restated precisely

Production's publicly-embedded Clerk publishable key
(`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, not a secret — reading it is not a
credentials violation) decodes to the Clerk instance domain
`living-wahoo-6.clerk.accounts.dev`. Clerk's own naming convention uses
`*.clerk.accounts.dev` domains specifically for **development-mode**
instances (the same class of instance this engagement's own preview uses,
per `PREVIEW_ENVIRONMENT.md`'s explicit "Clerk keyless/dev instance"
framing). A `pk_live_...` key on a custom domain (e.g.
`clerk.notcookedjobs.com`) is what a production-grade Clerk application
normally uses instead.

## What this means, and what it doesn't

This does **not** necessarily mean authentication is broken or insecure
today — Clerk's development instances are fully functional, and
`x-clerk-auth-status: signed-out` / successful sign-in page rendering
confirm the mechanism works. What it does mean: production is currently
operating under Clerk's development-tier limits and branding (e.g. Clerk's
own dev-instance UI watermarks/limits, a shared rate-limit pool typical of
dev instances, and no custom email/SMS branding), and — most relevantly
for this engagement — **whichever Clerk instance production ultimately
uses is the one real user accounts already live in**. This is not a
technical detail this agent can decide; it changes what "migrate
production's Clerk configuration" actually means.

## Two paths, laid out honestly

### Path A — Keep `living-wahoo-6.clerk.accounts.dev`, just point the new host at it

The independent Render production service uses the exact same
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` pair production
uses today. **Zero user migration needed** — every existing account keeps
working immediately, because it's the same Clerk application, just served
from a different host. This is the simplest, lowest-risk path, and is
this agent's default recommendation *unless* the user specifically wants
the production-grade Clerk features a dev instance doesn't offer.

**What this requires**: retrieving the existing `CLERK_SECRET_KEY` value
from wherever it's stored today (the same secrets-retrieval blocker as
everything else in this engagement) — no new Clerk-side configuration at
all.

### Path B — Stand up a genuine production Clerk application

A deliberate upgrade, not required for the Emergent exit itself. If the
user wants it:

1. **Application/domain**: create a new Clerk application (or promote the
   existing one to production mode, if Clerk's dashboard supports an
   in-place promotion for this account — Clerk's own UI/docs would
   confirm which is available; this agent has not logged into Clerk and
   cannot confirm from outside).
2. **Custom domain**: Clerk production instances typically want a
   dedicated subdomain (e.g. `clerk.notcookedjobs.com`) with DNS CNAME
   records Clerk provides — an additional DNS change beyond the one
   `PRODUCTION_CUTOVER_PLAN.md` already plans for the app itself.
3. **Allowed origins**: add `https://notcookedjobs.com` and
   `https://www.notcookedjobs.com` (and the temporary Render validation
   hostname, during testing) to Clerk's allowed-origins list.
4. **Redirect URLs**: `NEXT_PUBLIC_CLERK_SIGN_IN_URL`/`SIGN_UP_URL`/
   `AFTER_SIGN_IN_URL`/`AFTER_SIGN_UP_URL` stay the same relative paths
   this app already uses (`/sign-in`, `/sign-up`, `/dashboard`) — Clerk
   redirects within the app's own domain, no change needed there.
5. **Sign-in / sign-up URL**: same as above — these are app routes, not
   Clerk-hosted pages, in this codebase's configuration.
6. **Session configuration**: whatever session lifetime/settings the
   current dev instance uses would need to be manually replicated in the
   new production instance's dashboard — Clerk does not appear to offer
   an automatic settings-copy between instances (unconfirmed without
   dashboard access; flagged as something to verify when the user is in
   Clerk's own UI).
7. **Webhooks**: checked this round by grep — the only webhook route
   actually implemented in `app/api/[[...path]]/route.js` is
   `/webhooks/razorpay`; there is no `/api/webhooks/clerk` route and no
   `svix`/Clerk-webhook-signature-verification code anywhere in the
   codebase. One caveat worth surfacing honestly rather than glossing
   over: `app/(dashboard)/admin/users/page.jsx` contains an admin-UI hint
   string reading "Users are created on first sign-in via Clerk webhook
   or on-demand" — since no Clerk webhook route actually exists in code,
   this reads as either stale/aspirational copy or shorthand for the
   "on-demand" half being what's actually implemented (a user record
   created lazily on first authenticated request). Not re-derived further
   this round since it doesn't change this plan's conclusion either way:
   there is no live Clerk webhook configuration to carry over to a new
   instance.
8. **Production publishable/secret key**: issued by Clerk once the new
   production application/instance exists — `pk_live_...`/`sk_live_...`.
9. **User migration implications — the hard part of Path B**: Clerk does
   not let two separate applications share the same user database
   automatically. Every real user who has an account on
   `living-wahoo-6.clerk.accounts.dev` today would need either (a) Clerk's
   own user-import mechanism (Clerk supports importing users via its
   Backend API, including pre-hashed passwords for supported hash
   algorithms and OAuth-linked identities without requiring a password
   reset, per Clerk's own documented capability — this agent has not
   tested this against production's real Clerk instance and is not
   claiming it will work without verification), or (b) requiring every
   existing user to sign up again on the new instance — a real,
   customer-facing cost. This is the single reason Path A is the
   recommended default: it avoids this problem entirely by not requiring
   a user migration at all.

## Recommendation

**Path A**, unless the user has a specific product reason to want Clerk's
production tier (custom branding, higher rate limits, removal of Clerk's
own dev-instance UI elements). Path A can always be upgraded to Path B
later, using Clerk's own user-import tooling, once the independent
production Render architecture itself is stable — decoupling the Emergent
exit from a separate, optional Clerk-tier upgrade, rather than bundling
two migrations into one risk window.

## What was explicitly NOT done this round, per the standing instruction

No change to production's current Clerk instance. No user migrated. No
authentication behavior changed for any real user. This document is a
plan for a future, explicitly-approved step, not an action taken.
