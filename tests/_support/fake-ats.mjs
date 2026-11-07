// Fake employer APIs for the Release 17 paging tests (tests/jobs/company-source-paging.mjs, tests/jobs/release17-real-mongo.mjs):
// a Workday tenant (CXS list + detail) and a SmartRecruiters company (postings list + detail) that answer from an array of
// rows, count their calls, can fail on demand, and misbehave like the real ones do (Workday wraps to the first page past
// the end). Pure test support: no network, no clock of its own (ages are days before a "now" the test passes in).

export const DAY_MS = 86_400_000
export const NOW = Date.parse('2026-11-04T12:00:00Z') // the default "now" of the fakes
export const isoAgo = (age, now = NOW) => new Date(now - age * DAY_MS).toISOString()

export const labelOf = age => (age < 1 ? 'Posted Today' : age < 2 ? 'Posted Yesterday' : age < 30 ? `Posted ${Math.floor(age)} Days Ago` : 'Posted 30+ Days Ago')

/** A Workday tenant with `rows` in list order: { id, age (days), title?, loc?, listLoc? (what the LIST says, e.g. '2 Locations'), detailLoc? (what the DETAIL says), country?, sites?, countries? }. Offsets at or beyond `total` WRAP to
 * the first page, like the real thing (Visa, offset 840 of 837). `reportedTotal` lets a test make the total lie.
 *
 * Facets (Release 25; the shapes are the real ones, see tests/_support/workday-facets-real.json): `facets` is { shape, countryParam?, locationParam? } and makes the answer
 * to a request for the first page carry a `facets` array built from the rows' countries and sites (descriptor = the text, id = a slug, count = how many rows have it) next to
 * some unrelated groups. A row has the site `loc` (default 'Austin, TX') and the country `country` unless it says `sites: [...]` / `countries: [...]` (a role in several places).
 *   shape 'country'   a top-level country group (default parameter LocationCountry) + `locationMainGroup` > locations   (Amgen, Citigroup)
 *   shape 'nested'    `locationMainGroup` > [ locationCountry, locations ]                                               (Kyndryl, Visa)
 *   shape 'locations' `locationMainGroup` > locations only, no country group                                             (Genpact, Cisco, Verizon)
 * `appliedFacets` in the request filters the rows like Workday does (a role matches a parameter when ANY of its values is among the ids -- the values of one parameter OR --,
 * and all parameters must match); an unknown parameter or value id answers HTTP 400, as the live API does. `facetsMode` makes the server misbehave: 'ignore' (the filter is
 * silently ignored: every role, the full total), 'empty' (a filtered list is always empty, total 0), 'reject' (any filtered request answers HTTP 400), 'reject422' (HTTP 422), 'fail' (any filtered
 * request answers HTTP 500), 'unavailable' (HTTP 503) and 'throttled' (HTTP 429) -- the two statuses the polite-fetch helper retries --, 'low' (a filtered list holds only the first role), 'partial' (only the FIRST ticked value of a parameter is honoured: the total is a believable one, the roles of
 * the other values are missing), 'emptypage' (a filtered list has its real total but its first page holds no role), 'slow' (a filtered request is answered after `slowMs` -- and not at all if
 * the caller's abort signal fires first, like a real fetch), 'slowlater' (the same for every filtered request after the first page), 'nopostings' (a filtered list has its real total and no
 * `jobPostings` at all), 'reset' (a filtered request fails with NO HTTP status at all: the connection is reset, a TypeError('fetch failed') whose cause is ECONNRESET, like a dropped socket --
 * thrown at once, unless `answerDelayMs` holds it back), 'badjson' (a filtered request is answered HTTP 200 with a body that cannot be read as JSON, a maintenance page say: the status says success, `json()` throws).
 * `totalAsString` sends every `total` as text ("120") instead of a number. `slowFirstMs` delays the UNFILTERED first page the same way (whatever the mode). `flakyAt` (an offset or a list of them) makes the FIRST request for that offset answer
 * HTTP 503 and every later one normally. `answerDelayMs` delays EVERY filtered request by that long, whatever the mode (a slow 503, say). calls.bodies / calls.applied record every
 * list request's raw body and parsed appliedFacets. */
export function fakeWorkday(rows, { reportedTotal, wrap = true, failListAt = null, flakyAt = null, failDetailFor = new Set(), ignoreOffset = false, noTotal = false, totalAsString = false, facets = null, facetsMode = 'apply', slowMs = 0, slowFirstMs = 0, answerDelayMs = 0, onCall = () => {} } = {}) {
  const calls = { list: [], detail: [], bodies: [], applied: [], inFlight: 0, maxInFlight: 0 }
  const flaky = new Set(Array.isArray(flakyAt) ? flakyAt : flakyAt === null ? [] : [flakyAt]) // offsets whose first request answers HTTP 503
  /** answers after `ms`; gives up (rejects like an aborted fetch) when the caller's abort signal fires first */
  const late = (ms, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })) }, { once: true })
  })
  const byPath = new Map(rows.map(r => [`/job/Loc/${r.id}`, r]))
  const posting = r => ({ title: r.title || `Role ${r.id}`, externalPath: `/job/Loc/${r.id}`, locationsText: r.listLoc || r.loc || 'Austin, TX', postedOn: r.label ?? labelOf(r.age), bulletFields: [r.id] })
  const slug = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const sitesOf = r => r.sites || [r.loc || 'Austin, TX']
  const countriesOf = r => r.countries || (r.country ? [r.country] : [])
  const countryParam = facets?.countryParam || (facets?.shape === 'nested' ? 'locationCountry' : 'LocationCountry')
  const locationParam = facets?.locationParam || 'locations'
  const valuesOf = (param, r) => (param === countryParam && facets?.shape !== 'locations' ? countriesOf(r).map(c => `cty-${slug(c)}`) : param === locationParam ? sitesOf(r).map(l => `loc-${slug(l)}`) : null)
  const knownIds = param => new Set(rows.flatMap(r => valuesOf(param, r) || []))
  const tally = (rs, pick) => { const m = new Map(); for (const r of rs) for (const k of new Set(pick(r))) m.set(k, (m.get(k) || 0) + 1); return [...m] }
  const facetTree = rs => {
    if (!facets) return undefined
    const countryGroup = { facetParameter: countryParam, descriptor: facets.shape === 'nested' ? 'Location Country' : 'Country/Territory', values: tally(rs, countriesOf).map(([d, count]) => ({ descriptor: d, id: `cty-${slug(d)}`, count })) }
    const locationGroup = { facetParameter: locationParam, descriptor: 'Locations', values: tally(rs, sitesOf).map(([d, count]) => ({ descriptor: d, id: `loc-${slug(d)}`, count })) }
    const other = [{ facetParameter: 'jobFamilyGroup', descriptor: 'Job Category', values: [{ descriptor: 'Engineering', id: 'jf-eng', count: rs.length }] }, { facetParameter: 'timeType', descriptor: 'Time Type', values: [{ descriptor: 'Full time', id: 'tt-full', count: rs.length }] }]
    if (facets.shape === 'country') return [countryGroup, ...other, { facetParameter: 'locationMainGroup', values: [locationGroup] }]
    if (facets.shape === 'nested') return [...other, { facetParameter: 'locationMainGroup', values: [countryGroup, locationGroup] }]
    return [...other, { facetParameter: 'locationMainGroup', values: [locationGroup] }]
  }
  /** appliedFacets -> { rows } | { status } */
  const applyFacets = applied => {
    if (facetsMode === 'ignore') return { rows }
    if (facetsMode === 'reject') return { status: 400 }
    if (facetsMode === 'reject422') return { status: 422 }
    if (facetsMode === 'fail') return { status: 500 }
    if (facetsMode === 'unavailable') return { status: 503 }
    if (facetsMode === 'throttled') return { status: 429 }
    let view = rows
    for (const [param, wanted] of Object.entries(applied)) {
      const known = facets && (param === locationParam || (param === countryParam && facets.shape !== 'locations')) ? knownIds(param) : null
      if (!known || !Array.isArray(wanted) || wanted.some(id => !known.has(id))) return { status: 400 } // the live API: an unknown facet parameter or value id is a 400, never ignored
      const want = new Set(facetsMode === 'partial' ? wanted.slice(0, 1) : wanted)
      view = view.filter(r => valuesOf(param, r).some(id => want.has(id)))
    }
    return { rows: facetsMode === 'empty' ? [] : facetsMode === 'low' ? view.slice(0, 1) : view }
  }
  const handler = async (url, opts = {}) => {
    onCall(url, opts)
    if (opts.method === 'POST') {
      const { offset, limit, appliedFacets } = JSON.parse(opts.body)
      calls.list.push(offset)
      calls.bodies.push(opts.body)
      calls.applied.push(appliedFacets || {})
      if (failListAt !== null && offset === failListAt) return { ok: false, status: 500, json: async () => ({}) }
      if (flaky.delete(offset)) return { ok: false, status: 503, json: async () => ({}) } // once; the helper's retry gets the real answer
      let view = rows
      const filtered = !!appliedFacets && Object.keys(appliedFacets).length > 0
      if (!filtered && offset === 0 && slowFirstMs > 0) await late(slowFirstMs, opts.signal) // the unfiltered first page answers late
      if (filtered) {
        if (answerDelayMs > 0) await late(answerDelayMs, opts.signal) // every filtered request answers after this long, whatever it answers
        if (facetsMode === 'slow' || (facetsMode === 'slowlater' && offset > 0)) await late(slowMs, opts.signal) // a filtered request answers late
        if (facetsMode === 'reset') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }) // no answer at all, so no status either
        if (facetsMode === 'badjson') return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0') } } // success status, unreadable body
        const verdict = applyFacets(appliedFacets)
        if (verdict.status) return { ok: false, status: verdict.status, json: async () => ({ errorCode: `HTTP_${verdict.status}` }) }
        view = verdict.rows
      }
      const total = view.length
      let start = ignoreOffset && offset > 0 ? 20 : offset // a server that ignores the offset answers every later page with the same rows
      if (start >= total) { if (!wrap) return { ok: true, status: 200, json: async () => ({ total, jobPostings: [] }) }; start = 0 }
      const body = filtered && facetsMode === 'nopostings' ? {} : { jobPostings: filtered && facetsMode === 'emptypage' ? [] : view.slice(start, start + limit).map(posting) }
      if (!noTotal) body.total = totalAsString ? String(reportedTotal ?? total) : (reportedTotal ?? total)
      if (facets && offset === 0) body.facets = facetTree(view)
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

