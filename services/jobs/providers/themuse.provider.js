// The Muse: free jobs API with 500 req/day. Optional API key raises limit.
// Docs: https://www.themuse.com/developers/api/v2
export class TheMuseProvider {
  get name() { return 'themuse' }
  constructor() { this.apiKey = process.env.THEMUSE_API_KEY || '' }
  async search({ query = '', location = '', limit = 20 } = {}) {
    try {
      const params = new URLSearchParams({ page: '0' })
      if (query) params.set('category', query)
      if (location) params.set('location', location)
      if (this.apiKey) params.set('api_key', this.apiKey)
      const url = `https://www.themuse.com/api/public/jobs?${params}`
      const res = await fetch(url, { next: { revalidate: 300 } })
      if (!res.ok) return []
      const json = await res.json()
      const list = Array.isArray(json.results) ? json.results : []
      const q = query.toLowerCase().trim()
      const filtered = q ? list.filter(j => `${j.name} ${j.contents || ''}`.toLowerCase().includes(q)) : list
      return filtered.slice(0, limit).map(j => ({
        external_id: `themuse-${j.id}`,
        title: j.name,
        company: j.company?.name || 'Unknown',
        location: (j.locations || []).map(l => l.name).join(', ') || 'Unknown',
        remote: (j.locations || []).some(l => /remote/i.test(l.name || '')),
        tags: (j.categories || []).map(c => c.name),
        job_types: [j.type].filter(Boolean),
        description_html: j.contents || '',
        description_text: (j.contents || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.refs?.landing_page || '',
        posted_at: j.publication_date || new Date().toISOString(),
        source: 'themuse',
      }))
    } catch { return [] }
  }
}
export const themuseProvider = new TheMuseProvider()
