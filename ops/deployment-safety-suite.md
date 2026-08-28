# Deployment Safety Suite — Index
**Version:** v1.0 · June 2025  
**Status:** Active · required for every deployment

---

## What This Is
A complete, automated pre-deployment + post-deployment validation pipeline for NotCookedJobs. Prevents shipping a broken build. Ever.

---

## The 4 Checklists (Human-Facing)

| Checklist | When To Use | File |
|---|---|---|
| **Deployment** | Every deploy — preview or production | `/app/ops/deployment-checklist.md` |
| **Release** | Every release cut (typically weekly during beta) | `/app/ops/release-checklist.md` |
| **Rollback** | Any critical issue in the first 30 min post-deploy | `/app/ops/rollback-checklist.md` |
| **Incident** | Any customer-visible outage or data event | `/app/ops/incident-checklist.md` |

---

## Automated Pipelines

### Pre-Deploy (11 gates — must all PASS before a deploy)
```bash
bash /app/scripts/pre-deploy/run-all.sh          # full run (5-8 min)
bash /app/scripts/pre-deploy/run-all.sh --skip-build   # fast dev-loop (~5 sec)
```

| # | Gate | Script |
|---|---|---|
| 01 | Environment variables | `01-env-vars.sh` |
| 02 | Legacy assistant references (Nova only) | `/app/testing/regression/legacy-assistant-refs.sh` |
| 03 | Dead routes | `03-dead-routes.sh` |
| 04 | Nova auth boundary | `04-nova-boundary.sh` |
| 05 | Interview engine sanity | `05-interview-sanity.sh` |
| 06 | PDF / DOCX generation files + deps | `06-generation-files.sh` |
| 07 | Voice feature flags | `07-voice-flags.sh` |
| 08 | MongoDB connectivity | `08-mongo-health.sh` |
| 09 | Middleware auth guard | `09-middleware-check.sh` |
| 10 | Broken-import quick scan | `10-import-scan.sh` |
| 11 | Next.js production build (authoritative) | `11-next-build.sh` |

### Post-Deploy Smoke (16 checks against a live URL)
```bash
bash /app/scripts/post-deploy/smoke.sh https://notcookedjobs.com
bash /app/scripts/post-deploy/smoke.sh https://preview.example.com
```

Checks:
- Homepage / Pricing / API health / API root reachable
- Every protected page redirects to Clerk sign-in
- Every auth-guarded API returns 401
- Sign-in page renders Clerk UI
- Nova orb NOT leaked onto homepage (auth-boundary breach detector)

---

## Regression Guards (Bug-Specific)
Each discovered bug during UAT is converted into a permanent regression check:

| Bug Set | Script |
|---|---|
| BUG-UAT-01..08 (legacy assistant references) | `/app/testing/regression/legacy-assistant-refs.sh` |
| BUG-UAT-09 (dead-link /offers)                | Caught by `03-dead-routes.sh` |

---

## Exit Codes

| Script | Exit 0 | Non-Zero |
|---|---|---|
| `run-all.sh` | All gates pass → SAFE TO DEPLOY | HALT the deploy |
| `smoke.sh` | All 16 checks pass → deployment healthy | Consider rollback (see `rollback-checklist.md`) |

---

## CI Integration

Add this to your CI/CD pipeline:
```yaml
- name: Pre-Deploy Validation
  run: bash /app/scripts/pre-deploy/run-all.sh

- name: Deploy
  run: <your-deploy-command>

- name: Post-Deploy Smoke Test
  run: bash /app/scripts/post-deploy/smoke.sh https://notcookedjobs.com
```

Any failure halts the pipeline. No broken builds reach users.

---

## Bugs Caught By This Suite In Its First Run

1. **Dead link `/offers`** in Spotlight + CopilotNudges — would 404 any user who clicked it. Rerouted to `/applications`.
2. **False positive** in `05-interview-sanity.sh` — was greping for literal `/complete` instead of the regex pattern `/(evaluate|complete)`. Fixed the script.

Both caught before any deployment, both fixed, both re-verified with `bash run-all.sh --skip-build`.
