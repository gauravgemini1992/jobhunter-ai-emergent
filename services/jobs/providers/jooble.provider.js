// Jooble: free jobs API. Requires JOOBLE_API_KEY.
// Docs: https://jooble.org/api/about
export class JoobleProvider {
  get name() { return 'jooble' }
  constructor() { this.apiKey = process.env.JOOBLE_API_KEY || '' }
  async search({ query = '', location = '', limit = 20 } = {}) {
    if (!this.apiKey) return []
    try {
      const url = `https://jooble.org/api/${this.apiKey}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords: query || 'developer', location: location || '', page: '1' }),
        next: { revalidate: 300 },
      })
      if (!res.ok) return []
      const json = await res.json()
      const list = Array.isArray(json.jobs) ? json.jobs : []
      return list.slice(0, limit).map(j => ({
        external_id: `jooble-${j.id || Buffer.from(j.link || '').toString('base64').slice(0, 16)}`,
        title: j.title,
        company: j.company || 'Unknown',
        location: j.location || 'Unknown',
        remote: /remote/i.test(`${j.title} ${j.location || ''}`),
        tags: [], job_types: [j.type].filter(Boolean),
        description_html: j.snippet || '',
        description_text: (j.snippet || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
        url: j.link,
        posted_at: j.updated || new Date().toISOString(),
        source: 'jooble',
        salary: j.salary ? { text: j.salary } : null,
      }))
    } catch { return [] }
  }
}
export const joobleProvider = new JoobleProvider()
