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
   Workday and SmartRecruiters boards page and are checked in the browser. Country, industry and startup are not guessed by the script. The exit code is 0 when at least one board gave a verdict, 1 when every board FAILED (usually the network) and 2 for a mistake in the command.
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
