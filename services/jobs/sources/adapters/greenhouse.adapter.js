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

export const greenhouseAdapter = {
  platform: 'greenhouse',
  async fetchJobs({ sourceIdentifier, companyName, careersUrl, domain }) {
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(sourceIdentifier)}/jobs?content=true`
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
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
