// Round 23 — Lever adapter. One reusable adapter for every company on
// Lever's public postings API (Part 6) — pass a different `sourceIdentifier`
// (the company's Lever site slug, e.g. "palantir") to ingest a different
// company; no per-company code.
//
// API: https://github.com/lever/postings-api — Lever's own public,
// no-auth, read-only JSON postings API, explicitly documented and intended
// for exactly this kind of external job-board consumption. Not every
// company on Lever exposes this endpoint publicly (some Lever customers
// disable the public board); this adapter simply throws for those, which
// the ingestion pipeline records as a sync error rather than silently
// fabricating jobs.
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch } from '../http-retry.js' // Release 17: limiter + 429/5xx retries (see http-retry.js)

// Bounded per-source timeout (Sept 2026 cron-timeout fix) -- see
// greenhouse.adapter.js's identical constant for the full explanation.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000

export const leverAdapter = {
  platform: 'lever',
  async fetchJobs({ sourceIdentifier, companyName, careersUrl, domain, ctx }) {
    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(sourceIdentifier)}?mode=json`
    const res = await politeFetch(url, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
    if (!res.ok) throw new Error(`lever:${sourceIdentifier} returned HTTP ${res.status}`)
    const json = await res.json()
    const jobs = Array.isArray(json) ? json : []
    return jobs.map(j => toCanonicalJob({
      title: j.text,
      company: companyName,
      description: j.descriptionPlain || j.description || '',
      location: j.categories?.location || 'Not specified',
      workplaceType: (j.workplaceType || '').toLowerCase() || undefined,
      employmentType: j.categories?.commitment || undefined,
      source: `direct:lever:${sourceIdentifier}`,
      sourceJobId: j.id,
      applicationUrl: j.applyUrl || j.hostedUrl || null,
      companyCareersUrl: careersUrl || (domain ? `https://${domain}` : null),
      postedAt: j.createdAt ? new Date(Number(j.createdAt)).toISOString() : null,
      sourceMetadata: { platform: 'lever', site: sourceIdentifier, team: j.categories?.team || null },
    }))
  },
}
