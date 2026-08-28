# Production Cutover Acceptance Checklist

**Status: a checklist, not a log of completed work.** Nothing below is
checked off yet — no Hetzner account exists, no server has been
provisioned, and DNS has not moved. This is the acceptance bar the real
cutover will be measured against, written now so the eventual cutover is
"boring" (per the user's own framing): new server → tested → domain
switched → everything works → monitor → Emergent removed, with every step
already known in advance rather than improvised under pressure.

## Reproducible deployment pipeline (Docker — nothing rewritten)

The Dockerfile proven in the prior pass is not touched. The pipeline that
turns a git commit into a running, health-checked production container:

```
git commit
   |
   v
docker build   (multi-stage: deps -> builder -> runner, node:22-bookworm-slim;
                 the outputFileTracingIncludes fix for pdfkit's standard-fonts,
                 commit c206def, is preserved untouched in next.config.js)
   |
   v
docker run     (new container, NOT yet replacing the running one — see
                 Rollback design below)
   |
   v
health check   (poll GET /api/health until it returns 200 — this endpoint
                 does zero DB/AI calls, confirmed by re-reading
                 app/api/[[...path]]/route.js and middleware.js this pass)
   |
   v
smoke test     (yarn test:* scripts already in package.json, plus a
                 handful of real HTTP checks: homepage 200, one
                 authenticated route with a test session if available,
                 one PDF export, one AI-backed endpoint)
   |
   v
production     (only after every step above passes — see Rollback design
                 for exactly how the swap happens)
```

Nothing here requires rewriting the Dockerfile — it's already proven
(prior pass: build, run, homepage 200, zero pdfkit errors over an idle
period). This section formalizes the steps *around* it into a repeatable
script, which does not yet exist as an actual file and would be the first
thing written once a server exists to run it against.

## Rollback design — real, not just documented

The mechanism, concretely:

```
CURRENT PRODUCTION IMAGE  (tagged, e.g. ncj:2026-08-28-a, currently running)
        |
        v
   NEW IMAGE BUILT        (tagged, e.g. ncj:2026-08-29-b — does NOT
                            replace the running container yet)
        |
        v
   HEALTH CHECK            (poll the NEW container's /api/health on an
                            internal port, not yet the public one)
        |
        v
   SMOKE TEST               (real checks against the NEW container,
                            still not yet public)
        |
        +---- FAIL ----> DISCARD new image / container.
        |                 CURRENT PRODUCTION IMAGE keeps serving all
        |                 public traffic, completely untouched throughout.
        |                 The user never sees a broken deploy, because the
        |                 broken one was never made public.
        |
        v  PASS
   SWITCH TRAFFIC          (Caddy/Compose points the public port at the
                            NEW container — a config reload, not a
                            rebuild; the OLD container is stopped but its
                            image is kept, not deleted)
        |
        v
   PRODUCTION = NEW IMAGE
```

Rollback after a switch that later turns out to be bad: `docker compose up
-d` against the previous image tag (still on disk) — minutes, no rebuild,
no re-fetch. This is the same design already sketched in
`INDEPENDENT_HOSTING_PLAN.md` §8; this document makes it the literal
acceptance bar rather than a paragraph of prose.

---

## INFRASTRUCTURE
- [ ] Hetzner server (CX33, approved direction — not yet provisioned)
- [ ] Docker installed, `docker` systemd service enabled on boot
- [ ] Caddy installed and configured (automatic HTTPS)
- [ ] HTTPS certificate issued and auto-renewing
- [ ] Firewall: only 22 (ideally IP-restricted), 80, 443 open
- [ ] SSH security: key-only auth, root login disabled, non-root admin user
- [ ] Automatic restart: `restart: unless-stopped` in `docker-compose.yml` (already present from Phase 4) + Docker starts on host boot
- [ ] Health check wired into `docker-compose.yml`'s `healthcheck:` block and an external uptime monitor

## DATA
- [ ] MongoDB provider confirmed (currently **UNKNOWN** — see `EMERGENT_DEPENDENCY_AUDIT.md` §1 — this must be resolved before this box can be checked)
- [ ] Database connectivity verified from the new server (allowlist/VPC rule added, a real connection made, read-only query confirmed)
- [ ] Backups confirmed (mechanism depends on the answer above — Atlas's own continuous backup, or a `mongodump` cron job if self-hosted)
- [ ] No production data loss — verified by comparing a document count or spot-checking specific records before and after any connectivity change (not a full migration unless MongoDB is confirmed Emergent-hosted)

## AUTH
- [ ] Clerk: production keys (`pk_live_`/`sk_live_`) confirmed present on the new host (retrieved from wherever they currently live — see Secrets note below)
- [ ] `notcookedjobs.com` added to Clerk's allowed domains (steps already documented in `docs/DOMAIN_MIGRATION.md`)
- [ ] Login: real sign-in walkthrough against the new host, not just a 200 on `/sign-in`
- [ ] Signup: real sign-up walkthrough (with the user's explicit go-ahead — see `PRODUCTION_LIVE_SITE_AUDIT.md`'s Account-surfaces limitation)
- [ ] Protected routes: confirm `middleware.js`'s `isProtectedRoute` list actually redirects unauthenticated users on the new host (same list already cross-checked against the live `robots.txt` this pass)

## SECRETS (new — not in the user's original template, added because this pass found it's a real gap)
- [ ] Every variable in `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md` marked "Carry forward" has its real current production value retrieved from wherever it lives today (most likely the Emergent dashboard, per `docs/ENV_VARIABLES.md`'s "On Emergent deployment, `.env` is injected automatically")
- [ ] `RESUME_ENCRYPTION_KEY` specifically double-checked byte-for-byte identical to production's current value (getting this wrong permanently breaks every existing encrypted resume — see `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`)
- [ ] Retrieved values placed in a `.env` file on the new server with `chmod 600`, never committed to git

## AI
- [ ] OpenAI: direct key present and a real call succeeds from the new host
- [ ] Gemini: direct key present and a real call succeeds from the new host
- [ ] Error handling: confirm the app's existing fallback/timeout behavior (e.g. gap-intelligence's 22s deterministic fallback, already documented in Phase 11 work) still triggers correctly under the new host's network conditions
- [ ] Timeouts: confirm `AI_REQUEST_TIMEOUT_MS` and friends stay comfortably under Caddy's own proxy timeout (Caddy's default is generous, but worth an explicit check given calls up to 45s)

## PRODUCT
- [ ] Jobs — at least one real search against a live provider
- [ ] ATS — a real resume scored end-to-end, not just a route returning 200
- [ ] Resume — upload, parse, and an AI rewrite completing successfully (exercises `canvas`/`unpdf`/`mammoth`, the exact native-module path validated in Docker)
- [ ] Interview — System A (`/interview`) at minimum; note System B/C's known non-production status per earlier phase audits — do not silently claim these work if they were never confirmed
- [ ] Audio — real-device voice recording, explicitly flagged in an earlier audit as "never confirmed by an actual automated test" — do not mark this done without a real manual check
- [ ] Video Presence — confirm current status against whatever Phase 9 actually shipped
- [ ] Applications — create/update an application end-to-end
- [ ] Nova — briefing/recommendations/coach endpoints return real, non-error responses for a real user with real data

## BUSINESS
- [ ] Resend — **currently not implemented in code at all** (see `EMERGENT_DEPENDENCY_AUDIT.md`) — this box cannot be honestly checked until either the user confirms email isn't needed yet, or a real send path is built; do not check this off based on the API key merely being present
- [ ] Razorpay — confirm intended state before go-live: per the live pricing page, all paid tiers currently show "Coming Soon," so verify with the user whether live payments should even be enabled at cutover, or whether this stays in its current pre-launch state
- [ ] Webhooks — `POST /api/webhooks/razorpay` reachable and signature-verifying correctly from the new host's public URL (only relevant once Razorpay is actually enabled)

## SEO
- [ ] Sitemap reachable and returns the same (or greater) URL count as production today (~800+, confirmed this pass)
- [ ] Robots.txt reachable and identical in substance to today's (confirmed this pass, cross-checked against `middleware.js`)
- [ ] Canonical tags point at the final domain, not a temporary preview URL
- [ ] Metadata/schema spot-checked on at least homepage + one dynamic route (not yet done — flagged in `PRODUCTION_LIVE_SITE_AUDIT.md`)
- [ ] Public pages (salary/, resume-examples/, blueprints/, company/, etc.) render identically to current production

## QUALITY
- [ ] Desktop — manual pass on the new host
- [ ] Mobile — manual pass on the new host
- [ ] Performance — homepage renders acceptably (existing launch checklist's own bar was "under 3s on 3G")
- [ ] Security — the Hetzner security checklist in `INDEPENDENT_HOSTING_PLAN.md` §5 fully applied, not just designed
- [ ] Accessibility — not newly introduced by this migration; carry forward whatever the current bar is, don't regress it

---

## Acceptance gate

This checklist is the literal thing "everything works" means before DNS
moves, and "monitor, then remove Emergent" means after. No box on this list
gets checked from a code reading alone — every one needs to be verified
against the actual running new-host deployment, mirroring exactly what
`PRODUCTION_LIVE_SITE_AUDIT.md` already did against the current Emergent
production, so the two audits are directly comparable.
