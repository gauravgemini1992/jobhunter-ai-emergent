// Adzuna: real jobs across IN, UK, US, AU, CA, SG, EU. Primary provider.
export class AdzunaProvider {
  get name() { return 'adzuna' }
  constructor() {
    this.appId = process.env.ADZUNA_APP_ID
    this.appKey = process.env.ADZUNA_APP_KEY
  }
  async search({ query = '', location = '', country = 'in', limit = 20 } = {}) {
    if (!this.appId || !this.appKey) return []
    const c = (country || 'in').toLowerCase()
    const params = new URLSearchParams({
      app_id: this.appId, app_key: this.appKey,
      results_per_page: String(Math.min(limit, 50)), 'content-type': 'application/json',
    })
    if (query) params.set('what', query)
    if (location) params.set('where', location)
    const url = `https://api.adzuna.com/v1/api/jobs/${c}/search/1?${params}`
    try {
      const res = await fetch(url, { next: { revalidate: 180 } })
      if (!res.ok) return []
      const json = await res.json()
      return (json.results || []).map(j => ({
        external_id: String(j.id),
        title: j.title, company: j.company?.display_name || 'Unknown',
        location: j.location?.display_name || 'Unknown', remote: /remote/i.test(j.title || j.description || ''),
        tags: [j.category?.label].filter(Boolean),
        job_types: j.contract_type ? [j.contract_type] : [],
        description_html: j.description || '',
        description_text: (j.description || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.redirect_url,
        posted_at: j.created || new Date().toISOString(),
        source: 'adzuna',
        salary: (j.salary_min || j.salary_max) ? { min: j.salary_min, max: j.salary_max, currency: c.toUpperCase() === 'IN' ? 'INR' : 'USD' } : null,
      }))
    } catch { return [] }
  }
}
export const adzunaProvider = new AdzunaProvider()
