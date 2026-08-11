// Jobicy: remote jobs RSS/JSON feed. No auth.
// Docs: https://jobicy.com/jobs-rss-feed
export class JobicyProvider {
  get name() { return 'jobicy' }
  async search({ query = '', location = '', limit = 20 } = {}) {
    try {
      const params = new URLSearchParams({ count: String(Math.min(limit, 50)), format: 'json' })
      if (query) params.set('tag', query)
      const url = `https://jobicy.com/api/v2/remote-jobs?${params}`
      const res = await fetch(url, { next: { revalidate: 300 } })
      if (!res.ok) return []
      const json = await res.json()
      const list = Array.isArray(json.jobs) ? json.jobs : []
      const q = query.toLowerCase().trim()
      const filtered = q ? list.filter(j => `${j.jobTitle} ${j.jobDescription || ''}`.toLowerCase().includes(q)) : list
      return filtered.slice(0, limit).map(j => ({
        external_id: `jobicy-${j.id}`,
        title: j.jobTitle,
        company: j.companyName,
        location: j.jobGeo || 'Remote',
        remote: true,
        tags: j.jobIndustry ? [j.jobIndustry] : [],
        job_types: j.jobType ? [j.jobType] : [],
        description_html: j.jobDescription || '',
        description_text: (j.jobDescription || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.url,
        posted_at: j.pubDate || new Date().toISOString(),
        source: 'jobicy',
        salary: (j.annualSalaryMin || j.annualSalaryMax) ? { min: j.annualSalaryMin, max: j.annualSalaryMax, currency: j.salaryCurrency || 'USD' } : null,
      }))
    } catch { return [] }
  }
}
export const jobicyProvider = new JobicyProvider()
