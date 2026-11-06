// Oct 2026 -- direct-source job SEARCH coverage fix.
//
// THE BUG. Search read the direct-source collection (ingested_company_jobs, ~10.3k live
// jobs of ~7.4 KB each) with `find({ status: 'active' }).limit(1000)`: unsorted, FULL
// documents, and the user's query was never even passed down. Every search therefore saw
// the same first 1,000 documents in natural order, so a job at position 1,001 or later
// could never be found, whatever was typed.
//
// WHY NOT THE OBVIOUS FIXES (the constraints this module is shaped by):
//   * raise the limit / load everything per search: ~10.3k x 7.4 KB = ~76 MB per search on
//     a 512 MB Render instance whose memory guard has a 358 MB soft ceiling (this web
//     process has already been OOM-killed once);
//   * a Mongo-side $regex per search: a collection scan over ~136 MB on an Atlas M0 for
//     EVERY search (shared CPU, egress cap) -- and no index may be added to this
//     collection (the 512 MB storage quota is the scarce resource, and the collection
//     deliberately has only the default _id index).
//
// THE DESIGN. Keep a LIGHT index in this process: one small row per live job holding only
// what ranking and location narrowing need, loaded by ONE projection-only read of
// { title, company, location, workplace_type, posted_at } -- never the description,
// metadata, URLs or hashes -- so the scan sends ~2 MB over the wire instead of ~76 MB and the
// index holds ~4 MB for 10.3k jobs (measured with 10,300 synthetic 7 KB jobs by
// tests/jobs/job-search-coverage.mjs: ~3.8 MB of real heap, ~1.9 MB scanned).
// A search ranks those rows in memory with the SAME relevance function as before
// (search-helpers.js queryRelevance), keeps the top N (default 500) and fetches ONLY those
// full documents from Mongo by _id (the one index the collection has).
//
// HOW THE INDEX STAYS HEALTHY
//   * TTL (default 10 min, JOB_SEARCH_INDEX_TTL_MS) with stale-while-revalidate: an expired
//     index keeps answering instantly while ONE background refresh runs.
//   * Single-flight: any number of concurrent callers share one load, cold or warm.
//   * A failed refresh keeps serving the last good index (logged once per attempt) and is
//     not retried for retryMs, so a struggling database is not hammered with 10k-row scans.
//   * A load that never answers is abandoned after loadTimeoutMs and its late result is
//     discarded, so a hung query can never pin the single-flight slot.
//   * A COLD failure (no index yet) degrades to the old bounded read instead of failing the
//     search; so does a failed hydration.
//   * The index is capped at maxRows (and says so loudly in the log) so a runaway collection
//     cannot grow it without bound.
//   * Hydration (the full-document read) runs at most 2 at a time and identical in-flight
//     searches are coalesced, so a burst of searches cannot multiply the transient
//     full-document memory.
//   * JOB_SEARCH_INDEX=off puts search back on the old bounded read without a deploy.
//
// Closed jobs: every scan asks for status 'active' only and hydration re-checks it, so a job
// closed after the index was built is dropped from the results at once, and one the
// retention sweep deleted disappears at the next refresh.
//
// Old jobs (Release 16): only roles posted inside the age window (JOB_MAX_AGE_DAYS, default 60;
// see job-age-policy.js) are ever indexed -- the scan filter carries the window, and so does
// the hydration read, judged against the CURRENT time -- so a role that ages out while the
// index is warm disappears from the results at once, exactly like a closed one, before the
// retention sweep gets to delete it. The SEARCH_INDEX_PROJECTION below is unchanged: the window
// is evaluated by MongoDB, not by this process. An undated role is judged by when we first
// listed it (its stored posted_at is that placeholder moment, so the browse order is honest).
//
// What this module never does: write to Mongo, create an index, or cache full documents.
// It has no dependency on the database driver -- the collection is injected -- so
// tests/jobs/job-search-coverage.mjs drives it with in-memory fakes.
import { queryTokens, scoreAgainstTokens, jobSearchHaystack, planQuery, scoreWithPlan, normalizeSearchText } from '../search-helpers.js'
import { makeLocationMatcher, placeCountryCodes, countryOfPlace } from '../place-match.js'
import { insideWindowFilter, resolveMaxAgeDays, windowCutoffIso } from './job-age-policy.js'

// The ONLY fields the scan reads back. _id is named so hydration can fetch by it.
export const SEARCH_INDEX_PROJECTION = Object.freeze({ _id: 1, title: 1, company: 1, location: 1, workplace_type: 1, posted_at: 1 })

export const DEFAULT_DIRECT_LIMIT = 500 // direct-source jobs handed to jobs.service.js per search
export const MAX_DIRECT_LIMIT = 1000 // ceiling for any caller-supplied limit (the old bounded read's size)
const MIN_DIRECT_LIMIT = 20

const DEFAULT_TTL_MS = 10 * 60_000
const MIN_TTL_MS = 30_000
const MAX_TTL_MS = 60 * 60_000
const DEFAULT_MAX_ROWS = 40_000 // ~4x today's 10.3k live jobs: ~15 MB at the ~0.37 KB a row costs
const MIN_MAX_ROWS = 1_000
const MAX_MAX_ROWS = 200_000
const DEFAULT_RETRY_MS = 30_000 // after a failed load, leave the database alone this long
const DEFAULT_LOAD_TIMEOUT_MS = 15_000
const DEFAULT_HYDRATE_TIMEOUT_MS = 15_000
const HYDRATE_CONCURRENCY = 2
const SCAN_BATCH_SIZE = 2000
const YIELD_EVERY_ROWS = 2000 // let the event loop breathe while a big index is being built

// Rough V8 sizes, used only for the stats().approxBytes estimate (deliberately pessimistic:
// every character counted as 2 bytes). tests/jobs/job-search-coverage.mjs compares the
// estimate with a real gc'd heap measurement.
const ROW_OBJECT_BYTES = 96
const OBJECT_ID_BYTES = 160 // a driver ObjectId: the object plus its 12-byte typed-array view
const STRING_HEADER_BYTES = 16
const ARRAY_SLOT_BYTES = 8
const BROWSE_SLOT_BYTES = 4 // one Int32Array entry per row, built lazily on the first browse

function clampInt(raw, { min, max, fallback }) {
  const n = Number.parseInt(String(raw ?? '').trim(), 10)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * The tunables, read from the environment. Anything unparsable falls back to the default;
 * everything else is clamped to a sane range so a typo cannot disable the safety bounds.
 *   JOB_SEARCH_INDEX            off | 0 | false | no   -> kill switch (old bounded read)
 *   JOB_SEARCH_INDEX_TTL_MS     30 s .. 1 h, default 10 min
 *   JOB_SEARCH_DIRECT_LIMIT     20 .. 1,000, default 500 (jobs returned per search)
 *   JOB_SEARCH_INDEX_MAX_ROWS   1,000 .. 200,000, default 40,000 (hard cap on index size)
 */
export function resolveSearchIndexConfig(env = process.env) {
  const switchedOff = ['off', '0', 'false', 'no'].includes(String(env.JOB_SEARCH_INDEX ?? '').trim().toLowerCase())
  return {
    enabled: !switchedOff,
    ttlMs: clampInt(env.JOB_SEARCH_INDEX_TTL_MS, { min: MIN_TTL_MS, max: MAX_TTL_MS, fallback: DEFAULT_TTL_MS }),
    limit: clampInt(env.JOB_SEARCH_DIRECT_LIMIT, { min: MIN_DIRECT_LIMIT, max: MAX_DIRECT_LIMIT, fallback: DEFAULT_DIRECT_LIMIT }),
    maxRows: clampInt(env.JOB_SEARCH_INDEX_MAX_ROWS, { min: MIN_MAX_ROWS, max: MAX_MAX_ROWS, fallback: DEFAULT_MAX_ROWS }),
  }
}

const yieldToEventLoop = () => new Promise(resolve => setImmediate(resolve))

// Error text for logs / stats: never a connection string, never unbounded.
function safeMessage(e) {
  return String(e?.message || e || 'unknown error').replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://[redacted]').slice(0, 240)
}

// At most `max` calls to the returned function run at once; the rest queue FIFO.
function createLimiter(max) {
  let active = 0
  const waiting = []
  return async function limited(fn) {
    if (active >= max) await new Promise(resolve => waiting.push(resolve))
    else active++
    try { return await fn() }
    finally {
      const next = waiting.shift()
      if (next) next() // hand the slot straight to the next waiter
      else active--
    }
  }
}

// Rejects after `ms`; `onTimeout` lets the caller abandon the underlying work (e.g. close a cursor).
// The timer is deliberately NOT unref'd: someone is awaiting this result, so the timeout is
// what guarantees they hear back even if nothing else keeps the event loop alive. It is
// cleared the moment the work settles, so it never outlives the operation.
function withTimeout(promise, ms, what, onTimeout) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { onTimeout?.() } catch { /* best effort */ }
      reject(new Error(`${what} timed out after ${ms} ms`))
    }, ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function clampLimit(limit, fallback) {
  const n = Math.floor(Number(limit))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_DIRECT_LIMIT) : fallback
}

// The countries a location text names ("GB", "IN,GB", ""), as ONE string object per distinct answer: a few thousand rows share a handful of them.
const countryStrings = new Map()
const internCountries = value => { let s = countryStrings.get(value); if (s === undefined) { countryStrings.set(value, value); s = value } return s }

// One index row per live job: just enough to rank, narrow by location and order a browse.
function toRow(doc, locations, refined = false) {
  const location = String(doc.location || '').toLowerCase()
  let loc = locations.get(location)
  if (loc === undefined) { locations.set(location, location); loc = location } // thousands of jobs share a few hundred places
  const ts = doc.posted_at instanceof Date ? doc.posted_at.getTime() : Date.parse(doc.posted_at)
  const row = {
    id: doc._id, // opaque: handed back to Mongo as-is for hydration
    hay: jobSearchHaystack(doc), // exactly the text queryRelevance() matches against
    loc, // lower-cased location, same test getActiveJobs() applies
    remote: doc.workplace_type === 'remote',
    ts: Number.isNaN(ts) ? -Infinity : ts, // undated jobs sort last when browsing
  }
  if (refined) { // Release 17: the same text with its punctuation removed ("Front-End" = "frontend"), and where the title ends in it
    const title = normalizeSearchText(doc.title)
    row.hay = `${title} ${normalizeSearchText(doc.company)}`
    row.tl = title.length
    // Release 23: which of the four countries the location says, read from the text as the board wrote it (a lower-cased copy cannot tell
    // "Perth, WA" from "Tacoma, WA"). A search for a country, a state or a known city asks this, not the bare words.
    row.cc = internCountries(placeCountryCodes(String(doc.location || '')))
  }
  return row
}

function estimateBytes(rows, locations) {
  let bytes = rows.length * (ROW_OBJECT_BYTES + OBJECT_ID_BYTES + STRING_HEADER_BYTES + ARRAY_SLOT_BYTES + BROWSE_SLOT_BYTES)
  for (const row of rows) bytes += row.hay.length * 2
  for (const loc of locations.keys()) bytes += STRING_HEADER_BYTES + loc.length * 2
  return bytes
}

// Newest first, ties in natural (scan) order: a stable, deterministic browse order.
function buildBrowseOrder(rows) {
  const order = new Int32Array(rows.length)
  for (let i = 0; i < order.length; i++) order[i] = i
  order.sort((a, b) => {
    const ta = rows[a].ts, tb = rows[b].ts
    return ta === tb ? a - b : (tb > ta ? 1 : -1)
  })
  return order
}

const inLocation = (row, loc) => row.remote || row.loc.includes(loc)

// Release 23: the place test of a row. A matcher that reads countries (a country, a state, a place the region rule knows) is given the
// countries the row's location text names; any other matcher is given the lower-cased text alone, as before.
const asksPlace = (matcher, row) => matcher(row.loc, matcher.needsCodes ? row.cc : undefined)

// Top `n` rows by queryRelevance(): score descending, natural order within a score.
// Scores are integers 0..100, so a bucket per score gives exactly the order a stable
// sort would, in one linear pass and without a comparator. Rows scoring 0 never match.
function rankByQuery(rows, tokens, loc, n) {
  const buckets = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (loc && !inLocation(row, loc)) continue
    const score = scoreAgainstTokens(row.hay, tokens)
    if (score > 0) (buckets[score] ||= []).push(i)
  }
  const picked = []
  for (let score = buckets.length - 1; score > 0 && picked.length < n; score--) {
    const bucket = buckets[score]
    if (!bucket) continue
    for (let k = 0; k < bucket.length && picked.length < n; k++) picked.push(rows[bucket[k]])
  }
  return picked
}

// Release 17 ("refined" ranking). Same shape as rankByQuery(): the top `n` rows, best first, natural (scan) order within equal scores -- but
// the score is scoreWithPlan() (0..1000: coverage of the query's groups, then how exactly the title is that role), and a place is asked of
// the row's own location text with the other names of the place and what lies inside it. A REMOTE job no longer passes every place on
// its own: the next step of a search (applyFilters on the same text) throws out a remote job whose text does not name the place, so
// admitting it only used up the slots an India (or Bengaluru) job needed.
function rankRefined(rows, plan, placeMatcher, n) {
  const buckets = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (placeMatcher && !asksPlace(placeMatcher, row)) continue
    const score = scoreWithPlan(row.hay, row.tl, plan)
    if (score > 0) (buckets[score] ||= []).push(i)
  }
  const picked = []
  for (let score = buckets.length - 1; score > 0 && picked.length < n; score--) {
    const bucket = buckets[score]
    if (!bucket) continue
    for (let k = 0; k < bucket.length && picked.length < n; k++) picked.push(rows[bucket[k]])
  }
  return picked
}

function browse(idx, loc, n, placeMatcher = null) {
  if (!idx.browse) idx.browse = buildBrowseOrder(idx.rows)
  const picked = []
  for (let k = 0; k < idx.browse.length && picked.length < n; k++) {
    const row = idx.rows[idx.browse[k]]
    if (placeMatcher ? asksPlace(placeMatcher, row) : (!loc || inLocation(row, loc))) picked.push(row)
  }
  return picked
}

/**
 * @param {object}   opts
 * @param {Function} opts.getCollection  async () => the ingested_company_jobs collection (required)
 * @param {Function} [opts.log]          log(line); defaults to console.log
 * @param {Function} [opts.now]          clock in ms (injectable for tests); also what the age window is judged against
 * @param {number|Function} [opts.windowDays]  size of the age window in days, or a function returning it
 *                                       (default: JOB_MAX_AGE_DAYS, i.e. 60)
 * @param {boolean}  [opts.enabled]      false = callers should use the old bounded read
 * @param {number}   [opts.ttlMs]        index lifetime before a background refresh
 * @param {number}   [opts.limit]        default number of jobs returned per search
 * @param {number}   [opts.maxRows]      hard cap on the number of rows held
 * @param {number}   [opts.retryMs]      quiet period after a failed load
 * @param {number}   [opts.loadTimeoutMs]     give up on a load after this long
 * @param {number}   [opts.hydrateTimeoutMs]  give up on a hydration after this long
 * @param {number}   [opts.hydrateConcurrency] max simultaneous hydrations
 * @param {string}   [opts.ranking]      'legacy' (default: the old substring ranking, exactly) or 'refined' (Release 17: query synonyms,
 *                                       whole-word short terms, title-precision tie-breaks, place aliases; see search-helpers.js).
 *                                       Production turns it on through company-source.service.js (JOB_SEARCH_RANKING=legacy switches it off).
 */
export function createJobSearchIndex({
  getCollection,
  log = console.log,
  now = Date.now,
  windowDays = undefined,
  enabled = true,
  ttlMs = DEFAULT_TTL_MS,
  limit: defaultLimit = DEFAULT_DIRECT_LIMIT,
  maxRows = DEFAULT_MAX_ROWS,
  retryMs = DEFAULT_RETRY_MS,
  loadTimeoutMs = DEFAULT_LOAD_TIMEOUT_MS,
  hydrateTimeoutMs = DEFAULT_HYDRATE_TIMEOUT_MS,
  hydrateConcurrency = HYDRATE_CONCURRENCY,
  ranking = 'legacy',
  regionOk = null,
} = {}) {
  if (typeof getCollection !== 'function') throw new TypeError('createJobSearchIndex: getCollection is required')
  const refined = ranking === 'refined'
  const say = line => { try { log(line) } catch { /* logging must never break a search */ } }
  // The age window, re-read on every use so it follows the setting and the (injectable) clock.
  const days = () => (typeof windowDays === 'function' ? windowDays() : (windowDays ?? resolveMaxAgeDays()))
  const insideWindow = () => insideWindowFilter(windowCutoffIso(now(), days()))

  let index = null // { rows, browse, loadedAt, truncated, approxBytes }
  let inflight = null // { ticket, done } -- the one refresh that may be running
  let nextAttemptAt = 0 // no new load before this time (set after a failure)
  let refreshes = 0
  let failures = 0
  let lastError = null
  const searches = new Map() // coalescing: key -> promise of the shared result
  const limitHydrations = createLimiter(hydrateConcurrency)

  // ---- loading ------------------------------------------------------------------------
  async function load(ticket) {
    const startedAt = Date.now()
    const col = await getCollection()
    // Natural order, no sort (a sort would need Mongo memory and, with no index on
    // status, buys nothing): the same order the old bounded read used, so ties rank alike.
    const cursor = col
      .find({ status: 'active', ...insideWindow() }, { projection: { ...SEARCH_INDEX_PROJECTION }, batchSize: SCAN_BATCH_SIZE, maxTimeMS: loadTimeoutMs })
      .limit(maxRows + 1) // one more than the cap, to learn whether the cap bit
    const rows = []
    const locations = new Map()
    let truncated = false
    let scanned = 0
    let outOfRegion = 0
    for await (const doc of cursor) { // leaving the loop closes the cursor
      if (ticket.cancelled) return null // timed out meanwhile: stop reading, keep nothing
      if (++scanned % YIELD_EVERY_ROWS === 0) await yieldToEventLoop()
      // Nov 2026: a stored role outside the regions offered (job-region-policy.js) is never indexed, so it leaves the results at once,
      // before the hourly pull has closed it and the retention sweep has deleted it. It costs no index memory either.
      if (regionOk && !regionOk(doc)) { outOfRegion++; continue }
      if (rows.length >= maxRows) { truncated = true; break }
      rows.push(toRow(doc, locations, refined))
    }
    if (ticket.cancelled) return null
    return { rows, truncated, outOfRegion, approxBytes: estimateBytes(rows, locations), ms: Date.now() - startedAt }
  }

  function commit(built) {
    index = { rows: built.rows, browse: null, loadedAt: now(), truncated: built.truncated, approxBytes: built.approxBytes }
    refreshes++
    lastError = null
    nextAttemptAt = 0
    say(`[job-search-index] refreshed: ${built.rows.length} live jobs indexed (posted in the last ${days()} days${built.outOfRegion ? `; ${built.outOfRegion} stored roles outside the regions offered left out` : ''}), ~${(built.approxBytes / 1048576).toFixed(1)} MB, ${built.ms} ms${built.truncated ? ' (TRUNCATED)' : ''}`)
    if (built.truncated) {
      say(`[job-search-index] WARNING: the index was truncated at maxRows=${maxRows}; live jobs beyond that cannot be found by search. Raise JOB_SEARCH_INDEX_MAX_ROWS (and re-check memory).`)
    }
  }

  function recordFailure(e) {
    failures++
    lastError = safeMessage(e)
    nextAttemptAt = now() + retryMs
    const retry = `next attempt in ${retryMs >= 1000 ? `${Math.round(retryMs / 1000)}s` : `${retryMs} ms`}`
    say(index
      ? `[job-search-index] refresh failed (${lastError}); serving the stale index (${index.rows.length} jobs, ${Math.round((now() - index.loadedAt) / 1000)}s old); ${retry}`
      : `[job-search-index] refresh failed (${lastError}); no index yet, falling back to the bounded read; ${retry}`)
  }

  // Starts THE refresh (callers guarantee none is running). The returned promise never
  // rejects: it resolves to the committed index, or null when the load failed / timed out.
  function startRefresh() {
    const ticket = { cancelled: false }
    const work = load(ticket)
    work.catch(() => {}) // an abandoned load may still reject later; that must not surface as an unhandled rejection
    let timer // not unref'd (see withTimeout): it is cleared as soon as the load settles
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`index load timed out after ${loadTimeoutMs} ms`)), loadTimeoutMs)
    })
    const slot = { ticket, done: null }
    slot.done = (async () => {
      try {
        const built = await Promise.race([work, timeout])
        if (!built || ticket.cancelled) return null
        commit(built)
        return index
      } catch (e) {
        ticket.cancelled = true // whatever the abandoned load finishes with is discarded
        recordFailure(e)
        return null
      } finally {
        clearTimeout(timer)
        if (inflight === slot) inflight = null // release the single-flight slot
      }
    })()
    inflight = slot
    return slot.done
  }

  // The index to rank against, or null when there is none and none can be built right now.
  async function ensureIndex() {
    if (index) {
      // Expired: answer from the stale rows right now and refresh in the background.
      if (!inflight && now() - index.loadedAt >= ttlMs && now() >= nextAttemptAt) startRefresh()
      return index
    }
    if (inflight) return inflight.done // cold start: everyone waits for the SAME load
    if (now() < nextAttemptAt) return null // it failed moments ago: do not hammer the database
    return startRefresh()
  }

  // ---- searching ----------------------------------------------------------------------
  // Full documents for the ranked rows, in rank order. A job closed since the index was
  // built is simply absent (hydration re-checks status), so the result may be shorter.
  async function hydrate(picked) {
    const docs = await limitHydrations(async () => {
      const col = await getCollection()
      // status AND the age window are re-checked against the clock as it is NOW: a role that was closed or has aged out since the index was built is dropped here
      const cursor = col.find({ _id: { $in: picked.map(row => row.id) }, status: 'active', ...insideWindow() }, { maxTimeMS: hydrateTimeoutMs })
      return withTimeout(cursor.toArray(), hydrateTimeoutMs, 'job hydration', () => cursor.close?.())
    })
    const byId = new Map(docs.map(doc => [String(doc._id), doc]))
    const out = []
    for (const row of picked) {
      const doc = byId.get(String(row.id))
      if (doc) out.push(doc)
    }
    return out
  }

  async function run(tokens, loc, n, plan, hint) {
    const idx = await ensureIndex()
    if (!idx) return null
    let picked
    if (refined) {
      const placeMatcher = loc ? makeLocationMatcher(loc, hint || null) : null
      picked = tokens.length ? rankRefined(idx.rows, plan, placeMatcher, n) : browse(idx, loc, n, placeMatcher)
    } else {
      picked = tokens.length ? rankByQuery(idx.rows, tokens, loc, n) : browse(idx, loc, n)
    }
    return picked.length ? hydrate(picked) : []
  }

  // Never rejects: anything that goes wrong is logged once and reported as "cannot serve".
  async function runSafely(tokens, loc, n, plan, hint) {
    try { return await run(tokens, loc, n, plan, hint) }
    catch (e) {
      say(`[job-search-index] search failed (${safeMessage(e)}); falling back to the bounded read`)
      return null
    }
  }

  return {
    get enabled() { return enabled },

    /**
     * Full documents (raw, as stored) for the best matches, best first.
     * Resolves to null whenever it cannot answer -- no index is available (a cold start that
     * failed or is cooling down) or the hydration failed -- and the caller then uses the
     * bounded read. It does not reject.
     * A blank query (or one with no word of 2+ characters) browses newest-first instead.
     */
    async search({ query = '', location = '', country = null, limit } = {}) {
      const tokens = queryTokens(query)
      const loc = String(location || '').toLowerCase()
      const n = clampLimit(limit, defaultLimit)
      const plan = refined && tokens.length ? planQuery(query) : null
      // Release 23: the country the person picked ("GB", "United Kingdom", ...) when it is one of the four offered: it settles a place name two of
      // them share ("Perth" under Australia is not Perth in Scotland). Part of the key, because it changes which rows the place test keeps.
      const hint = refined && loc ? (countryOfPlace(country) || '') : ''
      const key = `${plan ? plan.key : tokens.join(' ')}\u0000${loc}\u0000${hint}\u0000${n}`
      let shared = searches.get(key)
      if (!shared) { // identical in-flight searches share one ranking pass and one hydration
        shared = runSafely(tokens, loc, n, plan, hint).finally(() => { if (searches.get(key) === shared) searches.delete(key) })
        searches.set(key, shared)
      }
      const docs = await shared
      return docs === null ? null : docs.slice() // every caller owns its array
    },

    stats() {
      return {
        enabled,
        rows: index ? index.rows.length : 0,
        truncated: index ? index.truncated : false,
        approxBytes: index ? index.approxBytes : 0,
        ageMs: index ? now() - index.loadedAt : null,
        ttlMs,
        windowDays: days(),
        maxRows,
        refreshes,
        failures,
        lastError,
        refreshing: inflight !== null,
      }
    },

    // Resolves once no refresh is running (ops / test helper).
    async whenIdle() {
      while (inflight) await inflight.done
    },
  }
}
