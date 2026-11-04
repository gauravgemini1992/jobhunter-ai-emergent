// The plan rule for job search.
//
// A search costs us real money (the job-board providers behind it have quotas), so the plans give a number of searches (Free 5, Trial Pass 20,
// Basic 200, Premium unlimited; see plan.catalog.js). What counts as ONE search is what a person would call one: a new query.
//   * a new job title / place / country / scope        counts
//   * scrolling to page 2, 3, ...                      does not (the same search, read further)
//   * changing sort, filters, Remote/Hybrid, page size does not (the same results, narrowed or reordered, from the cache)
//   * running the very same query again within 30 min  does not (it is served from the cache anyway)
//   * the "refresh" button, which asks the providers again, counts
//   * the empty search a page makes when it first opens (no title, no place) does not
// The search is taken from the allowance BEFORE the providers are called (atomically, so two tabs cannot both take the last one) and
// handed back if the providers then fail, so a failed search never costs anyone one.
//
//   const guard = await jobSearchGuard(userId, { q, location, country, scope, page, refresh })
//   if (!guard.ok) return 402 with denialBody(guard.decision)
//   try { const result = await search(...); await guard.settle(true); return result }
//   catch (e) { await guard.settle(false); throw e }
//
// Inert for a plan that has not been through the catalog upgrade (see planGuard), like every other check added in catalog version 4.
import { createHash } from 'node:crypto'
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { planGuard, reserveFeature, releaseFeature } from './feature-gate.js'

export const JOB_SEARCH_FEATURE = 'job_search'
// The jobs service keeps the providers' answer for an hour; a query asked again inside half of that is the same search.
export const SEARCH_DEDUPE_MS = 30 * 60 * 1000
const SEEN_TTL_SECONDS = 2 * 60 * 60

const norm = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

// The same four things the jobs service builds its cache key from (services/jobs/jobs.service.js cacheKey), hashed so no query text is stored.
export function searchSignature({ q, location, country, scope } = {}) {
  const raw = `${norm(q)}::${norm(location)}::${norm(country)}::${norm(scope) || 'country'}`
  return createHash('sha1').update(raw).digest('hex').slice(0, 24)
}

// Does this request start a search that is worth one use of the allowance?
export function isCountableSearch({ q, location, country, scope, page = 1, refresh = false } = {}) {
  if (refresh) return true
  if ((Number(page) || 1) > 1) return false
  return !!(norm(q) || norm(location) || norm(country) || norm(scope))
}

// ---- "Have I seen this search recently?" ----------------------------------------------------------------------------------------
// One small document per (person, query) in `job_search_seen`: { _id: 'user|signature', at }. A claim is taken atomically, so two
// requests for the same new query at the same moment cannot both pay for it. A TTL index clears old claims by itself.
let indexReady = null
function ensureIndex(col) {
  if (!indexReady) indexReady = col.createIndex({ at: 1 }, { expireAfterSeconds: SEEN_TTL_SECONDS }).catch(() => {})
  return indexReady
}
const unwrap = (r) => (r && typeof r === 'object' && 'value' in r && ('lastErrorObject' in r || 'ok' in r) ? r.value : r)

// → { fresh: true, at } when this request is the first to ask for the query in the window (it pays);
//   { fresh: false } when somebody (this person, a moment ago) already did;
//   null when we could not tell (no database): the caller lets the search through without charging it.
async function claimSearch(userId, sig, { refresh = false } = {}) {
  try {
    const col = (await getDb()).collection('job_search_seen')
    await ensureIndex(col)
    const _id = `${userId}|${sig}`
    const now = new Date()
    if (refresh) {
      await col.updateOne({ _id }, { $set: { userId, sig, at: now } }, { upsert: true })
      return { fresh: true, at: now, refreshed: true }
    }
    // A claim whose window has lapsed (not yet cleared by the TTL index) is taken over in ONE update: only one request can match it.
    const lapsed = unwrap(await col.findOneAndUpdate({ _id, at: { $lt: new Date(now.getTime() - SEARCH_DEDUPE_MS) } }, { $set: { at: now } }))
    if (lapsed) return { fresh: true, at: now }
    try {
      await col.insertOne({ _id, userId, sig, at: now })
      return { fresh: true, at: now }
    } catch (e) {
      if (e?.code === 11000) return { fresh: false }
      throw e
    }
  } catch {
    return null
  }
}

// The search did not happen after all: forget this request's claim (only if it is still the current one).
async function unclaimSearch(userId, sig, claim) {
  if (!claim?.fresh || claim.refreshed) return
  try {
    const col = (await getDb()).collection('job_search_seen')
    await col.deleteOne({ _id: `${userId}|${sig}`, at: claim.at })
  } catch { /* the claim expires by itself */ }
}

const PASS = (decision) => ({ ok: true, decision, counted: false, settle: async () => ({ ok: true, counted: false }) })

export async function jobSearchGuard(userId, params = {}) {
  // 1. Is job search part of the plan, and are the free days still open? (Inert before the plan update.)
  const access = await planGuard(userId, JOB_SEARCH_FEATURE, { mode: 'access' })
  if (!access.ok) return { ok: false, decision: access }
  if (!access.enforced) return PASS(access)

  // 2. Is this a new search? Paging, filters, sorting and the page's own first empty search are not.
  if (!isCountableSearch(params)) return PASS(access)
  const sig = searchSignature(params)
  const claim = await claimSearch(userId, sig, { refresh: !!params.refresh })
  if (!claim || !claim.fresh) return PASS(access)

  // 3. Take one use now. Nothing left → refuse before any provider is called.
  const charge = await reserveFeature(userId, JOB_SEARCH_FEATURE, { meta: { kind: 'job_search' } })
  if (!charge.ok) {
    await unclaimSearch(userId, sig, claim)
    return { ok: false, decision: charge.decision }
  }

  return {
    ok: true,
    decision: access,
    counted: true,
    charge,
    // settle(true): the search worked, the use stays taken. settle(false): the providers failed, so it is given back.
    async settle(success) {
      if (success) return { ok: true, counted: true }
      try { await releaseFeature(userId, JOB_SEARCH_FEATURE, charge, { reason: 'search_failed' }) } catch { /* a counter off by one is not worth failing the response */ }
      await unclaimSearch(userId, sig, claim)
      return { ok: true, counted: false }
    },
  }
}
