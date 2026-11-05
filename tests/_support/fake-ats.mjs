// Fake employer APIs for the Release 17 paging tests (tests/jobs/company-source-paging.mjs, tests/jobs/release17-real-mongo.mjs):
// a Workday tenant (CXS list + detail) and a SmartRecruiters company (postings list + detail) that answer from an array of
// rows, count their calls, can fail on demand, and misbehave like the real ones do (Workday wraps to the first page past
// the end). Pure test support: no network, no clock of its own (ages are days before a "now" the test passes in).

export const DAY_MS = 86_400_000
export const NOW = Date.parse('2026-11-04T12:00:00Z') // the default "now" of the fakes
export const isoAgo = (age, now = NOW) => new Date(now - age * DAY_MS).toISOString()

export const labelOf = age => (age < 1 ? 'Posted Today' : age < 2 ? 'Posted Yesterday' : age < 30 ? `Posted ${Math.floor(age)} Days Ago` : 'Posted 30+ Days Ago')

/** A Workday tenant with `rows` in list order: { id, age (days), title?, loc?, listLoc? (what the LIST says, e.g. '2 Locations'), detailLoc? (what the DETAIL says) }. Offsets at or beyond `total` WRAP to
 * the first page, like the real thing (Visa, offset 840 of 837). `reportedTotal` lets a test make the total lie. */
export function fakeWorkday(rows, { reportedTotal, wrap = true, failListAt = null, failDetailFor = new Set(), ignoreOffset = false, noTotal = false, onCall = () => {} } = {}) {
  const calls = { list: [], detail: [], inFlight: 0, maxInFlight: 0 }
  const byPath = new Map(rows.map(r => [`/job/Loc/${r.id}`, r]))
  const posting = r => ({ title: r.title || `Role ${r.id}`, externalPath: `/job/Loc/${r.id}`, locationsText: r.listLoc || r.loc || 'Austin, TX', postedOn: r.label ?? labelOf(r.age), bulletFields: [r.id] })
  const handler = async (url, opts = {}) => {
    onCall(url, opts)
    if (opts.method === 'POST') {
      const { offset, limit } = JSON.parse(opts.body)
      calls.list.push(offset)
      if (failListAt !== null && offset === failListAt) return { ok: false, status: 500, json: async () => ({}) }
      const total = rows.length
      let start = ignoreOffset && offset > 0 ? 20 : offset // a server that ignores the offset answers every later page with the same rows
      if (start >= total) { if (!wrap) return { ok: true, status: 200, json: async () => ({ total, jobPostings: [] }) }; start = 0 }
      const body = { jobPostings: rows.slice(start, start + limit).map(posting) }
      if (!noTotal) body.total = reportedTotal ?? total
      return { ok: true, status: 200, json: async () => body }
    }
    const path = new URL(url).pathname.replace(/^\/wday\/cxs\/[^/]+\/[^/]+/, '')
    const r = byPath.get(path)
    calls.detail.push(r?.id)
    calls.inFlight++; calls.maxInFlight = Math.max(calls.maxInFlight, calls.inFlight)
    await Promise.resolve()
    calls.inFlight--
    if (!r || failDetailFor.has(r.id)) return { ok: false, status: 500, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ jobPostingInfo: { title: r.title || `Role ${r.id}`, jobDescription: `<p>desc ${r.id}</p>`, jobReqId: r.id, location: r.detailLoc || r.loc || 'Austin, TX', timeType: 'Full time', startDate: r.noDate ? undefined : isoAgo(r.age, r.now ?? NOW), externalUrl: `https://wd.example/job/${r.id}` } }) }
  }
  return { calls, handler }
}

/** A SmartRecruiters company with `rows` in list order: { id, age (days), name?, city?, region?, country? (a code, '' = none), fullLocation?, location? (the whole object, e.g. {} for a role with no place at all) }. An offset beyond the end answers with an empty page. */
export function fakeSr(rows, { failListAt = null, failDetailFor = new Set(), ignoreOffset = false, noTotal = false, onCall = () => {} } = {}) {
  const calls = { list: [], detail: [] }
  // the place of a role: Berlin, BE, de unless the row says otherwise (city, region, country -- `country: ''` means "no code" --, fullLocation)
  const place = r => {
    const city = r.city || 'Berlin'
    const region = r.region ?? 'BE'
    const country = 'country' in r ? r.country : 'de'
    return { city, region, country, fullLocation: r.fullLocation ?? `${city}, ${region}, ${country}` }
  }
  const item = r => ({ id: r.id, name: r.name || `Role ${r.id}`, releasedDate: r.noDate ? undefined : isoAgo(r.age, r.now ?? NOW), location: 'location' in r ? r.location : place(r) })
  const handler = async (url, opts = {}) => {
    onCall(url, opts)
    const u = new URL(url)
    const m = /\/postings\/([^/]+)$/.exec(u.pathname)
    if (m) {
      const id = decodeURIComponent(m[1])
      calls.detail.push(id)
      const r = rows.find(x => x.id === id)
      if (!r || failDetailFor.has(id)) return { ok: false, status: 500, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => ({ id, name: r.name || `Role ${id}`, location: item(r).location, jobAd: { sections: { jobDescription: { text: `desc ${id}` }, qualifications: { text: 'quals' } } }, applyUrl: `https://sr.example/${id}`, releasedDate: item(r).releasedDate }) }
    }
    const offset = Number(u.searchParams.get('offset') || 0)
    const limit = Number(u.searchParams.get('limit') || 100)
    calls.list.push(offset)
    if (failListAt !== null && offset === failListAt) return { ok: false, status: 500, json: async () => ({}) }
    const from = ignoreOffset && offset > 0 ? 0 : offset // a server that ignores the offset answers every later page with the first rows again
    const body = { offset, limit, content: rows.slice(from, from + limit).map(item) }
    if (!noTotal) body.totalFound = rows.length
    return { ok: true, status: 200, json: async () => body }
  }
  return { calls, handler }
}


/** rows of n in-window roles, newest first: ages spread over [0, spanDays) */
export const recent = (n, { prefix = 'R', spanDays = 55, from = 0 } = {}) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${from + i}`, age: Math.floor((i * spanDays) / Math.max(1, n)) }))
/** rows of n roles older than the window, still newest first (ages 70, 71, ...) */
export const old = (n, { prefix = 'O', start = 70, step = 1 } = {}) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, age: start + i * step }))

