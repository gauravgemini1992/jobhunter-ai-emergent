// Sept 2026 — Directive #2 Step 3: Workday adapter. ONE adapter serves
// every company on Workday's public CXS job-board API — pass a registry
// entry's `tenant` + `wd_shard` + `site_name` (three fields Workday itself
// requires to address a given customer's board; no single slug is enough,
// unlike Greenhouse/Lever/Ashby) and it works for any of them; no
// per-company code.
//
// API: undocumented-but-public — this is the same JSON endpoint a real
// browser calls when a person visits any `*.myworkdayjobs.com` careers
// site (verified live, this round, against 15 real Fortune 500 tenants:
// Visa, Mastercard, Adobe, Cisco, HPE, CVS Health, Johnson & Johnson,
// Humana, Fiserv, Verizon, T-Mobile, U.S. Bank, General Motors, Nike,
// Ingram Micro — see registry.json). No auth, no scraping, no bypassing any
// employer protection: a bounded number of plain GET/POST requests per
// company per hourly run, identical in shape to what a browser already
// does for every visitor to that career site.
//
// Two real API limitations shape this adapter (both confirmed live, not
// assumed):
//  1. The list endpoint's own `limit` param hard-fails with HTTP 400 above
//     20 — LIST_PAGE_SIZE is fixed at Workday's own ceiling, not a choice.
//  2. The list endpoint alone carries no description, no employment type,
//     and only a relative-text posted date ("Posted Today") — genuinely
//     useful job data only exists behind a second, per-job DETAIL call.
//     Fetching detail for every job on a huge board (CVS Health alone
//     currently lists 18,000+ open reqs) would both blow the hourly cron's
//     time budget and put real, unnecessary load on one employer's API —
//     so MAX_JOBS_PER_COMPANY bounds how many jobs (newest-first, as
//     Workday returns them) this adapter pulls per company per run. This
//     is an honest, documented cap, not a silent truncation: a huge board
//     is under-covered here, never mis-reported as fully covered.
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch } from '../http-retry.js' // Release 17: shard limiter + 429/5xx retries (see http-retry.js)
import { mapLimit, DETAIL_FETCH_CONCURRENCY } from '../concurrency.js'

// Bounded per-source timeout (Sept 2026 cron-timeout fix) -- see
// greenhouse.adapter.js's identical constant for the full explanation.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000
const LIST_PAGE_SIZE = 20 // Workday's own hard ceiling -- a higher `limit` gets HTTP 400, not just truncation
const MAX_JOBS_PER_COMPANY = Number(process.env.WORKDAY_MAX_JOBS_PER_COMPANY) || 100

export const workdayAdapter = {
  platform: 'workday',
  async fetchJobs({ companyName, careersUrl, company, ctx }) {
    const tenant = company?.tenant
    const wdShard = company?.wd_shard
    const siteName = company?.site_name
    if (!tenant || !wdShard || !siteName) {
      throw new Error(`workday adapter requires "tenant", "wd_shard" and "site_name" in the registry entry for "${companyName}"`)
    }
    const base = `https://${tenant}.${wdShard}.myworkdayjobs.com/wday/cxs/${tenant}/${siteName}`

    async function fetchListPage(offset) {
      const res = await politeFetch(`${base}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ appliedFacets: {}, limit: LIST_PAGE_SIZE, offset, searchText: '' }),
      }, FETCH_TIMEOUT_MS, ctx)
      if (!res.ok) throw new Error(`workday:${tenant}/${siteName} returned HTTP ${res.status}`)
      return res.json()
    }

    // First page is a hard dependency (same single-point-of-failure shape as
    // every other adapter's one required request) -- it also tells us
    // `total`, which is what lets every remaining page fetch concurrently
    // instead of sequentially (a company with 18k jobs would otherwise cost
    // 5 sequential round-trips just to reach MAX_JOBS_PER_COMPANY).
    const first = await fetchListPage(0)
    const total = Number(first.total) || 0
    const postings = Array.isArray(first.jobPostings) ? [...first.jobPostings] : []
    const targetCount = Math.min(total, MAX_JOBS_PER_COMPANY)
    const remainingOffsets = []
    for (let offset = LIST_PAGE_SIZE; offset < targetCount; offset += LIST_PAGE_SIZE) remainingOffsets.push(offset)
    if (remainingOffsets.length) {
      // Best-effort: a later page failing (rare) just means slightly fewer
      // jobs from an already-huge board, never a whole-company failure --
      // page 0 already proved this tenant/site genuinely works.
      const pages = await Promise.all(remainingOffsets.map(o => fetchListPage(o).catch(() => ({ jobPostings: [] }))))
      for (const pg of pages) postings.push(...(Array.isArray(pg.jobPostings) ? pg.jobPostings : []))
    }
    const capped = postings.slice(0, MAX_JOBS_PER_COMPANY)

    // Per-job detail call, concurrent, independently fault-tolerant -- one
    // bad detail call (timeout, 404, malformed body) must never drop the
    // whole company (Part 7 resilience). A failed detail call still leaves
    // enough from the list response alone (title, a rough location, a
    // constructed-but-real apply URL) to be a usable, honest job record --
    // never a fabricated description in its place.
    //
    // Oct 2026 production-OOM fix: concurrency is BOUNDED (DETAIL_FETCH_
    // CONCURRENCY, default 20), not the previous unbounded `Promise.all` over
    // up to 100 jobs. With 15 Workday tenants and the orchestrator running
    // several companies at once, the old shape could hold ~800 simultaneous
    // HTTPS sockets and as many buffered 10-20KB job-description bodies at the
    // moment the web instance was closest to its 512MB limit (see
    // company-source.service.js's incident comment for the evidence). Order and
    // per-job fault-tolerance are unchanged -- mapLimit preserves input order
    // and the callback below still never throws.
    const detailed = await mapLimit(capped, DETAIL_FETCH_CONCURRENCY, async (p) => {
      try {
        const dRes = await politeFetch(`${base}${p.externalPath}`, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
        if (!dRes.ok) return { posting: p, detail: null }
        const dJson = await dRes.json()
        return { posting: p, detail: dJson?.jobPostingInfo || null }
      } catch {
        return { posting: p, detail: null }
      }
    })

    return detailed.map(({ posting: p, detail: d }) => {
      const postedAt = d?.startDate && !Number.isNaN(Date.parse(d.startDate)) ? new Date(d.startDate).toISOString() : null
      return toCanonicalJob({
        title: d?.title || p.title,
        company: companyName,
        description: d?.jobDescription || '',
        location: d?.location || p.locationsText || 'Not specified',
        // Workday's public CXS response never exposes a clean remote/hybrid/
        // onsite enum in this shape -- 'unspecified' (toCanonicalJob's
        // default for `undefined`) is the honest value here, never a guess
        // off the location string.
        workplaceType: undefined,
        employmentType: (d?.timeType || '').toLowerCase() || undefined,
        source: `direct:workday:${tenant}/${siteName}`,
        sourceJobId: d?.jobReqId || p.bulletFields?.[0] || p.externalPath,
        // externalUrl (from the detail call) IS the canonical public apply
        // link when available; the careers_url+externalPath fallback below
        // is independently verified (live HTTP 200, this round) to resolve
        // to the exact same public job page even without the detail call.
        applicationUrl: d?.externalUrl || (careersUrl ? `${careersUrl}${p.externalPath}` : null),
        companyCareersUrl: careersUrl || null,
        postedAt,
        sourceMetadata: { platform: 'workday', tenant, wd_shard: wdShard, site_name: siteName, job_req_id: d?.jobReqId || null },
      })
    })
  },
}
