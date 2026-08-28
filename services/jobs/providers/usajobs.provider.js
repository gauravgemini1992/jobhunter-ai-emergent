// USAJobs: free US government jobs API. Requires User-Agent + optional Authorization-Key.
// Docs: https://developer.usajobs.gov/
export class USAJobsProvider {
  get name() { return 'usajobs' }
  constructor() { this.userAgent = process.env.USAJOBS_USER_AGENT || 'notcookedjobs@example.com'; this.authKey = process.env.USAJOBS_AUTH_KEY || '' }
  async search({ query = '', location = '', limit = 15 } = {}) {
    try {
      const params = new URLSearchParams({ ResultsPerPage: String(Math.min(limit, 50)) })
      if (query) params.set('Keyword', query)
      if (location) params.set('LocationName', location)
      const headers = { 'User-Agent': this.userAgent, 'Host': 'data.usajobs.gov' }
      if (this.authKey) headers['Authorization-Key'] = this.authKey
      const url = `https://data.usajobs.gov/api/Search?${params}`
      const res = await fetch(url, { headers, next: { revalidate: 600 } })
      if (!res.ok) return []
      const json = await res.json()
      const items = json?.SearchResult?.SearchResultItems || []
      return items.slice(0, limit).map(w => {
        const d = w.MatchedObjectDescriptor || {}
        const loc = (d.PositionLocation || []).map(l => l.LocationName).join(', ')
        return {
          external_id: `usajobs-${d.PositionID || w.MatchedObjectId}`,
          title: d.PositionTitle, company: d.OrganizationName || 'US Government',
          location: loc || 'USA', remote: /remote|telework/i.test(d.PositionTitle + ' ' + (d.QualificationSummary || '')),
          tags: (d.JobCategory || []).map(c => c.Name),
          job_types: (d.PositionSchedule || []).map(s => s.Name),
          description_html: d.QualificationSummary || '',
          description_text: (d.QualificationSummary || '').slice(0, 4000),
          url: d.PositionURI, posted_at: d.PublicationStartDate || new Date().toISOString(),
          source: 'usajobs',
          salary: d.PositionRemuneration?.[0] ? {
            min: Number(d.PositionRemuneration[0].MinimumRange) || null,
            max: Number(d.PositionRemuneration[0].MaximumRange) || null,
            currency: 'USD',
          } : null,
        }
      })
    } catch { return [] }
  }
}
export const usajobsProvider = new USAJobsProvider()
