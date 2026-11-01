// Small helpers shared by the policy text modules. They exist so that no price, limit, number of days or email address is
// ever typed into policy text: the text asks the plan catalog or business.js, and the content test checks the result.
//
// Plain JS with no React, so tests/policy/policy-content.test.mjs can load it under node.

import { SEED_PLANS, VOICE_PACK, planLimits, formatInr, UNLIMITED } from '@/services/entitlements/plan.catalog'
import { BUSINESS } from '../business'

export { planLimits, UNLIMITED }
export const B = BUSINESS
export const P = BUSINESS.policy

export function planByCode(code) {
  const plan = SEED_PLANS.find((p) => p.code === code)
  if (!plan) throw new Error(`policy text refers to plan "${code}", which is not in the plan catalog`)
  return plan
}

export const price = (code) => formatInr(planByCode(code).price_paise) // the rupee sign and the whole-rupee amount, from the catalog
export const VOICE_PRICE = formatInr(VOICE_PACK.price_paise)
export const TRIAL_DAYS = planByCode('trial_pass').duration_days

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

// How a plan is paid for, in one sentence (used by the Terms table and the pricing cards).
export function billingNote(plan) {
  if (!plan.price_paise) return 'No payment needed'
  if (plan.trial) return `One-time payment for ${plan.duration_days} days of access. Does not renew.`
  const every = plan.duration_days === 365 ? 'year' : 'month'
  return `Paid every ${every}. Renews automatically until you cancel.`
}

// "[support@notcookedjobs.com](mailto:support@notcookedjobs.com)" — the only way an email address gets into policy text.
export function mail(key, label) {
  const address = BUSINESS.emails[key]
  if (!address) throw new Error(`policy text refers to the email "${key}", which is not in business.js`)
  return `[${label || address}](mailto:${address})`
}

// "5 text interviews", "1 voice interview", "no voice interviews"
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
    return `The Service is operated by ${op.legalName}, trading as ${op.tradingName}${where ? `, ${where}` : ''}.`
  }
  return `The Service is operated under the name ${op.tradingName}.`
}

// List items for the operator's details, only for the ones that are known.
export function operatorFacts() {
  const op = BUSINESS.operator
  const items = []
  if (op.legalName) items.push(`**Legal name:** ${op.legalName}`)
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
