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
  partial run after run, a company's refresh stretches from 3 hours to 6 or 9, and the remedy is a bigger instance,
  not code.

Tests: `test:http-retry`, `test:listing-window`, `test:company-source-paging`, `test:company-source-run-order` (the
queue rule, including a deterministic starvation campaign), `test:release17-real-mongo` (the whole flow against a real
MongoDB scratch database with fake 450-listing Workday and 300-listing SmartRecruiters boards, including the queue
rule against real sync-state documents; it skips itself when none is running), plus the edited
`test:company-source-memory-guard` (it also checks the guard's wait). `test:company-source-adapters`
is the manual live check; it is not part of any automated run.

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
