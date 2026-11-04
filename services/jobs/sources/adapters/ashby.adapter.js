// Round 23 — Ashby adapter. One reusable adapter for every company on
// Ashby's public job-board posting API (Part 6) — pass a different
// `sourceIdentifier` (the company's Ashby job-board slug, e.g. "ramp") to
// ingest a different company; no per-company code.
//
// API: https://developers.ashbyhq.com/reference/jobpostingapi — Ashby's
// own public, no-auth, read-only JSON job-board API, documented and
// intended for exactly this kind of external consumption.
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch } from '../http-retry.js' // Release 17: limiter + 429/5xx retries (see http-retry.js)

// Bounded per-source timeout (Sept 2026 cron-timeout fix) -- see
// greenhouse.adapter.js's identical constant for the full explanation.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000

export const ashbyAdapter = {
  platform: 'ashby',
  async fetchJobs({ sourceIdentifier, companyName, careersUrl, domain, ctx }) {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(sourceIdentifier)}`
    const res = await politeFetch(url, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
    if (!res.ok) throw new Error(`ashby:${sourceIdentifier} returned HTTP ${res.status}`)
    const json = await res.json()
    const jobs = Array.isArray(json.jobs) ? json.jobs : []
    return jobs.map(j => toCanonicalJob({
      title: j.title,
      company: companyName,
      description: j.descriptionPlain || j.description || '',
      location: j.location || 'Not specified',
      workplaceType: j.isRemote ? 'remote' : ((j.workplaceType || '').toLowerCase() || undefined),
      employmentType: (j.employmentType || '').toLowerCase() || undefined,
      source: `direct:ashby:${sourceIdentifier}`,
      sourceJobId: j.id,
      applicationUrl: j.applyUrl || j.jobUrl || null,
      companyCareersUrl: careersUrl || (domain ? `https://${domain}` : null),
      postedAt: j.publishedAt || null,
      sourceMetadata: { platform: 'ashby', board: sourceIdentifier, department: j.department || null, team: j.team || null },
    }))
  },
}
