// Arbeitnow public job board API — no auth required.
// Docs: https://arbeitnow.com/api/job-board-api
export class ArbeitnowProvider {
  get name() { return 'arbeitnow' }
  async search({ query = '', location = '', limit = 30 } = {}) {
    const url = `https://arbeitnow.com/api/job-board-api?page=1`
    const res = await fetch(url, { next: { revalidate: 300 } })
    if (!res.ok) throw new Error(`Arbeitnow ${res.status}`)
    const json = await res.json()
    const q = query.toLowerCase().trim(); const loc = location.toLowerCase().trim()
    const filtered = (json.data || []).filter(j => {
      const okQ = !q || `${j.title} ${j.description} ${(j.tags || []).join(' ')}`.toLowerCase().includes(q)
      const okL = !loc || (j.location || '').toLowerCase().includes(loc) || (j.remote && loc.includes('remote'))
      return okQ && okL
    })
    return filtered.slice(0, limit).map(j => ({
      external_id: j.slug,
      title: j.title,
      company: j.company_name,
      location: j.location || (j.remote ? 'Remote' : 'Unknown'),
      remote: !!j.remote,
      tags: j.tags || [],
      job_types: j.job_types || [],
      description_html: j.description || '',
      description_text: (j.description || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
      url: j.url,
      posted_at: j.created_at ? new Date(j.created_at * 1000).toISOString() : new Date().toISOString(),
      source: 'arbeitnow',
    }))
  }
}
export const arbeitnowProvider = new ArbeitnowProvider()
