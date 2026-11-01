// Plan Catalog — the ONE place the plans, their prices and their monthly limits are written down.
//
// Pure data and tiny pure helpers: NO imports, so the pricing page, the seeder, the checkout code and the tests
// can all read it without pulling in the database layer.
//
// Approved on 1 Nov 2026 (prices unchanged since v3.1.1a; limits are new):
//
//   plan              price        AI actions   text interviews   voice interviews   (per month)
//   Free              ₹0           30           1                 0
//   Trial Pass        ₹20 / 7 days 20           2                 0                  (for the 7 days)
//   Basic monthly     ₹200         150          5                 1
//   Premium monthly   ₹400         400          15                2
//   Basic yearly      ₹1,800       150          5                 1
//   Premium yearly    ₹2,500       250          8                 1
//   Extra voice interview pack  ₹99 = 1 voice interview, bought one at a time on any plan.
//
// "AI actions" = every call that costs a language-model request: resume check, ATS match, rewrite, cover letter,
// LinkedIn review, skill-gap analysis, coach message, interview-preparation step. They all draw from ONE monthly
// pool (`fair_usage_monthly`); per-feature caps on paid plans are therefore "unlimited, within the pool".
// A text interview and a voice interview are separate allowances and do NOT use the pool.
//
// When anything in this file changes in a way that must reach plans already stored in the database, bump
// PLAN_CATALOG_VERSION: seedPlans() then re-applies the catalog once to every stored plan that carries an older
// version (it never touches razorpay_plan_id or the active/visible switches).

export const UNLIMITED = -1 // sentinel — rendered as "Unlimited" everywhere
export const PLAN_CATALOG_VERSION = 2

function ent(enabled, quota, { priority = 'standard', fair_usage = false } = {}) {
  const unlimited = quota === UNLIMITED
  return { enabled: !!enabled && (unlimited || quota > 0), quota: unlimited ? UNLIMITED : quota, unlimited, priority, fair_usage }
}
const off = () => ent(false, 0)
const on = (q, opts) => ent(true, q, opts)
const unl = (opts) => ent(true, UNLIMITED, opts)

// Paid plans: every language-model feature is "unlimited within the monthly pool of AI actions".
const pooled = (opts = {}) => unl({ fair_usage: true, ...opts })

export const SEED_PLANS = [
  {
    code: 'free', name: 'Free', description: 'Get started with the core tools at no cost.',
    price_paise: 0, currency: 'INR', duration_days: null, trial: false, renewable: false,
    display_order: 1, visible: true, active: true, priority: 0,
    fair_usage_monthly: 30,
    entitlements: {
      resume_analysis:         on(3,  { fair_usage: true }),
      ats_analysis:            on(3,  { fair_usage: true }),
      resume_rewrite:          on(3,  { fair_usage: true }),
      cover_letter_generation: off(),
      interview_preparation:   off(),
      linkedin_analysis:       off(),
      career_coach:            off(),
      skill_gap_analysis:      off(),
      job_search:              on(5),
      resume_builder:          unl(),
      job_tracker:             unl(),
      pdf_export:              on(2),
      analytics_dashboard:     unl(),
      future_ai_features:      off(),
      text_interviews:         on(1),
      voice_interviews:        off(),
    },
  },
  {
    code: 'trial_pass', name: 'Trial Pass', description: '7 days of paid-plan access to try the platform.',
    price_paise: 2000, currency: 'INR', duration_days: 7, trial: true, renewable: false,
    display_order: 2, visible: true, active: true, priority: 1,
    fair_usage_monthly: 20,
    entitlements: {
      resume_analysis:         pooled(),
      ats_analysis:            pooled(),
      resume_rewrite:          pooled(),
      cover_letter_generation: pooled(),
      interview_preparation:   pooled(),
      linkedin_analysis:       off(),
      career_coach:            off(),
      skill_gap_analysis:      pooled(),
      job_search:              on(20),
      resume_builder:          unl(),
      job_tracker:             unl(),
      pdf_export:              on(5),
      analytics_dashboard:     unl(),
      future_ai_features:      off(),
      text_interviews:         on(2),
      voice_interviews:        off(),
    },
  },
  {
    code: 'basic_monthly', name: 'Basic Monthly', description: 'Everyday tools for active job seekers.',
    price_paise: 20000, currency: 'INR', duration_days: 30, trial: false, renewable: true,
    display_order: 3, visible: true, active: true, priority: 2,
    fair_usage_monthly: 150,
    entitlements: {
      resume_analysis:         pooled(),
      ats_analysis:            pooled(),
      resume_rewrite:          pooled(),
      cover_letter_generation: pooled(),
      interview_preparation:   pooled(),
      linkedin_analysis:       pooled(),
      career_coach:            off(),
      skill_gap_analysis:      pooled(),
      job_search:              on(200),
      resume_builder:          unl(),
      job_tracker:             unl(),
      pdf_export:              on(50),
      analytics_dashboard:     unl(),
      future_ai_features:      off(),
      text_interviews:         on(5),
      voice_interviews:        on(1),
    },
  },
  {
    code: 'premium_monthly', name: 'Premium Monthly', description: 'Every feature, with generous monthly limits.',
    price_paise: 40000, currency: 'INR', duration_days: 30, trial: false, renewable: true,
    display_order: 4, visible: true, active: true, priority: 3,
    fair_usage_monthly: 400,
    entitlements: {
      resume_analysis:         pooled({ priority: 'high' }),
      ats_analysis:            pooled({ priority: 'high' }),
      resume_rewrite:          pooled({ priority: 'high' }),
      cover_letter_generation: pooled({ priority: 'high' }),
      interview_preparation:   pooled({ priority: 'high' }),
      linkedin_analysis:       pooled({ priority: 'high' }),
      career_coach:            pooled({ priority: 'high' }),
      skill_gap_analysis:      pooled({ priority: 'high' }),
      job_search:              unl({ priority: 'high' }),
      resume_builder:          unl({ priority: 'high' }),
      job_tracker:             unl({ priority: 'high' }),
      pdf_export:              unl({ priority: 'high' }),
      analytics_dashboard:     unl({ priority: 'high' }),
      future_ai_features:      pooled({ priority: 'high' }),
      text_interviews:         on(15, { priority: 'high' }),
      voice_interviews:        on(2,  { priority: 'high' }),
    },
  },
  {
    code: 'basic_yearly', name: 'Basic Yearly', description: 'Basic, billed once a year.',
    price_paise: 180000, currency: 'INR', duration_days: 365, trial: false, renewable: true,
    display_order: 5, visible: true, active: true, priority: 2,
    fair_usage_monthly: 150,
    entitlements: {
      resume_analysis:         pooled(),
      ats_analysis:            pooled(),
      resume_rewrite:          pooled(),
      cover_letter_generation: pooled(),
      interview_preparation:   pooled(),
      linkedin_analysis:       pooled(),
      career_coach:            off(),
      skill_gap_analysis:      pooled(),
      job_search:              on(200),
      resume_builder:          unl(),
      job_tracker:             unl(),
      pdf_export:              on(50),
      analytics_dashboard:     unl(),
      future_ai_features:      off(),
      text_interviews:         on(5),
      voice_interviews:        on(1),
    },
  },
  {
    code: 'premium_yearly', name: 'Premium Yearly', description: 'Every feature, billed once a year at the lowest monthly cost.',
    price_paise: 250000, currency: 'INR', duration_days: 365, trial: false, renewable: true,
    display_order: 6, visible: true, active: true, priority: 3,
    fair_usage_monthly: 250,
    entitlements: {
      resume_analysis:         pooled({ priority: 'high' }),
      ats_analysis:            pooled({ priority: 'high' }),
      resume_rewrite:          pooled({ priority: 'high' }),
      cover_letter_generation: pooled({ priority: 'high' }),
      interview_preparation:   pooled({ priority: 'high' }),
      linkedin_analysis:       pooled({ priority: 'high' }),
      career_coach:            pooled({ priority: 'high' }),
      skill_gap_analysis:      pooled({ priority: 'high' }),
      job_search:              unl({ priority: 'high' }),
      resume_builder:          unl({ priority: 'high' }),
      job_tracker:             unl({ priority: 'high' }),
      pdf_export:              unl({ priority: 'high' }),
      analytics_dashboard:     unl({ priority: 'high' }),
      future_ai_features:      pooled({ priority: 'high' }),
      text_interviews:         on(8, { priority: 'high' }),
      voice_interviews:        on(1, { priority: 'high' }),
    },
  },
]

// One extra voice (or video) mock interview, bought one at a time on any plan, including Free.
// The price clears 40% profit at the middle voice cost (see tests/billing/margin-model.test.mjs).
export const VOICE_PACK = Object.freeze({
  code: 'voice_pack_1',
  kind: 'voice_pack',
  name: 'Extra voice interview',
  description: 'One more voice or video mock interview. It stays in your account until you use it.',
  price_paise: 9900,
  currency: 'INR',
  credits: 1,
})

// Legacy plan codes that used to be seeded by pricing.service. Deprecated in v3.1.1a
// but preserved with active=false so ongoing subscriptions keep resolving.
export const DEPRECATED_PLAN_CODES = ['intro_7d', 'monthly', 'quarterly', 'annual', 'enterprise']

// Human-facing monthly limits of one plan, read straight from its entitlements.
// -1 means unlimited, 0 means not included.
export function planLimits(plan) {
  const q = (code) => {
    const e = plan?.entitlements?.[code]
    if (!e || !e.enabled) return 0
    return e.unlimited ? UNLIMITED : (Number.isFinite(e.quota) ? e.quota : 0)
  }
  return {
    aiActions: Number.isFinite(plan?.fair_usage_monthly) ? plan.fair_usage_monthly : 0,
    textInterviews: q('text_interviews'),
    voiceInterviews: q('voice_interviews'),
    jobSearches: q('job_search'),
    pdfExports: q('pdf_export'),
    careerCoach: q('career_coach') !== 0,
    linkedinReview: q('linkedin_analysis') !== 0,
    coverLetters: q('cover_letter_generation') !== 0,
  }
}

export function catalogPlan(code) {
  return SEED_PLANS.find((p) => p.code === code) || null
}

// "₹200", "₹1,800", "₹99" — whole rupees only (every catalog price is a whole number of rupees).
export function formatInr(paise) {
  const rupees = Math.round(Number(paise) / 100)
  return '₹' + rupees.toLocaleString('en-IN')
}
