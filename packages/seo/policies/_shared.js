// Small helpers shared by the policy text modules. They exist so that no price, limit, number of days or email address is
// ever typed into policy text: the text asks the plan catalog or business.js, and the content test checks the result.
//
// Plain JS with no React, so tests/policy/policy-content.test.mjs can load it under node.

import { SEED_PLANS, VOICE_PACK, planLimits, formatInr, UNLIMITED, billingMode, periodLabel, MAX_PASS_AHEAD_DAYS, accessDays } from '@/services/entitlements/plan.catalog'
import { BUSINESS } from '../business'

export { planLimits, UNLIMITED, periodLabel }
export const B = BUSINESS
export const P = BUSINESS.policy

// How the paid plans are sold (NCJ_BILLING_MODE, see plan.catalog.js). The pages say what really happens, so the wording follows the
// mode: in "passes" nothing renews, in "subscriptions" the four paid plans renew until cancelled. These pages are built when the app is
// built, so changing the setting on Render rebuilds them.
export const MODE = billingMode()
export const PASSES = MODE === 'passes'

// "about 13 months": how far ahead a plan that is already running can be extended (MAX_PASS_AHEAD_DAYS in the catalog).
export const AHEAD_LIMIT_TEXT = `about ${Math.round(MAX_PASS_AHEAD_DAYS / 30.4)} months`

// The sentence that says what "working day" means. Every "N working days" in the public text points back to it.
export const WORKING_DAY_NOTE = `A working day is ${P.workingDays}.`

export function planByCode(code) {
  const plan = SEED_PLANS.find((p) => p.code === code)
  if (!plan) throw new Error(`policy text refers to plan "${code}", which is not in the plan catalog`)
  return plan
}

export const price = (code) => formatInr(planByCode(code).price_paise) // the rupee sign and the whole-rupee amount, from the catalog
export const VOICE_PRICE = formatInr(VOICE_PACK.price_paise)
export const TRIAL_DAYS = planByCode('trial_pass').duration_days

// How many days the Free plan's tools work, counted from sign-up (null if the catalog gives Free no time window). After them the tools
// lock; signing in and everything the person saved stay. "2 days", "1 day".
export const FREE_DAYS = accessDays(planByCode('free'))
export const FREE_DAYS_TEXT = FREE_DAYS ? `${FREE_DAYS} ${FREE_DAYS === 1 ? 'day' : 'days'}` : null

// The most AI actions a plan really lets you use in a month. A plan's pool can be bigger than what its tools can use: on the Free
// plan each of the three tools has its own small cap, so together they never reach the pool. Pages quote this number, never the
// raw pool, so that Free cannot look bigger than a paid plan.
export function usableAiActions(plan) {
  const pool = planLimits(plan).aiActions
  const pooled = Object.values(plan?.entitlements || {}).filter((e) => e && e.enabled && e.fair_usage)
  if (!pooled.length) return 0
  if (pooled.some((e) => e.unlimited)) return pool
  const capped = pooled.reduce((total, e) => total + (Number.isFinite(e.quota) ? e.quota : 0), 0)
  return Math.min(pool, capped)
}

// The small cards under the heading of a policy page ("at a glance"). Each is { icon, title, text, to }: `to` is the id of the section
// the card leads to, and `icon` is one of these names (PolicyPage.jsx draws the matching icon). Same rules as every other line of
// policy text: no price, number of days or email typed in; ask the catalog and business.js.
export const GLANCE_ICONS = ['user', 'bot', 'card', 'scale', 'lock', 'clock', 'mail', 'shield', 'video', 'trash', 'cookie', 'undo', 'zap', 'globe', 'check', 'file', 'info', 'eye', 'wifi']

// How a plan is paid for, in one sentence (used by the Terms table and the pricing cards).
export function billingNote(plan) {
  if (!plan.price_paise) return FREE_DAYS_TEXT ? `No payment needed. The tools work for ${FREE_DAYS_TEXT} from sign-up.` : 'No payment needed'
  if (plan.trial) return `One-time payment for ${plan.duration_days} days of access. Does not renew.`
  if (PASSES) return `One payment for ${periodLabel(plan)} of access. Does not renew.`
  const every = plan.duration_days === 365 ? 'year' : 'month'
  return `Paid every ${every}. Renews automatically until you cancel.`
}

// ---- what a plan does and does not include, read from the catalog so the text cannot drift from the plans ----
// Singular and plural names of the AI tools, as a person would say them ("2 resume checks").
export const TOOL_NAMES = {
  resume_analysis: ['resume check', 'resume checks'],
  ats_analysis: ['ATS match', 'ATS matches'],
  resume_rewrite: ['resume rewrite', 'resume rewrites'],
  cover_letter_generation: ['cover letter', 'cover letters'],
  interview_preparation: ['interview preparation step', 'interview preparation steps'],
  linkedin_analysis: ['LinkedIn review', 'LinkedIn reviews'],
  career_coach: ['career coach message', 'career coach messages'],
  skill_gap_analysis: ['skill-gap analysis', 'skill-gap analyses'],
}

// What a plan does NOT include, by the name a person knows it by. (Order is the order a reader meets the tools in the app.)
const NOT_INCLUDED_NAMES = {
  resume_rewrite: 'the resume rewrite',
  cover_letter_generation: 'cover letters',
  interview_preparation: 'interview preparation',
  skill_gap_analysis: 'skill-gap analysis',
  linkedin_analysis: 'the LinkedIn review',
  career_coach: 'the career coach',
  pdf_export: 'PDF export',
  text_interviews: 'text interviews',
  voice_interviews: 'video interviews',
}
export function notIncluded(plan) {
  return Object.entries(NOT_INCLUDED_NAMES).filter(([code]) => !plan?.entitlements?.[code]?.enabled).map(([, name]) => name)
}

// "2 resume checks and 2 ATS matches": the AI tools a plan lets you use with a number of their own (a plan whose tools all share one
// pool has none, and this returns an empty list). The pool itself is quoted with usableAiActions().
export function cappedTools(plan) {
  const out = []
  for (const [code, [one, many]] of Object.entries(TOOL_NAMES)) {
    const e = plan?.entitlements?.[code]
    if (e?.enabled && e.fair_usage && !e.unlimited && Number.isFinite(e.quota)) out.push(countOf(e.quota, one, many))
  }
  return out
}

// "[support@notcookedjobs.com](mailto:support@notcookedjobs.com)" — the only way an email address gets into policy text.
export function mail(key, label) {
  const address = BUSINESS.emails[key]
  if (!address) throw new Error(`policy text refers to the email "${key}", which is not in business.js`)
  return `[${label || address}](mailto:${address})`
}

// "5 text interviews", "1 video interview", "no video interviews"
export function countOf(n, singular, plural) {
  if (n === 0) return `no ${plural || `${singular}s`}`
  return `${n} ${n === 1 ? singular : plural || `${singular}s`}`
}

// ["A"] -> "A"; ["A","B"] -> "A and B"; ["A","B","C"] -> "A, B and C"
export function joinNames(names) {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function operatorAddress() {
  const lines = BUSINESS.operator.addressLines
  return Array.isArray(lines) && lines.length ? lines.join(', ') : null
}

// One sentence saying who runs the service. Anything we do not have yet is left out, never printed as a blank.
export function operatorSentence() {
  const op = BUSINESS.operator
  if (op.legalName) {
    const where = operatorAddress()
    // "Gaurav Gangadhar Hegde, a sole proprietor" when the form is known (business.js operator.legalForm), the bare name otherwise.
    const who = op.legalForm ? `${op.legalName}, ${/^[aeiou]/i.test(op.legalForm) ? 'an' : 'a'} ${op.legalForm}` : op.legalName
    return `The Service is operated by ${who}, trading as ${op.tradingName}${where ? `, ${where}` : ''}.`
  }
  return `The Service is operated under the name ${op.tradingName}.`
}

// List items for the operator's details, only for the ones that are known.
export function operatorFacts() {
  const op = BUSINESS.operator
  const items = []
  if (op.legalName) items.push(`**Legal name:** ${op.legalName}`)
  if (op.legalName && op.legalForm) items.push(`**Business form:** ${op.legalForm.charAt(0).toUpperCase()}${op.legalForm.slice(1)}`)
  items.push(`**Trading name:** ${op.tradingName}`)
  const where = operatorAddress()
  if (where) items.push(`**Address:** ${where}`)
  if (op.phone) items.push(`**Phone:** ${op.phone}`)
  items.push(`**Website:** [${BUSINESS.domain}](${BUSINESS.siteUrl})`)
  return items
}

// The Grievance Officer section, identical on the Terms, the Privacy Policy and the Contact page.
export function grievanceBlocks() {
  const g = BUSINESS.grievanceOfficer
  const items = []
  if (g.name) items.push(`**Name:** ${g.name}`)
  items.push(`**Role:** ${g.designation}`)
  items.push(`**Email:** [${g.email}](mailto:${g.email})`)
  const where = operatorAddress()
  if (where) items.push(`**Address:** ${where}`)
  return [
    {
      type: 'p',
      text: `If you have a complaint about the Service, about content on it, about how your personal data is handled or about a payment, write to our ${g.designation}. This is the contact point required by the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021. We acknowledge every complaint within ${P.grievanceAckHours} hours and resolve it within ${P.grievanceResolveDays} days of receiving it.`,
    },
    { type: 'ul', items },
    { type: 'p', text: 'Please write from the email address on your account and give enough detail for us to find the problem.' },
  ]
}
