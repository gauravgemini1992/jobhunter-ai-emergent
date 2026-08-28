// Reed (UK): free API with signup. Requires REED_API_KEY (basic auth).
// Docs: https://www.reed.co.uk/developers/jobseeker
export class ReedProvider {
  get name() { return 'reed' }
  constructor() { this.apiKey = process.env.REED_API_KEY || '' }
  async search({ query = '', location = '', limit = 20 } = {}) {
    if (!this.apiKey) return []
    try {
      const params = new URLSearchParams({ resultsToTake: String(Math.min(limit, 100)) })
      if (query) params.set('keywords', query)
      if (location) params.set('locationName', location)
      const url = `https://www.reed.co.uk/api/1.0/search?${params}`
      const auth = 'Basic ' + Buffer.from(`${this.apiKey}:`).toString('base64')
      const res = await fetch(url, { headers: { Authorization: auth }, next: { revalidate: 300 } })
      if (!res.ok) return []
      const json = await res.json()
      const list = Array.isArray(json.results) ? json.results : []
      return list.slice(0, limit).map(j => ({
        external_id: `reed-${j.jobId}`,
        title: j.jobTitle,
        company: j.employerName,
        location: j.locationName || 'UK',
        remote: /remote|home/i.test(j.jobTitle + ' ' + j.jobDescription),
        tags: [], job_types: [j.contractType].filter(Boolean),
        description_html: j.jobDescription || '',
        description_text: (j.jobDescription || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.jobUrl,
        posted_at: j.date || new Date().toISOString(),
        source: 'reed',
        salary: (j.minimumSalary || j.maximumSalary) ? { min: j.minimumSalary, max: j.maximumSalary, currency: 'GBP' } : null,
      }))
    } catch { return [] }
  }
}
export const reedProvider = new ReedProvider()
