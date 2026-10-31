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
