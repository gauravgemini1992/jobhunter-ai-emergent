// Sept 2026 — Directive #2 Step 3: SmartRecruiters adapter. ONE adapter
// serves every company on SmartRecruiters' public Posting API — pass a
// different `sourceIdentifier` (the company's `companyIdentifier`, e.g.
// "ServiceNow") and it works for any of them; no per-company code.
//
// API: https://developers.smartrecruiters.com/docs/job-postings-api — a
// public, no-auth, read-only JSON API SmartRecruiters itself documents for
// external job-board syndication (`security: [{}, ...]` in their own OpenAPI
// spec — genuinely open, not a private/partner-only endpoint). Verified live
// this round against 15 real companies (ServiceNow, Bosch Group, Avery
// Dennison, NielsenIQ, Nexthink, Experian, Xplor, Wise, Tipico, JYSK, Frasers
// Group, National Vision, Asbury Communities, Wynn Resorts, Radisson Hotel
// Group — see registry.json).
//
// Two real API behaviors shape this adapter (both confirmed live, not
// assumed):
//  1. The list endpoint returns HTTP 200 with an empty `content: []` for
//     BOTH an invalid `companyIdentifier` and a valid-but-currently-empty
//     one — a 200 status alone never proves a company genuinely works;
//     registry.json entries are only added after independently confirming
//     `totalFound > 0` with a real job in the response.
//  2. The list endpoint carries no job description and no apply link — both
//     only exist behind a second, per-job DETAIL call. `limit` is capped by
//     SmartRecruiters itself at 100, which also bounds MAX_JOBS_PER_COMPANY
//     by default (one page's worth of detail calls per company per run —
//     plenty for an hourly sync, and no different in kind from a browser
//     paginating the same public board).
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch } from '../http-retry.js' // Release 17: host limiter + 429/5xx retries (see http-retry.js)
import { mapLimit, DETAIL_FETCH_CONCURRENCY } from '../concurrency.js'

// Bounded per-source timeout (Sept 2026 cron-timeout fix) -- see
// greenhouse.adapter.js's identical constant for the full explanation.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000
const LIST_PAGE_SIZE = 100 // SmartRecruiters' own documented server-side cap on `limit`
const MAX_JOBS_PER_COMPANY = Number(process.env.SMARTRECRUITERS_MAX_JOBS_PER_COMPANY) || 100

export const smartrecruitersAdapter = {
  platform: 'smartrecruiters',
  async fetchJobs({ sourceIdentifier, companyName, careersUrl, ctx }) {
    const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(sourceIdentifier)}`
    const listRes = await politeFetch(`${base}/postings?limit=${LIST_PAGE_SIZE}`, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
    if (!listRes.ok) throw new Error(`smartrecruiters:${sourceIdentifier} returned HTTP ${listRes.status}`)
    const listJson = await listRes.json()
    const content = (Array.isArray(listJson.content) ? listJson.content : []).slice(0, MAX_JOBS_PER_COMPANY)

    // Per-job detail call, concurrent, independently fault-tolerant -- one
    // bad detail call must never drop the whole company (Part 7 resilience).
    // A failed detail call still leaves enough from the list response alone
    // (title, structured location, a real posted date) for a usable, honest
    // job record -- never a fabricated description in its place.
    //
    // Oct 2026 production-OOM fix: concurrency is BOUNDED (DETAIL_FETCH_
    // CONCURRENCY, default 20) instead of an unbounded `Promise.all` over up to
    // 100 jobs -- see workday.adapter.js's identical call site for the full
    // explanation. Order and per-job fault-tolerance are unchanged.
    const detailed = await mapLimit(content, DETAIL_FETCH_CONCURRENCY, async (item) => {
      try {
        const dRes = await politeFetch(`${base}/postings/${encodeURIComponent(item.id)}`, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
        if (!dRes.ok) return { item, detail: null }
        return { item, detail: await dRes.json() }
      } catch {
        return { item, detail: null }
      }
    })

    return detailed.map(({ item, detail: d }) => {
      const loc = d?.location || item.location || {}
      const sections = d?.jobAd?.sections || {}
      const description = [sections.jobDescription?.text, sections.qualifications?.text].filter(Boolean).join('\n\n')
      const locationParts = [loc.city, loc.region, loc.country].filter(Boolean)
      // `remote`/`hybrid` are SmartRecruiters' own structured booleans on
      // `location` -- trusted directly, exactly like Ashby's `isRemote`,
      // never a guess off the title/description text.
      const workplaceType = loc.remote ? 'remote' : (loc.hybrid ? 'hybrid' : (locationParts.length ? 'onsite' : undefined))
      const dept = item.department && typeof item.department === 'object' ? (item.department.label || item.department.name || null) : null
      return toCanonicalJob({
        title: d?.name || item.name,
        company: companyName,
        description,
        location: loc.fullLocation || locationParts.join(', ') || 'Not specified',
        workplaceType,
        // No clean, source-provided employment-type enum exists in this
        // shape (SmartRecruiters' `customField` array is per-company
        // configurable, not a standard field) -- 'unspecified' is honest,
        // never guessed.
        employmentType: undefined,
        source: `direct:smartrecruiters:${sourceIdentifier}`,
        sourceJobId: item.id,
        applicationUrl: d?.applyUrl || d?.postingUrl || null,
        companyCareersUrl: careersUrl || null,
        postedAt: item.releasedDate || d?.releasedDate || null,
        sourceMetadata: { platform: 'smartrecruiters', company_identifier: sourceIdentifier, department: dept, ref_number: d?.refNumber || null },
      })
    })
  },
}
