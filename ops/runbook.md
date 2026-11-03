# Operations Runbook — Not Cooked Jobs

_The single source of truth for shipping, running, and recovering the AI Career OS. Read once end-to-end before Beta launch. Reference during incidents._

---

## 1 · Deployment Checklist

### Pre-deploy (T-24h)
- [ ] `main` branch green on CI (all lint + type checks pass)
- [ ] `test_result.md` shows all critical backend tests passing
- [ ] Sitemap regenerates without errors (`/sitemap.xml` returns 200 and ≥ 1400 URLs)
- [ ] RSS feed returns valid XML (`/feed.xml`)
- [ ] Dynamic OG image endpoint returns PNG for 3 sample URLs (`/api/og`)
- [ ] `/api/health` returns 200
- [ ] MongoDB indexes verified via `mongo.client.js` on cold start
- [ ] Clerk production keys installed (not dev keys)
- [ ] All env vars set (see §3)

### Deploy
- [ ] Merge to `main`
- [ ] Trigger production build (Next.js `output: 'standalone'`)
- [ ] Wait for `✓ Ready` in build logs
- [ ] Smoke-test 10 golden routes (see below) from an external browser
- [ ] Verify Clerk sign-up + sign-in end-to-end with a burner email
- [ ] Verify `/api/beta/waitlist` accepts an email

### Golden routes smoke test (must all return 200)
`/` · `/pricing` · `/demo` · `/waitlist` · `/blog` · `/tools/ats-score-calculator` · `/for/software-engineers` · `/blueprints/land-your-first-job` · `/vs/linkedin` · `/sitemap.xml` · `/feed.xml` · `/api/og?title=Test&category=Demo`

### Post-deploy (T+15m)
- [ ] Error rate < 0.5% (from adapter logs at `/api/log/event`)
- [ ] p95 route latency < 800ms (Vercel/Cloud dashboard)
- [ ] Waitlist counter increments on new signup
- [ ] Admin `/admin/launch-dashboard` shows Overall ≥ 90%
- [ ] No Clerk session infinite-redirect warnings in logs

---

## 2 · Rollback Process

**Trigger:** error rate > 3% for 5 minutes, or golden route returning 5xx.

1. In Vercel/host: click **Rollback** to previous production deployment. Estimated recovery: 60 seconds.
2. Announce in `#launch-war-room` Slack: “Rolled back to build `<sha>` — investigating.”
3. Do NOT redeploy until root cause identified.
4. Open incident record (see §7) and assign an owner.
5. When fix is merged, follow full deploy checklist — no shortcuts.

---

## 3 · Environment Variables

### Required (production)
| Var | Purpose | Example |
|---|---|---|
| `MONGO_URL` | MongoDB connection string | `mongodb+srv://…` |
| `NEXT_PUBLIC_BASE_URL` | Canonical base URL | `https://notcookedjobs.com` |
| `CLERK_SECRET_KEY` | Clerk server secret | `sk_live_…` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk public key | `pk_live_…` |
| `EMERGENT_LLM_KEY` | LLM provider unified key | `emg_…` |

### Optional (marketing / analytics — flip on when ready)
| Var | Purpose |
|---|---|
| `NEXT_PUBLIC_GA_ID` | Google Analytics 4 |
| `GOOGLE_SITE_VERIFICATION` | Search Console token |
| `NEXT_PUBLIC_CLARITY_ID` | Microsoft Clarity |
| `NEXT_PUBLIC_POSTHOG_KEY` | PostHog product analytics |
| `NEXT_PUBLIC_MIXPANEL_KEY` | Mixpanel |
| `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` | Plausible analytics |
| `NEXT_PUBLIC_META_PIXEL_ID` | Meta Pixel |
| `NEXT_PUBLIC_LINKEDIN_INSIGHT_ID` | LinkedIn Insight Tag |
| `NEXT_ALLOWED_ORIGINS` | Extra allowed origins (comma-separated) |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Payments (deferred until post-Beta) |
| `RESEND_API_KEY` or `POSTMARK_API_KEY` | Transactional email (deferred) |

---

## 4 · Secrets Checklist
Stored in the production secret manager (Vercel/Cloud env, never in git).
- [ ] Clerk secret + publishable rotated from dev to prod
- [ ] MongoDB connection string uses least-privilege user with `readWrite` on the app DB only
- [ ] Emergent LLM key scoped to project
- [ ] Backup DB user credentials (read-only) stored separately
- [ ] Domain registrar 2FA on both founders
- [ ] Domain DNS backup export saved off-cloud (Google Drive + local)
- [ ] Clerk backup admin owner is not the primary founder account
- [ ] Render `ADMIN_EMAILS` (owner's verified primary address) and/or `ADMIN_USER_IDS` name only the owner; `ADMIN_BOOTSTRAP_ENABLED` and `ADMIN_ALLOW_DB_ROSTER` are not set; Admin → Admin Access shows nothing to fix (see `docs/admin-access.md`)
- [ ] Vercel/host account 2FA on both founders
- [ ] Zoho mailbox reviewed monthly: the aliases, the folders and the incoming filters (send one test mail to an address per folder and check it lands there)

---

## 5 · Production Configuration

### Next.js
- `output: 'standalone'`
- `experimental.serverActions.allowedOrigins` includes production + custom domain + preview
- `images.unoptimized: true` (running behind Vercel image CDN or CF)
- `serverExternalPackages: ['mongodb']`

### MongoDB
- Indexes defined in `services/*/mongo.client.js` for every collection (verified in v3.1.9 test report)
- TTL indexes on `waitlist_analytics`, `client_error_logs`, `event_logs` — 90 days
- Read/write concern: `majority` for offer + application collections

### Middleware / Clerk
- Protected routes: dashboard, resume, ats, jobs, applications, coach, companies, reports, analytics, settings, admin, interview, roadmap, timeline, achievements
- Public API endpoints: `/api/root`, `/api/health`, `/api/pricing/plans`
- All other API routes require auth (handler-level 401, not middleware-level 404)

---

## 5b · Company job listings: the 60-day window and the 3-hourly pull (Release 16)

What it does: the Jobs page shows only roles that are still on the company's careers page **and** were posted in
the last 60 days; older roles are deleted from our data; new listings are pulled every 3 hours. Details:
`JOB_INGESTION_ARCHITECTURE.md` (Release 16 section) and `docs/cron-jobs.md`.

| Setting (web service) | Default | Meaning |
|---|---|---|
| `JOB_MAX_AGE_DAYS` | 60 | Age window in days (14-365). Raising it does not bring deleted roles back; they return at the next pull if they are still on the board and inside the new window. |
| `INGEST_EVERY_HOURS` | 3 | Gap between pulls (1-24). The Render cron stays hourly. `1` = every hourly call pulls. |
| `RETENTION_SWEEP` | on | `dry-run` logs what would be deleted and deletes nothing; `off` disables the sweep. |
| `RETENTION_MAX_DELETES_PER_RUN` / `RETENTION_TIME_BUDGET_MS` | 20000 / 20000 | Bound of one sweep; a big backlog drains over a few hourly runs. |

**First deploy.** The first sweep removes roughly 4 in 10 of the currently listed roles (the ones posted more than
60 days ago; search stops showing them at once, the sweep deletes them within an hour or two). To look before
it deletes, set `RETENTION_SWEEP=dry-run` for one hourly cycle and read the `[retention] sweep` line, then remove
the variable. Closed roles disappear from search within about 6 hours of leaving the company's page.

**Checks after a deploy** (Render logs of the web service):
1. `[pull-schedule] claimed run ... (first_run)` then `run ... finished: ok`, followed by `not due` lines on the next two hours.
2. `[company-source] ingestion roles {...}`: `jobs_skipped_too_old`, `jobs_closed` and `closure_errors: 0`.
3. `[retention] sweep`: `totalDeleted`, rules `aged_out_of_window` and `closed_listings`; `[db-usage] report` percentage falling.
4. In the database: `job_pull_state` has one document with `last_status: "ok"` and a recent `last_ok_at`.

**Roll back / tune without a deploy.** `INGEST_EVERY_HOURS=1` restores hourly pulls; `JOB_MAX_AGE_DAYS=365` widens
the window; deleting `job_pull_state` forces a pull at the next hourly call. A stuck or failed pull retries on its
own after 45 minutes.

---

## 6 · Monitoring Checklist

| Signal | Target | Alert threshold | Where |
|---|---|---|---|
| Uptime | 99.5% Beta / 99.9% GA | < 99.0% for 15m | Better Stack / Statuspage |
| p95 latency (page routes) | < 800ms | > 1500ms for 10m | Vercel Analytics |
| p95 latency (`/api/*`) | < 500ms | > 1200ms for 10m | Vercel Analytics |
| Error rate | < 0.5% | > 3% for 5m | `/api/log/event` + provider |
| 5xx / 500 count | 0 | > 5/min | Server logs |
| MongoDB connections | < 60% pool | > 80% for 15m | Atlas |
| Clerk auth errors | < 0.2% | > 2% for 10m | Clerk dashboard |
| Waitlist signup success | > 98% | < 95% | Waitlist analytics |
| Public sitemap size | ≥ 1400 URLs | < 1200 | Cron GET check |
| Company job pull (`job_pull_state.last_ok_at`) | < 4 h old | > 7 h old | Atlas / Render logs |

---

## 7 · Incident Response

### Severity levels
- **SEV-1** — site down, data loss, auth broken. Response: immediate, both founders paged.
- **SEV-2** — one critical feature broken (e.g., ATS engine 5xx), no data risk. Response: within 30 min.
- **SEV-3** — non-critical feature degraded (e.g., interview studio slow). Response: within 4 hours.
- **SEV-4** — cosmetic/copy fix. Response: next business day.

### Incident record template
```
ID:   INC-YYYYMMDD-NN
Sev:  1|2|3|4
Start: <UTC>
Detected via: <alert/user report>
Owner: <name>
Status: investigating | mitigated | resolved
Impact: <affected users %, affected surface>
Mitigation: <what stopped the bleeding>
Root cause: <post-mortem>
Action items: <bulleted, owned>
```

### SEV-1 playbook
1. Announce in `#launch-war-room` within 2 min.
2. Rollback (see §2) unless the cause is clearly external.
3. Statuspage: post “Investigating” within 5 min.
4. Update every 15 min until resolved.
5. Post-mortem within 48h, published on `/status`.

---

## 8 · Backup Strategy
- **MongoDB** — Atlas continuous backup + daily snapshot; 14-day retention Beta, 30-day GA.
- **Config** — all env vars stored in secret manager, exported monthly to encrypted local ZIP.
- **Content registries** — versioned in git (blog / tools / audiences / blueprints / comparisons / courses).
- **Support inbox** — lives only in Zoho Mail (Mail Lite, 5 GB). Nothing copies it anywhere else, so export it from Zoho before a plan change or a long break.

---

## 9 · Disaster Recovery

### Data loss (RPO)
- Target: ≤ 15 min. Atlas continuous backup keeps point-in-time recovery for 72h.

### Total service outage (RTO)
- Target: ≤ 60 min. Steps: rollback → if rollback fails, redeploy last known good build to backup host → if platform-wide, activate Statuspage banner + email waitlist.

### Domain lost / DNS incident
- Registrar 2FA both founders. Backup DNS export refreshed monthly. Cloudflare DNS zone secondary can be reactivated inside 30 min.

### Founder unavailability
- Both founders hold full admin creds (Clerk owner, Vercel owner, Atlas owner). Escalation cannot depend on a single person.

---

## 10 · Support Workflow

- **Inbox:** one Zoho Mail mailbox, `support@notcookedjobs.com` (Zoho Mail Lite, India data centre; web mail at `mail.zoho.in`, admin console at `mailadmin.zoho.in`). Every other address shown on the site (`billing@`, `privacy@`, `legal@`, `grievance@`, `security@`, `hello@`, `sales@`, `teams@`, `partners@`, `press@`) is an alias of that mailbox, so all mail arrives in one place and a reply goes out from the address the person wrote to. Incoming filters (Zoho Mail, Settings, Filters) sort each message into a folder by the address it was sent to. There is no second account to check. The list of addresses is `BUSINESS.emails` in `packages/seo/business.js`; the Contact page and the policies read it, so a new address is added there and as an alias in Zoho.
- **Mail DNS (Spaceship):** MX to Zoho India, SPF `include:zoho.in`, DKIM selector `zmail`, DMARC `p=none` with reports to `support@`. Mail the app sends goes through Resend and is not yet signed for our domain (Resend's DKIM and SPF records are still to add), so treat the app's own emails as unverified until then.
- **Renewal:** Zoho Mail Lite is billed yearly (₹826 including GST) and renews on 3 November 2027. If it lapses, mail to every address on the site stops arriving.
- **SLA:** the public promises, which live in `BUSINESS.policy` (`packages/seo/business.js`): a first reply to support within 2 working days (Monday to Friday, 09:00 to 19:00 IST), grievances acknowledged within 24 hours and resolved within 15 days, privacy requests answered within 30 days. Change them there and the public pages follow; this line only repeats them, so update it if they change.
- Every ticket labelled: `bug`, `feature`, `billing`, `access`, `feedback`, `security`.
- `security` tickets are triaged within 4 hours regardless of SLA.
- Weekly “voice of user” review — top-5 themes surfaced in the Founder Ops Manual Weekly checklist.

---

## 11 · Beta Invite Process

1. Founding Member signs up via `/pricing` or `/sign-up`.
2. `beta-waitlist.service` records signup, source, and refcode.
3. Founders review waitlist in `/admin/beta/waitlist` at least twice a week.
4. Batches of 100 invitations sent every Tuesday and Friday (dry-run in `emails.md` Beta Invite template).
5. Invitation link expires in 7 days; unused seats returned to the pool automatically.
6. Ambassador applications reviewed on the 20th of the last month of each quarter.

---

## 12 · Launch Day Checklist (T-0)
- [ ] Both founders online 30 min before Product Hunt goes live
- [ ] Statuspage shows “All systems operational”
- [ ] Product Hunt scheduled to publish at 12:01am PT
- [ ] Founder LinkedIn long-form scheduled (draft in launch-kit.md §1)
- [ ] X launch thread pre-written (launch-kit.md §1)
- [ ] Newsletter Issue #0 sent T-3
- [ ] Email to Waitlist scheduled to send at T-0 +5 min
- [ ] Analytics providers ON (Plausible + PostHog minimum)
- [ ] Founding Member cap set (or explicitly uncapped)
- [ ] Support inbox on-call rotation confirmed for T-0 to T+72h
- [ ] Rollback rehearsed with a canary build in the past 7 days
- [ ] Founder photography live on all key pages
- [ ] `/admin/launch-dashboard` shows Overall ≥ 95%
