#!/usr/bin/env node
// v3.1.8 Offer Intelligence — security + ownership regression suite.
//
// This subsystem (services/offers/*, 14 /api/offers* routes) had ZERO
// dedicated test coverage of any kind before this phase — it was a
// "backend-only sprint" with no frontend and no tests ever written against
// it. This is the first ownership/tenant-isolation coverage it has ever
// had. Exercises the REAL offersService against a fake in-memory Mongo,
// using this repo's established harness technique (same pattern as
// tests/security/application-ownership.mjs).
//
// Properties proven:
//   A) ownership scoping — a second user gets null/false/NOT_FOUND for
//      every read AND every mutation on someone else's offer, including
//      every AI/analysis passthrough (compensationAnalysis, readiness,
//      negotiation, decision) — none of them ever leak another user's
//      compensation data.
//   B) list()/byApplication() never return another user's offers.
//   C) compare() — a foreign-owned id is silently excluded (never leaks
//      that user's offer into the result); if fewer than two of the
//      caller's OWN offers remain, it fails closed with BAD_INPUT rather
//      than comparing against a partial/foreign set.
//   D) mass-assignment resistance — create() ignores attacker-supplied
//      userId/id/createdAt/updatedAt fields.
//   E) input validation — create() requires company+role; addNote() rejects
//      an empty note; update() silently drops an invalid status/
//      employment_type/work_model instead of applying it.
//   F) link() only ever ADDS/overwrites non-empty values — documents the
//      real (pre-existing, unchanged) behavior that it cannot be used to
//      CLEAR a link, since app/(dashboard)/offers/[id]/page.jsx's edit form
//      relies on this exact contract (it only calls /link when there's a
//      genuinely new non-empty value).
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/security/offer-ownership.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness (mirrors tests/security/application-ownership.mjs) ==============
class FakeCollection {
  constructor(name) { this.name = name; this.docs = [] }
  async createIndex() { return 'idx' }
  _matches(doc, query) {
    return Object.entries(query).every(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$gte' in v) return doc[k] >= v.$gte
        if ('$lte' in v) return doc[k] <= v.$lte
        if ('$in' in v) return v.$in.includes(doc[k])
        if ('$ne' in v) return doc[k] !== v.$ne
      }
      return doc[k] === v
    })
  }
  async insertOne(doc) { this.docs.push(doc); return { insertedId: doc.id } }
  async findOne(query) { return this.docs.find(d => this._matches(d, query)) || null }
  async countDocuments(query = {}) { return this.docs.filter(d => this._matches(d, query)).length }
  find(query = {}) {
    let results = this.docs.filter(d => this._matches(d, query))
    const api = {
      sort(spec) { const [[k, dir]] = Object.entries(spec || {}); results = [...results].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1)); return api },
      limit(n) { if (n != null) results = results.slice(0, n); return api },
      project() { return api },
      async toArray() { return results.map(d => ({ ...d })) },
    }
    return api
  }
  async updateOne(query, update) {
    const doc = this.docs.find(d => this._matches(d, query))
    if (!doc) return { matchedCount: 0, modifiedCount: 0 }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
  async deleteOne(query) { const i = this.docs.findIndex(d => this._matches(d, query)); if (i === -1) return { deletedCount: 0 }; this.docs.splice(i, 1); return { deletedCount: 1 } }
  async deleteMany(query) { const before = this.docs.length; this.docs = this.docs.filter(d => !this._matches(d, query)); return { deletedCount: before - this.docs.length } }
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name))
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-offer-ownership-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { offersService } = await import('../../services/offers/offers.service.js')

async function run() {
  const userA = 'user_offer_owner_a_' + Date.now()
  const userB = 'user_offer_owner_b_' + Date.now()

  // ============== A: ownership scoping ==============
  const offer = await offersService.create(userA, { company: 'Acme', role: 'Engineer', compensation: { base_annual: 3000000 } })
  assert(offer.userId === userA, 'A0: sanity — created offer belongs to user A')

  assert((await offersService.get(offer.id, userA))?.id === offer.id, 'A1: the owner can read their own offer')
  assert((await offersService.get(offer.id, userB)) === null, 'A2: a DIFFERENT user reading the SAME id gets null, not the record')
  assert((await offersService.get('does-not-exist', userA)) === null, 'A3: a genuinely nonexistent id gets the SAME null — no existence leak between "not yours" and "does not exist"')

  const crossUpdate = await offersService.update(offer.id, userB, { status: 'accepted' })
  assert(crossUpdate === null, 'A4: update() from a different user does not modify or return the record')
  assert((await offersService.get(offer.id, userA)).status === 'received', 'A5: the real owner\'s offer status is untouched after the attempted cross-user update')

  const crossRemove = await offersService.remove(offer.id, userB)
  assert(crossRemove === false, 'A6: remove() from a different user reports false — nothing deleted')
  assert((await offersService.get(offer.id, userA)) !== null, 'A7: the real owner\'s offer still exists after the attempted cross-user delete')

  let crossLinkErr = null
  try { await offersService.link({ id: offer.id, userId: userB, links: { resumeId: 'stolen' } }) } catch (e) { crossLinkErr = e }
  assert(crossLinkErr?.code === 'NOT_FOUND', 'A8: link() from a different user is denied with NOT_FOUND')
  assert((await offersService.get(offer.id, userA)).links?.resumeId !== 'stolen', 'A9: the cross-user link attempt left no trace on the real owner\'s record')

  let crossNoteErr = null
  try { await offersService.addNote({ id: offer.id, userId: userB, note: 'sneaky' }) } catch (e) { crossNoteErr = e }
  assert(crossNoteErr?.code === 'NOT_FOUND', 'A10: addNote() from a different user is denied with NOT_FOUND')

  let crossCompErr = null
  try { await offersService.compensationAnalysis({ id: offer.id, userId: userB }) } catch (e) { crossCompErr = e }
  assert(crossCompErr?.code === 'NOT_FOUND', 'A11: compensationAnalysis() (the deterministic AI-free engine) is denied for a non-owner — no compensation data leak')

  let crossReadinessErr = null
  try { await offersService.readiness({ id: offer.id, userId: userB }) } catch (e) { crossReadinessErr = e }
  assert(crossReadinessErr?.code === 'NOT_FOUND', 'A12: readiness() is denied for a non-owner')

  let crossNegotiationErr = null
  try { await offersService.negotiation({ id: offer.id, userId: userB }) } catch (e) { crossNegotiationErr = e }
  assert(crossNegotiationErr?.code === 'NOT_FOUND', 'A13: negotiation() (the LLM-calling engine) is denied for a non-owner BEFORE any AI call is ever made')

  let crossDecisionErr = null
  try { await offersService.decision({ id: offer.id, userId: userB }) } catch (e) { crossDecisionErr = e }
  assert(crossDecisionErr?.code === 'NOT_FOUND', 'A14: decision() is denied for a non-owner')

  // ============== B: list() / byApplication() never leak across users ==============
  const offerB1 = await offersService.create(userB, { company: 'Widgets Inc', role: 'PM', applicationId: 'app-b-1' })
  const listA = await offersService.list({ userId: userA })
  assert(listA.every(o => o.userId === userA), 'B1: list() for user A never includes an offer owned by user B')
  assert(listA.some(o => o.id === offer.id), 'B2: list() for user A does include user A\'s own offer')

  const byAppCross = await offersService.byApplication({ applicationId: 'app-b-1', userId: userA })
  assert(byAppCross.length === 0, 'B3: byApplication() scoped to user A returns nothing for an application/offer that actually belongs to user B')
  const byAppOwn = await offersService.byApplication({ applicationId: 'app-b-1', userId: userB })
  assert(byAppOwn.length === 1 && byAppOwn[0].id === offerB1.id, 'B4: byApplication() correctly returns the real owner\'s own offer for the same applicationId')

  // ============== C: compare() never leaks a foreign offer's data ==============
  const offerA2 = await offersService.create(userA, { company: 'SecondCo', role: 'Engineer', compensation: { base_annual: 4000000 } })
  let crossCompareErr = null
  let crossCompareResult = null
  try { crossCompareResult = await offersService.compare({ userId: userA, offerIds: [offer.id, offerA2.id, offerB1.id] }) } catch (e) { crossCompareErr = e }
  assert(crossCompareResult !== null, 'C1: compare() with a mix of 2 owned + 1 foreign id still succeeds (the foreign id is silently excluded, not fatal)')
  assert(crossCompareResult.total_offers === 2, 'C2: the foreign offer is excluded from the comparison entirely — total_offers reflects only the 2 offers user A actually owns')
  assert(!crossCompareResult.offers.some(o => o.offer_id === offerB1.id), 'C3: user B\'s offer never appears anywhere in user A\'s comparison result')
  assert(!JSON.stringify(crossCompareResult).includes('Widgets Inc'), 'C4: user B\'s company name (or any of their offer data) never leaks into the serialized comparison result')

  let onlyForeignErr = null
  try { await offersService.compare({ userId: userA, offerIds: [offer.id, offerB1.id] }) } catch (e) { onlyForeignErr = e }
  assert(onlyForeignErr?.code === 'BAD_INPUT', 'C5: comparing ONE real offer + one foreign id fails CLOSED with BAD_INPUT (fewer than 2 valid offers) rather than silently comparing against 1')

  // ============== D: mass-assignment resistance ==============
  const forged = await offersService.create(userA, { company: 'Forge Co', role: 'Engineer', userId: userB, id: 'forged-id-123', createdAt: '2000-01-01', updatedAt: '2000-01-01' })
  assert(forged.userId === userA, 'D1: create() ignores an attacker-supplied userId inside the payload — server-derived userId always wins')
  assert(forged.id !== 'forged-id-123', 'D2: create() ignores an attacker-supplied id — a fresh server-generated id is used instead')
  assert(forged.createdAt !== '2000-01-01', 'D3: create() ignores an attacker-supplied createdAt timestamp')

  // ============== E: input validation ==============
  let noCompanyErr = null
  try { await offersService.create(userA, { role: 'Engineer' }) } catch (e) { noCompanyErr = e }
  assert(noCompanyErr?.code === 'BAD_INPUT', 'E1: create() rejects a payload missing `company`')

  let noRoleErr = null
  try { await offersService.create(userA, { company: 'Acme' }) } catch (e) { noRoleErr = e }
  assert(noRoleErr?.code === 'BAD_INPUT', 'E2: create() rejects a payload missing `role`')

  let emptyNoteErr = null
  try { await offersService.addNote({ id: offer.id, userId: userA, note: '   ' }) } catch (e) { emptyNoteErr = e }
  assert(emptyNoteErr?.code === 'BAD_INPUT', 'E3: addNote() rejects a whitespace-only note')

  const invalidEnumUpdate = await offersService.update(offer.id, userA, { status: 'not_a_real_status', employment_type: 'not_real', work_model: 'not_real', company: 'Acme Renamed' })
  assert(invalidEnumUpdate.status === 'received', 'E4: update() silently drops an invalid `status` rather than applying it — the offer keeps its real prior status')
  assert(invalidEnumUpdate.employment_type === 'full_time', 'E5: update() silently drops an invalid `employment_type`')
  assert(invalidEnumUpdate.work_model === 'onsite', 'E6: update() silently drops an invalid `work_model`')
  assert(invalidEnumUpdate.company === 'Acme Renamed', 'E7: the REST of a partially-invalid update patch still applies normally (only the bad enum fields are dropped)')

  // ============== F: link() add/overwrite-only semantics (documented, pre-existing) ==============
  const linked = await offersService.link({ id: offer.id, userId: userA, links: { resumeId: 'resume-1' } })
  assert(linked.links.resumeId === 'resume-1', 'F1: link() sets a genuinely new value')
  const clearAttempt = await offersService.link({ id: offer.id, userId: userA, links: { resumeId: null } })
  assert(clearAttempt.links.resumeId === 'resume-1', 'F2: link() cannot clear a previously-set value with null (pre-existing add/overwrite-only behavior) — the UI is written to rely on exactly this, never calling /link with an empty value')
  const overwritten = await offersService.link({ id: offer.id, userId: userA, links: { resumeId: 'resume-2' } })
  assert(overwritten.links.resumeId === 'resume-2', 'F3: link() CAN overwrite an existing value with a new non-empty one')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll offer-ownership security assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
