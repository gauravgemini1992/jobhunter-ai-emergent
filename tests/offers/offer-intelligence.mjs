#!/usr/bin/env node
// v3.1.8 Offer Intelligence — functional/determinism regression suite.
//
// Exercises the REAL services/offers/* modules (compensation, readiness,
// comparison, decision, negotiation, config) against a fake in-memory
// Mongo, using this repo's established harness technique
// (global['__jobhunter_mongo__'] — same pattern as
// tests/security/application-ownership.mjs and
// tests/resume/export-verification.mjs). Every service under test is
// otherwise completely real and unmodified.
//
// Properties proven:
//   A) compensation.service.js — deterministic totals, INR normalization,
//      and the benefits/leave NESTING FIX made alongside this phase's UI
//      (offers.service.js's create()/update() now store a caller-supplied
//      top-level `benefits`/`leave` NESTED under `compensation`, matching
//      what compensationService.analyze() actually reads). Before that fix,
//      an offer created with benefits/leave would always show them as
//      empty in its own compensation analysis — a real, silent data-loss
//      bug with zero prior test coverage (this subsystem had no frontend
//      and no tests before this phase).
//   B) readiness.service.js — the six-dimension weighted composite and the
//      documented "no resume linked" neutral-baseline path.
//   C) comparison.service.js — ranking is genuinely COMPUTED from the
//      inputs (an offer that is strictly better on multiple deterministic
//      dimensions always wins), not hardcoded order. Dimensions whose score
//      depends on the (unseeded, in this test) market salary dataset are
//      deliberately avoided for the "which one wins" assertions.
//   D) decision.service.js — deterministic recommendation_tier boundaries,
//      and honest AI degradation (llm_used reflects reality either way).
//   E) negotiation.service.js — deterministic opportunity detection (an
//      offer missing a joining bonus/equity is flagged; one that already
//      has them is not) plus the same honest AI-degradation shape as D.
//   F) config.js — offerConfig.snapshot() returns every documented key.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/offers/offer-intelligence.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness (mirrors tests/resume/export-verification.mjs) ==============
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
  async aggregate() { return { toArray: async () => [] } }
  distinct() { return { then: (fn) => fn([]) } } // not chained with await elsewhere; unused by services under test
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name))
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-offer-intelligence-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { offersService } = await import('../../services/offers/offers.service.js')
const { compensationService } = await import('../../services/offers/compensation.service.js')
const { offerReadinessService } = await import('../../services/offers/readiness.service.js')
const { offerComparisonService } = await import('../../services/offers/comparison.service.js')
const { decisionSupportService } = await import('../../services/offers/decision.service.js')
const { negotiationService } = await import('../../services/offers/negotiation.service.js')
const { offerConfig } = await import('../../services/offers/config.js')

async function run() {
  const userId = 'user_offer_intel_' + Date.now()

  // ============== A: compensation determinism + benefits/leave nesting fix ==============
  const offerA = await offersService.create(userId, {
    company: 'Nimbus Systems', role: 'Staff Engineer', currency: 'INR',
    compensation: { base_annual: 4000000, bonus_annual: 400000, variable_pay_annual: 200000, equity_total_value: 8000000, equity_vesting_years: 4, joining_bonus_one_time: 300000, retention_bonus_one_time: 100000 },
    benefits: { medical_insurance: true, learning_stipend_annual: 100000 },
    leave: { annual_leave_days: 21 },
  })
  assert(offerA.compensation.benefits?.medical_insurance === true, 'A1: create() nests a top-level `benefits` payload UNDER compensation.benefits (the nesting fix) instead of leaving it as a dead sibling field')
  assert(offerA.benefits === undefined, 'A2: create() does not ALSO store a dead top-level `benefits` field on the offer')
  assert(offerA.compensation.leave?.annual_leave_days === 21, 'A3: same nesting fix applies to `leave`')

  const comp = await compensationService.analyze({ userId, offer: offerA })
  assert(comp.totals.first_year_cash === 4000000 + 400000 + 200000 + 300000, 'A4: first_year_cash = base + bonus + variable + joining_bonus')
  assert(comp.components.equity_annualized === Math.round(8000000 / 4), 'A5: equity is straight-line annualized over the vesting years')
  assert(comp.totals.steady_state_total_comp === 4000000 + 400000 + 200000 + Math.round(8000000 / 4), 'A6: steady_state_total_comp = base + bonus + variable + equity_annualized (excludes one-time bonuses)')
  assert(comp.benefits.medical_insurance === true, 'A7: compensationService.analyze() actually SEES the benefits this offer was created with — proves the nesting fix works end-to-end, not just at storage')
  assert(comp.benefits.learning_stipend === 100000, 'A8: the input field learning_stipend_annual correctly surfaces as output field learning_stipend')
  assert(comp.leave.annual_leave_days === 21, 'A9: leave data also flows through end-to-end')
  assert(comp.normalized_inr.base_inr === 4000000, 'A10: INR normalization is identity for an INR-denominated offer (fx_rates.INR === 1)')

  const offerUsd = await offersService.create(userId, { company: 'Acme US', role: 'Engineer', currency: 'USD', compensation: { base_annual: 150000 } })
  const compUsd = await compensationService.analyze({ userId, offer: offerUsd })
  const fx = await offerConfig.fxRates()
  assert(compUsd.normalized_inr.base_inr === Math.round(150000 * fx.USD), 'A11: a non-INR offer is correctly converted to INR using the configured FX rate')

  const updatedOffer = await offersService.update(offerA.id, userId, { compensation: { ...offerA.compensation, base_annual: 4500000 }, benefits: { relocation_covered: true } })
  assert(updatedOffer.compensation.base_annual === 4500000, 'A12: update() applies a compensation change')
  assert(updatedOffer.compensation.benefits?.relocation_covered === true, 'A13: update() also nests a top-level `benefits` patch under compensation — same fix as create()')
  assert(updatedOffer.compensation.benefits?.medical_insurance === true, 'A14: update()\'s benefits merge PRESERVES fields not mentioned in this patch (medical_insurance survives a relocation_covered-only patch)')

  // ============== B: readiness composite + neutral baseline ==============
  const readiness = await offerReadinessService.score({ userId, offer: offerA })
  assert(readiness.dimensions.career_fit.value === 60, 'B1: with no resume linked, career_fit falls back to the documented neutral baseline (60)')
  assert(readiness.dimensions.skill_alignment.value === 60, 'B2: same neutral baseline for skill_alignment with no resume linked')
  assert(readiness.overall >= 0 && readiness.overall <= 100, 'B3: overall is a valid 0-100 composite')
  const readinessWeights = await offerConfig.readinessWeights()
  const expectedOverall = Math.round(Object.entries(readiness.dimensions).reduce((s, [k, v]) => s + v.value * (readinessWeights[k] || 0), 0))
  assert(readiness.overall === expectedOverall, 'B4: overall is EXACTLY the documented weighted sum of the six dimensions — genuinely computed, not a separate/fabricated number')
  assert(['excellent', 'strong', 'good', 'weak', 'poor'].includes(readiness.tier), 'B5: tier is one of the five documented values')

  // ============== C: comparison ranking is genuinely computed ==============
  // offerHigh is built to win decisively on dimensions that are fully
  // deterministic from the fields given here (learning stipend, leave,
  // work model) — NOT on `compensation` (financial_fit), whose market-band
  // comparison depends on a salary dataset this test does not seed, so it
  // could legitimately tie at the same neutral default for both offers.
  const offerLow = await offersService.create(userId, { company: 'LowCo', role: 'Comparison Test Role A', currency: 'INR', compensation: { base_annual: 1200000 }, work_model: 'onsite' })
  const offerHigh = await offersService.create(userId, {
    company: 'HighCo', role: 'Comparison Test Role A', currency: 'INR',
    compensation: { base_annual: 6000000, bonus_annual: 1000000 }, work_model: 'remote',
    benefits: { learning_stipend_annual: 300000 }, leave: { unlimited_pto: true },
  })
  const cmp = await offerComparisonService.compare({ userId, offers: [offerLow, offerHigh] })
  assert(cmp.recommended_offer_id === offerHigh.id, 'C1: the offer that is better on learning stipend, leave AND work model is correctly recommended over one that is worse on all of them')
  assert(cmp.overall_rank[offerHigh.id] === 1 && cmp.overall_rank[offerLow.id] === 2, 'C2: overall_rank correctly orders the two offers')
  assert(cmp.per_dimension_rank.remote_flexibility[offerHigh.id] === 1, 'C3: per-dimension rank for remote_flexibility puts the remote offer first (fully deterministic from work_model, no dataset dependency)')
  assert(cmp.per_dimension_rank.learning_opportunity[offerHigh.id] === 1, 'C4: per-dimension rank for learning_opportunity puts the offer with the real learning stipend first')
  assert(cmp.offers.find(o => o.offer_id === offerHigh.id).totals.first_year_cash === 6000000 + 1000000, 'C5: comparison results carry the SAME totals compensationService itself computes — not a separately re-derived number')

  // ============== D: decision support — deterministic tier + honest AI degradation ==============
  const decision = await decisionSupportService.decision({ userId, offer: offerHigh })
  assert(['accept', 'accept_with_negotiation', 'negotiate_and_decide', 'lean_decline'].includes(decision.recommendation_tier), 'D1: recommendation_tier is one of the four documented values')
  const rExpected = await offerReadinessService.score({ userId, offer: offerHigh })
  const expectedTier = rExpected.overall >= 78 ? 'accept' : rExpected.overall >= 65 ? 'accept_with_negotiation' : rExpected.overall >= 50 ? 'negotiate_and_decide' : 'lean_decline'
  assert(decision.recommendation_tier === expectedTier, 'D2: recommendation_tier matches the documented numeric thresholds exactly for this offer\'s actual readiness score — the LLM cannot override it')
  assert(typeof decision.llm_used === 'boolean', 'D3: llm_used is always a real boolean, never fabricated')
  if (decision.llm_used) {
    assert(typeof decision.final_recommendation === 'string' && decision.final_recommendation.length > 0, 'D4: when an AI provider IS available, final_recommendation is a real non-empty narrative')
  } else {
    assert(decision.final_recommendation === null, 'D4: with no AI provider available, final_recommendation is honestly null — never a fabricated narrative')
    console.log('  (note: no AI provider credentials in this sandbox — decision narrative genuinely unavailable; this is the designed degradation path, not a test failure)')
  }
  assert(Array.isArray(decision.pros) && Array.isArray(decision.cons), 'D5: pros/cons are always real arrays (possibly empty), never undefined')

  // ============== E: negotiation — deterministic opportunities + honest AI degradation ==============
  const bareOffer = await offersService.create(userId, { company: 'BareCo', role: 'Comparison Test Role B', currency: 'INR', compensation: { base_annual: 3000000 } })
  const neg = await negotiationService.guidance({ userId, offer: bareOffer })
  assert(Array.isArray(neg.opportunities), 'E1: opportunities is always a real array')
  assert(neg.opportunities.some(o => o.template === 'joining_bonus'), 'E2: an offer with NO joining bonus correctly surfaces the joining_bonus opportunity')
  assert(neg.opportunities.some(o => o.template === 'equity_refresh'), 'E3: an offer with NO equity correctly surfaces the equity_refresh opportunity')
  assert(typeof neg.llm_used === 'boolean', 'E4: llm_used is always a real boolean')
  assert(typeof neg.disclaimer === 'string' && neg.disclaimer.length > 0, 'E5: a disclaimer is always present, even when the AI narrative is unavailable')

  const fullOffer = await offersService.create(userId, { company: 'FullCo', role: 'Comparison Test Role B', currency: 'INR', compensation: { base_annual: 5000000, joining_bonus_one_time: 500000, equity_total_value: 2000000 } })
  const neg2 = await negotiationService.guidance({ userId, offer: fullOffer })
  assert(!neg2.opportunities.some(o => o.template === 'joining_bonus'), 'E6: an offer that ALREADY has a joining bonus does not re-suggest asking for one')
  assert(!neg2.opportunities.some(o => o.template === 'equity_refresh'), 'E7: an offer that already has equity does not suggest an equity refresh')

  // ============== F: config snapshot completeness ==============
  const snap = await offerConfig.snapshot()
  for (const key of ['version', 'statuses', 'status_labels', 'employment_types', 'work_models', 'comp_components', 'comparison_dimensions', 'comparison_weights', 'readiness_dimensions', 'readiness_weights', 'negotiation_templates', 'financial_thresholds', 'fx_rates']) {
    assert(key in snap, `F: config snapshot includes documented key "${key}"`)
  }

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll offer-intelligence functional assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
