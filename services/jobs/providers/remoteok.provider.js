// RemoteOK public feed — no auth.
export class RemoteOKProvider {
  get name() { return 'remoteok' }
  async search({ query = '', location = '', limit = 20 } = {}) {
    try {
      const res = await fetch('https://remoteok.com/api', { headers: { 'User-Agent': 'JobHunterAI/1.0' }, next: { revalidate: 300 } })
      if (!res.ok) return []
      const json = await res.json()
      const list = Array.isArray(json) ? json.filter(x => x?.id) : []
      const q = query.toLowerCase().trim(); const loc = location.toLowerCase().trim()
      const filtered = list.filter(j => {
        const okQ = !q || `${j.position || ''} ${j.description || ''} ${(j.tags || []).join(' ')}`.toLowerCase().includes(q)
        const okL = !loc || loc.includes('remote') || (j.location || '').toLowerCase().includes(loc)
        return okQ && okL
      })
      return filtered.slice(0, limit).map(j => ({
        external_id: String(j.id), title: j.position || j.title, company: j.company,
        location: j.location || 'Remote', remote: true, tags: j.tags || [], job_types: [],
        description_html: j.description || '', description_text: (j.description || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.url || `https://remoteok.com/remote-jobs/${j.id}`, posted_at: j.date || new Date().toISOString(), source: 'remoteok',
      }))
    } catch { return [] }
  }
}
export const remoteokProvider = new RemoteOKProvider()
