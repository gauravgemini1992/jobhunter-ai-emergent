// Plan Catalog — the ONE place the plans, their prices and their monthly limits are written down.
//
// Pure data and tiny pure helpers: NO imports, so the pricing page, the seeder, the checkout code and the tests
// can all read it without pulling in the database layer.
//
// Allowances approved on 1 Nov 2026. Free was made lean on 2 Nov 2026 (catalog version 3) because the owner does not want much to
// be free. Prices, the 2-day Free window and the video interview in the Trial Pass were revised on 2 Nov 2026 (catalog version 4):
// Free is two days of the resume tools from sign-up and then the tools lock (sign-in and saved results stay), and the Trial Pass is
// the way in to everything else, now with video interviews.
//
// Video interviews (catalog version 5): on 3 Nov 2026 the owner said one video interview felt too small for the money and chose the
// "Balanced" set below: 2 in the Trial Pass, 3 in Basic monthly, 4 in Premium monthly and 2 in Premium yearly. Basic yearly stays at 1
// because its price cannot carry more. Version 4 had already been released with the smaller numbers, and a plan row stored in the database
// may already carry the stamp 4 with them (the boot seeding stamps what it inserts with the current version), so the numbers went into a new
// version: a stored plan with the old numbers counts as outdated, and checkout refuses it until the explicit plan update is applied. Each video interview costs about ₹44 (middle) to ₹61 (high) in speech and
// the speaking face, so these numbers are the most that keep every plan at 40% or more when the whole allowance is used at the middle
// cost (tests/billing/margin-model.test.mjs prints the margins and fails if a change breaks that). One known exception, written down in
// docs/billing.md ("Allowances and passes"): allowances are counted per calendar month, so a pass bought just before a month ends can
// use two months of them, and in that worst case Premium monthly (about -3.5%) and the Trial Pass (about -15%) lose a little.
//
//   plan              price             AI actions   text interviews   video / voice interviews   (per month)
//   Free              ₹0, 2 days        4            0                 0                          (2 resume checks + 2 ATS matches, 5 job searches)
//   Trial Pass        ₹199 / 7 days     20           2                 2                          (for the 7 days)
//   Basic monthly     ₹499              150          5                 3
//   Premium monthly   ₹600              400          15                4
//   Basic yearly      ₹2,500            150          5                 1
//   Premium yearly    ₹3,500            250          8                 2
//   Extra video interview pack  ₹99 = 1 video (or voice-only) interview, bought one at a time on any plan.
//
// "AI actions" = every call that costs a language-model request: resume check, ATS match, rewrite, cover letter,
// LinkedIn review, skill-gap analysis, coach message, interview-preparation step. They all draw from ONE monthly
// pool (`fair_usage_monthly`); per-feature caps on paid plans are therefore "unlimited, within the pool".
// A text interview and a video or voice interview are separate allowances and do NOT use the pool. ONE counter
// (`voice_interviews`, kept under that name so stored data and credits stay valid) covers video AND voice-only interviews.
//
// When anything in this file changes in a way that must reach plans already stored in the database, bump
// PLAN_CATALOG_VERSION and apply the catalog upgrade (services/entitlements/catalog-upgrade.js): the app never changes a stored
// plan on its own, and a checkout of a plan whose stored copy is older than this version is refused until the upgrade is applied.

export const UNLIMITED = -1 // sentinel — rendered as "Unlimited" everywhere
export const PLAN_CATALOG_VERSION = 5

// How the paid plans are SOLD (the plans themselves and their prices are the same either way).
//   "passes" (the default)  One ordinary Razorpay payment buys the plan for its period (30 days, a year) and the plan then simply
//                           ends. Nothing renews and no card or UPI mandate is kept. It needs only Razorpay's normal checkout, which
//                           an individual account with no registered company can have.
//   "subscriptions"         The four paid plans renew through Razorpay Subscriptions (a product Razorpay switches on per account).
// Only the exact word "subscriptions" turns renewal on, so a typo in the setting can never start charging people again.
// The Trial Pass and the extra voice interview are one payment in both modes.
export function billingMode(env = process.env) {
  const v = typeof env?.NCJ_BILLING_MODE === 'string' ? env.NCJ_BILLING_MODE.trim().toLowerCase() : ''
  return v === 'subscriptions' ? 'subscriptions' : 'passes'
}

// In "passes" mode the same plan can be bought again while it runs, and the new period starts when the running one ends. This is how
// far ahead that may go: a plan that already runs for this many days (or more) from today cannot be extended until it is closer to its
// end. It keeps a mistake or a runaway script from stacking years of paid time, and it keeps the number the pages quote in one place.
export const MAX_PASS_AHEAD_DAYS = 400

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
    code: 'free', name: 'Free', description: 'Two days to check your resume and see how it matches a job, at no cost.',
    // `access_days`: the Free tools work for this many days from sign-up, then they lock (sign-in and saved results stay). The rule only
    // switches on for a stored plan once the catalog upgrade has stamped `access_window_from` on it (see free-window.js), so putting
    // this code on the server never locks anyone by itself.
    price_paise: 0, currency: 'INR', duration_days: null, access_days: 2, trial: false, renewable: false,
    display_order: 1, visible: true, active: true, priority: 0,
    fair_usage_monthly: 4, // = the two tools below (2 + 2), so the pool is never a second, hidden limit
    entitlements: {
      resume_analysis:         on(2,  { fair_usage: true }),
      ats_analysis:            on(2,  { fair_usage: true }),
      resume_rewrite:          off(),
      cover_letter_generation: off(),
      interview_preparation:   off(),
      linkedin_analysis:       off(),
      career_coach:            off(),
      skill_gap_analysis:      off(),
      job_search:              on(5),
      resume_builder:          unl(),
      job_tracker:             unl(),
      pdf_export:              off(),
      analytics_dashboard:     unl(),
      future_ai_features:      off(),
      text_interviews:         off(),
      voice_interviews:        off(),
    },
  },
  {
    code: 'trial_pass', name: 'Trial Pass', description: '7 days of paid-plan access, with two video interviews.',
    price_paise: 19900, currency: 'INR', duration_days: 7, trial: true, renewable: false,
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
      voice_interviews:        on(2),
    },
  },
  {
    code: 'basic_monthly', name: 'Basic Monthly', description: 'Everyday tools for active job seekers.',
    price_paise: 49900, currency: 'INR', duration_days: 30, trial: false, renewable: true,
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
      voice_interviews:        on(3),
    },
  },
  {
    code: 'premium_monthly', name: 'Premium Monthly', description: 'Every feature, with generous monthly limits.',
    price_paise: 60000, currency: 'INR', duration_days: 30, trial: false, renewable: true,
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
      voice_interviews:        on(4,  { priority: 'high' }),
    },
  },
  {
    code: 'basic_yearly', name: 'Basic Yearly', description: 'Basic, billed once a year.',
    price_paise: 250000, currency: 'INR', duration_days: 365, trial: false, renewable: true,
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
    price_paise: 350000, currency: 'INR', duration_days: 365, trial: false, renewable: true,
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
      voice_interviews:        on(2, { priority: 'high' }),
    },
  },
]

// One extra video (or voice-only) mock interview, bought one at a time on any plan, including Free.
// The price clears 40% profit at the middle video cost (see tests/billing/margin-model.test.mjs).
// The code `voice_pack_1` and the kind `voice_pack` keep their names: they are stored on payments and credits that already exist.
export const VOICE_PACK = Object.freeze({
  code: 'voice_pack_1',
  kind: 'voice_pack',
  name: 'Extra video interview',
  description: 'One more video mock interview, or a voice-only one if you prefer. It stays in your account until you use it.',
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

// How many days the tools of a plan work from sign-up, for a plan that has such a window (Free); null for every other plan.
export function accessDays(plan) {
  const d = Number(plan?.access_days)
  return Number.isFinite(d) && d > 0 ? Math.floor(d) : null
}

// "₹499", "₹2,500", "₹99" — whole rupees only (every catalog price is a whole number of rupees).
export function formatInr(paise) {
  const rupees = Math.round(Number(paise) / 100)
  return '₹' + rupees.toLocaleString('en-IN')
}

// "7 days", "30 days", "a year": how long one payment on a plan lasts.
export function periodLabel(plan) {
  const d = Number(plan?.duration_days)
  if (!Number.isFinite(d) || d <= 0) return ''
  return d >= 360 ? 'a year' : `${d} days`
}

// "₹199 for 7 days", "₹499 for 30 days", "₹2,500 for a year", "Free". Worded by the length of one payment, so it is true
// whether the person pays once for the period (a pass) or the plan renews.
export function planPriceLabel(plan) {
  if (!plan || !(plan.price_paise > 0)) return 'Free'
  const period = periodLabel(plan)
  return period ? `${formatInr(plan.price_paise)} for ${period}` : formatInr(plan.price_paise)
}

// The cheapest paid plan that includes a feature (a plan that lists it as enabled), or null when none does. Used for the
// "it starts with ..." line of a refusal, so the message can never name a plan that does not have the feature.
export function cheapestPlanIncluding(featureCode) {
  const paid = SEED_PLANS.filter((p) => p.price_paise > 0 && p.entitlements?.[featureCode]?.enabled)
  if (!paid.length) return null
  return paid.reduce((a, b) => (b.price_paise < a.price_paise ? b : a))
}
