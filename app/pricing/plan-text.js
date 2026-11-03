// The words the Pricing page (and its "which plan fits me?" helper) use to describe a plan. Plain JS, no React, no prices typed in:
// everything is read from the plan catalog (services/entitlements/plan.catalog.js) and from the shared policy helpers, so a page can
// never say something the catalog does not.
import { FREE_DAYS_TEXT, PASSES, billingNote, countOf, joinNames, periodLabel, usableAiActions } from '@/packages/seo/policies/_shared'
import { SEED_PLANS, accessDays, formatInr, planLimits, UNLIMITED } from '@/services/entitlements/plan.catalog'

// The plans are shown grouped by tier (Free and Trial, then Basic monthly and yearly, then Premium monthly and yearly). Any plan
// the catalog adds later is still shown, after these, in catalog order.
const LAYOUT_ORDER = ['free', 'trial_pass', 'basic_monthly', 'basic_yearly', 'premium_monthly', 'premium_yearly']

export function shownPlans() {
  const rank = (plan) => {
    const at = LAYOUT_ORDER.indexOf(plan.code)
    return at === -1 ? LAYOUT_ORDER.length + plan.display_order : at
  }
  return SEED_PLANS.filter((plan) => plan.visible !== false && plan.active !== false).sort((a, b) => rank(a) - rank(b))
}

export const TOOL_NAMES = { resume_analysis: 'resume check', ats_analysis: 'ATS match', resume_rewrite: 'resume rewrite' }

// The features that are included or not, plan by plan, other than the numbers.
export const FEATURES = [
  { label: 'Resume rewrite', codes: ['resume_rewrite'] },
  { label: 'Interview preparation and skill-gap analysis', codes: ['interview_preparation', 'skill_gap_analysis'] },
  { label: 'Cover letters', codes: ['cover_letter_generation'] },
  { label: 'LinkedIn profile review', codes: ['linkedin_analysis'] },
  { label: 'Career coach', codes: ['career_coach'] },
]

export const includes = (plan, codes) => codes.every((code) => plan.entitlements?.[code]?.enabled)
export const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1)
const orInfinity = (n) => (n === UNLIMITED ? Infinity : n)

// The AI tools that have a small limit of their own inside the pool (today: the three tools of the Free plan).
export function cappedTools(plan) {
  return Object.entries(plan.entitlements || {})
    .filter(([, e]) => e && e.enabled && e.fair_usage && !e.unlimited)
    .map(([code, e]) => ({ name: TOOL_NAMES[code] || code.replace(/_/g, ' '), quota: e.quota }))
}

export function toolsText(tools) {
  const names = joinNames(tools.map((t) => t.name))
  const quotas = new Set(tools.map((t) => t.quota))
  return quotas.size === 1 ? `${names}, ${[...quotas][0]} each` : joinNames(tools.map((t) => `${t.name} ${t.quota}`))
}

// "a month" for a monthly allowance. The Trial Pass has one allowance for its whole length and the Free plan one for its few days,
// and nothing is added to "none" or "unlimited".
export const monthly = (plan, n) => (plan.trial || accessDays(plan) || n === 0 || n === UNLIMITED ? '' : ' a month')

export function quantity(plan, n, singular, plural) {
  if (n === UNLIMITED) return `Unlimited ${plural || `${singular}s`}`
  return `${capital(countOf(n, singular, plural))}${monthly(plan, n)}`
}

export function priceSuffix(plan) {
  if (!plan.price_paise) return accessDays(plan) ? `${FREE_DAYS_TEXT} of access` : 'no time limit'
  if (plan.trial) return `one time · ${plan.duration_days} days`
  if (PASSES) return `one payment · ${periodLabel(plan)}` // a plan sold as a pass is paid once and simply ends: never "/ month"
  if (plan.duration_days === 365) return '/ year'
  if (plan.duration_days === 30) return '/ month'
  return `/ ${plan.duration_days} days`
}

// Lines of a plan card: { on, text, hero }. "on" decides the tick or the dash; `hero` marks the line the cards lead with: the video
// interview, the thing Not Cooked Jobs is built around. (One allowance covers a video interview and a voice-only one.)
export function cardLines(plan) {
  const l = planLimits(plan)
  const usable = usableAiActions(plan)
  const tools = cappedTools(plan)
  const lines = [
    { on: l.voiceInterviews !== 0, hero: true, text: quantity(plan, l.voiceInterviews, 'video interview') },
    { on: usable > 0, text: tools.length ? `${usable} AI actions${monthly(plan, usable)}: ${toolsText(tools)}` : `${usable} AI actions${monthly(plan, usable)}` },
    { on: l.textInterviews !== 0, text: quantity(plan, l.textInterviews, 'text interview') },
    { on: l.jobSearches !== 0, text: quantity(plan, l.jobSearches, 'job search', 'job searches') },
    { on: l.pdfExports !== 0, text: quantity(plan, l.pdfExports, 'PDF export') },
  ]
  for (const feature of FEATURES) {
    const on = includes(plan, feature.codes)
    lines.push({ on, text: on ? feature.label : `${feature.label} not included` })
  }
  return lines
}

// The yearly plans are compared with their monthly twin in plain words. A yearly plan can have lower monthly limits on every line
// (Premium Yearly) or on only some of them (Basic Yearly has fewer video interviews a month than Basic Monthly), and the note says which,
// so it never claims "the same limits" when one of them is lower. tests/policy/policy-content.test.mjs and the Pricing page spec check
// each case against the catalog.
export function yearlyNotes(plan, plans) {
  if (plan.duration_days !== 365) return []
  const twin = plans.find((p) => p.code === plan.code.replace(/_yearly$/, '_monthly'))
  if (!twin) return []
  const notes = []
  const saved = twin.price_paise * 12 - plan.price_paise
  if (saved > 0) notes.push(`Costs ${formatInr(saved)} less than twelve ${twin.name} payments.`)

  const mine = planLimits(plan)
  const theirs = planLimits(twin)
  const counted = (n, singular, plural) => (n === UNLIMITED ? `unlimited ${plural}` : countOf(n, singular, plural))
  const lines = [
    { mine: usableAiActions(plan), theirs: usableAiActions(twin), plural: 'AI actions', say: (n) => counted(n, 'AI action', 'AI actions') },
    { mine: mine.textInterviews, theirs: theirs.textInterviews, plural: 'text interviews', say: (n) => counted(n, 'text interview', 'text interviews') },
    { mine: mine.voiceInterviews, theirs: theirs.voiceInterviews, plural: 'video interviews', say: (n) => counted(n, 'video interview', 'video interviews') },
  ]
  const metrics = lines.filter((m) => m.mine !== m.theirs)
  const lower = metrics.every((m) => orInfinity(m.mine) < orInfinity(m.theirs))
  if (!metrics.length) notes.push(`Same monthly limits as ${twin.name}.`)
  else if (lower && metrics.length === lines.length) notes.push(`Lower monthly limits than ${twin.name}, which has ${joinNames(metrics.map((m) => m.say(m.theirs)))} a month.`)
  else if (lower) notes.push(`Fewer ${joinNames(metrics.map((m) => m.plural))} a month than ${twin.name}, which has ${joinNames(metrics.map((m) => m.say(m.theirs)))}. The other monthly limits are the same.`)
  else notes.push(`The monthly limits differ from ${twin.name}. The comparison table below has the details.`)
  return notes
}

// How a plan is paid for, in a few words (used by the comparison table).
export const shortBilling = (plan) => {
  if (!plan.price_paise) return 'No payment'
  if (plan.trial || PASSES) return 'One payment, no renewal'
  return `Renews every ${plan.duration_days === 365 ? 'year' : 'month'}`
}

// Re-exported so the page and the helper read how a plan is paid for from one place.
export { billingNote }
