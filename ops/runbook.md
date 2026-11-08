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
- [ ] The owner's address is built into the code (`BUILT_IN_OWNER_EMAILS`); Render `ADMIN_EMAILS` / `ADMIN_USER_IDS` are empty or name only people the owner wants in Admin; `ADMIN_BOOTSTRAP_ENABLED`, `ADMIN_ALLOW_DB_ROSTER` and `ADMIN_BUILT_IN_OWNER` are not set; Admin → Admin Access says "Only you, the owner, can open Admin" and shows nothing to fix (see `docs/admin-access.md`)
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

## 5c · Company job listings: every role in the window, and gentle HTTP (Release 17)

What it does: Workday and SmartRecruiters companies (30 of them) used to contribute at most 100 roles each per pull.
They now page through the whole list and keep every role posted inside the 60-day window; roles we already store are
not fetched again (one list call, no detail call), so a normal pull costs a few list pages plus only the new roles.
Separately, every employer API call now retries 429 / 502 / 503 / 504 / timeouts politely (honours `Retry-After`,
spaces requests per host, slows a host down once it complains) instead of failing the company for the whole run.
Design notes live in the header comments of `services/jobs/sources/listing-window.js`, `http-retry.js` and the two
adapters.

| Setting (web service) | Default | Meaning |
|---|---|---|
| `WORKDAY_DETAIL_BUDGET_PER_RUN` / `SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN` | 150 / 150 | New roles one company may fetch in full per run. A company with more new roles than that carries on at the next pull (3 h later); roles it has already seen are never re-fetched. |
| `COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN` | 2500 | The same limit for the whole run, shared by every company. The order of companies rotates each pull, so the same ones are not always the ones that wait. |
| `WORKDAY_MAX_LISTINGS_PER_COMPANY` / `SMARTRECRUITERS_MAX_LISTINGS_PER_COMPANY` | 2000 / 5000 | The most list entries read for one company in one run (Workday minimum 20, SmartRecruiters minimum 100). Hitting it makes the pull partial. |
| `WORKDAY_MAX_JOBS_PER_COMPANY` / `SMARTRECRUITERS_MAX_JOBS_PER_COMPANY` | not set | Optional ceiling on the roles stored per company. The old Release 16 value was 100; unset means no ceiling. |
| `COMPANY_SOURCE_RUN_DEADLINE_MS` | 180000 | After this the run starts no new company and stops detail calls (the cron call itself is cut off at 280 s). Companies not started are logged as `COMPANIES NOT STARTED`; the start of the company order moves every 3 hours, so they are not always the same ones. |
| `COMPANY_SOURCE_COMPANY_BUDGET_MS` | 120000 | Time one company may use in one run. |
| `COMPANY_SOURCE_OVERDUE_FIRST` / `COMPANY_SOURCE_CHEAP_FIRST` | on / on | Who starts first (Release 17 / 19, `JOB_INGESTION_ARCHITECTURE.md` section 4 and 4b). Companies not attempted for 1.5 pull intervals go first; among them the quick boards (Greenhouse, Lever, Ashby) before the paging ones (Workday, SmartRecruiters). `off` / `0` / `false` switches the rule off (the second one alone gives the order of Release 17). |
| `COMPANY_SOURCE_URGENT_AFTER_H` | 24 | A company whose last attempt is known and older than this many hours goes before everything (never less than twice the overdue age). It is the net under the quick-first rule: it keeps a paging company from waiting for the 48-hour backstop. `off` removes it. |
| *Catching up (not a default)* | | While the first fill of the Workday and SmartRecruiters boards is under way (the `ingestion paging` line shows `partial` companies and `details_deferred`), `INGEST_EVERY_HOURS=1` with `COMPANY_SOURCE_RUN_DEADLINE_MS=240000` reaches about four times as many companies per three hours. Go back to `3` (and remove the deadline variable) once every board refreshes within a pull. It also means more reads and writes to the database and more requests to the employers while it lasts. |
| `JOB_STORE_MAX_ROWS` | 30000 | Storage guard (Atlas free tier is 512 MB; about 7 KB per stored role). When the stored roles reach it, new roles are refused and roles already stored are still refreshed; one `STORAGE CAP REACHED` line is logged per run. `0` turns the guard off. |
| `COMPANY_SOURCE_HTTP_RETRIES` | 3 | Retries per request (0-6). `0` turns retrying off. |
| `COMPANY_SOURCE_HOST_MAX_INFLIGHT` / `COMPANY_SOURCE_HOST_SPACING_MS` | per host | Override the per-host limiter for every host. Built-in: Workday shard 4 in flight / 100 ms, SmartRecruiters 6 / 40 ms, others 4 / 0 ms. For a stricter Workday, set `2` and `150`. |
| `COMPANY_SOURCE_FETCH_TIMEOUT_MS` / `COMPANY_SOURCE_DETAIL_CONCURRENCY` | 20000 / 20 | One request's time limit, and detail calls in flight for one company (unchanged from before). |

**What a partial pull is.** When a company's pull stops before it saw the whole in-window list (detail budget, run
deadline, a 429 that did not clear, a listing ceiling, the storage guard) it still stores and refreshes what it
reached, but it **closes nothing** (`closure_skipped: "incomplete_pull"`) and does not count as "a pull that missed the
role": the next complete pull compares with the start of the last complete one. After the first deploy expect most
Workday and SmartRecruiters companies to be partial for a few pulls while their backlog loads (up to 150 new roles per
company per pull), then complete from then on.

**Checks after a deploy** (Render logs of the web service, or the JSON the hourly cron prints):
1. `[company-source] ingestion http {...}`: `rate_limited` and `companies_rate_limited` should be far lower than
   before (Fiserv, GM, Ingram Micro, Humana and Nike used to fail on 429s); `retries` shows the extra attempts.
2. `[company-source] ingestion paging {...}`: `complete` vs `partial` and `partial_reasons`; `details_fetched`,
   `details_skipped` (known roles not fetched again), `detail_budget.used` against its limit, `run_deadline.skipped_companies`
   (should be 0), `store.rows` against `store.cap`.
3. No `STORAGE CAP REACHED` line. If it appears: raise `JOB_STORE_MAX_ROWS` only after checking Atlas storage
   (the `[db-usage] report` line), or let the 60-day window and the retention sweep make room.
4. `[company-source] ingestion roles {...}`: `jobs_closed` stays plausible and `closure_skipped.incomplete_pull`
   counts the partial companies.
5. `job_pull_state.last_summary.paging` has the same counters in the state document.

**Roll back / tune without a deploy.** Set `WORKDAY_MAX_JOBS_PER_COMPANY=100` and `SMARTRECRUITERS_MAX_JOBS_PER_COMPANY=100`
to bring back about the Release 16 caps; `COMPANY_SOURCE_HTTP_RETRIES=0` turns retrying off; lower
`COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN` if a run gets close to the 180 s deadline or the memory guard speaks up.

---

## 5d · Job listings: India, Australia, the UK and the UAE only, and the search memory limits (Release 22)

What it does: only roles of India, Australia, the UK and the UAE are stored and shown for now (plus roles with no place in their text, such as "Remote");
a search for any other country answers empty with a notice. Search results are kept in a memory-bounded cache. Design: `JOB_INGESTION_ARCHITECTURE.md`
(Release 22 section). The region settings are read on every use and the search cache settings when the service starts; on Render a change of an environment variable restarts the service anyway, which also empties the search cache.

| Setting (web service) | Default | Meaning |
|---|---|---|
| `JOB_REGIONS` | `IN,AU,GB,AE` | Countries offered. **`ALL` is the kill switch**: the rule and the purge switch off, every country is stored and shown again (roles already deleted come back at the next pull). |
| `JOB_REGIONS_KEEP_UNPLACED` | on | `off` also drops "Remote" and roles with no place. |
| `JOB_REGIONS_PURGE` | `dry-run` | Deleting the stored roles of other countries: `dry-run` only counts (log line `[region-purge]`), `on` deletes up to 6,000 per hourly run, `off` stops it. **It deletes data: set `on` only after reading the dry-run counts.** |
| `JOB_REGIONS_PURGE_MAX_PER_RUN` / `JOB_REGIONS_PURGE_TIME_BUDGET_MS` | 6000 / 8000 | Bounds of one run. |
| `JOB_SEARCH_CACHE_MAX_MB` / `_MAX_ENTRIES` / `_TTL_MS` / `_HEAP_PRESSURE` / `JOB_SEARCH_CONCURRENCY` | about 26 / 60 / 1 h / 0.72 / 2 | Search cache budget (MB of estimated result data), entries, life, heap share at which it empties itself, and provider fan-outs at once. |

**First deploy.** Search stops showing roles of other countries at once. They leave the database over about two to three days (closure after two complete pulls, then
the retention sweep), or immediately with the purge on. Until they are gone they still count against `JOB_STORE_MAX_ROWS`. Expect the store to settle at roughly a
fifth of its present size. Read the `[region-purge]` dry-run line of the first hourly run (`scanned`, `wouldDelete`, `tripwire`) before turning the purge on.

**Checks after a deploy** (Render logs of the web service):
1. `[company-source] ingestion region: ...` and `roles.jobs_skipped_out_of_region` rising, `roles.jobs_region_unknown` small; the five sample texts show place names to add.
2. `[region-purge] {"mode":"dry-run" ...}` once per hourly run with `tripwire:false`. `tripwire:true` means the rule looks broken (not one scanned role was judged to be in one of the four countries): do not turn the purge on. The line also carries `in`, `out`, `unplaced`, `unknown`, `wouldDelete`, up to eight distinct `outSamples` (location texts of roles that would go: they must all be places outside the four countries) and up to five `unknownSamples` (texts nobody could read: names to add to `job-region-places.js`; such roles are dropped from the store and the results but never purged).
3. `[job-search-index] refreshed ... stored roles outside the regions offered left out`.
4. No `STORAGE CAP REACHED` line once the other-country rows are gone; `store.rows` against `store.cap` in `ingestion paging`.
5. No `JavaScript heap out of memory` and no `server_failed` event for the web service; a search response's `_meta.cache_stats` shows `bytes` below `max_bytes`.

**Turning the purge on.** Only after the first dry-run line looks right: `tripwire:false`, `wouldDelete` close to `out`, every `outSamples` text a place outside India, Australia, the UK and the UAE.
Then set `JOB_REGIONS_PURGE=on` (a change of an environment variable restarts the service). Each hourly run deletes at most 6,000 roles in slices of 500 and stops at its time box
(`timeBudgetExhausted:true`, `complete:false`: the next run carries on); the run that reports `out:0` and `complete:true` is the last one. Deleted rows cannot be restored, except that
`JOB_REGIONS=ALL` brings roles of other countries back at the next pulls (they are fetched again from the employers' boards).

**Searches for other countries.** A search for a country that is not offered answers empty with a notice and costs nothing (no board is asked, nothing is cached, no plan use is taken).
A country name nobody can read is treated the same way.

**Roll back / tune without a deploy.** `JOB_REGIONS=ALL` (rule and purge off); a country code that has no names in `job-region-places.js` (anything but IN, AU, GB, AE today) is ignored, so a new country
needs its names added first (see the architecture doc); `JOB_REGIONS_PURGE=off` stops the purge; `JOB_SEARCH_CACHE_MAX_MB=12` halves the search cache.

---

## 5e · Searching by country, state or city (Release 23)

What it does: a search for a country, state or city, as the Jobs page picker sends it, finds the stored and the live roles of that place however the employer wrote it ("London", "Cochin",
"Bangalore Urban", "Dubai - UAE"). Before, a search for the UK found only 3 of the 280 place names the region rule knows. Nothing is stored differently: no migration, nothing to re-index, no new
setting. Design, known limits and the evidence: `JOB_INGESTION_ARCHITECTURE.md` (Release 23 section). The list of picker places the matcher uses is generated (`npm run generate:region-places`,
checked by `npm run check:region-places`); regenerate it only when the picker data (`services/locations/data/cities.json`, `packages/locations/states.json`) changes.

**Checks after a deploy** (Render logs of the web service, and one look at the Jobs page):
1. `[job-search-index] refreshed ...` once at start and then about every ten minutes, with no error line next to it.
2. On the Jobs page one search each for a country (United Kingdom), a state (Maharashtra) and a city (London) shows roles of that place only, and the same search asked a second time answers faster.
3. No `JavaScript heap out of memory` and no `server_failed` event for the web service; the index costs about 0.4 MB more memory at 36,000 roles.

**Roll back without a deploy.** `JOB_SEARCH_RANKING=legacy` restores the old place test everywhere (index and live boards), with its old misses; nothing else needs to change. The other way back is to
deploy the previous commit.

---

## 5f · Job listings: more employers, and the very large boards one at a time (Release 24)

What it does: 45 more employer boards that hire in India, Australia, the UK and the UAE are read every hour (185 registry entries, 183 enabled), and the registry's very large boards (`"heavy": true`, an answer of
5.5 MB or more) are read one at a time instead of four together, so their memory never adds up, while every other company keeps running four at a time (a heavy board that has to wait does not hold a worker: the
free worker takes the next company). Two boards that have no role in the four countries (Carvana, DoorDash) are switched off. The quick-boards-first order
of Release 19 (`JOB_INGESTION_ARCHITECTURE.md`, section 4b) ships with it. Design, the measurements and the limits: `JOB_INGESTION_ARCHITECTURE.md` (Release 24 section).

| Setting (web service) | Default | Meaning |
|---|---|---|
| `COMPANY_SOURCE_HEAVY_LANE` | `1` | How many heavy boards may be read at the same time. `2` to `4` widens the lane; `off` / `0` / `false` / `no` removes it (heavy boards then run like any other, four at a time). A change of an environment variable restarts the service. |

**Checks after a deploy** (Render logs of the web service):
1. `[company-source] ingestion memory {...}`: `heavy_lane` shows `{ limit: 1, boards, passed_over, waited_ms }`: `boards` is the heavy boards handed to a worker (about 10 in a full run), `passed_over` how many of them found the lane full at
   least once (up to 9 is normal) and `waited_ms` the time those spent waiting for their place, added up over the boards (ten boards queued behind each other add up; it is not a delay of the run, the other companies carry on meanwhile);
   `peak_rss_mb` stays below the guard's soft line (358 MB) and `skipped_for_memory` is 0.
2. `[company-source] ingestion queue {...}`: the first run after the deploy shows `never_attempted` of about 45 (the new boards go first), later runs 0; `cheap_first:true`.
3. `[company-source] ingestion paging {...}`: `run_deadline.skipped_companies` stays 0 or small, `store.rows` grows by about 1,100 over the first pulls (it was 7,446 on 6 Nov; the cap is 36,000).
4. A heavy board whose turn came after the run deadline's start margin is reported `skipped_run_deadline` (it is not started and the memory guard is not asked); if the same heavy boards are skipped every run, the lane is costing too much clock:
   widen it to `2` (more memory at once) or switch a low-yield heavy board off.
5. No `JavaScript heap out of memory` and no `server_failed` event for the web service.
6. A run far longer than 240 s: a board's answer may have stopped halfway (the HTTP client gives up only after about 300 s, as it always did). The ordinary companies are not held up by it; the other heavy boards wait behind it.

**Adding a board.** (1) The slug is the last part of the board's address (`jobs.lever.co/<slug>`, `job-boards.greenhouse.io/<slug>`, `jobs.ashbyhq.com/<slug>`). (2) `npm run verify:company-source -- greenhouse:<slug>:<Company name>` (several at once,
or `--file list.txt`, where `#` starts a comment; add `--small-ok` for an India-first startup or an Australian or UAE employer, `--days N` (14 to 365) to change the 30-day window, `--json out.json` to keep the numbers); it asks the employer's API once per
board (never a retry) and counts the roles the way the pull stores them, age window first and then the region rule: kept (placed in India, Australia, the UK or the UAE and inside the window), unplaced (stored, but no search by place finds them), too old, outside the regions. The command exits 0 when at least one board gave a verdict,
1 when every board failed (usually the network), 2 for a mistake in the command, 3 when a host answered 403 or 429 and the run stopped there (add `VERIFY_SPACING_MS=1300` in the shell to ask more slowly). (3) Read the verdict: ADD adds it; ADD (heavy) adds it with `"heavy": true`; HOUSEHOLD, TOO HEAVY, RECRUITER, THIN,
NONE and FAILED do not (a person can still decide for a HOUSEHOLD name). The verdict is a snapshot of one moment: a board already in the registry that reads THIN can stay while it costs next to nothing to read (Thoughtworks, 0.45 MB, moved from 5 kept roles to 2 within an hour on 6 Nov); one that reads NONE is read every hour for nothing and is switched off.
The unnamed-clients check is a heuristic with known misses; if a board's roles look like somebody else's vacancies, read a few of them yourself. (4) Add the entry to `services/jobs/sources/registry.json` (company, domain, careers_url, ats_provider, `source_type: "direct"`, source_identifier, ingestion_adapter, enabled, `fortune500: null`,
country, industry, startup, heavy) with the country, industry and startup flag taken from the company's own pages, then `npm run test:company-source-registry` and `npm run test:company-source-heavy-lane` and deploy. Workday boards page their list and are measured by their own command, `npm run probe:workday-board -- <tenant>.<shard>/<site>:<Company name>` (at most two requests a board, 1.3 s apart, stops at the first 403 or 429; ADD needs at least 5 fresh roles of ours, and ADD (costly) means more than 40 list pages a pull: a Workday board also costs one detail call per new role, capped per company and per run, so look at the pages before adding it); SmartRecruiters boards are still checked in the browser.

**Bringing a switched-off board back.** Each one has a `disabled_reason` that says what brings it back (Carvana and DoorDash: the region rule widening to include the US). Set `enabled` to `true` and deploy.

**Roll back without a deploy.** `COMPANY_SOURCE_HEAVY_LANE=off` removes the lane; `COMPANY_SOURCE_CHEAP_FIRST=off` puts the order of Release 17 back (and removes the urgent block). Removing a board is a registry change and so a deploy.

---

## 5g · Job listings: the big Workday boards asked for the four countries only (Release 25)

What it does: for each Workday board the pull now asks the employer's own job list for the countries we offer (India, Australia, the UK, the UAE) instead of paging every role of the board and throwing the other countries away.
On the 32 real boards measured that is at most 516 list requests instead of 1,441 (about 64 % fewer), so more companies are reached inside the 240 s run deadline and fewer big boards end as partial; a board with no role of ours (T-Mobile) is read once. Anything doubtful falls back
to paging the board in full, exactly as before (Release 24), and a fall-back can never fail a company. Design, the live checks and the limits: `JOB_INGESTION_ARCHITECTURE.md` (Release 25 section).

| Setting (web service) | Default | Meaning |
|---|---|---|
| `COMPANY_SOURCE_WORKDAY_SCOPE` | on | `off` / `0` / `false` / `no` pages every Workday board in full again (the Release 24 behaviour). Read on every run; a change of an environment variable restarts the service on Render. The switch itself changes no stored role; the roles a filtered pull does not list ("Remote" roles with a foreign or no country, on a board that has a country group) close after two filtered pulls and come back at the next full pull. |

**Checks after a deploy** (Render logs of the web service; the ingestion cron's log carries the per-company detail):
1. `[company-source] ingestion scope {...}` once per hourly run, written when any Workday board was asked: `enabled:true`; `applied` = boards asked for the countries only (up to about 25 of the 33 when the run reaches them all), `empty` = boards with no role of ours (1: T-Mobile),
   `fallback` = boards paged in full (about 7) with `fallback_reasons` made of `no_gain` (a small board, or one that is mostly ours: Barclays, Genpact, Postman ...) and `too_many_ids` (CVS Health) and little else; `filtered_roles` is under a third of `of_roles` (28 % at the most on the saved boards).
2. Reasons in `fallback_reasons`. Normal: `no_gain`, `too_many_ids`, `scope_deadline` (the run's deadline came first: the filtered request was not sent for lack of time, or it failed without an HTTP status, such as a timeout or a reset connection, in the last 250 ms before the deadline; the pull reaches its deadline most hours), and now and then `scoped_total_low` or `scope_not_applied` (the board changed between the facet counts and the filtered request).
   Worth a look when the same reason sits on the same board hour after hour, or on many boards in one run: `scope_rejected` (Workday answered HTTP 400 or 422 to the filtered request: it may have changed its filter), `scope_request_failed` (a timeout, a reset connection, a body that is not valid JSON, a 429 or a 5xx on the filtered request: it is asked once, never retried; a 429 or 503 also holds the host's shard for a while, see the cost below), `first_page_mismatch` (the filtered list lacks a role of ours that the full list's first page holds: a filter
   that does not do what the careers site's does, an ordering the check does not expect, or a place the region rule misreads such as "AL - Birmingham"), `scoped_page_empty` (a total with no roles behind it), `empty_contradicted` (the counts say no role of ours, the list shows one), `empty_unverified`, `unreadable_values`, `planner_error`, `no_facets`, `no_group`, `no_counts`, `scoped_total_zero`.
   One board with one of them in one hour can be the tenant having a bad minute (the board is simply paged in full that hour). The same reason on most boards, or on the same board hour after hour, means something changed on Workday's side: set `COMPANY_SOURCE_WORKDAY_SCOPE=off` and read the `scope` field of those companies in the cron log.
   What a fall-back costs: the reasons the planner decides from the first answer (`rule_off`, `no_facets`, `no_group`, `unreadable_values`, `no_counts`, `too_many_ids`, `no_gain`, `empty_unverified`, `empty_contradicted`, `planner_error`) cost nothing; the ones decided after the filtered request (`scope_rejected`, `scope_request_failed`, `scoped_total_zero`, `scope_not_applied`,
   `scoped_total_low`, `scoped_page_empty`, `first_page_mismatch`) cost that one request every hour they persist (there is no memory of an earlier refusal on purpose); that request is a single attempt with half the normal timeout, so a tenant that never answers it costs at most 10 s an hour. A 429 or 503 on it costs the request and the host's usual cooldown, which no retry setting removes: every Workday tenant on the same shard waits for the Retry-After the host asked for (30 s at most; 0.5 to 1 s when it named none) and is asked less often for a while.
   No 429 has been seen on these tenants. If `ingestion http` ever shows `rate_limited` above 0 on a Workday host together with many `scope_request_failed`, set the switch off. `scope_deadline` sends nothing or a request the deadline cut short. A run of Workday errors on a Friday night in California (Saturday morning UTC) may be Workday's own maintenance, not ours: it was seen once, on 7 Nov about 07:08 UTC, when the list endpoint answered HTTP 200 with a web page (the schedule is not confirmed).
3. `[company-source] ingestion paging {...}`: expected, not yet seen live: `list_pages` falls, `run_deadline.skipped_companies` shrinks (it was about 60 to 110 of 183) and fewer big boards are `partial`. `paging.scope` carries the same tally as the scope line; it is not kept in the stored last-run summary, so read it in the logs.
4. The first hours after the deploy, for a board that was stored in full: `jobs_closed` stays 0 at the first filtered pull (the closure rules read the shorter list as a sharp drop and hold back once for each switch from a full pull to a filtered one), and the roles of other countries still stored close at the third pull. A filtered board's `jobs_on_board` is the size of its filtered list;
   T-Mobile's is the list's own total (2,000). A board that flips between filtered and full pulls from hour to hour swings between the two sizes; the roles of ours it can touch are "Remote" roles with a foreign or no country on a board with a country group (and, in principle, a role with no country value at all; there is none on today's country-group boards), which close after two filtered pulls and come back at the next full one.
5. `[company-source] ingestion memory {...}`: this release does not promise a lower `peak_rss_mb`. The peak is set by the heavy Greenhouse boards (a 13 MB answer is about +100 MB of RSS while it is held), which the filter does not touch; it saves time on the Workday boards. Compare with Release 24's own pulls (21:00 UTC on 6 Nov to 11:00 UTC on 7 Nov): 292 to 352 MB in 14 of 15 pulls, and 379 MB once (10:00 UTC on 7 Nov, `before` 298 MB, peak heap 214 of 259 MB), when the guard held the run back 11 times (`throttled`) and skipped nothing; the next pull peaked at 327 MB.
   The soft line is 358 MB and the hard line 451 MB. If the peak stays clearly above that range for several hours, or `skipped_for_memory` is above 0, or a `JavaScript heap out of memory` or a `server_failed` event appears, set the switch off to get Release 24's pulls back and compare (a pull that reaches more companies before its deadline is the one way the filter could raise the peak).

**Reading the cron log.** Each Workday company in the `level:error` JSON line of the ingestion cron carries `scope`: `{"mode":"country","ids":4,"total":77,"of":374}` (the countries were asked for: 4 values ticked, 77 roles in the filtered list, the board has 374), `{"mode":"locations", ...}` (same, by site),
`{"mode":"empty","of":2000}` (no role of ours, one request; 2,000 is the list's total, which for T-Mobile is a ceiling: the United States alone is counted at 2,441) or `{"off":"no_gain"}` (paged in full, with the reason).

**Roll back without a deploy.** `COMPANY_SOURCE_WORKDAY_SCOPE=off` (the next pull pages every Workday board in full). The other way back is to deploy the previous commit.

---

## 5h · Job listings: twenty more employers, US addresses written backwards, a gentler board checker, a Workday measuring tape (Release 28)

What it does: twenty more employer boards that hire in India, Australia, the UK and the UAE are read every hour (205 registry entries, 203 enabled). Ten are on Greenhouse, Ashby and Lever (Sumo Logic, New Relic, Pure Storage, Samsara, The Trade Desk, Neo4j, Contentful, Paddle, Marshmallow, Aleph)
and ten on Workday (HP Inc., Workday, 3M, Chevron, Red Hat, FactSet, Motorola Solutions, Syneos Health, RSM Australia, King & Wood Mallesons). The region rule now also drops a US town called England, Scotland or Wales when the address is written state first ("TX - Wales", "US-FL-Lake Wales").
The board checker (`npm run verify:company-source`) can be slowed with `VERIFY_SPACING_MS=1300` and stops, with exit code 3, as soon as a host answers 403 or 429; `npm run probe:workday-board -- <tenant>.<shard>/<site>:<Company name>` does the same job for a Workday board (two requests at most).
Ten more Fortune 500 members are cited in the coverage report (`npm run coverage:report`: 31 of 500). No new setting. Design, the measurements and the limits: `JOB_INGESTION_ARCHITECTURE.md` (Release 28 section).

**Checks after a deploy** (Render logs of the web service):
1. `[company-source] ingestion queue {...}`: the first pull after the deploy shows `never_attempted` of about 20 (new boards go first), later pulls 0.
2. `[company-source] ingestion memory {...}`: `peak_rss_mb` stays below the guard's soft line (358 MB) and `skipped_for_memory` is 0. Samsara (4.9 MB) and Pure Storage (4.2 MB) are the two largest Greenhouse additions and are not heavy; if the pull is throttled more often than before, mark them `"heavy": true` in `registry.json`.
3. `[company-source] ingestion paging {...}`: the 19:00 UTC pull on 7 Nov, before the release, read `partial` 3, `details_deferred` 108, `list_pages` 574, `details_fetched` 1,086 (detail budget used 1,146 of 2,500), `run_deadline.elapsed_ms` 237,115 of 240,000 and `skipped_companies` 0. After the deploy `partial` and `details_deferred` rise for the first few pulls (the new Workday boards are filled with one detail call per role) and then settle;
   `skipped_companies` should stay 0 or small. If it stays high for several pulls, the pull is out of time: switch a new Workday board off or raise `COMPANY_SOURCE_RUN_DEADLINE_MS` (an environment change, so a restart). `store.rows` grows by a few hundred over the first pulls (7,619 at 19:00 UTC on 7 Nov; the cap is 36,000).
4. `[company-source] ingestion http {...}`: `rate_limited` stays 0 (a Workday shard shared by more of our boards is asked at the same pace: 4 in flight, 100 ms apart).
5. `[company-source] ingestion scope {...}`: `applied` rises by about 8 (the new Workday boards that are asked for our countries only); `fallback_reasons` gain `no_gain` for RSM Australia and King & Wood Mallesons (small boards that are mostly ours), which is normal.

**Next step, not done yet.** Hitachi (750 roles in India, 48 list pages), KBR (512 roles in our countries, 26 pages), Bolton Clarke and Hungry Jack's were measured and left out on purpose until the effect of these twenty on the 240-second pull has been seen; Release 31 (section 5k) added eleven other boards first, and Hitachi is still held back.

**Roll back.** Removing a board is a registry change (`"enabled": false` with a `disabled_reason`) and so a deploy; the roles it stored are closed and age out like any other. The region-rule change is code: deploy the previous commit.

## 5i · Job listings: the hourly pull stops paying for the same too-old Workday roles (Release 29)

What it does: a Workday role is dated only by its detail call (the list says "Posted 30+ Days Ago"), and a role older than the window is never stored, so every hourly pull used to pay for it again: the page where the list crosses the window line, every old role of a list that is not in date order (Cisco, Adobe) and
the first role of each spot-check page. On 7 Nov 2026 that was roughly 700 to 1,100 detail calls an hour while the store did not grow (7,764 rows at 13:04 UTC, 7,619 at 19:04 UTC), and the pull spent 237 of its 240 seconds. The web process now remembers each role it has found older than the window (employer, role id, its date, its title) for 7 days from the last time the list showed it,
at most 20,000 roles (about 5 MB), and skips its detail call while the list still shows the same title and a day label that fits the date. A role that is re-posted or renamed, or a window raised above the remembered date, is fetched again as before. Nothing is written to the database. A restart empties the memory, so the first pull after every deploy pays once, as before.
The age window, the closing of vanished roles, the early stop at the window line, the spot checks that confirm the list order, the region rule and the detail budgets are unchanged; the board size and the too-old figure still count the remembered roles. Design, measurements and limits: `JOB_INGESTION_ARCHITECTURE.md` (Release 29 section).

**Checks after a deploy** (Render logs of the web service):
1. `[company-source] ingestion paging {...}`, the FIRST pull after the deploy: `details_old_skipped` is 0 (the memory is empty) and the figures look like the pulls before it. The SECOND pull, an hour later on the same instance: `details_old_skipped` (detail calls not paid) is several hundred and `details_fetched` falls from about 1,000 (1,086 at 19:04 UTC on 7 Nov) toward a few hundred.
   `run_deadline.elapsed_ms` falls (237,115 at 19:04 UTC), and `partial` (3) and `details_deferred` (108) fall, because the time and budget the repeats used now go to roles not read yet. A restart (a deploy, a crash) shows as one pull that pays again, then the saving returns.
2. `[company-source] ingestion roles {...}`: `jobs_on_board` and `jobs_skipped_too_old` must NOT fall when the memory fills (remembered roles are counted as listed); a fall of `jobs_on_board` of more than a few percent between two pulls of unchanged boards, or a new `sharp_drop` in `closure_skipped`, is a bug in this release: set the switch below to off and tell the developer.
3. `[company-source] ingestion memory {...}`: `peak_rss_mb` at or below the earlier pulls (fewer detail answers are held at once) and `skipped_for_memory` 0.
4. If `details_fetched` stays above about 700 on the second pull and `details_old_skipped` is small, the repeated calls are not old roles. Compare `details_fetched` with `jobs_rewritten` in `[company-source] ingestion writes {...}` (roles new or changed): the difference is roles fetched and then dropped (another country, which is remembered for 24 hours; too old, remembered since this release) or whose detail failed. That is the next thing to look at.
5. Expect to see calls remain for a list that moves: when an employer posts a role, everything moves down one place and the first role of each spot-check page is a role nobody has looked at yet (about three calls for that company that hour; the next hour they are free).

**Switch.** `COMPANY_SOURCE_OLD_ROLE_MEMORY=off` (also `0`, `false`, `no`) in the Render environment: the memory is neither read nor written and the pull pays as in Release 28. An environment change restarts the service; the memory is empty anyway after a restart, so switching it back on costs one pull of full price.
**Roll back.** Deploy the previous commit (no stored data depends on this release).

## 5j · Job listings: the pull log names the employers it could not read (Release 30)

What it does: one more line in the hourly pull's log, `[company-source] ingestion failures {"count":N,"companies":[{"company":"…","error":"…"}]} -- N companies could not be read this run`, written only when N is above 0. It names every company that was started and could not be read (at most 20, in registry order, with the first 140 characters of the error) and counts them all. A company the run never started (its deadline, the memory guard) is not a failure and is not listed: it keeps its health and goes first next run. The same figure is `failures` in the result of the run. Nothing else changes: no request, no stored data, no setting.
Why: until this line a failed company was written only to its sync state (the owner's admin source-health report) and counted nowhere in the log. On 7 Nov 2026 the pull said `companies 53` for 33 Workday and 21 SmartRecruiters boards, and the missing one, NXP Semiconductors (`nxp.wd3/careers`), had been answering Workday's "tenant not found" (HTTP 422, an empty message) every hour; nobody could see it from the logs. The 48-hour backstop closes the roles of a company that fails for two days.

**Reading it.** Zero lines is the normal case. A line with one or two names that come back the next hour is an employer's own outage. A name that stays for a day is a board to look at: for Workday, `HTTP 422` with an empty message means the tenant is not on that server any more (Walmart's board moved from `wd5` to `wd504`; Dell and American Express answered 422 on every server tried and were left out), `HTTP 404` with `not found: Job_Posting_Site_ID` means the server is right and the site name is wrong. Find the current address from a public job page of the employer (a web search restricted to `myworkdayjobs.com`), measure it with `scripts/probe-workday-board.mjs` (two requests, 1.3 s apart) and change `tenant`, `wd_shard` and `site_name` in `registry.json`. Many names at once, all with the same error, is the employers' side or the network, not a registry fault.
**Baseline note for 5i.** The "before" figures in 5i step 1 were taken on the first pull after the 18:14 UTC deploy of 7 Nov (details_fetched 1,086). Once the 24-hour memory of other-country roles had filled, the live code's own steady state was 806 (20:04 UTC), 689 (21:04), 688 (22:04) and 688 (23:04), with `details_deferred` 20, `partial` 3 (`detail_budget` 2, `listing_ceiling` 1), `elapsed_ms` about 211,000 and peak RSS 290 to 305 MB. Judge the Release 29 saving against those figures, not against 1,086.
**Roll back.** Deploy the previous commit (only a log line and one field of the run result are added).

---

## 5k · Job listings: eleven more big employers (Release 31)

What it does: eleven more Workday employer boards that hire in India, Australia, the UK and the UAE are read every hour (216 registry entries, 213 enabled): Walmart, Intel, Wells Fargo, Micron Technology, Broadcom, Thomson Reuters, KONE, Capital One, Flex, PayPal and UiPath. Seven of them are on the 2026 Fortune 500 list and are cited as such (`npm run coverage:report`: 38 of 500, it was 31). Data only: no code and no setting changed. NXP Semiconductors, whose board has answered HTTP 422 ("tenant not found") at every pull since at least 7 Nov 2026, is switched off in the same release. Their boards hold 1,234 roles in our four countries when measured on 7 Nov 2026 (any age; India 961, UK 207, Australia 46, UAE 20); the roles posted in the last 30 days are stored. Design, the measurements and the limits: `JOB_INGESTION_ARCHITECTURE.md` (Release 31 section).

**Checks after a deploy** (Render logs of the web service). A deploy restarts the service, so the first pull after it is also the cold pull of 5i (the old-role memory is empty) and the first sight of the eleven boards: it costs more than any later one.
1. `[company-source] ingestion queue {...}`: the first pull shows `never_attempted` of 11 (new boards go first among the paging boards), later pulls 0.
2. `[company-source] ingestion paging {...}`: the pull is already close to its limit. At 02:04 UTC on 8 Nov (the second pull on Releases 28 and 29) it read 63 paging companies in 233.4 of 240 s (the line should now say 74: the eleven new boards; NXP, which cannot be read, was never counted and is switched off): `list_pages` 639, `details_fetched` 454, `details_old_skipped` 746, `skipped_companies` 0, `store.rows` 8,004; the cold pull of 01:04 UTC read `details_fetched` 1,440 in 241.5 s and left 16 companies unstarted. The first pull after this deploy is cold again (5i) and reads the eleven boards for the first time, so expect it to hit the 240-second limit with `skipped_companies` possibly above 16, `details_fetched` above 1,440 and `partial` and `details_deferred` up; `store.rows` grows as the eleven fill. None of this is a fault: a company the run did not start keeps its roles and goes first the next hour, and only 48 hours without a pull would close them. The pulls after that should come back to `skipped_companies` 0 or small. If `skipped_companies` stays above about 20 for three pulls in a row, the pull needs more room. First switch off the largest of the eleven (Micron Technology, 16 list pages). Then, with the owner's yes, `COMPANY_SOURCE_INGEST_CONCURRENCY` can go from 4 to 5 (an environment change, so a restart; the CPU has room, the memory has about 30 MB: watch `peak_rss_mb` and `throttled`). The deadline cannot go much above 240 s because the cron's own call is cut off at 280 s.
3. `[company-source] ingestion memory {...}`: `peak_rss_mb` below the guard's soft line (358 MB; the cold pull of 01:04 UTC peaked at 278.4 MB, the pulls before Release 29 at 290 to 308 MB) and `skipped_for_memory` 0.
4. `[company-source] ingestion http {...}`: `rate_limited` stays 0. Seven of the eleven boards sit on shard wd1, which now carries 16 of our boards (it carried 9); it is still asked 4 requests at a time, 100 ms apart. If `rate_limited` rises, `top_rate_limited` names the hosts: switch the smallest new wd1 boards off first (Flex, PayPal, UiPath).
5. `[company-source] ingestion scope {...}`: `applied` rises by about 10 (Walmart, Micron, Broadcom, Wells Fargo, Capital One, Thomson Reuters, Flex, KONE, Intel and PayPal are asked for our countries only) and `fallback_reasons` gain one `no_gain`, UiPath (a 70-role board, read in full). A new `first_page_mismatch` or `scoped_total_low` on one of the eleven is a board whose filter behaves differently from the tape's reading: it is paged in full that hour (Release 24 behaviour), which costs requests, not correctness.
6. `[company-source] ingestion failures {...}` (Release 30): the line should be gone. It is written only when a company could not be read, and NXP, the one name it carried since 7 Nov 2026, is switched off in this release (Walmart's old address, `wd5`, answers 422; the new entry uses `wd504`). A name that appears and stays for a day is a board to look at (5j).
7. `[company-source] ingestion roles {...}`: `jobs_on_board` rises by the size of the new boards; a `sharp_drop` in `closure_skipped` is a board that listed fewer than half the roles it did at its last complete pull (the roles of that company are then not closed that hour). One appeared at 02:04 UTC on 8 Nov (the log does not name the company; a drop is recorded once, because the next pull compares with the smaller figure). It is not expected on a board that was only just added: its first complete pull closes nothing.

**Next step, not done yet.** The second wave, held back so the effect of these eleven on the 240-second pull can be seen first: Hitachi (48 list pages; India 750), KBR (26), Salesforce (13), Bolton Clarke (12), Commonwealth Bank of Australia (11), NBN Co (5), Vanderlande (4), Boeing (3) and Allens (3), 125 list pages in all. Before adding any, measure the board again (`npm run probe:workday-board`, two requests at most) and read two pulls after this release in which `skipped_companies` is small.

**Roll back.** Remove an entry or set `"enabled": false` with a `disabled_reason` (a registry change, so a deploy); the roles it stored are closed by the 48-hour backstop. Deploying the previous commit removes all eleven and switches NXP back on. No setting to change.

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
- **SLA:** the public promises, which live in `BUSINESS.policy` (`packages/seo/business.js`): a first reply to support within 2 working days (Monday to Friday, 09:00 to 21:00 IST), grievances acknowledged within 24 hours and resolved within 15 days, privacy requests answered within 30 days. Change them there and the public pages follow; this line only repeats them, so update it if they change.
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
- [ ] The Status page (/status) shows the website and the database as answering (it checks both when opened; it no longer carries fixed “Operational” rows)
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
