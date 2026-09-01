# Independent Production on Render — Setup Design (Round 15, Phase 5)

Status: **design only. No Render service has been created. No domain has
been switched.** This document walks through exactly what applying
`render-production.yaml` (committed alongside this document) will do, so
the user can review the whole plan before running a single dashboard
action. No Render API key exists in this session (confirmed empty this
round, consistent with every prior round) — this agent cannot create the
service itself; every step below that says "the user does this" is
something only dashboard access can do.

## Why this is safe to build now, without touching Emergent or DNS

Applying this blueprint creates a **third**, fully independent Render
service — not a modification of the existing preview service, not a
domain change. It gets its own Render-issued hostname
(`notcookedjobs-prod-validation.onrender.com` or similar) automatically,
completely separate from both `notcookedjobs-preview.onrender.com` and
`notcookedjobs.com`. Nothing about creating it can affect either of those.

## Target architecture

```
Render (notcookedjobs-prod-validation service)
    ↓
MongoDB Atlas — a NEW production-grade cluster (not preview's M0, not
    production's original database directly — a verified migrated copy,
    per PRODUCTION_DATA_MIGRATION_PLAN.md)
    ↓
Clerk — see the open question in render-production.yaml's Clerk section;
    resolve with the user before filling this in
    ↓
OpenAI / Gemini — direct API keys, same mechanism already proven
    ↓
Independent scheduler — .github/workflows/hourly-cache-warmup.yml,
    duplicated/repointed at this service's URL with its own new
    CRON_SECRET, once this service is validated
    ↓
External job-source APIs (Adzuna/Reed/Jooble/The Muse/USAJobs) — direct,
    unchanged
```

## Exact configuration

- **Service name**: `notcookedjobs-prod-validation` — deliberately not
  named anything containing "preview" (this is meant to behave like real
  production) or the final production name yet (to avoid any confusion
  with the eventual DNS-attached service, and to make it obvious in the
  Render dashboard that this is a pre-cutover validation instance).
- **Branch**: `milestone-1.1-preview-infra` — **not** `main`. See the
  detailed reasoning in `render-production.yaml`'s header comment: `main`
  and `milestone-1.1-preview-infra` have genuinely diverged (confirmed
  this round via `git merge-base --is-ancestor`, 110 commits difference),
  and every security fix this engagement has built lives only on the
  preview branch. Deploying from `main` today would deploy code without
  those fixes — this is flagged prominently precisely so it isn't done by
  accident during a later, more rushed round.
- **Dockerfile / build settings**: identical to the already-proven preview
  configuration (`./Dockerfile`, same build context) — no re-architecture,
  matching the standing instruction not to introduce unnecessary
  infrastructure. The Dockerfile's `canvas`/PDF-font fixes
  (`outputFileTracingIncludes` in `next.config.js`) already apply
  identically to both services since they share the same codebase.
- **Plan**: `starter`, not `free`. Free tier sleeps after 15 minutes idle
  — acceptable for a preview reviewers check occasionally, not acceptable
  for something meant to validate real production behavior (cold starts
  would distort load-time testing, and a sleeping validation service
  defeats the point of keeping it warm for a real walkthrough). Confirm
  current Render pricing in the dashboard before applying — this agent's
  most recent confirmed figures are dated (noted honestly in
  `INDEPENDENT_HOSTING_PLAN.md`).
- **Health check**: `/api/health`, same path already proven working and
  confirmed reachable without Clerk auth (`middleware.js` only gates page
  routes, not `/api/*`).
- **Deployment**: git-push triggered (`autoDeployTrigger: commit`), same
  mechanism already proven live since Round 13 — no new pipeline to build.
- **Scheduler**: not wired yet — deliberately left for after this service
  is validated (see Phase 4/5's own ordering: a scheduler pointed at a
  not-yet-validated service is premature). When ready, duplicate
  `.github/workflows/hourly-cache-warmup.yml` with a new secret name
  (e.g. `PROD_VALIDATION_CRON_SECRET`) and this service's URL — a config
  change, not a code change.
- **Required secrets**: enumerated exactly in `render-production.yaml`'s
  `sync: false` entries, cross-referenced against
  `PRODUCTION_ENVIRONMENT_INVENTORY.md` for what each one needs and where
  it should come from. Nothing is requested through this agent.
- **Custom domain**: **not configured.** This is the whole point of doing
  this as a separate, temporary-hostname service — it validates the
  architecture with zero risk to `notcookedjobs.com`, which stays fully
  on its current host throughout.
- **Rollback procedure**: because this service is entirely new and
  disconnected from anything live, "rollback" here just means deleting
  the service in Render's dashboard if the validation doesn't pan out —
  there is nothing to revert on the production or DNS side, since neither
  was ever touched.

## What happens after this service exists and passes validation

Nothing automatic. `PRODUCTION_CUTOVER_PLAN.md`'s VALIDATION phase runs
against this service's temporary hostname; only after every item there
passes does the CUTOVER phase begin, which is the point where a custom
domain gets added and DNS actually changes — a separate, later, explicit
step requiring the user's DNS/Cloudflare access either way.

## What only the user can do here

1. Log into Render, apply `render-production.yaml` via **New → Blueprint**,
   explicitly selecting this file (Render's default is `render.yaml`).
2. Fill in every `sync: false` value in Render's env-var UI, sourced per
   `PRODUCTION_ENVIRONMENT_INVENTORY.md` — never through this agent.
3. Decide the open Clerk question (reuse production's existing dev
   instance vs. stand up a real production Clerk app) before filling in
   the Clerk keys — this is a product decision, not a technical one this
   agent can make unilaterally.
