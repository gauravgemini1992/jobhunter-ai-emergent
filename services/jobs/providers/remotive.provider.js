// Remotive: free remote jobs API. No auth.
// Docs: https://remotive.com/api-documentation
export class RemotiveProvider {
  get name() { return 'remotive' }
  async search({ query = '', location = '', limit = 20 } = {}) {
    try {
      const params = new URLSearchParams()
      if (query) params.set('search', query)
      const url = `https://remotive.com/api/remote-jobs${params.toString() ? '?' + params : ''}`
      const res = await fetch(url, { next: { revalidate: 300 } })
      if (!res.ok) return []
      const json = await res.json()
      const list = Array.isArray(json.jobs) ? json.jobs : []
      const loc = location.toLowerCase().trim()
      const filtered = list.filter(j => !loc || loc.includes('remote') || (j.candidate_required_location || '').toLowerCase().includes(loc))
      return filtered.slice(0, limit).map(j => ({
        external_id: `remotive-${j.id}`,
        title: j.title,
        company: j.company_name,
        location: j.candidate_required_location || 'Remote',
        remote: true,
        tags: j.tags || [],
        job_types: [j.job_type].filter(Boolean),
        description_html: j.description || '',
        description_text: (j.description || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.url,
        posted_at: j.publication_date || new Date().toISOString(),
        source: 'remotive',
        salary: j.salary ? { text: j.salary } : null,
      }))
    } catch { return [] }
  }
}
export const remotiveProvider = new RemotiveProvider()
