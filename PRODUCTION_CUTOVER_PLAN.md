# Production Cutover Plan (Phases 4 & 7)

Status: **plan only. Production domain not moved. DNS not changed. Emergent
not shut down.** This document reconciles two things that changed over the
course of this engagement: (1) hosting-target evaluation moved from a
proposed Hetzner VPS (`INDEPENDENT_HOSTING_PLAN.md`) to the now-live Render
preview architecture, which this document adopts as the recommended
production target; (2) the DNS/domain migration guidance in
`docs/DOMAIN_MIGRATION.md` predates knowing Cloudflare sits in front of
`notcookedjobs.com` (`PRODUCTION_LIVE_SITE_AUDIT.md`) — this document
updates that guidance accordingly.

## Reconciling the hosting decision: Render, not Hetzner

`INDEPENDENT_HOSTING_PLAN.md`'s Hetzner-primary recommendation was written
before this engagement had gotten Render's own control plane working
(the multi-round "RENDER CONTROL PLANE BLOCKED" saga, resolved in Round
13). Every fact that recommendation depended on is still true (the app
needs a long-running container, not serverless; the `canvas`/PDF-font
issues are real and already fixed in the Dockerfile Render is now
building; a 45-second AI-call ceiling rules out most serverless tiers) —
what's changed is that **Render is no longer a hypothetical option being
compared on paper; it is a proven, live, working deployment target for
this exact codebase**, running the exact same Dockerfile Hetzner would
have run, with zero re-architecture. Promoting the already-working preview
service's configuration to production carries dramatically less
implementation risk than standing up a new Hetzner VPS from scratch,
because the hard part (does this Dockerfile actually build and run
correctly, does the canvas/PDF fix actually work, does Clerk's build-time
key validation actually pass) is already answered with live evidence,
not documentation.

**Recommendation: promote the Render architecture to production** — either
by pointing a *new* Render service at the `main` branch (once approved) or
by adding a second environment to the same Render project. Hetzner remains
a documented, technically valid fallback (`INDEPENDENT_HOSTING_PLAN.md`'s
sizing/security/Caddy sections are still accurate and reusable if Render
ever needs to be abandoned for a real reason), but is no longer the primary
path — pursuing both in parallel would be exactly the "don't introduce
unnecessary infrastructure" anti-pattern the standing instructions warn
against.

## CURRENT

- Production: `notcookedjobs.com` / `www.notcookedjobs.com`, behind
  Cloudflare's anycast IPs, origin server unconfirmed (most likely still
  Emergent, per `docs/DEPLOYMENT.md`'s framing — not provable from
  outside).
- Preview: `notcookedjobs-preview.onrender.com`, confirmed live and GREEN
  (Round 13), running `milestone-1.1-preview-infra`, connected to a
  dedicated Atlas M0 cluster (`jobhunter_ai_preview`), fully isolated from
  any production data.
- `main` branch: untouched throughout this entire engagement, per the
  standing rule — no Render service currently points at it.

## MIGRATION

1. Resolve Phase 2's blocker: get production's real `MONGO_URL` (or, if
   the user decides to start fresh rather than migrate existing data, an
   explicit decision to do so — see the honesty note at the end of this
   document).
2. Run `PRODUCTION_DATA_MIGRATION_PLAN.md`'s process end to end
   (`mongodump` → `mongorestore` into a **new**, separate Atlas
   database → `npm run migration:verify` in full mode) — this happens
   entirely against the *new* database; production's original database is
   never touched.
3. Retrieve every "Carry forward" value from
   `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`'s table from wherever
   production's secrets currently live (Emergent's dashboard, most likely,
   per `docs/ENV_VARIABLES.md`) and enter them into the new Render
   production service's environment variable UI — never through this
   agent, never pasted into chat.
4. Create the new Render production service (or promote a second
   environment) pointed at `main`, using the same `render.yaml`/Dockerfile
   already proven on preview, with `NEXT_PUBLIC_BASE_URL` set to
   `https://notcookedjobs.com` in preparation for cutover (this is safe to
   set before DNS actually points there — it only affects what URLs the
   app generates in its own output, e.g. sitemap/canonical tags, not what
   traffic reaches it).

## VALIDATION

Before any DNS change, validate the new production Render service at its
own temporary Render-issued URL (e.g. `notcookedjobs-prod.onrender.com`),
using the same methodology `PRODUCTION_LIVE_SITE_AUDIT.md` and Round 13's
live attack suite already used successfully against preview:

- `GET /api/health` → 200.
- `GET /admin/beta-readiness` → 200, all PASS (the same gate
  `docs/DEPLOYMENT.md` already documents as a launch requirement).
- `GET /admin/security-audit` → 200, zero FAIL, bootstrap posture correct.
- A full authenticated walkthrough against a **real, deliberately-created
  test account on the new production database** (not the live migrated
  production data, and not a shared/reused Clerk identity) exercising
  sign-up, resume upload, ATS scoring, an application record, and an
  interview session — this is the one authenticated-surface gap
  `PRODUCTION_LIVE_SITE_AUDIT.md` explicitly flagged as never having been
  established as a "what does working look like" baseline; closing it here,
  before cutover, is safer than closing it for the first time against real
  user traffic.
- `npm run test:security-static` and `npm run test:security-tenant-isolation`
  (the latter now finally runnable, since a real, reachable `MONGO_URL`
  exists in this context) both GREEN against the new production database.
- Confirm `RESUME_ENCRYPTION_KEY` carried over correctly by decrypting one
  migrated resume end-to-end through the app's own UI, not just checking
  the env var is non-empty.

**Only after every item above passes does this move to CUTOVER.**

## CUTOVER

1. Put the *current* production database (wherever it lives today) into a
   brief read-only or maintenance-window state if the platform supports
   it, to avoid writes landing on the old database after the migration
   snapshot was taken and being lost at cutover — the exact mechanism
   depends on where production currently lives and needs the user's
   access to arrange; flagged here as a requirement, not assumed away.
2. Re-run the migration/verification (step 2 above) one final time to
   capture any writes that happened between the first dump and now, using
   the same dry-run-capable script.
3. Point the new production Render service's `MONGO_URL` at the freshly
   verified new Atlas database.
4. Proceed to DNS (below). Do not shut down or otherwise disturb the old
   host yet — see OBSERVATION and EMERGENT SHUTDOWN.

## DNS

**Reconciling `docs/DOMAIN_MIGRATION.md` with the confirmed Cloudflare
fact**: that document's original instructions ("open Emergent → Custom
Domain → get a CNAME → add it at your DNS provider") assumed the
registrar's DNS *is* the thing pointing at the origin. Since
`PRODUCTION_LIVE_SITE_AUDIT.md` confirmed Cloudflare's anycast IPs sit in
front of the real origin, the actual cutover step is almost certainly
**inside Cloudflare's own DNS/proxy configuration** (wherever the
Cloudflare zone for `notcookedjobs.com` is managed — the user's
Cloudflare account, not necessarily the original registrar), not a
generic registrar DNS panel. This agent cannot access that Cloudflare
zone and has not attempted to.

Required changes, once the new Render production service exists and is
validated:
- **A/AAAA or CNAME**: point the Cloudflare DNS record for `notcookedjobs.com`
  and `www.notcookedjobs.com` at the new Render service's provided target
  (Render issues either an IP or a CNAME target depending on plan — same
  mechanism already working for the preview's Render-issued
  `*.onrender.com` hostname, just added as a custom domain).
- **SSL**: keep Cloudflare's proxy ("orange cloud") enabled so Cloudflare
  continues terminating TLS for visitors exactly as it does today — no
  visible change to end users; Render's own automatic HTTPS becomes the
  Cloudflare→origin leg, which Cloudflare's "Full (strict)" or "Full" SSL
  mode already expects.
- **www vs. apex behavior**: preserve whatever the current redirect
  behavior is (`docs/DOMAIN_MIGRATION.md` recommended serving both) —
  confirm today's actual behavior (`www` → apex redirect, or both served
  independently) before changing anything, since this agent has not
  independently verified which is currently live.
- **Canonical URL**: `NEXT_PUBLIC_BASE_URL=https://notcookedjobs.com` on
  the new production service (already set in the MIGRATION phase above).
- **Clerk allowed origins**: add the production domain to Clerk's
  dashboard (Clerk application → Domains) — this is a one-time dashboard
  action by the user, same as `docs/DOMAIN_MIGRATION.md` already
  documents, and needs no code change.
- **CORS origins**: set `CORS_ORIGINS`/`NEXT_ALLOWED_ORIGINS` on the new
  production service to `https://notcookedjobs.com,https://www.notcookedjobs.com`
  explicitly, not the dev-mode `*` default.
- **OAuth redirect URLs**: if Clerk is configured with Google/other OAuth
  sign-in, those redirect URLs are managed entirely inside Clerk's own
  dashboard (confirmed in `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`'s OAuth
  section) — no separate action needed beyond the Clerk domain-add above.
- **Webhook URLs**: update Razorpay's dashboard webhook URL to point at
  the new production host once it's live at the real domain (the
  `/api/webhooks/razorpay` endpoint itself is unchanged — see the Emergent
  Exit Master Plan's webhook row, already GREEN).
- **robots.txt / sitemap**: both are generated dynamically from
  `NEXT_PUBLIC_BASE_URL` (confirmed in `PRODUCTION_LIVE_SITE_AUDIT.md`'s
  reading of the sitemap route) — no manual regeneration needed, they'll
  reflect the new host automatically once that env var is set, though the
  known pre-existing `lastmod` bug (flagged in that same audit, unrelated
  to hosting) is still present and out of scope for this migration.
- **API URLs**: this app is a monolith serving its own API under the same
  origin (`/api/...`) — no separate API domain to update.
- **The final architecture must not contain an Emergent production URL**:
  confirmed there is no hardcoded Emergent hostname anywhere in
  `next.config.js`/`middleware.js` (Round 9 fix, re-confirmed Round 13) —
  nothing to clean up here beyond DNS itself.

**DNS TTL note**: lower the DNS record's TTL well before the actual
cutover (e.g. to 300 seconds, a day ahead) so that if a rollback is needed,
the change propagates back quickly — a low-TTL record is cheap insurance
and should be done regardless of which day the real cutover happens.

## OBSERVATION

Keep the old production host (Emergent, or wherever the origin actually
is) fully running and untouched for a defined window after DNS cutover —
recommend at minimum 7 days, long enough to catch a delayed-propagation
straggler, a payment-webhook edge case that only fires occasionally
(Razorpay), or a data issue that only surfaces under real traffic patterns.
During this window: monitor the new production service's logs/error rate
via Render's dashboard, watch `/admin/security-audit` and
`/admin/beta-readiness` daily, and keep the migrated database's original
source untouched and available in case a rollback is needed (rollback here
means reverting the DNS record — the old host, unchanged throughout, is
still serving correctly the moment DNS points back).

## EMERGENT SHUTDOWN

**Not started. Not scheduled. Gated entirely on
`EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md` being fully checked** — including
its explicit precondition that DNS has been stable and error-free for the
full observation window, real user traffic has been served correctly from
the new host, and no rollback has been needed. Only after all of that:
cancel/decommission whatever Emergent resource was serving production,
export any Emergent-side configuration or logs worth keeping first, and
only then consider deleting the `.emergent/` directory and its associated
cron plumbing from the repository (see the Emergent Exit Master Plan's
cleanup classification — those items move from "not safe to remove" to
"safe to remove" only at this point, not before).

## Data strategy — migrate vs. fresh (Round 15, Phase 6)

**Default and recommendation: migrate existing production data.** Per the
standing instruction ("the default strategy must be MIGRATE EXISTING
PRODUCTION DATA unless evidence proves migration is impossible"), and
because nothing found this round or any prior round suggests migration is
impossible — only that it's currently blocked on access (Phase 2), which
is a temporary, resolvable blocker, not evidence of infeasibility.

| Data type | What's lost if a fresh database is chosen instead | Migration feasibility |
|---|---|---|
| User accounts | Every real signed-up user would need to re-register — for a live product with real signups (confirmed reachable in `PRODUCTION_LIVE_SITE_AUDIT.md`), this is a genuine customer-facing loss, not a cosmetic one | High — `users` collection, no unusual structure, migrates like any other collection |
| Resumes | Every uploaded/generated resume permanently gone unless the user has their own copies elsewhere | High, contingent on `RESUME_ENCRYPTION_KEY` being carried forward exactly (flagged as the highest-consequence single value in this whole engagement) |
| ATS history | Every past ATS score/report gone — no way to show a user their own improvement over time afterward | High |
| Applications | Every tracked job application, its stage/status/timeline gone | High |
| Interview history | Every past interview session/result gone | High |
| Nova data | Every conversation/recommendation-state gone — Nova would "forget" every returning user | High |
| Subscriptions | Active paid subscriptions (if any are genuinely live — the live-site audit found paid tiers showing "Coming Soon," so this may be low-impact in practice, but shouldn't be assumed without checking) | High, but cross-check with Razorpay's own subscription records before assuming this collection is empty/inactive |
| Saved searches / favorites | Real user preferences gone | High |
| Job history | Browsing/interaction history gone — low product impact but still real user data | High |
| Audit records | `admin_audit_log`/`encryption_audit`/`audit_logs` — losing these erases the historical record this exact engagement has relied on for proving security posture; also has integrity/compliance value independent of any single user | High |

**Recommendation stands: migrate.** The fresh-database path is
dramatically simpler operationally, but every row above represents real
data a live product's real users would lose — nothing found this round
changes the standing default. If the user has a specific reason to prefer
a fresh start anyway (e.g. genuinely low real usage so far, or a desire to
relaunch cleanly), that's a legitimate call only they can make — see the
honesty note below — but it is not this agent's default recommendation.

## Honesty note

This plan defaults to migrating production data forward, preserving
existing users, per the evaluation immediately above. If the user's actual
intent is to relaunch with a fresh dataset instead (a legitimate, different
choice this agent cannot make on the user's behalf), the MIGRATION phase
above is skipped entirely and CUTOVER instead points the new host at a
fresh, empty Atlas database — a materially simpler path, and worth
explicitly confirming rather than assuming.
