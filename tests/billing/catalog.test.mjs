// The plan catalog, the feature registry and the plan registry must agree, and must say what Gaurav approved: the allowances on 1 Nov 2026,
// and the prices, the 2-day Free window and the video interview in the Trial Pass on 2 Nov 2026 (catalog version 4), and the "Balanced" video
// interview allowances on 3 Nov 2026 (catalog version 5).
// No database needed.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/catalog.test.mjs
import { suite } from './_helpers.mjs'
import * as catalog from '@/services/entitlements/plan.catalog'
import * as registry from '@/services/entitlements/plan.registry'
import { FEATURES, FEATURE_BY_CODE, featureCategory, AI_FAIR_USAGE_CODE } from '@/services/entitlements/feature.registry'

const t = suite('catalog')
const plan = (code) => catalog.SEED_PLANS.find((p) => p.code === code)
const quota = (p, f) => { const e = p.entitlements[f]; return !e.enabled ? 0 : e.unlimited ? -1 : e.quota }

await t.test('approved prices, periods and renewal flags', () => {
  const want = {
    free: [0, null, false, false], trial_pass: [19900, 7, true, false],
    basic_monthly: [49900, 30, false, true], premium_monthly: [60000, 30, false, true],
    basic_yearly: [250000, 365, false, true], premium_yearly: [350000, 365, false, true],
  }
  t.eq(catalog.SEED_PLANS.map((p) => p.code), Object.keys(want), 'plan codes and order')
  for (const [code, [paise, days, trial, renewable]] of Object.entries(want)) {
    const p = plan(code)
    t.eq([p.price_paise, p.duration_days, p.trial, p.renewable], [paise, days, trial, renewable], code)
    t.eq(p.currency, 'INR', code)
  }
})

await t.test('approved monthly allowances: AI actions / text interviews / voice interviews', () => {
  // Free was made lean on 2 Nov 2026 ("i dont want much features to be free"): a taste of the resume tools and no interviews.
  // The video interview is what the product is built around, so the paid plans carry more of them (owner's choice "Balanced", 3 Nov 2026):
  // Trial Pass 2, Basic Monthly 3 a month, Premium Monthly 4 a month, Premium Yearly 2 a month and Basic Yearly 1 a month. A yearly plan is
  // priced so low per month that it cannot carry as many as its monthly twin. The AI-action and text-interview numbers are as approved on 1 Nov.
  const want = { free: [4, 0, 0], trial_pass: [20, 2, 2], basic_monthly: [150, 5, 3], premium_monthly: [400, 15, 4], basic_yearly: [150, 5, 1], premium_yearly: [250, 8, 2] }
  for (const [code, [ai, text, voice]] of Object.entries(want)) {
    const p = plan(code)
    t.eq([p.fair_usage_monthly, quota(p, 'text_interviews'), quota(p, 'voice_interviews')], [ai, text, voice], code)
  }
})

await t.test('catalog version 5: Free is two days of the resume tools and nothing that costs real money per use', () => {
  // Version 4 (prices, the Free window, the video interview in the Trial Pass) was released with smaller video allowances; raising them is a new
  // version, so a stored plan that already carries the stamp 4 with the old numbers is outdated and reaches the new ones only through the explicit upgrade.
  t.eq(catalog.PLAN_CATALOG_VERSION, 5, 'the allowance change is a new catalog version, so it reaches stored plans only through the explicit upgrade')
  t.eq([plan('free').access_days, catalog.accessDays(plan('free'))], [2, 2], 'Free works for 2 days from sign-up')
  for (const p of catalog.SEED_PLANS.filter((x) => x.code !== 'free')) t.eq(catalog.accessDays(p), null, `${p.code} has no access window`)
  const free = plan('free')
  const included = Object.fromEntries(Object.entries(free.entitlements).filter(([, e]) => e.enabled).map(([f, e]) => [f, e.unlimited ? -1 : e.quota]))
  t.eq(included, { resume_analysis: 2, ats_analysis: 2, job_search: 5, resume_builder: -1, job_tracker: -1, analytics_dashboard: -1 })
  for (const f of ['resume_rewrite', 'pdf_export', 'text_interviews', 'voice_interviews', 'cover_letter_generation', 'interview_preparation', 'linkedin_analysis', 'career_coach', 'skill_gap_analysis', 'future_ai_features']) {
    t.eq(free.entitlements[f].enabled, false, `Free does not include ${f}`)
  }
  // The two tools' caps add up to the pool, so the pool is not a second, hidden limit that a reader of the table would miss.
  t.eq(free.entitlements.resume_analysis.quota + free.entitlements.ats_analysis.quota, free.fair_usage_monthly)
  t.eq(catalog.planLimits(free), { aiActions: 4, textInterviews: 0, voiceInterviews: 0, jobSearches: 5, pdfExports: 0, careerCoach: false, linkedinReview: false, coverLetters: false })
})

await t.test('Free never gives more than the Trial Pass in any row: the pass is what the Rs 199 buys', () => {
  const rank = (e) => (!e.enabled ? 0 : e.unlimited ? Infinity : e.quota)
  const free = plan('free'), pass = plan('trial_pass')
  for (const f of Object.keys(free.entitlements)) {
    t.ok(rank(free.entitlements[f]) <= rank(pass.entitlements[f]), `Free ${f} (${rank(free.entitlements[f])}) is not more than the Trial Pass (${rank(pass.entitlements[f])})`)
  }
  t.ok(free.fair_usage_monthly < pass.fair_usage_monthly)
})

await t.test('the extra video interview is one credit for Rs 99, under the code the stored payments already use', () => {
  t.eq([catalog.VOICE_PACK.code, catalog.VOICE_PACK.price_paise, catalog.VOICE_PACK.credits, catalog.VOICE_PACK.currency], ['voice_pack_1', 9900, 1, 'INR'])
  t.eq(catalog.VOICE_PACK.name, 'Extra video interview')
})

await t.test('every plan carries exactly the registered features, each in the full entitlement shape', () => {
  const codes = FEATURES.map((f) => f.code).sort()
  for (const p of catalog.SEED_PLANS) {
    t.eq(Object.keys(p.entitlements).sort(), codes, `${p.code}: feature list`)
    for (const [f, e] of Object.entries(p.entitlements)) {
      t.eq(Object.keys(e).sort(), ['enabled', 'fair_usage', 'priority', 'quota', 'unlimited'], `${p.code}.${f}: shape`)
    }
  }
})

await t.test('interviews have their own allowances and never draw from the AI pool', () => {
  t.eq(featureCategory('text_interviews'), 'interview')
  t.eq(featureCategory('voice_interviews'), 'voice')
  t.ok(AI_FAIR_USAGE_CODE === 'ai_fair_usage')
  for (const p of catalog.SEED_PLANS) {
    t.eq(p.entitlements.text_interviews.fair_usage, false, `${p.code} text`)
    t.eq(p.entitlements.voice_interviews.fair_usage, false, `${p.code} voice`)
    t.eq(p.entitlements.text_interviews.unlimited, false, `${p.code} text is never unlimited`)
    t.eq(p.entitlements.voice_interviews.unlimited, false, `${p.code} voice is never unlimited`)
  }
})

await t.test('resume and ATS checks are AI actions: they draw from the monthly pool', () => {
  t.eq(featureCategory('resume_analysis'), 'ai')
  t.eq(featureCategory('ats_analysis'), 'ai')
  for (const p of catalog.SEED_PLANS) {
    for (const f of FEATURES.filter((x) => x.category === 'ai')) {
      const e = p.entitlements[f.code]
      if (e.enabled) t.eq(e.fair_usage, true, `${p.code}.${f.code} must be flagged as drawing from the pool`)
    }
  }
})

await t.test('paid plans are "unlimited within the pool" for every AI feature they include', () => {
  for (const code of ['trial_pass', 'basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly']) {
    for (const f of FEATURES.filter((x) => x.category === 'ai')) {
      const e = plan(code).entitlements[f.code]
      if (e.enabled) t.eq(e.unlimited, true, `${code}.${f.code}`)
    }
  }
})

await t.test('the plan registry reads the catalog (one source of truth)', () => {
  t.ok(registry.SEED_PLANS === catalog.SEED_PLANS, 'SEED_PLANS is the catalog array')
  t.eq(registry.UNLIMITED, catalog.UNLIMITED)
  t.eq(registry.DEPRECATED_PLAN_CODES, catalog.DEPRECATED_PLAN_CODES)
  t.ok(registry.PLAN_CATALOG_VERSION === catalog.PLAN_CATALOG_VERSION && catalog.PLAN_CATALOG_VERSION >= 5)
})

await t.test('feature codes are unique and the two new ones exist', () => {
  t.eq(new Set(FEATURES.map((f) => f.code)).size, FEATURES.length)
  t.ok(FEATURE_BY_CODE.text_interviews && FEATURE_BY_CODE.voice_interviews)
  t.eq(FEATURE_BY_CODE.voice_interviews.unlimitedAllowed, false)
})

await t.done({ dropDb: false })
