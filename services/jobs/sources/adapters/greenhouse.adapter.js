// Round 23 — Greenhouse adapter. ONE adapter serves every company on
// Greenhouse's public job board API (this is the "reusable adapter, not
// one-off per-company code" requirement from Part 6): pass a different
// `sourceIdentifier` (the company's board token, e.g. "airbnb") and it
// works for any of them.
//
// API: https://developers.greenhouse.io/job-board.html — a public, no-auth,
// read-only JSON endpoint Greenhouse itself documents and intends for this
// exact purpose (job-board aggregation). No scraping, no ToS violation, no
// rate-limit evasion: a single GET per company per ingestion run.
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch } from '../http-retry.js' // Release 17: limiter + 429/5xx retries (see http-retry.js)

// Bounded per-source timeout (Sept 2026 cron-timeout fix, see
// fetch-with-timeout.js's header for the full root-cause story). Overridable
// via env var so tests can use a tiny value instead of waiting out a real
// production-sized timeout; production default is generous for this kind of
// small JSON API while keeping ingestAll()'s worst case bounded.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000

export const greenhouseAdapter = {
  platform: 'greenhouse',
  async fetchJobs({ sourceIdentifier, companyName, careersUrl, domain, ctx }) {
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(sourceIdentifier)}/jobs?content=true`
    const res = await politeFetch(url, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
    if (!res.ok) throw new Error(`greenhouse:${sourceIdentifier} returned HTTP ${res.status}`)
    const json = await res.json()
    const jobs = Array.isArray(json.jobs) ? json.jobs : []
    return jobs.map(j => toCanonicalJob({
      title: j.title,
      company: companyName,
      description: j.content || '',
      location: j.location?.name || 'Not specified',
      // Greenhouse's own metadata sometimes carries a "Workplace Type"
      // custom field (see live sample: Hybrid/Remote/Onsite) — use it when
      // present; otherwise 'unspecified', never a text-regex guess.
      workplaceType: (j.metadata || []).find(m => /workplace type/i.test(m.name || ''))?.value?.toString().toLowerCase() || undefined,
      employmentType: undefined,
      source: `direct:greenhouse:${sourceIdentifier}`,
      sourceJobId: j.id,
      applicationUrl: j.absolute_url || null,
      companyCareersUrl: careersUrl || (domain ? `https://${domain}` : null),
      postedAt: j.first_published || j.updated_at || null,
      sourceMetadata: { platform: 'greenhouse', board: sourceIdentifier, requisition_id: j.requisition_id || null },
    }))
  },
}
