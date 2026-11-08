# Job Ingestion Architecture (Round 16 design; Round 23 partial implementation)

Status: **partially implemented as of Round 23.** This document was
originally written (Round 16) as design-only. The comprehensive job
search + career-source coverage audit (Round 23) implemented a first,
intentionally small slice of it — see `services/jobs/sources/` — while
most of the document below still describes work not yet built. Per the
Critical Honesty Rule that round operated under, here is exactly what
changed:

**Implemented (Round 23), verified live against real third-party APIs:**
- `services/jobs/sources/adapters/{greenhouse,lever,ashby}.adapter.js` —
  three reusable adapters (one per ATS platform, not per company),
  verified against real live companies (Airbnb/Stripe/Pinterest/Dropbox/
  Robinhood/Coinbase/Asana on Greenhouse, Palantir on Lever, Ramp/Notion/
  Linear/Vanta/OpenAI on Ashby — see `services/jobs/sources/registry.json`
  and `tests/jobs/company-source-adapters.mjs`).
- `services/jobs/sources/canonical-job.js` — the canonical job schema this
  document proposes below (Part 7 of the audit), actually implemented.
- `services/jobs/sources/company-source.service.js` — a real, persisted
  ingestion pipeline (Mongo collections `ingested_company_jobs` and
  `company_source_sync_state`) with genuine first_seen_at/last_seen_at/
  last_verified_at/status tracking and a staleness sweep — see
  `tests/jobs/company-source-ingestion.mjs`.
- `POST /api/cron/ingest-company-jobs` (CRON_SECRET-protected) and
  `.github/workflows/hourly-company-source-ingestion-validation.yml` —
  an hourly trigger targeting the validation deployment only, fully
  independent of the existing preview cache-warmup schedule. Requires one
  manual step this session could not perform: a human must add the
  `VALIDATION_CRON_SECRET` GitHub repository secret (see that workflow
  file's header comment) before this actually starts firing hourly.
- `GET /api/jobs/sources/coverage` and `npm run coverage:report` — honest,
  live coverage reporting (never a static claim) for Part 5/13 of the
  audit.
- Direct-source jobs are merged into `/api/jobs/search` results
  (`services/jobs/jobs.service.js`), preferred as canonical over an
  aggregator duplicate of the same job, and shown with a genuine
  "Official company source · Verified Xm ago" badge on the Jobs page
  (Part 9) — never a fabricated freshness claim.

**Verified direct Fortune 500 coverage as of Round 23: 2 / 500** (Airbnb,
Coinbase — both confirmed via web search against Fortune's own 2025 list;
see `services/jobs/sources/registry.json`'s `fortune500` field). The other
11 registry companies are verified-working direct sources but not
confirmed Fortune 500 members — most large, legacy Fortune 500 companies
run Workday, iCIMS, SuccessFactors, Taleo, or a custom ATS, none of which
this round implemented an adapter for (see "Not implemented" below and
`scripts/report-fortune500-coverage.mjs`'s own output for the live number).

**NOT implemented — still exactly as this document originally described,
i.e. design only:**
- SmartRecruiters, iCIMS, Workday, and "other official ATS" adapters (the
  remaining platforms in the audit's priority list) — these are
  significantly more heterogeneous (many require per-company auth tokens
  or negotiated API access rather than a single public no-auth endpoint
  the way Greenhouse/Lever/Ashby's job-board APIs work), and building them
  for real, verified companies was out of scope for this round's time.
- Individual official company career APIs/feeds outside the three ATS
  platforms above.
- Progressive/automated expansion of the registry toward the full Fortune
  500 (today it only grows by a human manually verifying and adding an
  entry — see `registry.json`'s own header comment for the verification
  bar a new entry must clear).

The rest of this document (below) is the original Round 16 design and
should be read as aspirational/future context, not a description of what
exists — cross-check any specific claim below against `services/jobs/
sources/` before relying on it.

## Release 16 (Nov 2026): live roles only, the newest 60 days, one pull every 3 hours

What was asked for: show only roles that are still open **and** were posted in the last 60 days (30 at
first; replaced by 60 after roles older than 365 days turned up on the site), remove everything older
from our data so storage is not wasted, and pull new listings once every 3 hours. Apply stays tracked on
our side, exactly as before (the Jobs page creates the in-app application first; the employer's page opens
only from the application workspace). Everything below is in `services/jobs/sources/`,
`services/maintenance/` and `app/api/[[...path]]/route.js`; tests are listed at the end.

### The rules

**1. The window: 60 days** (`job-age-policy.js`, one pure module used by ingestion, search, the sweep and the
aggregator results). `JOB_MAX_AGE_DAYS` sets it (default 60, clamped to 14-365, anything unreadable means 60).
- A role the employer dated is judged by that date. A date in the future counts as "now".
- A role with **no date** (some Workday boards, a failed detail call) used to be stamped "posted today" on every
  run, so it could never age out. It is now stored with `date_unknown: true`; its `posted_at` is only the
  first-seen placeholder, written once and never re-stamped, and the window is judged by `first_seen_at`.
  Readers see that date with `posted_date_estimated: true`; the Jobs page says "first listed 12d ago" and the
  role never gets the "Hiring Fast" badge.
- A date that cannot be read, or is implausible (before the year 2000: `0001-01-01`, `1970-01-01`), counts as
  **no date**, never as ancient: a broken field must not make a live role disappear.
- Ingestion does not store a role that is already too old (`skipped_too_old`). Search hides a role the moment it
  ages out (index scan and the final lookup both re-check the window), before the sweep deletes it.

**2. Closure: only live roles.** Right after a **successful** pull of one company, a role of that company that
was missing from the previous successful pull as well becomes `stale` (about 3-6 hours after it left the
careers page). Never closed by: a failed or skipped pull (not evidence), the first successful pull of a company,
an empty answer, or a sharp drop (the board had more than 20 roles and now has fewer than half). A role that
returns is revived by the normal touch on the next pull, so a wrong closure costs one pull interval at most.
The old global rule (not seen by any pull for 26 hours) stays only as a **48-hour backstop** for companies that
are no longer pulled at all.
- **Capped sources (Release 16, superseded in Release 17):** Workday and SmartRecruiters listed at most 100 roles
  per company per pull, so a role outside that cap looked "absent" and was closed like any other. Release 17
  pages the whole in-window list instead; a pull closes roles only when it saw that whole list (see the next
  section: "complete" and "partial" pulls).

**3. Retention: what is deleted.** The hourly housekeeping (`retention.service.js`) deletes (a) any role outside
the window, whatever its status, and (b) closed (`stale`) roles not seen for more than **2 days** (was 14).
Bounded: 20,000 deletes and 20 seconds per run, so a large backlog drains over a few hours;
`RETENTION_SWEEP=dry-run` logs what would be deleted and deletes nothing (`off` disables it).
Saved jobs, favorites, recently-viewed and applications keep their own **snapshot** of the role, so deleting
a listing never breaks them.

**4. The pull: every 3 hours, decided by the app** (`pull-schedule.js`). The Render cron stays **hourly**
(reminders and housekeeping must stay hourly). On each call the endpoint runs the housekeeping, then asks the
gate whether a pull is due. If not: `200 { ok: true, skipped: true, reason: "not_due", next_due_at }` and
nothing else happens (the cron log says `SUMMARY ingest=skipped ...`).
- One document, collection `job_pull_state`, `_id: "company-ingestion"`: when the last pull started, how it
  ended, a few counters.
- Due when: no document; the last pull started more than `INGEST_EVERY_HOURS` x 60 - 10 minutes ago (170 for the
  default 3; the 10 minutes absorb the cron's jitter); the last pull failed or never finished and started more
  than 45 minutes ago (retried at the next hourly firing); or the start time is unreadable or in the future.
- The claim is one atomic upsert, so two simultaneous calls start one pull. If the gate itself breaks, the pull
  runs anyway (it fails open).
- `INGEST_EVERY_HOURS` (1-24, default 3); `1` restores an hourly pull. To pull right now, delete the document:
  `db.job_pull_state.deleteOne({ _id: "company-ingestion" })`.

**5. Aggregator results** (Adzuna, Remotive, Jooble, ...; fetched live, never stored) follow the same window by
the provider's own date, but only a date that cannot be misread (ISO dates, epoch numbers); anything else is
kept. A provider's date within two minutes of the request is the "now" every provider stamps when its source
gave none, so it is never shown as a posting date.

### What you can see

- Web logs: `[company-source] ingestion roles {...}` (roles on the boards, skipped as too old, undated, closed,
  backstop closures), `[pull-schedule] claimed run ...` / `not due ...` / `run ... finished`,
  `[retention] sweep ...` (rule `aged_out_of_window` and `closed_listings`), `[db-usage] report ...`.
- `job_pull_state`: `last_started_at`, `last_status`, `last_ok_at`, `last_error`, `last_summary`.
- `GET /api/jobs/sources/coverage`: per company `jobs_on_board`, `jobs_skipped_too_old`, `job_count`.

### Known limits (deliberate)

- An undated role that is deleted after 60 days and listed again later reappears as new (its first-seen date restarts).
- If a company's careers page is unreachable for more than 2 days, its roles are closed (48 h backstop) and then
  deleted; they come back as new roles on recovery.
- The closure step scans the collection by `source`, `status` and `last_seen_at` (the collection has only the
  default `_id` index). One index on those three fields would make it cheap if the collection grows.
- `INGEST_EVERY_HOURS` is rounded up to the next hourly firing of the cron.

Tests: `test:job-age-policy`, `test:company-source-window`, `test:company-source-closure`,
`test:job-pull-schedule`, `test:job-search-window`, `test:job-search-coverage`, `test:maintenance`,
`test:cron-ingest-company-jobs-production`, and `test:release16-real-mongo` (the same flows against a real
MongoDB scratch database; it skips itself when none is running).

## Release 17 (Nov 2026): every role in the window, and a polite client

**Why.** Release 16 read at most 100 roles per Workday / SmartRecruiters company (30 companies of the registry), so
the roles of a big employer past position 100 never appeared. And a burst of requests to the employers' APIs
earned HTTP 429 / 5xx / timeouts: some companies failed most runs (Fiserv 11 of the last 18 runs, GM 9, Ingram
Micro 8, Humana 2, Nike 1). Two changes, two commits: the HTTP client first, then the paging.

**1. A polite, resilient HTTP client** (`services/jobs/sources/http-retry.js`, used by all five adapters).
- One limiter per host (all Workday tenants of a shard share one): a cap on requests in flight and a minimum gap
  between starts. Defaults: Workday shard 4 in flight / 100 ms, SmartRecruiters 6 / 40 ms, the one-request
  boards (Greenhouse, Lever, Ashby) 4 / 0 ms. `COMPANY_SOURCE_HOST_MAX_INFLIGHT` and `COMPANY_SOURCE_HOST_SPACING_MS` override every host.
- 429, 502, 503, 504 and timeouts are retried (`COMPANY_SOURCE_HTTP_RETRIES`, default 3, `0` = off) with
  `Retry-After` honoured (seconds or a date, never more than 30 s), otherwise exponential backoff with jitter,
  and never past the company's deadline.
- A host that says 429 or 503 puts every other request to it on the same cooldown and gets its spacing doubled (up
  to 8 x) until it has answered 10 requests in a row cleanly. The company order of a run is interleaved by host,
  so one shard is not hit by all its tenants at once.
- Every company result carries `retries`, `rate_limited`, `backoff_ms`; the run has an `http` block and an `ingestion http` log line.

**2. Paging the whole in-window list** (`listing-window.js`, `adapters/workday.adapter.js`, `adapters/smartrecruiters.adapter.js`).
- Workday lists come 20 per page (its hard limit) with only a day-coarse label ("Posted 5 Days Ago", "30+") and the
  requisition id; SmartRecruiters lists come 100 per page with an exact `releasedDate`, strictly newest first.
  The service passes each adapter the roles we already store for the company (one query per run, a few fields
  per role). A listed role that matches its stored copy (same id, same title, same location, date inside the
  window) is **not fetched again**: one list entry, no detail call; the pull only stamps it "seen now".
- Reading stops when the 60-day boundary is behind us, but only when that is **proven**: the order of the list
  is checked on what was actually read (Workday lists are only mostly newest-first: Adobe's is not, T-Mobile's
  restarts at "Today" at position 2,000), and then sampled with sentinel pages (the page after the stop point,
  a third, two thirds, the last one). Any doubt means reading on, up to the listing ceiling.
- Budgets keep one employer, one run and one pull bounded: new roles fetched in full per company per run
  (`WORKDAY_DETAIL_BUDGET_PER_RUN`, `SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN`, 150), per run
  (`COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN`, 2,500), listing ceilings per company
  (`WORKDAY_MAX_LISTINGS_PER_COMPANY` 2,000, `SMARTRECRUITERS_MAX_LISTINGS_PER_COMPANY` 5,000), time per company
  (`COMPANY_SOURCE_COMPANY_BUDGET_MS`, 120 s) and per run (`COMPANY_SOURCE_RUN_DEADLINE_MS`, 180 s; the cron's own
  limit is 280 s). Newest roles are fetched first; the rest wait for the next pull, and the company order rotates
  every 3 hours and puts companies that have waited too long first (see 4), so the same ones do not always wait. A
  role that is stored and unchanged is always kept alive, even when the budget is spent.
- `WORKDAY_MAX_JOBS_PER_COMPANY` / `SMARTRECRUITERS_MAX_JOBS_PER_COMPANY` still work, as an optional ceiling on the roles
  stored per company (unset = none).
- **Storage guard:** `JOB_STORE_MAX_ROWS` (30,000; `0` = off). Atlas M0 holds 512 MB and a stored role is about 7 KB.
  At the cap new roles are refused (one `STORAGE CAP REACHED` log line per run), roles already stored keep being refreshed.

**3. Complete and partial pulls decide closure.** A paging company's pull is **complete** when it saw its whole in-window
list. A pull that stopped early (budget, deadline, a 429 that did not clear, a listing ceiling, the storage guard,
a failed list page) is **partial**: it stores and refreshes what it reached, closes nothing
(`closure_skipped: "incomplete_pull"`) and does not move `last_complete_sync` in `company_source_sync_state`, so the next
complete pull compares with the start of the last complete one, never with a partial one. A company that never
becomes complete (a board larger than its listing ceiling) never closes roles; the 48-hour backstop is then the only net.

**4. Who starts first** (`services/jobs/sources/run-order.js`, used by `ingestAll()`). A pull is a queue of companies
and the memory guard, the detail budget or the run deadline can stop it before the queue is empty; whoever is at the
back goes without. The 3-hourly rotation of the queue moves the start but knows nothing about who was actually pulled,
so on a busy instance the same companies could be left out again and again, their roles would stop being refreshed and
the 48-hour backstop would close them. The queue is therefore ordered by waiting time: a company whose last *attempt*
(`last_attempted_sync` in `company_source_sync_state`) is older than 1.5 pull intervals (4.5 hours by default) is
**overdue** and starts first, the longest-waiting first (a company never attempted counts as the longest); everyone
else keeps the rotated order. A company that a stopped run skipped writes nothing, so it becomes overdue; one that was
tried and failed does not (its next turn is its normal one). Hosts are still kept apart: a company is not started right
after others of its host while another host is found within the next 8 places. One read of the (small) sync state per
run; with no sync state, or if it cannot be read, the order is the rotated one. The effect, with a pull that always
stops after 60% of the companies: without the rule the same 40% are never pulled; with it every company is pulled at
least every second pull (`test:company-source-run-order`, section F of `test:release17-real-mongo`).
`COMPANY_SOURCE_OVERDUE_FIRST=off` switches it off; `COMPANY_SOURCE_OVERDUE_AFTER_MS` (tests, benchmark) sets the age.

**4b. Quick boards first (Release 19).** The rule above orders the overdue companies by waiting time alone, and that is
not enough when boards differ a thousandfold in cost. A Greenhouse, Lever or Ashby board is one request (a second or
two); a Workday or SmartRecruiters board pages its list and, while it is being filled for the first time, fetches up to
150 details (about a minute of a worker). On 4 Nov the live pulls started 62, 30 and then 11 of the 140 companies, with
memory and CPU idle: the 54 paging companies had waited longest, took all four workers for the whole run deadline, and
the 86 quick boards behind them were never reached. The clock, not memory, was the limit (about 8-10 requests a second
in all). Among the overdue companies the order is now four blocks, longest-waiting first inside each (never attempted
counts as longest): **urgent** (last attempt known and older than 24 h, quick or paging), the **lead** (the single
longest-waiting paging company, so that every pull makes progress with the paging group whatever happens), the **quick**
boards, the rest of the **paging** boards. Each block is spread by host on its own. The quick boards need about a minute
of all four workers together and are not overdue again for 1.5 pull intervals, so the tax on the paging boards is
bounded (about 6-9% fewer paging starts in the model below). The urgent block is the safety net: if runs are cut so short
that the quick group alone fills them, a paging company that has been pulled before still cannot wait past a day (the
48-hour backstop would close its roles). What it does not promise: a paging company that was *never* attempted has no age
and can only rely on the lead (one per pull) while pulls stay that short; in a healthy run it starts within the first
minute anyway.

Model (`tests/jobs/company-source-run-order.mjs`, section F: 4 workers, a quick board 1.5 s and a paging board 65 s
for ever, the worst case; real paging pulls get cheaper once a board is filled, because known roles cost no detail call):
longest gap between two pulls of one board, Release 17 order against Release 19 order. Hourly pull, 240 s deadline:
quick 4.9 h -> 2.0 h, paging 4.0 h -> 4.0 h. Three-hourly pull, 180 s deadline: quick 18 h -> 6 h, paging 15 h -> 18 h.
Companies started per pull: 31-59 -> 93 and 25 on alternate pulls (hourly). Pulls cut to 30 companies: paging boards that
were pulled before stay within about a day (27 h), quick 15 h (Release 17 order: 21 h and 18 h, evenly).
`COMPANY_SOURCE_CHEAP_FIRST=off` puts the order of Release 17 back (and there is then no urgent block);
`COMPANY_SOURCE_URGENT_AFTER_H` (hours, default 24, never less than twice the overdue age; `off` removes the block).
The `ingestion queue` line and the run result's `queue` block now also carry `urgent`, `urgent_after_h`, `cheap_first`.

**5. How long the memory guard waits** (`memory-guard.js`, `resolveRunLimits()` in `listing-window.js`). The web
service has 512 MiB. When the process is already large (its resting size is above 70% of the limit, which is normal on
a long-lived instance because V8 and glibc keep freed pages), the guard starts companies one at a time, and a new
admission waits for the company in flight to finish. In Release 16 the wait was 60 s, right for a company that is
done in seconds. A paging company (Workday, SmartRecruiters) may be in flight for its whole 120 s budget, so with 60 s
the guard gave up on a healthy run (`wait_budget_exhausted`) and skipped the rest of the queue. The wait is now the
company budget plus 15 s, 135 s by default (`COMPANY_SOURCE_MEMORY_WAIT_MS` sets it, minimum 1 s); only a company that
overstays its own deadline can still trip the guard. Waiting adds no memory: while an admission waits, nothing new is
started, so the peak stays what it was.

**What you can see.** `[company-source] ingestion http {...}`, `ingestion paging {...}` (companies complete / partial,
`partial_reasons`, list pages, details fetched / skipped / deferred, detail budget used, run deadline, store rows and
cap), `ingestion queue {...}` (only when some company was overdue: how many, how many never attempted),
`STORAGE CAP REACHED`; in `job_pull_state.last_summary` the same counters (`http`, `paging`); per company in the
run result `listings`, `details_fetched`, `details_skipped`, `partial`; the run result also has a `queue` block.

**Known limits (deliberate).**
- A stored role's description is not read again while its list entry is unchanged (title, location, date): if an
  employer edits only the description, the stored text stays until the entry changes or the role is stored anew.
- The first pulls after the deploy catch up in steps (at most 150 new roles per company per pull, 2,500 per run):
  expect "partial" companies for a few pulls, then "complete".
- Workday's list label stops at "30+ days", so a listing older than 30 days needs one detail call to learn its exact
  date. A role found to be older than the window is not stored, so it is looked at again on every pull: a few calls per
  company at the window boundary, more for a tenant whose list is not in date order (Adobe-like), which spends part of
  its detail budget. (Remembering the ids of roles already judged too old would remove this cost; not done yet.)
- For a paging company `jobs_on_board` and `job_count` count the roles seen on the list inside the window (fetched
  plus already stored), not every listing the employer has.
- A board with more listings than its ceiling (CVS Health on Workday; Bosch and JYSK on SmartRecruiters may too) never
  becomes complete.
- **A large web process makes some pulls partial.** The web service has 512 MiB, and a long-lived process rests at
  about 300 to 390 MB, above the guard's 70% line (358 MB). Then the guard runs the pull one company at a time, and the
  180 s run deadline, not memory, decides how many companies one pull reaches. Offline benchmark (512 MB limit, the
  registry's 140 companies with 54 of them paging, fake employers, five pulls 3 hours apart in one process): the pulls reached 140, 140, 86,
  140 and 133 companies. What a pull did not reach went first in the next one (all 54 after the pull that stopped at
  86); every company was attempted 4 to 5 times in the five pulls, none was left out, the longest wait was two pulls,
  and the memory guard never skipped a company. The process peaked at 416 MB (the guard's hard line is 450 MB).
  Before the 135 s wait and the queue rule the same benchmark gave 140, 140, 83, 14, 140 (queue rule only) and
  140, 69, 140, 73, 75 (neither), with companies waiting three pulls. Fake employers are not real ones, so read this as
  the shape of the behaviour, not as a forecast. On the live instance watch `ingestion paging` (`run_deadline`),
  `ingestion queue` and `ingestion memory` (`skipped_for_memory`, `throttled`, peak RSS and heap). If pulls stay
  partial run after run, a company's refresh stretches from 3 hours to 6 or 9.
  **Correction (4 Nov, live):** the first live pulls were limited by the clock, not by memory (peak 251 MB against the
  guard's 358 MB, CPU about 4%): four workers, about 8-10 requests a second, a paging board worth about a minute of a
  worker while it is first filled. The remedy is not a bigger instance. It is (1) the quick-first order (4b), (2) while
  the first fill is under way, `INGEST_EVERY_HOURS=1` and a longer `COMPANY_SOURCE_RUN_DEADLINE_MS` (240000, the cron
  call is cut off at 280 s), then back to 3 hours once every board refreshes within one pull.

Tests: `test:http-retry`, `test:listing-window`, `test:company-source-paging`, `test:company-source-run-order` (the
queue rule, including a deterministic starvation campaign), `test:release17-real-mongo` (the whole flow against a real
MongoDB scratch database with fake 450-listing Workday and 300-listing SmartRecruiters boards, including the queue
rule against real sync-state documents; it skips itself when none is running), plus the edited
`test:company-source-memory-guard` (it also checks the guard's wait). `test:company-source-adapters`
is the manual live check; it is not part of any automated run.

## Release 22 (Nov 2026): India, Australia, the UK and the UAE only; and a search cache that cannot fill the memory

**Why.** Two production facts of 5 Nov 2026. (1) The 36,000-role storage cap was reached at the 05:00 UTC pull (2,850 new roles refused) and
the 06:00 pull refused 5,353 more; about nine of every ten stored roles belong to countries nobody on the site searches in yet. Gaurav's
instruction: "get only India, Australia, London, UAE jobs into our portal as of now, other countries we will plan later when we have traffic".
(2) At 04:42:10 UTC the web process died of a JavaScript heap out of memory (Render `server_failed`, restart, about 3.5 minutes of 502s on and off):
`jobs.service.js` kept every search it had answered in a `Map` of up to 500 entries, each holding a whole merged result set (roughly 5 to 12 MB),
with no limit in bytes, and one live board (Arbeitnow, a 5.6 MB JSON body parsed afresh on every miss) tipped it over. Nothing leaked; the cache simply
had no byte limit. The evidence is written at the top of `services/jobs/search-cache.js`.

**1. The region rule** (`sources/job-region-policy.js`, names in `sources/job-region-places.js`). A role is judged by the text of its location: it
names a place of an allowed country (a country, state, city or business district: "Bengaluru", "Pune, MH, India", "London", "Canary Wharf", "Dubai",
"NSW") = **in**; names no place at all ("Remote", "Anywhere", empty) = **unplaced**, kept by default; names only places that are not allowed
("Austin, TX", "Dublin, Ireland", "Remote - USA") = **out**; has words nobody can place ("Corporate Park Phase 2") = **unknown**, dropped and
counted (it is a whitelist: an unknown name never lets a role in). Where it applies, one call to the policy file each time:
1. ingestion (`company-source.service.js`): an out-of-region role is not stored and not refreshed, exactly like a role older than the age window.
   One already stored stops being re-seen, is closed by the closure rule after two complete pulls, and is deleted by the retention sweep two
   days later. The board's size for the closure rule is counted **before** the filter, so the sharp-drop and empty-pull checks are unchanged;
2. the paging adapters (Workday, SmartRecruiters): the list entry says where the role is, so an out-of-region role costs no detail call.
   SmartRecruiters trusts its structured country code first. Region-skipped Workday roles stay neutral for the 60-day early-stop tracker
   (they are never fetched, so they carry no exact date; counting their day-label would reset the run of proof and the early stop would never fire).
   A list entry that cannot be judged ("2 Locations", an unreadable name) still costs one detail call; if the service then drops the role it is
   remembered for 24 hours (`sources/region-dropped-cache.js`: at most 20,000 roles, in the memory of the web process, empty after every deploy), and the
   adapters treat it like a role whose list entry names another country: no detail call, no budget, still counted as listed. Without this memory the same
   roles would be fetched again every hour and eat the per-company and per-run budgets;
3. search over what is stored (`job-search-index.js`): a stored role outside the regions is never indexed, so it leaves the results at once;
4. the live boards fetched on each search: their roles go through the same test **before** they are cached; a board that cannot have a role of an
   allowed country (USAJOBS, Arbeitnow; Reed only while the UK is offered) is not asked at all (`skipped_region`); a search for a country that is
   not offered (or whose name nobody can read: `u`, `12`, `Un ited`) asks nobody, answers empty with `_meta.region.notice`, and is handed back to the
   person (`work_done` false: no plan use is taken). That decision is made before the cache and before the limiter, so such a search can neither fill
   the cache nor wait in the queue (`_meta.cache` says `skip`, and nothing is cached); an empty country box is not a country and searches as before;
5. the location picker (`/api/locations/meta`, `/api/locations/cities`) offers only the allowed countries and their states.

**How a location text is read** (`job-region-policy.js`; the word lists are in `job-region-places.js`, and every rule below has a test in
`tests/jobs/job-region-policy.mjs`). Only the first 300 characters are read. The text is cut into alternatives at `;`, `|`, line breaks, bullets, `&`,
a slash with spaces around it and the words "and" / "or"; the role takes its best alternative (in beats unknown, unknown beats out, out beats unplaced), so
"Remote - USA or London" is in. Inside an alternative, names of up to four words are matched, longest first, with accents ignored. A two-letter code
(`TX`, `NSW`, `MH`) counts only when the text also has a lower-case letter ("Pune, MH" yes, "PUNE, MH" no). A foreign state, province or country
that follows a place of ours which other countries share (Hyderabad, Sydney, Perth, London, Cambridge) turns the role **out** ("Hyderabad, TX",
"London, Ontario", "Perth Amboy, NJ"); a name nobody else has (Mumbai, Bengaluru, Dubai, Canberra, the Indian and Australian states) is never turned out
by what follows it (`CLEAR_NAMES`). Thirteen two-letter codes are a state of the US or Canada **and** of one of our countries (AR, AZ, CT, GA, IN, LA, MN, NL,
OR, SK, TN, UT, WA; `AMBIGUOUS_STATE_CODES`): after a place no list knows they make the role **unknown**, never out (so the purge never deletes it), and they
do not turn out a name that is clearly ours ("Hobart, IN" stays in; "Remote - IN" is unknown: Indiana or India). England, Scotland and Wales are also small US
towns: they count as the UK unless a US state follows (`TOWN_COUNTRY_NAMES`). Text in a script we cannot read (Hindi, Arabic, Chinese ...) with no Latin place
name in it is **unknown**.

| Setting (web service) | Default | Meaning |
|---|---|---|
| `JOB_REGIONS` | `IN,AU,GB,AE` | Country codes offered (UK = GB, UAE = AE). `ALL` (also `OFF`, `ANY`, `NONE`, `WORLD`, `WORLDWIDE`, `GLOBAL`, `*`) switches the rule off, and the purge with it. An unreadable value means the default: a typo can neither empty the site nor open it. |
| `JOB_REGIONS_KEEP_UNPLACED` | on | `off` drops a role with no place in its text ("Remote") too. |
| `JOB_REGIONS_PURGE` | `dry-run` | `dry-run` counts the stored roles of other countries and logs it (`[region-purge]`), deletes nothing; `on` deletes them; `off` does nothing. Anything unreadable means `dry-run`. |
| `JOB_REGIONS_PURGE_MAX_PER_RUN` / `JOB_REGIONS_PURGE_TIME_BUDGET_MS` | 6000 / 8000 | Deletes per hourly run (100 to 20,000) and the time box of the scan (1 to 30 s). |

To add a country later: write its place names in `job-region-places.js` (STRONG / WEAK), add its code to `REGION_CODES`, list it in `JOB_REGIONS`. Nothing else changes.

**2. The purge** (`maintenance/region-purge.js`, run by `maintenance.service.js` at the start of the hourly request, after the retention sweep). Without it the
out-of-region rows keep filling the cap for about two to three days after the deploy, so new roles of the four countries are refused meanwhile.
It deletes data, so it is a dry run until `JOB_REGIONS_PURGE=on`. It may delete only a role judged **out**: never one that is in, never one with no place,
never one whose place is unreadable. The delete repeats the location text next to the ids, so a row rewritten since the lookup survives. A tripwire:
nothing is deleted until at least one role has been judged **in** in the same run (proof that the rule recognizes the four countries; roles with no place or an
unreadable place prove nothing, because a broken word list would leave exactly those). A run that holds as many roles to delete as it may delete in one run
without one judged in, or that scans 1,000 roles or more, finds some out and none in, says so and deletes nothing (the dry run flags it too). Deletes go in
slices of one batch (500 ids) with a 50 ms pause, also the roles held back until the first one judged in turned up; a run that is out of time stops between two
slices (`timeBudgetExhausted`, `complete: false`) and the next hourly run carries on. The `[region-purge]` line carries the counts, up to five unreadable
location texts (`unknownSamples`: names to add to `job-region-places.js`) and up to eight distinct location texts of roles judged out (`outSamples`, picked by a
hash of the text, so they are a fair picture of what would go whatever the order of the store): read them in the dry-run line before switching the purge on.
Saved jobs, favourites and applications keep their own copy of a role.

**3. The search cache** (`search-cache.js`). A least-recently-used cache with a budget in estimated bytes, an entry cap, a time-to-live and a heap-pressure
check (above 72% of the heap limit the cache empties itself and keeps nothing until it recovers); a result set that cannot be kept is still returned. Identical
searches that arrive together share one fetch; at most two provider fan-outs run at once. `_meta.cache_stats` keeps `hits`, `misses`, `size` and adds `bytes`,
`max_bytes`, `evictions`, `flushes`, `refused`.

| Setting (web service) | Default | Meaning |
|---|---|---|
| `JOB_SEARCH_CACHE_MAX_MB` | a tenth of the V8 heap limit, 12 to 48 (about 26 MB here) | Estimated result data kept. |
| `JOB_SEARCH_CACHE_MAX_ENTRIES` | 60 | 1 to 500. |
| `JOB_SEARCH_CACHE_TTL_MS` | 3,600,000 | 60 s to 6 h (the old one-hour life). |
| `JOB_SEARCH_CACHE_HEAP_PRESSURE` | 0.72 | 0.4 to 0.95: share of the heap limit above which the cache empties itself. |
| `JOB_SEARCH_CONCURRENCY` | 2 | 1 to 8 provider fan-outs at once. |

**What you can see.** `[company-source] ingestion region: ...` (how many roles were left out for their country and how many for an unreadable place, with up to five
sample texts: a name missing from `job-region-places.js` shows up here), the run summary's `roles.region`, `roles.jobs_skipped_out_of_region`, `roles.jobs_region_unknown`,
per company the same counters in the result and in `company_source_sync_state`, `[job-search-index] refreshed ... N stored roles outside the regions offered left out`,
`[region-purge] {...}` once per hourly run, and `_meta.region` / `_meta.cache_stats` in every search response.

**Known limits (deliberate).**
- A role listed in several places is judged on its primary location only: Workday (the list entry shows one place and "N Locations"; the detail call is used when
  the entry cannot be judged), and Lever, Ashby and Greenhouse (one location field is read; Lever's `allLocations` and Ashby's `secondaryLocations` are not). A role
  based in San Francisco that is also open in London is therefore dropped.
- A Workday or SmartRecruiters company whose list holds no in-region role older than the window, and of which we store none, is read to the end of its list on every
  pull (list pages only, no detail calls), because nothing proves where the 60-day line is.
- A place nobody could read is dropped and logged (`jobs_region_unknown`); ambiguous bare names (Cambridge, Oxford, Reading, Washington) are among them. The whole UK is
  offered, not only London. "Remote - APAC" and "Remote - EMEA" are in, "Remote - Europe" is out. "Remote - IN" is unknown (Indiana or India), so it is dropped but never
  purged. A name containing the word "and" is read as two places ("Tyne and Wear" is broken up). A list of names that includes a country of ours and one of another
  ("Sydney, Singapore", "Hyderabad, Singapore") is out; a slash without spaces ("Mumbai/Singapore") is not a separator.
- Text written entirely in capitals cannot use two-letter codes ("LONDON, ON", "BIRMINGHAM, AL" are kept). Small US towns named after places of ours that are
  not in the lists ("Hobart, IN", "Madras, OR", "England, AR", "Scotland, CT") are kept. Street names that carry a country name are handled only for the listed
  London and Sydney phrases.
- Only the first 300 characters of a location text are read.
- The dropped-role memory is per process: a second web instance, or a restart, starts empty and pays one extra round of detail calls.
- The fallback read `getActiveJobs` (used only when the search index is switched off or failed) takes the first 1,000 live roles in natural order and applies the region test afterwards, so while many stored roles belong to other countries it can show fewer than 1,000 roles. The normal path, the search index, tests the region before ranking and is not affected.
- The live board "adzuna" labels non-Indian salaries in USD; a role of one of our four countries other than India shows its pay with that label.
- The picker's "Worldwide" entry stays and returns only roles of the offered countries (with the notice when a country is asked for).
- USAJOBS and Arbeitnow are not asked while their countries are not offered.

Tests: `test:job-region-policy`, `test:company-source-region`, `test:company-source-region-paging`, `test:region-purge`, `test:search-cache`,
`test:search-region-service`, plus the older suites that now run with `JOB_REGIONS=ALL` (they test mechanics with fake roles in many cities).

## Release 23 (Nov 2026): a search for a place finds the roles of that place

**Why.** Measured on 6 Nov 2026 against Release 22 with tests of the shape in `tests/jobs/search-country-places.mjs`. The Jobs page sends the place a person
picked as plain text (`location=United Kingdom` for a country, `location=New South Wales` for a state, `location=Dubai` for a city) and the search kept a role
only when that text, or one of a few other names of it, stood in the role's own location text. A search for the UK found 3 of the 280 places the region rule
knows ("London, UK" yes, "London", "Manchester", "Edinburgh, Scotland", "Cardiff" no), the UAE found 1 of 47, Australia 5 of 85, India 70 of 329; a state found
only texts that held its own name; a picker city written with a qualifier ("Bangalore Urban", "Cochin", "City of London") found nothing. Those are exactly the four
countries the site offers, so a visitor who picked the UK, the UAE or Australia saw almost nothing although the roles were stored. The live boards' roles were thrown
out by the same test (`applyFilters`).

**What changed.** Nothing that is stored or kept: the region rule, the age window and the pulls are untouched. Only which of the kept roles a search for a place returns.
1. `services/jobs/place-match.js` (new) answers one question three ways, for stored roles and for live-board roles alike (`makeLocationMatcher(place, hint)`):
   a **country** is the region rule's reading of the role's text (`placeCountries()` in `job-region-policy.js`: it reads every alternative of the text against all four
   countries whatever `JOB_REGIONS` says, so what a search finds and what the site stores can never disagree about where "Sydney, NSW", "Perth, WA" or "London" is,
   and "London, Ontario" and "Birmingham, AL" stay out); a **state, emirate or nation** is found when the text names it (or another name of it: NSW, Orissa) or is read
   as a place of that country and names a place inside it; a **city or anything else** is found by its names, its other spellings (`PLACE_NAMES`), the picker's
   qualifier taken off ("Bangalore Urban" is Bangalore, but only when what is left is a place somebody knows) and the districts a board names instead of the city
   (Whitefield, DIFC). When the region rule or the picker's data knows the place, the text must also read as that country. The country the person picked
   (`country` in the request) settles a name two of the four share, whichever way the board wrote the text: "Perth" under Australia is Western Australia, under the UK
   it is Scotland, "Newcastle" under the UK is Newcastle upon Tyne and never Newcastle in New South Wales.
2. `services/jobs/place-names.js` (new) holds the word lists. `services/jobs/region-places.generated.js` is generated from the location picker's own data
   (`services/locations/data/cities.json`, `packages/locations/states.json`) by `scripts/generate-region-places.mjs` (`npm run generate:region-places`;
   `npm run check:region-places` fails when the file is out of date, and a test runs the same check under nine system languages: the file does not depend on the
   machine that made it), so the places a person can pick and the places a search finds come from one list. The generator drops names under four letters or over four
   words, numbers, foreign places, the names of other states, a few ordinary words that are places in the data ("South", "East", "Sector": `GENERIC_WORDS`), a name that
   two or more regions of one country share unless it is the famous one (`HOME_REGION`: Kota is Rajasthan's), and two small places that only get in the way of a big one
   (`DROP_FROM_REGION`: Newcastle in County Down against Newcastle upon Tyne, Dwarka in Gujarat against the Dwarka of Delhi that every board means); it corrects two quirks of
   the data (Northern Ireland's towns are filed under "North Yorkshire"; the UK's counties have no towns).
3. Wiring: `search-helpers.js` (`applyFilters` gives the matcher the original-case text's countries and the picked country), `jobs.service.js` (passes `country` on),
   `sources/job-search-index.js` (every row carries `cc`, the countries its text names, one shared string per answer; the picked country is part of the key of an
   in-flight search, so two countries never share an answer), `sources/company-source.service.js` (the fallback read uses the same matcher). `sources/job-region-policy.js`
   only gained `placeCountries()`; `sources/job-region-places.js` gained the two lists it reads (`AND_PLACES`, `STATE_NAMES`).
4. **Rollback:** `JOB_SEARCH_RANKING=legacy` (the existing setting) restores the old place test everywhere, index and live boards; nothing else needs to change.

**The independent review (6 Nov 2026).** A second reader ran the place lists over every picker city and over the 17,333 real role locations and reported nine findings;
eight were reproduced and fixed, one is a documented limit. Each was written first as a failing test (sections G and H of `test:search-country-places`, section 6 of
`test:search-place-service`, section 11 of `test:job-region-policy`):
1. *The picked country did not settle a shared name* ("Newcastle" under the UK also found Newcastle, NSW): the country the person picked is now a gate on the text's countries,
   and a typed name is read as itself ("Newcastle upon Tyne" is never widened by the shorter "Newcastle").
2. *"Tyne and Wear", "Perth and Kinross", "Jammu and Kashmir" were split at "and"* and read as Newcastle-or-Perth in Australia: the 32 names that hold "and" (`AND_PLACES`) are one
   place when the search reads a text. The rule that decides what is STORED still splits them, so nothing stored changed.
3. *A country the text names outright did not outrank the names beside it* ("Penrith, Cumbria, United Kingdom" was also Australian, "Sydney, New South Wales, Australia, APAC" also Indian):
   the name or code of a country settles the text, except for names nobody else has ("Dubai, Mumbai, India" still names two places).
4. *The picker's spelling was not the boards'* (Newcastle upon Tyne, Kingston upon Hull, Brighton and Hove, "Stratford-upon-Avon" against "-on-", Al Fujairah, Ar Ruways, Khawr Fakkan,
   Musaffah, and the council areas written "A and B"): linked in `place-names.js` and in the matcher (`upon`/`on`, the parts of an "A and B" name).
5. *A street is not a town* ("Hosur Road, Bangalore" was found by Tamil Nadu, 7 real roles; Dwarka in Delhi by Gujarat): a name directly followed by road, street, lane, avenue, highway and
   the like is a street (not "St", "Main" or "Cross": those are names too), and Dwarka is not in Gujarat's list.
6. *A text listing several places is judged as a whole* ("London, Ontario; Manchester, UK" is found by London under the UK): left as a limit, see below (none of the 17,333 real roles has that shape).
7. *A place called "constructor" crashed the matcher* (the word lists are plain objects): lookups ask the table whether it really holds the name.
8. *The generated file depended on the language of the machine* (a Czech or Slovak machine sorts "Ch" after "H"): fixed order, code-point comparison.
9. *Doc and tests*: the heap figure below was re-measured with the garbage collector exposed (the first figure was wrong), and the real-data claim is now a test over the saved data.
While testing the fixes one more rule turned up and is in: a name another country shares, followed directly by a STATE of a different allowed country, is a place of that state ("Canterbury, NSW" is
a suburb of Sydney, not the town in Kent; a clear city after a name does not do this: "London, Dubai" lists two places).

**Cost.** About 0.4 MB more heap for a 36,000-role index (10.64 MB before, 11.04 MB after, measured with `node --expose-gc` and a garbage collection either side; this includes the
remembered answer for each of the 3,669 distinct real texts) and about 0.1 s once per index refresh (first search 0.52-0.54 s before, 0.64-0.68 s after, on a busy machine). Speed of one search
over the same 36,000 roles (real location texts, quiet two-core machine, three runs): a search with no place 12-13 ms; a country or state search 14-20 ms the first time and 9-15 ms when the
same place is asked again (the answer for a place is remembered); a city search 8-12 ms. Before this release the same place searches took 3-7 ms, but they missed most of the roles (for example
12 hits for New South Wales where it now finds 241 in this test set), so the extra 5-15 ms is the price of finding them.
No change to what is stored, no migration, nothing to re-index (the search index refreshes itself in the background after ten minutes,
`JOB_SEARCH_INDEX_TTL_MS`, and is built afresh at every deploy).

**Known limits (deliberate).**
- A text that lists several places is judged as a whole: "London, Ontario; Manchester, UK" is found by a London search under the UK because the text names the UK somewhere. No real role has that shape (0 of 17,333).
- A text the region rule cannot read is not stored, so a search cannot find it: that includes the state codes VIC, TAS, ACT and NT on their own ("Hamilton, VIC"; "Brighton, VIC" reads as Brighton, England),
  and names the rule has no word for ("Burton-on-Trent" alone). Only three real texts contain VIC, all with "Australia".
- The picker's data lists the UK's counties and London boroughs but no towns under them, so a county is found only by roles that name it ("Maidstone, Kent" is under
  Kent, a bare "Maidstone" is not); the nations (England, Scotland, Wales, Northern Ireland) carry their cities. The UAE has 39 picker cities.
- A name that several states of one country share is kept only under the famous one ("Kota" is Rajasthan's), so a bare "Bilaspur" or "Richmond" is found by none of the state searches.
- Without a country (the Jobs page always sends one with a state or a city) "Perth" and "Newcastle" read as Australian, and a UK county without its country ("Newcastle, Staffordshire") may read as both;
  only the Indian state codes that are not ordinary words are read after a place (MH, KA, GJ, AP, TN, TG, TS, WB, RJ, not UP, OR, HR, MP); text written in capitals cannot use codes.
- Only a state RIGHT AFTER a shared name settles it: "Canterbury, Sydney, NSW" reads as both countries. A clear city beside a name lists two places, so "London, Dubai" is found under both the UK and the UAE.
- A text that starts with the name of a state ("Victoria Park, WA") is found by that state when it reads as Australian.
- "Tyne and Wear" alone is now read as the UK by the search, but the storing rule still does not keep a text with nothing else in it, so such a role is not stored.
- Dwarka is not in Gujarat's list (the one boards mean is in Delhi): a role in Dwarka, Gujarat is found under Gujarat only when its text says Gujarat.
- Place names the picker's data lacks (Stansted) match only through a country search or a district list (`PLACES_INSIDE`).
- A call of the matcher without the countries (`matcher(text)`) is the plain whole-word test of Release 17, which cannot tell "London" from "London, Ontario"; the Jobs page never uses it.

**Real data.** `tests/_support/real-job-locations-2026-11-05.json` holds the location text of the 17,333 roles (140 company boards) that the public job-board APIs returned on 5 Nov 2026 (3,669 distinct
texts, 17,332 with a text). Section H of `test:search-country-places` runs the claims over it: 4,321 roles read as roles of the four countries; no text is read as a country the storing rule would refuse
it for; every text the site stores as a place of the four is found by a search for at least one country; the real index and `applyFilters` return the same roles for 35 places; and the
real texts that the first version got wrong (Hosur Road, Dwarka) and the real Newcastles are answered right.

Tests: `test:search-country-places` (matcher, index, generated lists, the picker sweeps, the saved real data), `test:search-place-service` (the whole search through `jobsService.search()` with the region rule
on and off, stored and live roles, the index and the fallback read, the picked-country hint, the rollback switch, the review's findings end to end), `test:job-region-policy` (section 11, `placeCountries()`),
`check:region-places`; the older place tests in `test:role-family-search` pin the plain whole-word test.

## Release 24 (Nov 2026): more employers in the four countries, and the very large boards one at a time

**Why.** Two measurements on 6 Nov 2026, both made against the employers' own public job-board APIs from the sandbox.
1. *The registry could not grow safely without a yardstick.* The registry's comment since Release 17 said that boards over about 3.5 MB had been held back. They had not: of the 86
   Greenhouse, Lever and Ashby boards then in the registry nine were over 3.5 MB, the biggest (Carvana) 17.6 MB, the median 0.75 MB. One request returns the whole board and it is
   parsed in one go, so the size of the answer is its memory cost: a 13 MB answer is about +56 MB of heap and about +100 MB of RSS while it is held. The memory guard
   (soft line 358 MB, hard line 451 MB on the 512 MiB instance) looks at the process only when a company *starts*, so four large boards started in the same second were all admitted and grew together.
2. *Two of the largest boards gave nothing.* Carvana (17.6 MB, 1,703 roles) and DoorDash (7.4 MB, 437 roles) have no role in India, Australia, the UK or the UAE (DoorDash's Australian roles
   are on a separate board, `doordashaustralia`), and each was read in full every hour. Measured again with the corrected script below: Carvana has one role that names no place and nothing else
   that the pull would store; DoorDash has none.

**What changed.** The region rule, the age window, the closure rules and the pull schedule are untouched; what changed is which boards are read and how the large ones are scheduled.
1. **A yardstick as code.** `services/jobs/sources/board-vetting.js` holds the lines (`verdictFor`, `CLIENT_LISTING`, `plainText`) and `scripts/verify-company-source.mjs` measures a board against them
   (`npm run verify:company-source -- greenhouse:deliveroo lever:paytmpayments ashby:lendable`; `--file list.txt` where `#` starts a comment, `--small-ok`, `--days N` from 14 to 365, `--json out.json`). The script asks the company's own API once (the polite
   retry of the pull is switched off whatever the shell says, so it stays one request), through the adapters the pull uses, 700 ms apart, counts the bytes of the answer as the process holds them, and puts every role through the two rules the pull applies
   before it stores a role, in the pull's order: the age window first (30 days, the setting in production; the code's own default is 60, so the script uses 30 unless `JOB_MAX_AGE_DAYS` is set in the shell or `--days` is given; a role with no posting date is stored),
   then the region rule (a role is stored when its own place is in a region, or when it names no place at all and `JOB_REGIONS_KEEP_UNPLACED` is not off). A role is **kept** for the lines below when it has a place in a region and is
   inside the window (undated roles included); roles that name no place are counted apart (**unplaced**: stored, but a search by place never finds them) and never count toward the minimum.
   Verdicts: **ADD** (at least 5 kept roles, 3 with `--small-ok` for India-first startups and Australian or UAE employers, and under 5.5 MB), **ADD (heavy)** (5.5 MB or more with at least 5 kept roles per MB: add it with `"heavy": true`),
   **HOUSEHOLD** (5.5 MB or more and under 5 per MB: a person decides, only for a name job seekers look for), **TOO HEAVY** (over 15 MB), **RECRUITER** (20 % or more of the kept roles read as listings for unnamed clients:
   the roles would be shown under the wrong company), **THIN**, **NONE** (nothing kept: do not add it, switch it off if it is in the registry) and **FAILED**. It covers Greenhouse, Lever and Ashby (one request each);
   Workday boards page and are measured by `scripts/probe-workday-board.mjs` (Release 28); SmartRecruiters boards are checked in the browser. Country, industry and startup are not guessed by the script. The exit code is 0 when at least one board gave a verdict, 1 when every board FAILED (usually the network) and 2 for a mistake in the command (Release 28 adds 3: a host answered 403 or 429 and the run stopped there).
   One difference from the pull: the script reads the answer inside the request (that is how its size is measured), so its 30 s timeout covers the whole download; in the pull it covers the wait for the first answer only, and a board that is slow to download can read FAILED here.
2. **45 boards added** (26 Greenhouse, 11 Ashby, 8 Lever; 185 entries, 183 enabled). Measured three times on 6 Nov: with an earlier form of the script (1,114 roles kept), with the corrected one (1,109) and with the final one (1,109 again; each time a few roles aged out or were posted in between, and they cancelled out
   in the last two): roles kept by the region rule and the window with the places named India 522, UK 460, Australia 78, UAE 56 (a role that names two places counts under both), and 118.5 MB to read per pull. The first form of the script left out roles that name no place (29 across the 45 boards, 25 of them at ElevenLabs) and roles with
   no date (none). With the final script 44 of the 45 boards pass (38 ADD, 3 ADD (heavy), 3 HOUSEHOLD) and one reads THIN: Thoughtworks had 5 kept roles in the first two measurements and 2 in the last (its board went from 49 to 42 roles within about an hour and was the same when asked again), so it is below the minimum of 3.
   It stays in the registry on purpose: the board is 0.45 MB, so reading it every hour costs next to nothing, and the line is a rule for adding a board (a board with no kept role at all, NONE, is the one to switch off). A board near the minimum can move across the line from one day to the next.
   Six of them are heavy (Paytm Payments Services 13.3 MB and 197 India roles, Capco 7.0 MB, WPP Media 11.8 MB and 83 kept roles, Databricks 9.6 MB, Anthropic 9.4 MB, Elastic 7.9 MB). Databricks (3.5 kept roles per MB), Anthropic (2.0) and Elastic (2.3) are the
   three HOUSEHOLD verdicts: they are below the 5-per-MB line and were added because job seekers look for them by name. The two Paytm boards (`paytm` 41 kept roles, `paytmpayments` 197) share no role (checked by title and place, and by id).
3. **Carvana and DoorDash are switched off** (`enabled: false`, with a `disabled_reason` that says what brings them back: the region rule widening). That takes 25 MB per pull off the read: net about +94 MB per pull read. Carvana's one role that names no place
   is stored today and is closed and aged out after the switch-off like the others.
4. **The heavy lane, a first-fit pool.** A registry entry with `"heavy": true` (measured at 5.5 MB or more) is scheduled by `mapWithHeavyLane` (`concurrency.js`, used in `ingestAll()`): at most `COMPANY_SOURCE_HEAVY_LANE` heavy boards are in flight at a time
   (1 by default), while every other company still runs four at a time. A worker that finds a heavy board at the front of the queue and the lane full does **not** wait: it takes the next company that may start, and the heavy board goes as soon as a
   worker and a lane place are free (it keeps its place at the front of what is left and is taken the moment a worker and a lane place are free; the ordinary companies behind it do start ahead of it while it waits, which is the point). A worker that finds nothing it may start (only heavy boards are left and the lane is full) just
   ends: the worker that holds the lane place takes the next heavy board itself the moment it finishes, so no worker has to wait or be woken. The run deadline applies to a heavy board as to any company: one whose turn comes after the
   deadline's start margin is skipped (`skipped_run_deadline`) without being started or asking the memory guard, and one that waited for the guard is checked again after the wait. A heavy board that fails frees the lane. Twelve entries carry the flag (ten enabled: OpenAI, Stripe, Palantir and
   Braze from before, and the six above; Carvana and DoorDash are heavy and switched off). `COMPANY_SOURCE_HEAVY_LANE`: `1` by default, `2` to `4` for a wider lane, `off` / `0` / `false` / `no` for no lane. The run result's `memory.heavy_lane` and the
   `ingestion memory` log line carry `{ limit, boards, passed_over, waited_ms }`: the heavy boards handed to a worker, how many of them had to be passed over because the lane was full, and the time those waited for their place.
   *Why a pool and not a gate.* The first version made a waiting heavy board hold its worker until its turn. An independent review showed what that costs: with three heavy boards at the head of the queue three of the four workers sat behind the first, and
   a heavy board whose answer stalls halfway kept them there for as long as it stalled. In the review's experiment (the real registry, the first heavy board never finishing, 31 rotations of the run order) only 6 to 130 of the 183 companies started (median 76);
   with the pool all 173 ordinary companies start in every rotation and only the other nine heavy boards wait (`test:company-source-heavy-lane`, section 5).
5. **Release 19's order ships with this release.** The quick-boards-first order (section 4b above) was written on 4 Nov and held back; it is part of this release and needs nothing else.

**Forecast (from the measurements above, not yet seen live).** The store held 7,446 roles on 6 Nov against its cap of 36,000; about 1,100 more is roughly 8 MB at about 7 KB a role. The heavy lane makes the biggest answers
overlap less than they did, so the worst-case memory of a pull does not rise although more large boards are read (the two largest are the ones switched off). Whether a pull still reaches every company within its 240 s deadline
is read from the `ingestion paging` line after the first hourly runs.

**Production settings these notes assume** (set on the Render service; the code's own defaults are different): `INGEST_EVERY_HOURS=1` (code default 3), `COMPANY_SOURCE_RUN_DEADLINE_MS=240000` (default 180000), `JOB_MAX_AGE_DAYS=30` (default 60), `JOB_STORE_MAX_ROWS=36000` (default 30000) and `JOB_REGIONS_PURGE=on` (default dry-run). With the code's own defaults the same boards would be read every 3 hours, the window would be 60 days and the run deadline 180 s, and the numbers and checks in this section would read differently.

**Known limits (deliberate).**
- A heavy board that stalls in the middle of its answer holds the lane, and the run, for as long as it stalls: `fetchWithTimeout` clears its timer once the headers are in, so a body that stops arriving is bounded only by the HTTP client's own
  timeout (about 300 s). That was already true of any company before this release (a stalled ordinary board holds a worker the same way); what the lane adds is that the other heavy boards wait behind it, and the ordinary companies do not.
  `ingestAll()` returns when its last company does, so such a run can outlast the 240 s deadline and the cron's own client timeout; it ends by itself (the body timeout) well before the next hourly pull is due.
- Who is left out when a run is cut short. While the lane is held, ordinary companies that come later in the queue start ahead of a waiting heavy board (that is the point of the pool), so when the run deadline or the memory guard ends a run early it is the heavy boards that are waiting for the lane that are most likely to be left out. A skipped company gets no
  sync-state write, so its last attempt stays old and the overdue-first order (Releases 17 and 19, on unless `COMPANY_SOURCE_OVERDUE_FIRST=off`) starts it among the first in the next run: a heavy board is not left out run after run. The `ingestion queue` line (`overdue`) and `heavy_lane` (`passed_over`, `waited_ms`) show how often this happens.
- A board that grows past 5.5 MB after it was added is not flagged by itself: measure it again with the script (`npm run verify:company-source -- greenhouse:slug`) and add the flag by hand.
- `country`, `industry` and `startup` in the registry are display and health fields; they do not filter roles (the region rule reads each role's own place). For the new boards they are judgement from the company's own pages
  and postings; the headquarters of Kpler (BE) and WPP Media (US) in particular are inferences.
- The "unnamed clients" test (`CLIENT_LISTING`) is a heuristic that advises the person who adds a board. It reads the title and the first 900 characters of the description as plain text (`plainText`: Greenhouse sends the description HTML-escaped, so the entities are turned back into tags, the tags
  are dropped and the entities inside the text are decoded; Lever and Ashby send real HTML and come out the same way). It reads four kinds of wording: "This role / position / opening is for (or with) one of our clients, a confidential client", "recruiting / hiring (on behalf of) for one of our clients",
  "Our client, a leading fintech, is looking for ..." (or "has an urgent requirement for ...") and a listing that opens with "Confidential client" or "On behalf of our client". It does not take for a client listing a plain mention of clients in a company blurb, "on behalf of our clients" as part of the job itself ("negotiate media
  on behalf of our clients"), "at our client's site", a possessive, or job-title words (client success, client-facing, Client Partner). Known misses: "We are looking for a Data Scientist for our client in Dubai", "Opening at one of our clients", "Client: confidential. Role: ...". Known false matches:
  "This role is with a client in the banking sector" from a consultancy that places its own staff, and a recruiter's own job ad ("Recruiting for our clients is part of this role"). Every part of the pattern is bounded, and the test feeds it 25 hostile inputs (runs of 32,000 spaces, repeated phrases, long tags): each takes a few milliseconds.
  Measured on 6 Nov with the final phrases: Weekday, a marketplace, 36 of its 37 kept roles; none of the kept roles of the 45 boards added (Kpler, Jensen Hughes and Thoughtworks mention clients in almost every posting and are ordinary employers). It does not catch a staffing board that never says so.
- Left out on purpose: boards with too few kept roles, Welo Global (crowd-work gigs), Smart Working Solutions (staffing), Weekday (unnamed client roles), Easygo (the domain could not be tied to the company), Veeva (11.8 MB for 14 kept roles),
  Datadog (4.7 MB for 6), and a number of small companies (Atlan, Netomi, Ema, AiPrise, Smallest AI, Kandou AI, NeuraFlash) whose boards were too small or could not be confirmed. Bybit (a crypto exchange) is included.
  A "slim fetch" for heavy Greenhouse boards (list without content, then a detail call only for the roles that are kept) would cut their memory by most of it and was not built.
- Four tests changed because of the larger registry and the lane, none because of a logic change: `test:company-source-run-order` and section F of `test:release17-real-mongo` count places in the queue, and a heavy board that finds the lane full
  is started later than its place, so both run with the lane off (the lane has its own test); the D1 check of the first now tests the rule (a 7-hour-old company starts ahead of a never-attempted one only to keep hosts apart)
  instead of a fixed number of places, which depended on how many of the never-attempted companies share a host (Greenhouse is 40 % of the registry); `test:company-source-timeout` counts the heavy boards separately from the others
  and pins the clock of the run order (it also passed with the clock moved through 40 successive 3-hour windows).

**Rollback without a deploy.** `COMPANY_SOURCE_HEAVY_LANE=off` removes the lane; `enabled: false` removes a board (a registry change is a deploy); `COMPANY_SOURCE_CHEAP_FIRST=off` puts the order of Release 17 back.

Tests: `test:company-source-heavy-lane` (the pool, the setting, the registry data, `ingestAll()` with stubs: one heavy board at a time, off, wider, a failing heavy board, the run deadline, a slow memory guard, a stalled heavy board, and the same stall with the real registry in 35 runs: stale sync state with the overdue-first order on, so that all ten heavy boards head the queue, the same state with it off, and no state at all),
`test:board-vetting` (the lines of the yardstick, the client-listing phrases and the inputs it must not take, `plainText`, 25 hostile inputs), `test:verify-company-source` (the board-check script run against a fake network in a child process: the counts on a mixed board, escaped Greenhouse text, the age window before the region rule, `--days` and its 14 to 365 range, `--small-ok`, the list file, argument errors, the exit codes, and exactly one request per board with no retry and 700 ms between boards), `test:company-source-registry` (unchanged: schema, fields, adapters, unique keys; the heavy flag and the `disabled_reason` of every switched-off board are checked in the heavy-lane test).

## Release 25 (Nov 2026): the big Workday boards are asked for the four countries only

**Why.** The region rule (Release 22) keeps only the roles of India, Australia, the UK and the UAE, but the Workday adapter paged a board in full first (20 roles per request, newest first, whatever their country) and threw the other countries away
afterwards. Measured on 6 Nov from the hourly cron logs and the saved first-page answers of the registry's 33 Workday boards: the roughly 30 boards that page (Workday and SmartRecruiters) use about 885 of the ~960 worker-seconds a pull has (four workers, 240 s);
of everything the Workday boards list about two thirds belongs to another country (Visa 827 roles, about 180 of them ours; Verizon 1,263 and about 75; T-Mobile 2,441 and none; NVIDIA 2,000 and about 420; the list `total` of NVIDIA, Citigroup and T-Mobile reads exactly 2,000, which looks like a ceiling of Workday's, while CVS Health's reads 19,132). The pull then reached its deadline every hour (about 60 to 110 of the 183 companies not started),
and a big board that is cut short ("partial") can never close a role that has left.

**What changed.** A Workday careers site has a filter (Country, Location) and the list API takes the same filter: `POST .../wday/cxs/<tenant>/<site>/jobs` with `appliedFacets: { <facet parameter>: [<value ids>] }` answers only the roles of the ticked values,
newest first, with a `total` of its own. The first list answer (unfiltered, as always) carries the groups of that filter with each value's id and role count. `services/jobs/sources/workday-region-scope.js` (pure: no network, no clock, no environment) reads those groups
through the region rule and decides which values to tick; the adapter then asks for the first page again with them ticked, and that page, every later page and every sentinel page of the pull carry the same filter. Nothing else moves: the region rule still judges every role
it stores, the age window, the early stop, the closure rules and the schedule are untouched, and the stored roles are the same ones (section "Behaviour changes" lists the exceptions).
1. **Which values.** Every value's name is judged by the region rule itself (`classifyLocation`), so there is still one list of places in the code base. A *country* group (a parameter or name that says "country": `locationCountry`, `Location_Country`, `Country_and_Jurisdiction`, "Country/Territory") is used
   first: its values are countries, so the choice is exact and short (2 to 6 ids on the 15 boards that have one). Otherwise the tenant's *site* group (`locations`, `Location`, `primaryLocation`; a site per value: "Bengaluru, India"): every site the rule places in our countries, every site it cannot read
   ("unknown": a code or an office name, so a site named by an office code never hides a role we would have kept) and "Remote"-type sites while roles with no place are kept (`JOB_REGIONS_KEEP_UNPLACED`, on); the largest ticked set among the boards that are filtered is 68 values (Hewlett Packard Enterprise; CVS Health's would be 972 and is paged in full). Only values the rule positively places elsewhere are left out. Never a state, region or hierarchy group
   (their meaning differs between tenants: NVIDIA's `locationHierarchy1` holds countries, Humana's holds "Work Style"). The group is found at any depth (some tenants wrap them in a nameless `locationMainGroup`); the first group the rule can read decides, and if it then fails a check the board is paged unfiltered, not filtered by a second guess.
   A group is read only when every entry in it can be read: an entry with no usable id or name, with children of its own, or that is not an object is never guessed at, it is counted, and a group that has one is not trusted (`unreadable_values`). None of the 33 real trees has such an entry.
2. **When it does not filter.** Anything doubtful means no filter, and the board is paged as in Release 24 (never stored short). Decided from the first answer alone, before the filtered request is made (so they cost no extra request): `rule_off` (`JOB_REGIONS=ALL`), `no_facets`, `no_group`,
   `unreadable_values` (see 1), `no_counts` (a ticked value has no count, so the answer cannot be checked), `too_many_ids` (more than 250 values: CVS Health would tick 972 of its 4,994 sites), `no_gain` (the filter must list at most 75 % of the board and save at least three list requests, the extra first page counted:
   Barclays, Genpact, Lloyds Technology Centre, Postman, Qualys and First Citizens India on the 33 real trees), `empty_unverified` and `empty_contradicted` (see 3) and `planner_error`. Decided after the filtered first page has been asked (each costs that one extra request, the unfiltered first page already in hand is used):
   `scope_rejected` (HTTP 400 or 422 for the filtered request), `scope_request_failed` (anything else: any other HTTP status, a 429 or a 5xx included, or a failure with no HTTP status while there was time left: a timeout, a reset connection, a body that is not valid JSON), `scope_deadline` (the run's deadline came first: the request was not sent for lack of time, or it failed without an HTTP status in the last 250 ms before the deadline, the least time in which another request can be started; an answer that has a status keeps its own reason, however little time is left), and the checks of the answer in item 4 (`scoped_total_zero`, `scope_not_applied`, `scoped_total_low`, `scoped_page_empty`, `first_page_mismatch`). A fall-back can never fail a company.
3. **A board with no role of ours is read once.** When a country group lists only other countries (T-Mobile: "United States of America", 2,441 roles by the facet's count; the list's own `total` reads 2,000), the adapter stops after the first page: the board is listed, complete, and its roles are all counted as left out by the region rule
   (`region_skipped`), so its `jobs_on_board` and its health report the board's size as the list reports it (T-Mobile: 2,000) and anything stored from it earlier closes after two complete pulls as before. That is one request instead of about 100. Two conditions have to hold, or the board is paged in full: the countries' counts add up to the whole board
   (`empty_unverified` otherwise: a role that no country counts, one with no country at all, could be ours; this was 90 % in the first version), and the unfiltered first page names no place the region rule reads as ours (`empty_contradicted` otherwise: the counts and the list disagree). On a board whose list total is the 2,000 ceiling rather than its size, the counts are the only measure of the whole board there is, and a role that no country counts cannot be seen (limit below).
4. **The checks of the answer.** The filtered first page is believed only when it passes all of these (a failure falls back and says why): (a) its `total` is inside the range the ticked values allow: not zero (`scoped_total_zero`), not above what the ticked values count (`scope_not_applied`: the filter was ignored and the whole board came back), not below the biggest ticked value
   (`scoped_total_low`: it was not the filter we asked for); the counts are read a few seconds earlier, so a slack of 10 roles or 5 % is allowed. (b) It holds roles (`scoped_page_empty`: a total with no roles behind it is not an answer to go on with). (c) It agrees with the unfiltered first page (`first_page_mismatch`): both lists are newest first and the filtered one is a part of the other,
   so every role of the unfiltered first page that the region rule plainly places in one of our countries must be on the filtered first page; a role of ours with no id cannot be looked for and counts as missing; roles of "N Locations", with no place, or with a place the rule cannot read are not looked for (the rule cannot say where they are), nor are roles the rule places elsewhere.
5. **The extra request gets half the time and one attempt.** The filtered first page is the one request this release adds to a pull, and the pull can do without it, so it gets half the normal fetch timeout (`SCOPE_FETCH_TIMEOUT_MS`, 10 s of 20 s) and a single attempt: `politeFetch` takes an optional fifth argument, `policy`, and the adapter sends `{ retries: 0 }` with this request only
   (the argument can only lower the number of retries, never raise it above `COMPANY_SOURCE_HTTP_RETRIES`; anything that is not a whole number of at least 0 is ignored). A tenant whose filtered answer hangs therefore costs at most 10 s an hour (the helper's retry of a timeout would have made it about 20 s, and the normal timeout and retries about 40 s) before the board is read the old way, and a 429 or 503 on it costs no retries.
   That is not the whole price of a 429 or 503. The helper still puts its shared cooldown and slow-down on the host's shard, for every caller, whether or not this call retries: nobody starts a new request on that shard for the Retry-After the host asked for (at most 30 s; 0.5 to 1 s when it named none), and the spacing between its requests (the usual one, but at least 100 ms) is multiplied by 2 each time, up to 8, until every ten good answers in a row halve the factor again.
   Every other Workday tenant on the same shard (`wd1`, `wd3`, `wd5` and so on) waits for that, as it would for any 429 or 503 in a pull. A tenant that answered the optional request with a 429 and a long Retry-After every hour would therefore cost its shard up to 30 s of waiting an hour. That has not been seen (about 109 requests to these tenants, none a 429); `COMPANY_SOURCE_WORKDAY_SCOPE=off` is the way out, and a guard against it is listed under "Not done, on purpose".
   The unfiltered first page and every later page keep the normal timeout and the normal retries. The half is a design choice: no measurement of the filtered answer's latency exists (see Evidence 2).
6. **The switch.** `COMPANY_SOURCE_WORKDAY_SCOPE` (read on every run): on unless it says `off`, `0`, `false` or `no`. The service hands the adapter `ctx.workdayScope`; an adapter used without it (any other test or script) filters nothing. Only Workday reads it; SmartRecruiters (which has a `country` filter of its own) is unchanged.
7. **What you can see.** Each Workday company in the run result carries `scope`: `{ mode: 'country' | 'locations', ids, total, of }` (the offered countries were asked for: `ids` values ticked, `total` roles in the filtered list out of the board's `of`), `{ mode: 'empty', of }` or `{ off: reason }`. The run result's `paging.scope` and one log line,
   `[company-source] ingestion scope {"enabled":true,"applied":..,"empty":..,"fallback":..,"fallback_reasons":{..},"filtered_roles":..,"of_roles":..}`, tally them (the line is written when any Workday board was asked). `list_pages` counts the list requests that got an HTTP success status, counted before the body is read: both first pages when the filtered one is answered with one (a filtered request that is refused or gets no answer is not counted; one answered 200 with a body that cannot be read is). `paging.scope` is not kept in the stored last-run summary (`summarizeRun` keeps only numeric paging fields): read it in the logs.

**Behaviour changes (all deliberate).**
- A role that names no place ("Remote") on a board that has a country group is in the filtered list only when its country is one we offer; a "Remote" role whose country is foreign, or that has no country at all, is no longer listed, so it is no longer stored. On the full pull it would have been stored (a role that names no place is kept while `JOB_REGIONS_KEEP_UNPLACED` is on). A site group, which does tick "Remote" sites, is not affected.
  Such a role that is already stored is not seen by the filtered pulls: it closes after two complete filtered pulls, the usual rule for a role that has left the list, and is stored again by the next full pull (see the flip below). Apart from this kind, a country filter lists every role of ours that has a country value. A role with no country value at all would be invisible to it; on today's 16 country-group boards there is none (the countries add up to the whole board: Evidence 1).
- A multi-location role ("2 Locations") is in the filtered list when any of its places is ticked, and not otherwise: one whose places are all foreign no longer costs a detail call (it used to cost one, to read the places). A role in two of our countries is listed under both and counted once.
- For a board that was stored in full the first filtered pull lists far fewer roles, which the closure rules read as a sharp drop (the previous board was over 20 roles and the new one is under half of it): closure is held back for that one pull (and again at every later switch from a full pull to a filtered one), and the foreign roles still stored close at the third pull, the same time they would have taken. A board listed as filtered reports
  `jobs_on_board` as the size of the filtered list; the one with no role of ours reports the list's own total (T-Mobile: 2,000, the ceiling).
- The big boards whose pulls were chronically cut short (NVIDIA and T-Mobile by list errors, Deutsche Bank, NXP and Cisco by the detail budget or the deadline) now list a few hundred roles instead of up to 2,000, so their pulls can finish and these boards can close roles that have left. That is expected, not yet seen live. Barclays (`no_gain`) is paged in full as before.
- Memory is not expected to fall. The peak of a pull is set by the heavy Greenhouse boards (a 13 MB answer is about +100 MB of RSS while it is held, one at a time), which this release does not touch; the Workday boards it changes hold only a few list pages at a time. A pull that gets through more companies before its deadline could run the memory guard more often than before.
  Release 24's own pulls (21:00 UTC on 6 Nov to 11:00 UTC on 7 Nov) peaked at 292 to 352 MB in 14 of 15 hours and at 379 MB once (10:00: the guard held the run back 11 times, nothing was skipped, no restart; the next pull peaked at 327 MB).
- A fall-back decided after the filtered request costs one request more than Release 24 (the filtered first page was asked and thrown away); one decided before it costs nothing. That request is a single attempt with half the normal timeout (item 5), so even a tenant that never answers it costs at most 10 s an hour; one that answers it with a 429 or 503 costs the request plus the host's usual cooldown on its shard (item 5). With the switch off nothing changes at all.
- A board can flip between filtered and full pulls from hour to hour (a check fails in one hour and passes in the next: the newest 20 roles change, or the board changes between the facet counts and the filtered request). Its `jobs_on_board` then swings between the two sizes and the closure rules treat the swing as they treat any change (a drop to under half of a board of more than 20 roles closes nothing).
  A full pull stores everything a filtered one does, so the flip loses no role of ours except the kind named in the first item ("Remote" roles with a foreign or no country on a board that has a country group): those can close after two filtered pulls and come back at the next full one. Closing the roles that have left can be delayed.
- A tenant that refuses the filter every time costs one extra request every hour. There is no memory of earlier refusals on purpose (it would also keep a board unfiltered after Workday had fixed something).

**Evidence.**
1. *33 real facet trees*, saved on 6 Nov with one request per tenant (32 are committed as test data in `tests/_support/workday-facets-real.json`, now with each board's first page of 20 roles as well; CVS Health's 972-site tree is left out for its size): 25 boards filtered (15 by country, 10 by site), 1 skipped after one request (T-Mobile) and 7 left as they were (6 `no_gain`, CVS Health `too_many_ids`).
   List requests of the 32 boards in the fixture: 1,441 per full read, at most 516 asked this way (-64 %; an upper bound: the facet counts add a role listed under two sites twice, and the filtered first page is asked twice). The 25 filtered boards list at most 6,591 of their 23,636 roles (28 %). The second round of checks changed none of these decisions. The first-page check has something to compare
   on 11 of the 25 filtered boards' saved first pages (57 roles of ours in all); on the other 14 the newest 20 roles hold none of ours and the check passes without looking at anything. No saved first page holds a role with no place (0 of 660 roles on the 33 trees' first pages; the committed fixture has 32 trees and 640 roles) and none of the 33 trees has an entry the reader cannot use. On the untrimmed trees the countries of each of the 16 boards whose plan uses a country group (the 15 filtered by country, and T-Mobile) add up to at least the board's total (1.000 or more on every one): the countries account for the whole board, up to roles listed under two countries, which count twice and could hide a role with none.
   The sums are kept in the fixture as `country_coverage` (its trimmed trees no longer add up on their own) and checked by the planner test. A 17th board with a country group, SVB, has one country and is paged in full (`no_gain`).
2. *Live checks with the real tenants* (public job lists, from the sandbox, one request at a time, 1.2 s apart, User-Agent `ncj-release-check/1.0`, stopping at the first 403 or 429, none came). (a) 12 requests: Hewlett Packard Enterprise (68 ticked sites), Johnson & Johnson (63), Cisco (41) and Nike (45) accepted the filter, answered totals inside the planned range
   (446 of at most 525; 192 of 249; 387 of 509; 147 of 147; the counts move a little from one reading to the next: the saved trees of 6 Nov put the ticked sites of Johnson & Johnson at 246 roles and Nike's at 148, the check read 249 and 147, which is what the slack of the total window is for) and paged (a second page of 20 different roles). (b) 57 requests: the whole list and the whole filtered list of Ingram Micro (country mode) and Fiserv (site mode). Ingram Micro: 374 roles, the filtered list 77, which is the sum of its four ticked countries; Fiserv: 401 and 45.
   In both every single-location role the region rule keeps was in the filtered list, except seven at Ingram Micro whose place the rule cannot read ("Field", "OHL Flensburg", "Ingram Micro Office - San Borja"; the pull drops a role of an unknown place anyway), no role the rule places elsewhere was in it, and the filtered list held nothing the full list did not.
   Multi-location roles were in it when one of their places was ticked (Ingram Micro 6 of 35, Fiserv 9 of 78). All 94 single-place roles of ours on the two boards (71 and 23) were in the filtered list at the same or an earlier place than in the full list; only 4 of them (Ingram Micro) were among the full list's first 20, so the first-page check itself has been seen to pass on 4 roles live.
   A third board, Crowe, answered HTTP 500 during its unfiltered list (no filter involved) and was not compared. (c) On 7 Nov four more requests (Hewlett Packard Enterprise, Johnson & Johnson, Cisco, Nike) to time the filtered answer got Workday's maintenance page instead (HTTP 200 with an HTML body, about 07:08 UTC on a Saturday, which is Friday night in California; the schedule is not confirmed)
   and were not repeated, so the half timeout of item 5 rests on no latency measurement. With the 36 first-page requests of the research probe (33 tenants, three asked twice) that is about 109 requests to Workday tenants for this release; no 403 or 429 came.
3. *The same pull, filtered and not*: on 200 random fake boards (`test:company-source-workday-scope`, section F) the filtered pull stores exactly the roles the full pull stores, with fewer list requests. The random boards place "Remote" roles only on site-mode boards, so the country-mode "Remote" difference above is described, not simulated there.
4. *Mutation testing*: 295 deliberate one-line breakages of the new code (the planner's thresholds, group rules, unreadable-entry rule and first-page checks; the adapter's fall-backs, timeouts, deadline labels and checks; the service's tally and log line; the helper's per-call retry budget and the hold a call puts on its shard) were run against the tests in a scratch harness, which first runs every test file unbroken: 291 are caught. The other four change nothing: `Number(unscopedTotal)` replaced by the bare value (JavaScript's comparisons coerce the same way), an empty place not skipped before the region rule (which reads it as no place), a null filter on ids that the next line already handles, and a `Math.max(1, ...)` guard on a timeout that is never below 1 ms. 18 breakages (16 of the first round, 2 of the second) were not caught at first and pointed at checks that did not exist (odd facet data, rounding at exact boundaries, a one-board log line, the whole timeout of the unfiltered first page, a filtered answer that has a total and no list of roles at all); those checks were added. Of the 295, 255 were counted when this account was first written (193 of the first round, 62 of the second) and 40 were added since: among them the second reviewer's own breakages, the 250 ms line that decides the deadline label (pinned to the millisecond) and the hold a call puts on a shard when it is not retried.
   The final run was made in two parts, 250 breakages and then the other 45, because the scratch machine was paused once half-way through it; the tests were not touched in between, and the second part started by running every test file it needed unbroken. The harness is not part of the repository.
5. *Independent review*, in three rounds by separate reviewers (model sessions with read-only access to a copy of the work tree, no network and no live probes). **Round 1** read the first version and sent back nine findings, none high: two medium (the "no role of ours" verdict rested on 90 % of the facet counts, and a facet value the reader could not use was dropped without a trace) and seven low. Every one was fixed with a test or is listed under the limits; the fixes are the whole-board rule for "no role of ours" (it was 90 % of the board), the unreadable-entry fall-back, the empty-page check, the first-page agreement,
   the empty-board contradiction, `scope_deadline` and the half timeout. That reviewer could not reproduce the mutation count of the time (the harness is a scratch script, not part of the repository). **Round 2** re-read the result: no high or medium finding, and its low findings were fixed. It reproduced the harness's first result (251 caught, 4 unchanged) and added 16 breakages of its own: 11 were caught and 5 were not. Three of the five were real gaps (the contradiction of an empty board read only the first ten entries of the list; the filter lived at module level, so two boards pulled at the same time could share it; the first-page check could be switched off on site-mode boards) and are closed with tests; the other two (a filtered total passed on as text, the early-stop flag of the one-request empty board) are caught by tests added since.
   **Round 3** read the changes made after round 2: no high or medium finding and six low ones, about the wording of costs and limits and the strength of tests (the price of a 429 or 503 on the filtered request; the label of a failure that has no HTTP status; the timing margins of three tests that run on the real clock; a cooldown assertion that a hold of zero length would have passed; a few sentences that did not allow for a role with no country value; the scratch harness not running the tests unbroken first). All six were addressed. What was changed after round 3 is tests, test support, the scratch harness and these notes: the four production files are byte for byte the ones round 3 read, and the changes after it were not independently re-read.
   The table of 32 decisions in the planner test (section E) is a regression pin taken from the planner's own output, not an independent reference.

**Known limits (deliberate).**
- The filter is as good as the facet's own names. On the 33 real trees no board failed for want of a usable group (`no_group`); the seven that are paged in full are small or mostly ours (`no_gain`) or too fragmented (`too_many_ids`). A tenant whose filter is named differently, or whose sites carry no country, would be paged in full.
- The region rule's known defect with a US state code before a place name ("AL - Birmingham", "CA - Indian Wells", "Kent, Washington") is untouched: such a name reads as one of ours, so the site is ticked and the roles are listed, then judged again by the service as before. It costs requests, not correctness; if such a role sits on a board's first page the first-page check falls the board back for that hour (`first_page_mismatch`, one extra request).
- A site group full of names the rule cannot read ticks all of them (Humana: 50 unreadable US cities, the filtered list holds about 57 of 297 roles, all dropped afterwards as before). That is still four list requests instead of fifteen.
- The facet counts and the filtered total are read some seconds apart, so a board that changes in between can fall outside the slack and be paged in full that hour (`scoped_total_low`, `scope_not_applied`): harmless, and it shows as a fall-back.
- The first-page check assumes the filtered list keeps the order of the full list (newest first). That held for all 94 roles above; Workday does not promise it. A tenant that ordered differently would fail the check every hour (`first_page_mismatch` on that board every hour) and be paged in full, which is the Release 24 behaviour plus one request.
  A filter that quietly leaves out roles further down the list than the first 20 is caught only by the window of the total (a), not by the page check.
- The window of the total cannot see a filter that honours only the largest ticked value (it would answer about `largest` roles, inside the window), and the page check sees it only when a role of ours on the unfiltered first page belongs to another value. That has not been seen and nothing suggests it: every board checked live combined its ticked values (Hewlett Packard Enterprise 446 roles against 190 in its biggest ticked site, Cisco 387 against 285,
  Johnson & Johnson 192 against 47, Nike 147 against 58, Ingram Micro 77, the sum of its four countries). A check that rejected a filtered first page holding a role the rule places elsewhere was considered and dropped: Humana ticks 50 US cities the rule cannot read, so its filtered page legitimately holds such roles.
- On a board whose list `total` is the 2,000 ceiling rather than the board's size, "no role of ours" rests on the facet counts alone, and a role that no country counts cannot be seen. T-Mobile is the only board read once on these grounds (2,441 counted for the United States, nothing else; its saved first page names no place of ours).
- `paging.scope` is not stored with the last-run summary (above); the cron log and the web log carry it.
- `country`, `industry` and `startup` in the registry are still display fields.
- Not done, on purpose, and worth doing next: (1) the half timeout of the filtered request is a guess; recording how long it takes in `meta.scope` would replace it with a measured one (a follow-up, "R25b"); (2) the region rule's state-code defect above (also R25b); (3) before more Workday employers are added to the registry (Release 26: about 36 global ones from the research list), check that a tenant's country group accounts for the whole board, as it does on all 16 boards whose plan uses one today
  (a role with no country is invisible to a country filter); a guard for that in the planner, for boards that are not empty, would make the check automatic;
  (4) a guard that stops asking a shard for the optional filter once any tenant on it has answered 429 or 503 in the same run (a reason such as `scope_host_busy`, kept in a set the service creates for the run): today a 429 or 503 on the filtered request costs the shard its normal cooldown (item 5), which is 0.5 to 1 s unless the host asks for longer (30 s at most). It is not built because no 429 has been seen on these tenants and it is more code that can be wrong; build it if the `ingestion http` log line ever shows `rate_limited` above 0 on a Workday host together with `scope_request_failed` fall-backs.

**Rollback without a deploy.** `COMPANY_SOURCE_WORKDAY_SCOPE=off` (a change of an environment variable restarts the service on Render): the next pull pages every Workday board in full, as in Release 24. The switch itself changes no stored role; the roles a filtered pull does not list ("Remote" roles with a foreign or no country on a board that has a country group) close by the usual two-pulls rule while the filter is on, and come back at the first full pull after it is off. The other way back is to deploy the previous commit.

Tests: `test:workday-region-scope` (147 assertions: the switch, the facet reader and its odd input, the planner on built trees and on the 32 real ones with every reason, the stored country sums of the untrimmed trees, the unreadable-entry rule, the check of the filtered total, `contradictsEmpty` and `checkFirstPage` on built pages and on the real first pages, and that nothing ever throws) and `test:company-source-workday-scope` (181 assertions: the adapter against a fake Workday that answers filtered requests and can also
ignore the filter, refuse it, fail, reset the connection, answer 503 or 429 or answer late, answer 200 with a body that is no JSON, send its totals as text, answer a total that is too low, answer a total with no roles, honour only the first ticked value, hang on the filtered first page or on a later one, or have an unfiltered first page that is slow or flaky: country and site mode, the "Remote" rule, every fall-back and what each one sends (once, even with the helper's retries on, while the first page and the later pages keep their retries), the empty board and its contradiction, the deadline labels (a request cut short by the run's deadline, a refused start, an answer that comes after it, a clock that disagrees with the helper's, and the 250 ms line itself pinned to the millisecond with a frozen clock), two boards pulled at the same time, an early stop, a failing filtered page, the listing ceiling, the detail budget, the run deadline, known and unknown roles, 200 random boards; the service: the summary, the tally,
closure over three pulls, `ingestAll()`'s `paging.scope` and log line, the switch). `test:http-retry` (107 assertions) also covers the per-call retry budget of `politeFetch`: it lowers the retries of one call, never raises them, ignores anything that is not a whole number of at least 0, and leaves the host's cooldown in place (the hold is the backoff or the Retry-After, never more than 30 s, seen at the limiter and in how long the next caller of the host waits). `test:company-source-memory-guard` counts the new log line.

## Release 28 (Nov 2026): ten more employers, US addresses written backwards, and a board checker that stops when told to

**What changed.** The age window, the closure rules, the pull schedule, the memory guard and the heavy lane are untouched. Five things moved:
1. **Ten boards added on Greenhouse, Ashby and Lever** (7 Greenhouse, 2 Ashby, 1 Lever; 195 entries, 193 enabled before the Workday boards of item 5 below): Sumo Logic, New Relic, Pure Storage, Samsara, The Trade Desk, Neo4j, Contentful, Paddle, Marshmallow and Aleph. They were picked from 100 candidates (87 likely board names tried one by one,
   13 slugs taken from web searches of public job boards), each measured on 7 Nov 2026 with `scripts/verify-company-source.mjs`: one request per board, 1.3 s apart (`VERIFY_SPACING_MS=1300`), no 403 or 429 anywhere. Of the 100: 61 FAILED (57 HTTP 404, 4 boards that list no role),
   9 NONE, 17 THIN and 13 passed the verdict (the first batch of 87 was run with `--small-ok`, which lowers the minimum from 5 kept roles to 3; three of the 13, HighRadius with 4 kept roles, Turing with 4 and AppsFlyer with 3, are neither an India-first startup nor an
   Australian or UAE employer, so the minimum of 5 applies to them and they were left out). The ten read 108 kept roles when measured (India 37, UK 57, Australia 9, UAE 5) and 15.1 MB to read per pull; the registry's own country, industry and startup fields are judgement,
   as before. Aleph is the Dubai-based digital advertising partner of the large platforms (its board lists roles that work on those platforms' advertising, Spotify Ads, TikTok, Pinterest and others, under the Aleph name; its roles in Mumbai, Delhi and Dubai are the ones kept, the many other countries are dropped by the region rule).
   The two largest, Samsara (4.9 MB) and Pure Storage (4.2 MB), are below the 5.5 MB line and are NOT marked heavy: by Release 24's rule of thumb (a 13 MB answer is over 100 MB of RSS while it is held) each is about 30 to 40 MB of RSS while its answer is held, and
   nine boards of 3.5 to 5.5 MB already run the same way. If the pull's memory lines show throttling after the deploy, mark these two `"heavy": true` (a registry change).
2. **The region rule reads a US town called England, Scotland or Wales when the address is written backwards.** Until now such a town was recognised only when the state came after it ("Wales, WI"). Career sites that write the address state first and town last
   ("US-FL-Lake Wales", "TX - Wales", "USA - Pennsylvania - North Wales") were kept as roles in the UK. `usAddressBefore()` in `job-region-policy.js` looks at what stands just before the name: a state name or a code nothing else shares, or an ambiguous code (AR, TN, WA ...)
   only right after "US". Unchanged on purpose: "Wales", "Cardiff, Wales", "WA - Wales", "Itanagar, AR, Wales", "United States, England" and the listed limit "England, AR". Three names were added to `job-region-places.js`: "Lake Wales" (a city in Florida), "Ali Al Salem" (an air base in Kuwait, not
   Salem in Tamil Nadu) and "British Indian Ocean Territory" (Diego Garcia, not "Indian"). `test:job-region-policy` gained four blocks: 15 US-town texts out, 20 places of the four regions still in, the three names out, and Salem (Tamil Nadu) and the Australian Indian Ocean Territories still in.
   The 15 US-town texts are shapes written to test the rule, not texts copied from a career site. This is a different shape from item (2) of the Release 25 "worth doing next" list, a state code BEFORE a place name that is also a place of ours ("AL - Birmingham", "Kent, Washington"): that one is still untouched.
3. **The board checker can be slower and stops when a host says stop.** `VERIFY_SPACING_MS` sets the gap between two boards (never below the old 700 ms). If a board answers HTTP 403 or 429 the run prints what it has, writes `--json` and exits with code 3 without asking any further board.

4. **A measuring tape for Workday boards** (`scripts/probe-workday-board.mjs`, `npm run probe:workday-board -- hp.wd5/externalcareersite:HP\ Inc.`, `test:probe-workday-board`). The board checker above covers Greenhouse, Lever and Ashby; a Workday board is paged, so its cost is a number of requests. The script asks at most TWO questions per board, the two the pull makes first: the first list page of the whole board (its `total`, the 20 newest roles, the filter groups the careers site offers) and, when Release 25's planner (`planRegionScope`) would filter, the first page filtered to our countries (their total, newest first). It spaces requests 1.3 s apart (`VERIFY_SPACING_MS` can only make that longer, never below 1 s), retries nothing, names itself `ncj-release-check/1.0` and stops at the first 403 or 429 (exit code 3). It reports the whole board, the filtered total, how many roles on that first page are inside the window (`fresh`: the list label is day-coarse and stops at "30+ days", so `--days` takes 1 to 30; a page that is all fresh reads `20+`), and the list pages a pull would pay (the filtered total / 20, or the whole board / 20 when the planner does not filter). Verdicts: **ADD** (at least 5 fresh roles of ours, 3 with `--small-ok`), **ADD (costly)** (the same, more than 40 list pages a pull), **THIN**, **NONE** (every country the board lists is foreign, or the filtered list is empty) and **FAILED**. Limits: the list is newest-first only mostly (Adobe's is not), so a page that mixes fresh and old roles shows a thin board but does not prove it; each new role also costs one detail call in the pull (capped per company and per run), which the tape does not count.

5. **Ten Workday boards added, five held back, and Fortune 500 flags** (205 entries, 203 enabled). HP Inc., Workday, 3M, Chevron, Red Hat, FactSet, Motorola Solutions, Syneos Health, RSM Australia and King & Wood Mallesons were measured on 7 Nov 2026 with the tape of item 4 (15 boards looked at in two runs of 25 requests, none refused; every one had at least 5 fresh roles of ours on its first page). The board's own filter counts for our countries (any age): HP Inc. India 99 and UK 49, 3M India 91, Syneos Health India 149, Motorola Solutions India 40 and UK 63, Chevron India 37, Workday India 24, FactSet India 24, Red Hat Australia 17, RSM Australia 94, King & Wood Mallesons 64. The pull pays at most the list pages the tape reports (HP 8, Workday 3, 3M 6, Chevron 3, Red Hat 2, FactSet 2, Motorola 6, Syneos 11, RSM 5, KWM 3: 49 on top of the 574 the 19:00 UTC pull on 7 Nov paid) and stops paging at the 30-day boundary, so the steady cost is lower; the first fill costs one detail call per role in the window (a few hundred in all, drained over the first pulls against the per-run budget of 2,500, which that pull used 1,146 of). **Held back on purpose:** Hitachi (750 roles in India, 48 list pages), KBR (512 roles in our countries, 26 pages), Bolton Clarke (healthcare, 12 pages), Hungry Jack's (52 pages) and Vanderlande (20 roles of ours on a board of 65): the 19:00 UTC pull on 7 Nov ended at 237 s of its 240 s deadline, so the first ten are added now and the effect on `partial` and `details_deferred` is watched before the next step. Hitachi is the one to add next (India first); if the pulls then show more partial boards, the run deadline (`COMPANY_SOURCE_RUN_DEADLINE_MS`, 240,000 today) is the lever, and changing it needs an environment change. **Fortune 500 flags** (`fortune500`, used only by the coverage report): HP Inc., 3M, Chevron, Motorola Solutions and Workday, and the already-registered Citigroup, Amgen, NVIDIA, Kyndryl and eBay, now carry a citation of their place on the 2026 list. Two aggregations of Fortune's data were read (demandsage.com and us500.com); they agree for Chevron, Citigroup and NVIDIA and differ by up to 26 places for the others, so the citation names both ranks and the flag claims membership, not an exact rank. T-Mobile US was not found on either page and stays unflagged. The report's count went from 21 to 31 of 500.

**Forecast (not yet seen live).** The ten Greenhouse, Ashby and Lever boards add about 100 stored roles (about 0.8 MB at 7 KB a role; the store held 7,619 rows at 19:00 UTC on 7 Nov against its cap of 36,000) and a pull reads 15.1 MB more (the Release 24 additions read 118.5 MB); the ten Workday boards add a few hundred more stored roles over the first pulls (their boards hold about 870 roles of all ages in or near our countries; the share inside the 30-day window is what is stored). The first pull after the deploy shows `never_attempted` of about 20 in
`ingestion queue` (new boards go first), later pulls 0; `peak_rss_mb` should stay under the guard's 358 MB soft line and `skipped_for_memory` at 0.

## Release 29 (Nov 2026): the hourly pull stops paying for the same too-old Workday roles

**What was wrong.** Workday's list carries a day-coarse label ("Posted 5 Days Ago", "Posted 30+ Days Ago"); a role's real date is in its detail, one call each. A role older than the window (30 days in production) is never stored, so the next pull did not know it and paid for it again, every hour. Three places of a list are full of such roles:
1. the page where the list crosses the window line: a page is planned and fetched as a whole, so every role on it labelled "30+" is paid for before the window tracker (`createWindowTracker`) can see that the line is behind us;
2. any list whose order cannot be trusted: Cisco's and Adobe's mix new and old roles, so the pull reads the list to its end and pays for every old role up to the company's budget of 150 calls;
3. the spot-check pages of Release 17 (up to four pages far down the list, each confirming the order by the date of the page's first role): that role is never handed back as a job, so nothing ever learned it.

The pulls of 7 Nov 2026 show the cost: from 08:02 to 19:04 UTC the detail calls per pull ran from 123 to 1,086, about 700 to 1,100 an hour in the steady hours, while the store did not grow (it fell from 8,170 rows to 7,764 at 13:04 and 7,619 at 19:04) and the pull used 237 s of its 240 s run deadline. A pull's time, not its memory, was the limit.

**What changed.**
1. **A short memory of roles found older than the window** (`services/jobs/sources/old-role-cache.js`, `COMPANY_SOURCE_OLD_ROLE_MEMORY`, on unless it says `off`, `0`, `false` or `no`). Keyed by employer (the source key) and role id; each entry holds the role's date from its detail and the title the list showed. It is kept 7 days from the LAST look-up (a role the list keeps showing stays remembered, one that leaves the list is forgotten after a week), at most 20,000 roles (about 5 MB;
   the one looked up longest ago goes first). It lives in the memory of the web process only and never touches the database, like the memory of roles dropped for their country (`region-dropped-cache.js`), so every restart empties it: the first pull after a deploy pays once, as every pull did before.
2. **The Workday adapter asks it before each detail call and writes to it after every detail call that shows a role older than the window**, on the page it is reading and on a spot-check page. A remembered role costs no detail call and no budget, is not stored, is not refreshed, is counted (`details_old_skipped`) and gives the window tracker its exact date, so the early stop at the window line, the spot checks and
   the "not in date order" detection work exactly as before. It is used only while it still agrees with the list: the same title (compared as stored roles are: case and spacing do not matter), a day label that fits the remembered date (the rule of `workdayKnownMatches`: an older label needs a date at least 28 days back, a younger one a date within 2 days of it) and a date that is still older than the window now. Otherwise the role is fetched as if nothing were known:
   an employer's re-post ("Posted Today" over a date 70 days back), a renamed role, and a window raised above the remembered date (`JOB_MAX_AGE_DAYS`) need no flush. A role we store is never judged by the memory (the stored copy is), and a memory that throws or answers nonsense is treated as no memory.
3. **The service owns the memory and keeps the numbers the closure rule compares.** It hands each Workday company its own view of the memory (and none when the switch is off), reads the switch at every company, and counts a remembered role on the board and in the too-old figure exactly as when it was fetched and dropped: `jobs_on_board` is what the closure rule compares with the last complete pull's (a board that fell below half of it is a "sharp drop" and closes nothing), so it must not shrink when the memory fills, empties or is switched off.
   A new field `details_old_skipped` (detail calls not paid) is in the per-company result, the `ingestion paging` line and the pull schedule's summary.

**Not changed.** The age window, the closure rule (a vanished role still closes after two complete pulls), the pull schedule, the memory guard, the heavy lane, the detail budgets (a remembered role takes none), the region rule and the Workday country filter, the order check (a spot check that cannot read its role still blocks the early stop, and a young role far down a list is still found), and every other adapter (Greenhouse, Lever and Ashby make no per-role calls; SmartRecruiters dates its list entries).

**Measured in the test suite (fake employers; the live effect has not been seen yet).**
- A list of 60 stored roles and 400 older ones, the steady state of a normal employer: 24 detail calls every pull (the 20 roles of the boundary page and the first role of the four spot-check pages) before; the first pull with the memory pays the same 24 and remembers them, every later pull pays 0. The result is the same: the same 60 roles seen, a complete pull, the same eight list pages.
- A list in which every third role is old and the order cannot be trusted (150 roles, 100 stored): 50 calls before, 50 once, then 0.
- The hour in which one role is posted at the top (everything moves down one place): 4 calls (the new role and the three spot-check roles that moved) instead of 24; the next hour 0.
- A board of 30 stored roles and 100 old ones mixed in: the board stays 130 and no sharp drop is seen; a role that leaves the list closes at the second complete pull without it.
- A window raised from 60 to 100 days: the roles of 70 to 99 days that were remembered as too old are fetched and stored (70 roles in all) at the next pull; the pull after that is free again.

**Forecast (not yet seen live).** The saving is the repeats of roles already found to be old; the spot checks of a list that moves every hour are saved only in part (see below). If most of the 700 to 1,100 calls an hour were such repeats, the second pull after the deploy reads `details_fetched` of a few hundred instead of about 1,000 and `details_old_skipped` of several hundred, finishes sooner or spends the time on roles it had to defer
(`partial` 3 and `details_deferred` 108 at 19:04 UTC), and `run_deadline.elapsed_ms` falls from 237,115. If they were not, `details_old_skipped` stays small and the figure says where to look next (the runbook, section 5i, check 4). Either way the new field measures it.

**Known limits.**
- The memory is per process: a deploy or a crash costs one round of full-price pulls; that is by design (nothing is stored), and it is the same cost the pull paid every hour before.
- When an employer posts a role, everything moves down one place and the first role of each spot-check page is a role nobody has looked at yet: about three calls for that company that hour. A company with a new posting every hour keeps paying those, and no more.
- A role that was stored, aged out of the window and was then deleted by the retention sweep is unknown again, still sits on the first page after the window line and costs one call, once; then it is remembered.
- If more than 20,000 distinct old roles are shown by the lists at once, the ones looked up longest ago are forgotten first: it costs calls, never a wrong result (the tests run a memory of 5 roles on a board of 24).

**Rollback without a deploy.** `COMPANY_SOURCE_OLD_ROLE_MEMORY=off` (an environment change restarts the service on Render): the memory is neither read nor written and the pull pays as in Release 28. The other way back is to deploy the previous commit. No stored role depends on this release.

Tests: `test:old-role-cache` (46 assertions: the switch, what can and cannot be remembered, the week from the last look-up and its renewal, the cap and the order in which roles go, the view an adapter gets, nonsense limits) and `test:company-source-old-roles` (92 assertions: the adapter with a memory on a normal list, a mixed-order list, a list that moves by one posting, a new role, a re-posted role, a renamed role, a wider window, a failed detail call, a failed spot check, a budget that runs out, a young role far down the list, a stored role, a list that repeats a role, and 12 kinds of missing or broken memory;
the service pull after pull, a restart, the switch in both directions, two companies with the same role id, a re-post that is then stored, the clock of the memory, a wider window, a full memory, the closure of a vanished role and the absence of a sharp drop on a board where old roles outnumber stored ones, a partial pull; a whole `ingestAll()` run on the real registry and its paging block, log line and schedule summary).
The new tests were also run against 15 deliberate breaks of the code (a board size that ignores remembered roles, no write on a spot check, no label check, no window check, the memory consulted for stored roles, and others): 14 make a test fail; the 15th (the memory also asked about a role listed twice) changes nothing, because a repeated role is skipped before the memory is looked at.

## Release 30 (Nov 2026): the pull's log names the employers it could not read

**What was wrong.** A company that was started and could not be read left its reason in one place only: its sync state in the database (`last_error`, `health`), which the owner sees in the admin source-health report. The pull's log counted such a company nowhere. On 7 Nov 2026 the `ingestion paging` line said `companies 53` for 33 Workday boards and 21 SmartRecruiters boards (those two adapters are the ones it counts) and one of the 54 was missing from it: NXP Semiconductors (`nxp.wd3/careers`) had answered Workday's "tenant not found" (HTTP 422, an empty message) at every pull, and nobody could tell from the logs which company it was, or that it was failing at all.

**What changed.** One pure function, `summarizeFailures(results, { max = 20, maxLen = 140 })`, and one log line in `ingestAll` of `services/jobs/sources/company-source.service.js`:

`[company-source] ingestion failures {"count":N,"companies":[{"company":"…","error":"…"}]} -- N companies could not be read this run`

written right after the `ingestion http` line and only when N is above 0. A failure is a company that was started and answered `ok: false`; a company the run did not start (`skipped`: the run deadline, the memory guard) is not a failure and not listed. At most 20 companies are named, in registry order, each with its error flattened to one line and cut at 140 characters; `count` is always the full number, and the sentence says "(the first 20 are listed)" when the list is cut. The same object is `failures` in the value `ingestAll()` returns. A log that throws still cannot fail the run (the line sits inside the same try-block as the other summary lines).

**Not changed.** No request, no stored role, no sync state, no setting, no closure rule. The result gains one field; nothing reads it yet.

Tests: `test:company-source-failure-log` (35 assertions: the function on an empty and a non-list input, skipped results, the cap of 20 and a custom cap, a bad cap, the 140-character cut, whitespace in an error, a missing error, no change to its input; `ingestAll` with a small registry and a stubbed `ingestOne` for a few failures with one skipped and one throw, 25 failures capped at 20, no failure, only skipped, a log that throws, and the order of the lines). Eight deliberate breaks of the code were run against it and all eight make a test fail.

**How to read it.** Runbook section 5j.

**Rollback.** Deploy the previous commit; nothing depends on this release.

## Release 31 (Nov 2026): eleven more of the world's largest employers

**What changed.** Data only: eleven new entries, and one switched off, in `services/jobs/sources/registry.json` (205 to 216 entries, 203 to 213 enabled, 43 to 53 enabled Workday boards) and a paragraph in its `_comment`. No code, no setting, no rule. The Workday adapter, the country filter (Release 25), the 30-day window, the closure rules, the memory guard, the old-role memory (Release 29) and the pull schedule treat the new boards exactly as they treat the 43 already there. `test:company-source-registry` and the eight other job tests that read the registry pass on the new file.

**Which eleven.** Walmart (`walmart.wd504/WalmartExternal`), Intel (`intel.wd1/External`), Wells Fargo (`wf.wd1/WellsFargoJobs`), Micron Technology (`micron.wd1/External`), Broadcom (`broadcom.wd1/External_Career`), Thomson Reuters (`thomsonreuters.wd5/External_Career_Site`), KONE (`kone.wd3/Careers`), Capital One (`capitalone.wd12/Capital_One`), Flex (`flextronics.wd1/Careers`), PayPal (`paypal.wd1/jobs`) and UiPath (`path.wd1/External`).
Each was measured on 7 Nov 2026 with the Release 28 tape (`scripts/probe-workday-board.mjs`: at most two requests a board, 1.3 s apart; the run that held these boards made 33 requests for 22 boards and none was answered 403 or 429) and was taken only if the first page of the list our pull would read held at least 5 roles of ours inside the 30-day window. The boards' own filter counts for our four countries, any age, add up to 1,234 roles (India 961, UK 207, Australia 46, UAE 20); the share posted in the last 30 days is what is stored. Walmart's board moved from `walmart.wd5` to `walmart.wd504` (the old address answers HTTP 422 on the list endpoint) and was measured at the new address.

**Fortune 500.** Seven of the eleven carry a citation of their place on the 2026 list from two aggregations of Fortune's data (demandsage.com and us500.com, which differ by a few places): Walmart 2, Wells Fargo 38 (37 on the second), Capital One 63 (61), Broadcom 70 (67), Intel 88 (84), Micron Technology 125 (116) and PayPal 139 (129). The other four (Thomson Reuters, KONE, Flex, UiPath) carry no flag. `npm run coverage:report` now counts 38 of 500 (it was 31).

**What they cost.** All eleven together are at most 70 list pages a pull (Micron 16, Walmart 10, KONE 7, Capital One 7, Wells Fargo 6, Thomson Reuters 6, Intel 5, Broadcom 5, UiPath 4, Flex 2, PayPal 2; the pull stops at the first page that crosses the window line, so a board often needs fewer), spread over five Workday shards: wd1 40, wd504 10, wd3 7, wd12 7 and wd5 6. A shard is asked 4 requests at a time, 100 ms apart, however many of our boards sit on it (`resolveHostPolicy` in `http-retry.js`), so more boards on a shard wait their turn rather than ask faster: wd1 goes from 9 to 16 boards, wd5 from 20 to 21, wd3 stays at 6 (KONE comes in, NXP goes out, see below), wd12 from 3 to 4 and wd504 is new. The list pages are the small part. What costs time is the detail call (one request a role) of every role that is new to us: a new board pays it once for each role of ours inside the window on its first pull, and from then on only for the roles posted since, while the Release 29 memory skips the old ones. The first pull of each new board therefore costs more than every later one, and the new boards are `never_attempted`, so the pull's run order starts them first among the paging boards.

**What the pull has room for.** Little, and that is why this is a first wave. At 02:04 UTC on 8 Nov 2026, the second pull on Releases 28 and 29, the 63 paging companies were read in 233.4 of the 240 seconds (639 list pages; 454 detail calls paid and 746 saved by the Release 29 memory; every company started; one partial at the deadline). The first pull on that code, at 01:04 UTC with the memory still empty, ran out of time and left 16 companies unstarted (they were read first at 02:04, as the run order intends). The machine was not the limit: Render's CPU readings for the 02:04 pull averaged 0.09 of the 0.5 CPU allowed (highest 30-second reading 0.26) and the memory peak was 329 MB against the guard's 358 MB soft line. Four companies are read at a time (`COMPANY_SOURCE_INGEST_CONCURRENCY`, 4 unless the environment says otherwise), so the pull is mostly waiting for the employers' servers, and a board added costs roughly its own reading time divided by four. The 6.6 seconds left at 02:04 are less than eleven first readings, so the first pulls after the deploy are expected to leave companies unstarted (`skipped_companies` above 0): they go first the next hour and nothing is closed. Whether the steady state fits is not known until it has been seen. The eleven add 70 list pages to the 639 of 02:04 (11%); the nine held back would add 125 more (20%). The deadline cannot simply be raised: the cron's own call is cut off at 280 s (`ops/runbook.md`, section 5c).

**Held back, and left out.** Nine boards were measured the same way and held back to a second wave so that the effect of these eleven on the 240-second pull can be watched first: Hitachi (48 list pages; India 750, UK 98, Australia 90, UAE 17), KBR (26; Australia 261, UAE 145, India 105, UK 96), Salesforce (13; UK 103, India 88, Australia 45, UAE 12), Bolton Clarke (12; Australia 223, UK 5), Commonwealth Bank of Australia (11; Australia 121, India 75, UK 2), NBN Co (5; Australia 80), Vanderlande (4; Australia 13, UK 4, India 3), Boeing (3; UK 47, India 2, UAE 1) and Allens (3; Australia 46), 125 list pages in all. Left out on purpose: Hungry Jack's (52 list pages, mostly shop-floor roles), Accenture (the board shows only the newest 2,000 of its 33,610 roles in India and costs 100 list pages a pull), Dell and American Express (no working address found: HTTP 422 on every server tried), Qualcomm (the board lists no role) and Autodesk and Fidelity International (fewer than 5 fresh roles on the first page).

**One switched off.** NXP Semiconductors (`nxp.wd3/careers`) is set to `"enabled": false` with a `disabled_reason`. Its board has answered Workday's "tenant not found" (HTTP 422, an empty message) at every pull since at least 7 Nov 2026 (Release 30 made that visible in the `ingestion failures` line; it was asked by hand once more on 8 Nov 2026 with the same answer) and no working address has been found, so the pull no longer asks for it every hour and the `ingestion failures` line, which is written only when a company could not be read, should disappear from the log. Nothing it stored is touched by this change: the roles it still holds are closed by the 48-hour backstop when nothing re-confirms them, as they already are while it fails. Set `enabled` to true again when a working address is known.

**Not changed.** No request is made differently, no stored role is touched, and the other 204 entries are as they were. The `country`, `industry` and `startup` fields of the new entries are display fields, as before; `country` is the employer's head office, not where it hires.

**How to read it.** Runbook section 5k.

**Rollback.** Set `"enabled": false` (with a `disabled_reason`) on an entry, or remove it: a registry change, so a deploy. The roles it stored are closed by the 48-hour backstop when nothing re-confirms them. Deploying the previous commit removes all eleven at once and switches NXP back on.

Tests: nothing new to test; the registry test (`test:company-source-registry`: unique identifiers, a valid shard and site name on every Workday entry, the Fortune 500 field's shape) and the job tests that read the registry were run on the new file.

## Why this is a genuinely different system from what exists today

`PRODUCTION_SCHEDULER_DESIGN.md` describes the current architecture:
live, on-demand third-party job-board aggregation (Adzuna, Reed, RemoteOK,
etc.) via `ProviderRegistry`, refreshed hourly for a curated query set,
never persisted as a standing inventory. What this document designs is
different in kind: **direct ingestion from company career sites/ATS
platforms**, persisted as NotCookedJobs' own job inventory, refreshed on
its own schedule, independent of what any aggregator API happens to
return for a given search query. Both systems can and should coexist —
the aggregator layer covers breadth across the open job market; direct
ATS ingestion covers depth and freshness for specific target companies
(Fortune 500, notable startups) an aggregator API may index slowly, only
partially, or not at all.

## Source strategy — public, documented ATS endpoints only

Per the explicit instruction: **no scraping that violates provider
terms**, and a strong preference for official/public feeds. The three
named platforms (Greenhouse, Lever, Ashby) are relevant specifically
because each publishes a **public, unauthenticated job-board API**
intended for exactly this use case (many job aggregators and company
career pages already consume these to power their own "open roles"
widgets) — this is fetching data a company has deliberately made public
for external consumption, not scraping a private or ToS-restricted
surface. **This document deliberately does not hardcode exact current URL
paths or response shapes as fact** — API surfaces can and do change
between when this was written and when it's implemented, and asserting a
specific URL format here without a live request to verify it against
would repeat this engagement's own standing rule against presenting
unverified claims as fact. **The first task of the implementation round
should be confirming each platform's current public API documentation
directly**, not trusting this document's memory of it.

For a company not on any of these three ATS platforms, the fallback,
still respecting the "no ToS-violating scraping" rule, is: (a) check
whether the company publishes its own structured jobs feed (many careers
pages expose a JSON endpoint their own frontend calls — inspectable via
the site's own public network requests, not a ToS violation to observe
what a page's own JS already fetches publicly), or (b) skip that company
for automated ingestion and rely on the existing aggregator layer to
surface whatever a general job board indexes for it. Never fall back to
scraping rendered HTML against a site's stated terms.

## Company registry — the missing piece this needs first

Direct ingestion needs to know *which* companies to ingest from and which
ATS each uses — this doesn't exist yet. Design:

- A new collection, e.g. `ingestion_sources`: `{ id, company_name,
  company_url, ats_platform ('greenhouse'|'lever'|'ashby'|'custom'|
  'unknown'), ats_identifier (the company's slug/board-token on that
  platform), tier ('fortune500'|'startup'|'global'|'remote-first'),
  enabled, last_ingested_at, last_ingestion_status, consecutive_failures }`.
- **ATS detection**: for a company not yet classified, a one-time (not
  per-refresh) lookup step that checks whether a Greenhouse/Lever/Ashby
  board exists for a derived slug candidate (e.g. the company's common
  name, normalized) — this is a registry-building task, run occasionally
  and reviewed by a human before enabling automated ingestion for a new
  source, not a fully automatic "guess and trust" pipeline. Misclassifying
  a source (e.g. ingesting the wrong company's board under a similar name)
  is a real, avoidable risk this manual-review step exists specifically to
  prevent.
- Seeding this registry with an initial Fortune 500 + notable-startup list
  is itself real, non-trivial work — sized for its own implementation
  round, not assumed to be a side effect of building the ingestion code.

## Ingestion adapter interface

One adapter per ATS platform, deliberately shaped like the existing
`services/jobs/providers/*.provider.js` pattern this codebase already
uses (same `{ name, search()/fetch(), enabled }` shape) so it plugs into
the same kind of registry/health-tracking infrastructure
`ProviderRegistry` already provides, rather than inventing a parallel
pattern:

```
GreenhouseAdapter.fetchJobs(companyIdentifier) -> RawJob[]
LeverAdapter.fetchJobs(companyIdentifier)      -> RawJob[]
AshbyAdapter.fetchJobs(companyIdentifier)      -> RawJob[]
```

Each adapter is responsible only for calling its platform's public API and
returning a raw response — normalization (below) is a separate, shared
step so adding a fourth ATS platform later doesn't require touching the
normalization logic.

## Normalization schema (the target document shape)

Every ingested job, regardless of source ATS, normalizes to one shared
shape before persistence — covering exactly the fields Round 16 listed:

```
{
  id,                    // internal UUID, generated at ingestion
  source: 'greenhouse' | 'lever' | 'ashby' | ...,
  source_job_id,         // the ATS's own job/posting ID, for dedup + re-fetch
  company_name,
  company_url,
  ats_identifier,        // links back to ingestion_sources
  title,
  description,           // raw HTML/text as the ATS provides it
  requirements,          // extracted if the ATS structures this separately; otherwise left inside description, not fabricated by AI-guessing structure that isn't there
  skills,                // only populated if genuinely extractable from structured ATS fields — NOT AI-inferred at ingestion time (an AI-guessed skill list presented as if the employer stated it would be a fabrication risk, matching this engagement's own standing rule against fabricated/mocked results)
  location,
  remote_status,         // 'remote' | 'hybrid' | 'onsite' | 'unspecified' — many ATS platforms provide this explicitly; never inferred from title/description text alone
  employment_type,       // full-time/part-time/contract/intern, if the ATS provides it
  salary,                // only if the ATS/posting explicitly states one — left null otherwise, never estimated
  application_url,       // the ATS's own apply link — never rewritten to point elsewhere
  source_url,            // the canonical posting URL on the ATS's own board
  first_seen_at,
  last_seen_at,          // updated every time a refresh pass re-confirms this posting still exists
  freshness_timestamp,   // = last_seen_at; the field name Round 16 specifically asked for, kept as an explicit alias for clarity in queries
  status: 'active' | 'stale' | 'removed',
}
```

## Deduplication

Primary key for dedup: `(source, source_job_id)` — exact, not fuzzy,
since each ATS already assigns its own stable posting ID. A secondary,
fuzzy dedup pass (same normalized title + company + location, mirroring
the existing `ProviderRegistry.searchAll()`'s own cross-source dedup
logic) catches the case where the same role is separately listed on two
different sources (e.g. a company's Greenhouse board and a redundant
LinkedIn/aggregator listing already surfaced by the existing provider
layer) — reusing a pattern this codebase has already proven, not
inventing a new one.

## Freshness and staleness

> **Release 16 (Nov 2026)** decided the open questions below: a role is closed after it is missing from two
> successful pulls of its company in a row, closed roles are deleted after 2 days, and roles older than 60 days
> are deleted whatever their status. See the Release 16 section near the top of this file.

`last_seen_at` updates on every refresh pass that still finds the posting.
A posting not re-seen for N consecutive refresh cycles (exact N to be
decided by the implementation round based on real refresh-interval data,
not guessed here) moves to `status: 'stale'`, then `'removed'` after a
further grace period — never hard-deleted immediately, so a transient ATS
API hiccup doesn't wrongly disappear a still-live posting.

## Search read path (Oct 2026)

Search used to read `ingested_company_jobs` with
`find({ status: 'active' }).limit(1000)` — the first 1,000 live jobs in
natural order, whatever the query — so ~9,300 of ~10,300 live jobs could
never be found. `companySourceService.searchActiveJobs()` replaces it
(`getActiveJobs()` stays as the degraded-mode read):

- A **light in-process index** (`services/jobs/sources/job-search-index.js`)
  holds one small row per live job (title + company text, lower-cased
  location, remote flag, `posted_at`; ~4 MB for ~10.3k jobs), loaded by one
  projection-only read — descriptions, metadata and URLs are never loaded.
  No Mongo index is added and no per-search `$regex` scan runs.
- A search ranks those rows with `queryRelevance()` (the same function that
  fills each result's `query_relevance`), keeps the top 500, and fetches only
  those full documents by `_id`. A blank query browses newest-first. Closed
  jobs never appear: scans and hydration both require `status: 'active'`.
- The index lives 10 minutes, then refreshes in the background
  (stale-while-revalidate, single-flight). A failed refresh keeps serving the
  last good index and is retried after 30 s; a failed cold start falls back to
  the old bounded read. Look for `[job-search-index]` lines in the web logs.
- Tuning / kill switch (web service env): `JOB_SEARCH_INDEX=off` restores the
  old bounded read, `JOB_SEARCH_INDEX_TTL_MS` (30 s – 1 h),
  `JOB_SEARCH_DIRECT_LIMIT` (20 – 1,000 results per search),
  `JOB_SEARCH_INDEX_MAX_ROWS` (1,000 – 200,000; the index is capped there and
  logs `TRUNCATED` if the collection outgrows it).

Cost: one projection scan of the collection per web instance per refresh
interval while searches are happening (it reads every live document
server-side but returns only ~2 MB), plus one `_id` lookup of at most 500
documents per distinct search.

## Refresh cadence: hourly, as specified — with an honest capacity note

> **Release 16 (Nov 2026):** the cron still calls the endpoint every hour, but new listings are pulled once every
> 3 hours (`INGEST_EVERY_HOURS`); see "The pull" in the Release 16 section near the top of this file.

An hourly target is achievable for a modest number of tracked companies
(the constraint is API rate limits per ATS platform and total request
volume, not the 1-hour window itself), but this document does not claim a
specific company count is safe at hourly cadence without the
implementation round actually measuring real request timing/rate-limit
headroom against each platform — asserting a number here would be a
guess, not a verified capacity plan.

## Implementation sequence for the next round (not this one)

1. Build the `ingestion_sources` collection and a minimal admin UI/script
   to seed and review it (human-reviewed, not auto-populated at scale
   initially).
2. Build one adapter first (whichever ATS the initial seed list uses
   most, likely Greenhouse given its prevalence among tracked
   Fortune-500/startup employers) and the shared normalization + dedup
   pipeline end-to-end for that one adapter, tested against a handful of
   real companies before adding the second and third adapters.
3. Add the stale-job cleanup pass (`PRODUCTION_SCHEDULER_DESIGN.md` §3)
   once a persistent `ingested_jobs` collection actually exists.
4. Wire the refresh into the same GitHub Actions scheduler pattern already
   proven for cache-warmup — a new workflow or an added step, not a new
   scheduling platform.
5. Only then evaluate whether Lever/Ashby adapters, and a genuinely large
   company registry, are worth the added ingestion volume/complexity.

This sequencing exists specifically so the next round doesn't attempt all
three adapters and a large company registry simultaneously — exactly the
kind of scope this engagement's own standing quality gate ("no feature is
done until it actually works end-to-end") warns against building all at
once without real verification at each step.
