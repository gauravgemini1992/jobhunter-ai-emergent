// The plan rule for job search.
//
// A search costs us real money (the job-board providers behind it have quotas), so the plans give a number of searches (Free 5, Trial Pass 20,
// Basic 200, Premium unlimited; see plan.catalog.js). What counts as ONE search is what a person would call one: a new query.
//   * a new job title / place / country / scope        counts, on whatever page it is first asked for (page 1, page 2, page 9)
//   * reading further (page 2, 3, ...) in a search that was already paid for in the last 30 min   does not
//   * changing sort, filters, Remote/Hybrid, page size does not (the same results, narrowed or reordered, from the cache)
//   * running the very same query again within 30 min  does not (it is served from the cache anyway)
//   * the "refresh" button, which asks the providers again, counts, every press
//   * the empty search a page makes when it first opens (no title, no place) does not
//
// HOW IT IS DECIDED (the order matters; each step is why a tab, a bot or a parallel burst cannot get searches for free):
//   1. Read-only: has this person PAID for this query (title, place, country, scope; never the page, never "refresh") in the last 30 min?
//      Yes -> the request is free, page 1 again and page 2, 3, ... alike. Nothing is written.
//   2. No -> it is a NEW search, whatever the page number says. Take the use FIRST (atomic, so two tabs cannot both take the last one).
//      Nothing left -> look once more, read-only, whether an identical request running at this very moment has just paid for it (then this one
//      rides on it, free); if not, the person is refused and NOTHING is left behind (no claim, no count).
//   3. Use taken -> THEN write the claim "this person has paid for this query" (one atomic write on an id made of person + query).
//      If another identical request wrote it first, this one gives its own use back and rides on the other: one search, one use.
//   4. The job boards fail (settle(false)) -> the use is handed back and our claim deleted, so a failed search costs nobody a use.
//
//   const guard = await jobSearchGuard(userId, { q, location, country, scope, page, refresh })
//   if (!guard.ok) return 402 with denialBody(guard.decision)
//   try { const result = await search(...); await guard.settle(true); return result }
//   catch (e) { await guard.settle(false); throw e }
//
// Inert unless the plan gates are switched on (NCJ_PLAN_GATES=on) AND the plan has been through the catalog upgrade (see planGuard).
import { createHash } from 'node:crypto'
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { planGuard, reserveFeature, releaseFeature } from './feature-gate.js'

export const JOB_SEARCH_FEATURE = 'job_search'
// The jobs service keeps the providers' answer for an hour; a query asked again inside half of that is the same search.
export const SEARCH_DEDUPE_MS = 30 * 60 * 1000
const SEEN_TTL_SECONDS = 2 * 60 * 60

const norm = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

// The same four things the jobs service builds its cache key from (services/jobs/jobs.service.js cacheKey), hashed so no query text is stored.
// The page and the refresh flag are NOT part of it: they are not a different search.
export function searchSignature({ q, location, country, scope } = {}) {
  const raw = `${norm(q)}::${norm(location)}::${norm(country)}::${norm(scope) || 'country'}`
  return createHash('sha1').update(raw).digest('hex').slice(0, 24)
}

// Is there anything to search for? The empty search a page makes when it first opens (no title, no place, no country, no scope) is not a search.
// The page number plays no part: page 2 of a query nobody paid for is a new search like any other.
export function isCountableSearch({ q, location, country, scope, refresh = false } = {}) {
  if (refresh) return true
  return !!(norm(q) || norm(location) || norm(country) || norm(scope))
}

// ---- "Has this person paid for this search recently?" ---------------------------------------------------------------------------
// One small document per (person, query) in `job_search_seen`: { _id: 'user|signature', at }. It is written only AFTER the use was taken, with one
// atomic write, so a refused request never leaves one and two identical requests cannot both keep their use. A TTL index clears old ones.
let indexReady = null
function ensureIndex(col) {
  if (!indexReady) indexReady = col.createIndex({ at: 1 }, { expireAfterSeconds: SEEN_TTL_SECONDS }).catch(() => {})
  return indexReady
}
async function seenCollection() {
  const col = (await getDb()).collection('job_search_seen')
  await ensureIndex(col)
  return col
}
const claimId = (userId, sig) => `${userId}|${sig}`
const windowStart = (nowMs = Date.now()) => new Date(nowMs - SEARCH_DEDUPE_MS)

// Read-only. true = paid for inside the window; false = not; null = could not tell (no database), which is never held against the person.
async function hasFreshClaim(userId, sig) {
  try {
    const col = await seenCollection()
    return !!(await col.findOne({ _id: claimId(userId, sig), at: { $gte: windowStart() } }, { projection: { _id: 1 } }))
  } catch { return null }
}

// One atomic write. → { status: 'taken', at }  this request now holds the claim (a lapsed one is replaced in the same write);
//                     { status: 'lost' }       a fresh claim was written by another request first (a parallel identical search);
//                     { status: 'error' }      could not write it (no database).
// A fresh claim makes the write an insert of an existing _id, which the database refuses with E11000: that refusal IS the race being lost.
async function takeClaim(userId, sig, { refresh = false } = {}) {
  try {
    const col = await seenCollection()
    const _id = claimId(userId, sig)
    const at = new Date()
    if (refresh) { // a refresh is always a new search: it simply moves the window forward
      await col.updateOne({ _id }, { $set: { userId, sig, at } }, { upsert: true })
      return { status: 'taken', at, refreshed: true }
    }
    try {
      await col.updateOne({ _id, at: { $lt: windowStart(at.getTime()) } }, { $set: { userId, sig, at } }, { upsert: true })
      return { status: 'taken', at }
    } catch (e) {
      if (e?.code === 11000) return { status: 'lost' }
      throw e
    }
  } catch { return { status: 'error' } }
}

// The search did not happen after all: forget this request's claim (only if it is still the current one).
async function dropClaim(userId, sig, claim) {
  if (claim?.status !== 'taken') return
  try {
    const col = await seenCollection()
    await col.deleteOne({ _id: claimId(userId, sig), at: claim.at })
  } catch { /* the claim expires by itself */ }
}

async function giveBack(userId, charge, reason) {
  try { await releaseFeature(userId, JOB_SEARCH_FEATURE, charge, { reason }) } catch { /* a counter off by one is not worth failing the response */ }
}

// ---- identical requests running at the same moment in THIS process ---------------------------------------------------------------
// A request that was refused looks once more whether an identical one has just paid. That one may be a few milliseconds from writing its claim, so
// the refused request first waits for the identical requests that are between "take the use" and "write the claim" right now. (Another server
// process cannot be waited for; there the look-again simply sees the claim or does not, and the person is refused, which is the safe answer.)
const flights = new Map() // 'user|signature' -> Set of promises, one per request between taking its use and writing its claim
function enterFlight(key) {
  let finish
  const mine = new Promise((resolve) => { finish = resolve })
  const set = flights.get(key) || new Set()
  flights.set(key, set)
  set.add(mine)
  let over = false
  return {
    done() { if (over) return; over = true; set.delete(mine); if (!set.size) flights.delete(key); finish() },
    // the others that are in flight right now (not this request): they settle after their claim is written, or after they were refused
    others: () => Promise.allSettled([...set].filter((p) => p !== mine)),
  }
}

const PASS = (decision) => ({ ok: true, decision, counted: false, settle: async () => ({ ok: true, counted: false }) })

export async function jobSearchGuard(userId, params = {}) {
  // 0. Is job search part of the plan, and are the free days still open? (Inert while the plan gates are off or the plan has not been updated.)
  const access = await planGuard(userId, JOB_SEARCH_FEATURE, { mode: 'access' })
  if (!access.ok) return { ok: false, decision: access }
  if (!access.enforced) return PASS(access)

  // The page's own empty first search is not a search.
  if (!isCountableSearch(params)) return PASS(access)
  const refresh = !!params.refresh
  const sig = searchSignature(params)

  // 1. Already paid for inside the window? Free, whatever the page. (The refresh button skips this: it asks the job boards again.)
  if (!refresh) {
    const paid = await hasFreshClaim(userId, sig)
    if (paid !== false) return PASS(access) // true: paid for; null: we could not tell, and nobody pays for our own failure
  }

  // 2. A new search: take the use FIRST.
  const flight = enterFlight(claimId(userId, sig))
  try {
    const charge = await reserveFeature(userId, JOB_SEARCH_FEATURE, { meta: { kind: 'job_search' } })
    if (!charge.ok) {
      flight.done()
      if (!refresh) {
        await flight.others()
        if ((await hasFreshClaim(userId, sig)) === true) return PASS(access) // an identical request paid for it a moment ago
      }
      return { ok: false, decision: charge.decision } // nothing left: no claim was written, so nothing is left behind
    }

    // 3. THEN the claim. Losing it means an identical request paid first: give this use back and ride on that one.
    const claim = await takeClaim(userId, sig, { refresh })
    if (claim.status !== 'taken') {
      await giveBack(userId, charge, claim.status === 'lost' ? 'search_already_paid' : 'claim_unavailable')
      return PASS(access)
    }

    return {
      ok: true,
      decision: access,
      counted: true,
      charge,
      // settle(true): the search worked, the use stays taken. settle(false): the job boards failed, so the use is given back and the claim forgotten.
      async settle(success) {
        if (success) return { ok: true, counted: true }
        await giveBack(userId, charge, 'search_failed')
        await dropClaim(userId, sig, claim)
        return { ok: true, counted: false }
      },
    }
  } finally {
    flight.done()
  }
}
