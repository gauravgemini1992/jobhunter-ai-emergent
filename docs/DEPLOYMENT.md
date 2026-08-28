# Deployment Guide — Not Cooked Jobs

> **Phase 4 update (2026-08-28):** the recommended path going forward is the
> independent, containerized deployment described in
> `docs/INDEPENDENT_DEPLOYMENT.md` (a `Dockerfile` now exists at the repo
> root). The Emergent instructions below are kept as-is and continue to work
> as the rollback/safety environment until independent hosting is verified
> end-to-end and cutover happens in Phase 15 — nothing about the section
> below has changed or should be treated as deprecated yet.

## Emergent (current rollback environment)
1. Click **Deploy** in the Emergent chat sidebar.
2. Confirm the domain: `notcookedjobs.com` and `www.notcookedjobs.com`.
3. Emergent handles SSL, ingress, DNS validation and env injection.
4. Post-deploy, verify:
   - `https://notcookedjobs.com` renders the landing page.
   - `https://notcookedjobs.com/api/root` returns 200 JSON.
   - `https://notcookedjobs.com/sitemap.xml` returns 1300+ URLs.
   - `https://notcookedjobs.com/robots.txt` returns 200.

## Manual (self-host)
1. `yarn install`
2. Set env vars per `/app/docs/ENV_VARIABLES.md`.
3. `yarn build` — produces optimized production build.
4. `yarn start -p 3000` — runs Node server on port 3000.
5. Reverse-proxy behind Nginx / Caddy with TLS termination.
6. MongoDB Atlas SRV recommended for production.

## Post-deploy checks (Runbook)
| Check | Command / URL |
|---|---|
| Site up | `curl -I https://notcookedjobs.com` |
| API up | `curl https://notcookedjobs.com/api/root` |
| Sitemap | `curl https://notcookedjobs.com/sitemap.xml | grep -c '<url>'` (≥ 1200) |
| Beta readiness | admin → `/admin/beta-readiness` (≥ 95) |
| Security audit | admin → `/admin/security-audit` (zero FAIL) |
| Launch audit | admin → `/admin/launch-audit` (zero critical FAIL) |

## Rollback
- Emergent: click previous release in deployments panel.
- Manual: `git checkout <previous-sha> && yarn build && systemctl restart ncj`.

## Backup & recovery
- MongoDB Atlas: enable **continuous cloud backup** with 7-day retention.
- `mongodump --uri=$MONGO_URL --out=/backups/$(date +%F)` runs nightly via cron.
- Restore: `mongorestore --uri=$MONGO_URL --drop /backups/YYYY-MM-DD`.
- User resumes: encrypted with `RESUME_ENCRYPTION_KEY` — **backup this key separately in a secrets manager** (1Password / AWS Secrets Manager). Losing it = losing every resume.

## Monitoring
- `/admin/errors` — client-side crashes
- `/admin/performance` — real user Web Vitals
- `/admin/ai-feedback` — AI response quality trend
- `/admin/business` — DAU / WAU / MAU + conversion funnel
- Sentry (if `NEXT_PUBLIC_SENTRY_DSN` set) — aggregated error tracking
