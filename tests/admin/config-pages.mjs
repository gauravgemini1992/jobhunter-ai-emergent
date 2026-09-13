#!/usr/bin/env node
// P0-10 Admin Configuration Pages — functional/determinism regression suite.
//
// The three new admin pages (app/(dashboard)/admin/interview-config,
// .../applications-config, .../offers-config) add ZERO new backend surface
// — every value they show comes from an existing module snapshot()
// (services/interview/config.js, services/applications/config.js,
// services/offers/config.js), and every save goes through the existing
// POST /api/admin/config -> systemConfigService.set() KV write (see
// app/api/[[...path]]/route.js:1863-1872). This suite proves the REAL,
// unmodified read/write round-trip those pages depend on, using this repo's
// established fake-Mongo harness technique (global['__jobhunter_mongo__'] —
// same pattern as tests/security/admin-authorization.mjs and
// tests/offers/offer-intelligence.mjs). Every service under test is
// otherwise completely real and unmodified.
//
// Properties proven:
//   A) Interview config — every key the Interview Config page edits
//      (interview_rubric_weights, interview_readiness_weights,
//      interview_priority_thresholds, interview_prep_hours,
//      interview_difficulty_multipliers) round-trips through
//      systemConfigService.set() -> interviewConfig.snapshot() with no
//      caching and no cross-key contamination.
//   B) Applications config — application_reminder_rules (array, wholesale
//      replace) and application_analytics_thresholds (object, shallow
//      merge) round-trip correctly; a partial analytics-threshold override
//      leaves the untouched defaults in place (the shallow-merge behavior
//      the page's ConfigNumberGroup relies on to always show every key).
//   C) Offers config — offer_comparison_weights, offer_readiness_weights,
//      offer_financial_thresholds round-trip; offer_fx_rates specifically
//      proves the shallow-merge gotcha the Offers Config page's
//      SEEDED_DEFAULT_CODES guard exists to work around (see that page's
//      header comment): a stored override that OMITS one of the 6
//      compiled-in default currencies does NOT suppress it — the default
//      re-merges straight back in — while adding a brand-new, non-default
//      currency persists exactly as given.
//   D) Cross-module isolation — writing an interview_* key never affects
//      applications/offers config and vice versa (they share one physical
//      system_config collection).
//   E) Field-name sanity — every key each new page actually reads off its
//      module's snapshot() (cfg.rubric_weights, cfg.stages,
//      cfg.comparison_dimensions, ...) exists with the expected shape, so a
//      silent prop-name typo in the page can't hide behind "well, the API
//      call itself succeeded."
//   F) Deterministic-logic finding (pre-existing, NOT introduced by P0-10,
//      NOT reachable through either new admin page — both expose these two
//      keys only via the read-only ConfigReadOnlyList, never an editor):
//      services/interview/config.js's `_cfg()` helper does not special-case
//      arrays the way services/applications/config.js's and
//      services/offers/config.js's `_cfg()` do — `typeof [] === 'object'`
//      in JS, so an array-shaped override for an array-shaped default (e.g.
//      interview_categories) is merged as `{...defaultArray,
//      ...overrideArray}`, which silently turns it into a plain object
//      keyed by numeric index rather than replacing the array. Documented
//      here as a regression guard/record, not fixed — out of scope for a
//      "zero new backend work" admin-UI phase per the Platform Gap Report,
//      and the two admin pages built this phase never expose an editor for
//      either of these keys precisely to avoid ever triggering it.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/admin/config-pages.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness ==============
// Combines tests/security/admin-authorization.mjs's upsert-capable
// updateOne (systemConfigService.set() always upserts with $setOnInsert)
// with tests/offers/offer-intelligence.mjs's chainable find()/project()/
// toArray() (systemConfigService.list() uses that shape). Exercises the
// REAL services/config/system.config.service.js unmodified.
class FakeCollection {
  constructor() { this.docs = [] }
  async findOne(query) { return this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v)) || null }
  async insertOne(doc) { this.docs.push(doc); return { insertedId: doc.key } }
  async updateOne(query, update, opts = {}) {
    let doc = this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v))
    if (!doc) {
      if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0 }
      doc = { ...query, ...(update.$setOnInsert || {}) }
      this.docs.push(doc)
    }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
  find(query = {}) {
    let results = this.docs.filter(d => Object.entries(query).every(([k, v]) => d[k] === v))
    const api = {
      sort() { return api },
      limit() { return api },
      project() { return api },
      async toArray() { return results.map(d => ({ ...d })) },
    }
    return api
  }
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection())
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-admin-config-pages-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { systemConfigService } = await import('../../services/config/system.config.service.js')
const { interviewConfig, DEFAULT_RUBRIC_WEIGHTS, QUESTION_CATEGORIES } = await import('../../services/interview/config.js')
const { appConfig, DEFAULT_REMINDER_RULES, DEFAULT_ANALYTICS_THRESHOLDS } = await import('../../services/applications/config.js')
const { offerConfig, DEFAULT_FX_RATES } = await import('../../services/offers/config.js')

// Mirrors POST /api/admin/config's handler body exactly (route.js:1866-1872,
// minus the auditLog/NextResponse wrapping) — the same call the 3 new pages'
// ConfigNumberGroup/custom editors make.
async function saveViaAdminConfig(key, value, by = 'user_admin_config_test') {
  return systemConfigService.set(key, value, { by, note: 'Edited via Admin Config UI' })
}

async function run() {
  const uid = 'user_admin_cfg_' + Date.now()

  // ============== A: Interview config round-trip ==============
  const beforeA = await interviewConfig.snapshot()
  assert(beforeA.version === 'v3.1.6', 'A0: interviewConfig.snapshot() reports its documented version')
  assert(JSON.stringify(beforeA.rubric_weights) === JSON.stringify(DEFAULT_RUBRIC_WEIGHTS), 'A1: before any override, rubric_weights equals the compiled-in defaults')

  await saveViaAdminConfig('interview_rubric_weights', { ...DEFAULT_RUBRIC_WEIGHTS, star_method: 0.30 }, uid)
  const afterA1 = await interviewConfig.snapshot()
  assert(afterA1.rubric_weights.star_method === 0.30, 'A2: interview_rubric_weights override is reflected immediately by snapshot() — no caching')
  assert(afterA1.rubric_weights.communication === DEFAULT_RUBRIC_WEIGHTS.communication, 'A3: unrelated rubric weights in the same object are untouched (shallow merge, not wholesale replace)')

  await saveViaAdminConfig('interview_readiness_weights', { technical: 0.5, behavioral: 0.5 }, uid)
  const afterA2 = await interviewConfig.snapshot()
  assert(afterA2.readiness_weights.technical === 0.5 && afterA2.readiness_weights.behavioral === 0.5, 'A4: interview_readiness_weights override round-trips')
  assert(afterA2.readiness_weights.leadership != null, 'A5: keys the override did not mention (leadership, communication, domain) still fall back to defaults via the merge — the page always shows all 5 rows')

  await saveViaAdminConfig('interview_priority_thresholds', { critical: 40, high: 55, medium: 70 }, uid)
  await saveViaAdminConfig('interview_prep_hours', { beginner: 3, intermediate: 6, advanced: 12 }, uid)
  await saveViaAdminConfig('interview_difficulty_multipliers', { beginner: 0.75, intermediate: 1.0, advanced: 1.25 }, uid)
  const afterA3 = await interviewConfig.snapshot()
  assert(afterA3.priority_thresholds.critical === 40, 'A6: interview_priority_thresholds round-trips')
  assert(afterA3.prep_hours.advanced === 12, 'A7: interview_prep_hours round-trips')
  assert(afterA3.difficulty_multipliers.beginner === 0.75, 'A8: interview_difficulty_multipliers round-trips')

  // ============== B: Applications config round-trip ==============
  const beforeB = await appConfig.snapshot()
  assert(beforeB.version === 'v3.1.7', 'B0: appConfig.snapshot() reports its documented version')
  assert(beforeB.reminder_rules.length === DEFAULT_REMINDER_RULES.length, 'B1: before any override, reminder_rules equals the compiled-in defaults')

  const editedRules = [
    { on_stage: 'offer', type: 'offer_review', hours_after: 12, message: 'Edited via test' },
    { on_stage: 'applied', type: 'recruiter_followup', hours_after: 48, message: 'New rule added by admin' },
  ]
  await saveViaAdminConfig('application_reminder_rules', editedRules, uid)
  const afterB1 = await appConfig.snapshot()
  assert(afterB1.reminder_rules.length === 2, 'B2: application_reminder_rules is a WHOLESALE array replace (2 rules in, 2 rules out), not a merge with the original 10 defaults')
  assert(afterB1.reminder_rules[0].hours_after === 12, 'B3: the edited rule content round-trips exactly')

  await saveViaAdminConfig('application_analytics_thresholds', { low_ats_score: 70 }, uid)
  const afterB2 = await appConfig.snapshot()
  assert(afterB2.analytics_thresholds.low_ats_score === 70, 'B4: application_analytics_thresholds partial override round-trips')
  assert(afterB2.analytics_thresholds.healthy_offer_rate === DEFAULT_ANALYTICS_THRESHOLDS.healthy_offer_rate, 'B5: a partial analytics_thresholds override leaves the OTHER threshold keys at their defaults (object shallow-merge) — the page always shows all keys, never drops one')

  // ============== C: Offers config round-trip + FX shallow-merge gotcha ==============
  const beforeC = await offerConfig.snapshot()
  assert(beforeC.version === 'v3.1.8', 'C0: offerConfig.snapshot() reports its documented version')
  assert(JSON.stringify(beforeC.fx_rates) === JSON.stringify(DEFAULT_FX_RATES), 'C1: before any override, fx_rates equals the 6 compiled-in defaults')

  await saveViaAdminConfig('offer_comparison_weights', { ...beforeC.comparison_weights, compensation: 0.40 }, uid)
  await saveViaAdminConfig('offer_readiness_weights', { ...beforeC.readiness_weights, financial_fit: 0.40 }, uid)
  await saveViaAdminConfig('offer_financial_thresholds', { ...beforeC.financial_thresholds, min_acceptable: 0.80 }, uid)
  const afterC1 = await offerConfig.snapshot()
  assert(afterC1.comparison_weights.compensation === 0.40, 'C2: offer_comparison_weights round-trips')
  assert(afterC1.readiness_weights.financial_fit === 0.40, 'C3: offer_readiness_weights round-trips')
  assert(afterC1.financial_thresholds.min_acceptable === 0.80, 'C4: offer_financial_thresholds round-trips')

  // The exact scenario the Offers Config page's SEEDED_DEFAULT_CODES guard
  // is designed around: an override that ADDS a currency (JPY) alongside
  // omitting INR/USD/etc (simulating what a naive "just save what's left
  // after clicking remove" implementation would have sent).
  await saveViaAdminConfig('offer_fx_rates', { JPY: 0.56 }, uid)
  const afterC2 = await offerConfig.snapshot()
  assert(afterC2.fx_rates.JPY === 0.56, 'C5: a newly admin-added currency (JPY, no compiled-in default) persists exactly as given')
  assert(afterC2.fx_rates.INR === DEFAULT_FX_RATES.INR && afterC2.fx_rates.USD === DEFAULT_FX_RATES.USD, 'C6: PROVES the shallow-merge gotcha — an override that omits INR/USD/EUR/GBP/SGD/AED does NOT remove them, they silently re-merge back in from DEFAULT_FX_RATES. This is exactly why the Offers Config page only offers a remove button for non-default currencies (SEEDED_DEFAULT_CODES) and re-prices, never removes, the 6 seeded ones.')

  // Re-pricing (not removing) a seeded default DOES work, since it's a real
  // key-level override, not an omission.
  await saveViaAdminConfig('offer_fx_rates', { ...afterC2.fx_rates, INR: 1, USD: 84.5 }, uid)
  const afterC3 = await offerConfig.snapshot()
  assert(afterC3.fx_rates.USD === 84.5, 'C7: re-pricing a seeded-default currency (rather than trying to remove it) works exactly as the page documents')

  // ============== D: cross-module isolation ==============
  const finalInterview = await interviewConfig.snapshot()
  const finalApps = await appConfig.snapshot()
  assert(finalInterview.rubric_weights.star_method === 0.30, 'D1: interview overrides made in section A are undisturbed by every applications/offers write made afterward')
  assert(finalApps.reminder_rules.length === 2, 'D2: applications overrides made in section B are undisturbed by every offers write made afterward')
  assert(finalInterview.readiness_weights.technical === 0.5 && (await offerConfig.snapshot()).readiness_weights.financial_fit === 0.40, 'D3: interview_readiness_weights and offer_readiness_weights are genuinely independent keys despite the similar name/shape — no key-prefix collision in systemConfigService')

  // ============== E: field-name sanity — what each page actually reads ==============
  const iCfg = await interviewConfig.snapshot()
  for (const k of ['categories', 'difficulties', 'rubric_weights', 'readiness_weights', 'priority_thresholds', 'prep_hours', 'difficulty_multipliers', 'version']) {
    assert(iCfg[k] !== undefined, `E-interview: interviewConfig.snapshot() exposes "${k}" (app/(dashboard)/admin/interview-config/page.jsx reads cfg.${k})`)
  }
  const aCfg = await appConfig.snapshot()
  for (const k of ['stages', 'reminder_rules', 'analytics_thresholds', 'document_kinds', 'transitions', 'version']) {
    assert(aCfg[k] !== undefined, `E-applications: appConfig.snapshot() exposes "${k}" (app/(dashboard)/admin/applications-config/page.jsx reads cfg.${k})`)
  }
  const oCfg = await offerConfig.snapshot()
  for (const k of ['statuses', 'comparison_dimensions', 'comparison_weights', 'readiness_weights', 'financial_thresholds', 'fx_rates', 'negotiation_templates', 'version']) {
    assert(oCfg[k] !== undefined, `E-offers: offerConfig.snapshot() exposes "${k}" (app/(dashboard)/admin/offers-config/page.jsx reads cfg.${k})`)
  }

  // ============== F: pre-existing interview _cfg() array-merge finding ==============
  // Deliberately isolated to a throwaway key so it can't interfere with any
  // assertion above or below. NOT one of the keys either new admin page can
  // write (both expose categories/difficulties as ConfigReadOnlyList only).
  await systemConfigService.set('interview_categories', ['only_one_category'], { by: uid })
  const corrupted = await interviewConfig.categories()
  const isRealArray = Array.isArray(corrupted)
  assert(isRealArray === false, 'F1 (pre-existing, out of scope, not reachable via the new UI): services/interview/config.js\'s _cfg() does NOT special-case arrays like applications/offers config.js do — overriding an array-shaped key silently produces a plain object ({0: "only_one_category", 1: <default[1]>, ...}), not a real array. Documented as a regression guard, not fixed in this phase.', `typeof corrupted = ${typeof corrupted}, isArray = ${isRealArray}, value = ${JSON.stringify(corrupted)}`)
  // Contrast: applications/config.js's _cfg() gets this right for the
  // equivalent case (an array-shaped key, application_document_kinds).
  await systemConfigService.set('application_document_kinds', ['only_one_kind'], { by: uid })
  const notCorrupted = await appConfig.documentKinds()
  assert(Array.isArray(notCorrupted) === true && notCorrupted.length === 1 && notCorrupted[0] === 'only_one_kind', 'F2: services/applications/config.js\'s _cfg() correctly wholesale-replaces an array-shaped override instead of merging it — the fix pattern interview/config.js is missing for its own two array-shaped keys (categories, difficulties)')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll admin config-pages functional assertions passed.')
}

run()
