// Standardized error codes for entitlement / subscription / payment.
// Every gated endpoint must throw / return one of these — never a bare 500.
import { VOICE_PACK, formatInr, planPriceLabel, catalogPlan, cheapestPlanIncluding, accessDays } from './plan.catalog.js'

const trialLabel = () => planPriceLabel(catalogPlan('trial_pass')) // "₹199 for 7 days"
const freeDays = () => accessDays(catalogPlan('free')) || 2

export const ERR = {
  UNAUTHORIZED:            { code: 'UNAUTHORIZED',            status: 401, message: 'Sign in to use this feature.' },
  SUBSCRIPTION_EXPIRED:    { code: 'SUBSCRIPTION_EXPIRED',    status: 402, message: 'Your plan has ended. Choose a plan to continue.' },
  QUOTA_EXCEEDED:          { code: 'QUOTA_EXCEEDED',          status: 402, message: 'You have used your monthly quota for this feature.' },
  FAIR_USAGE_EXCEEDED:     { code: 'FAIR_USAGE_EXCEEDED',     status: 402, message: 'Fair-usage AI limit reached for this month.' },
  PLAN_REQUIRED:           { code: 'PLAN_REQUIRED',           status: 402, message: 'This feature requires a higher plan.' },
  FEATURE_DISABLED:        { code: 'FEATURE_DISABLED',        status: 403, message: 'This feature is disabled on your current plan.' },
  // Video and voice interviews are not part of the plan at all (Free): the person can still buy one interview.
  VOICE_NOT_INCLUDED:      { code: 'VOICE_NOT_INCLUDED',      status: 402, message: `Video interviews are not part of your plan. You can add one interview for ${formatInr(VOICE_PACK.price_paise)}, or see the plans.` },
  // Free after its two days: every tool is locked. Sign-in and everything the person saved stay.
  FREE_WINDOW_ENDED:       { code: 'FREE_WINDOW_ENDED',       status: 402, message: `Your ${freeDays()} free days are over. Choose the Trial Pass (${trialLabel()}) or a plan to keep using the tools. Everything you saved is still here.` },
  // Typed interviews are not on the Free plan: the Trial Pass is the cheapest way in. (There is no single-interview pack for them.)
  TEXT_NOT_INCLUDED:       { code: 'TEXT_NOT_INCLUDED',       status: 402, message: `Typed interviews are not part of your plan. They are included in the Trial Pass (${trialLabel()}) and the paid plans.` },
  PAYMENT_PENDING:         { code: 'PAYMENT_PENDING',         status: 402, message: 'A payment is pending confirmation.' },
  PAYMENT_FAILED:          { code: 'PAYMENT_FAILED',          status: 402, message: 'Payment failed. Please try again.' },
  PAYMENTS_NOT_CONFIGURED: { code: 'PAYMENTS_NOT_CONFIGURED', status: 503, message: 'Payments open soon. Write to billing@notcookedjobs.com and we will set you up.' },
  ALREADY_SUBSCRIBED:      { code: 'ALREADY_SUBSCRIBED',      status: 409, message: 'You already have an active plan. You can change plans when it ends.' },
  UNKNOWN_FEATURE:         { code: 'UNKNOWN_FEATURE',         status: 400, message: 'Unknown feature code.' },
  UNKNOWN_PLAN:            { code: 'UNKNOWN_PLAN',            status: 400, message: 'Unknown plan code.' },
}

// What the person is told when a monthly interview allowance is used up (the code stays QUOTA_EXCEEDED).
export const INTERVIEW_QUOTA_MESSAGES = {
  text_interviews: 'You have used your typed interviews for this month. They start again on the 1st.',
  voice_interviews: 'You have used your video interviews for this month. They start again on the 1st, or you can add one now.',
}

// What a person on a plan that does not include a tool is told: which plan it starts with, from the catalog.
//   "PDF Export is not part of your plan. It starts with the Trial Pass (₹199 for 7 days)."
export function notIncludedMessage(featureLabel, featureCode) {
  const first = cheapestPlanIncluding(featureCode)
  const name = featureLabel || 'This feature'
  if (!first) return `${name} is not part of your plan.`
  return `${name} is not part of your plan. It starts with ${first.trial ? 'the ' : ''}${first.name} (${planPriceLabel(first)}).`
}

// What a Free account is told when it has used an allowance up while its free days are still running. Nothing "starts again on the 1st"
// for these counters (they belong to the free days, not to a month), so the sentence says what is true: that is all the Free plan gives.
//   "You have used everything the Free plan allows for ATS Analysis in these 2 days. The Trial Pass (₹199 for 7 days) or a plan gives you more."
export function freeWindowQuotaMessage(featureLabel, days) {
  const name = featureLabel || 'this feature'
  const span = Number.isFinite(days) && days > 0 ? `${days} days` : 'free days'
  return `You have used everything the Free plan allows for ${name} in these ${span}. The Trial Pass (${trialLabel()}) or a plan gives you more.`
}

export function entitlementError(errKey, extra = {}) {
  const e = ERR[errKey] || ERR.PLAN_REQUIRED
  return { error: e.message, code: e.code, status: e.status, upgrade_url: '/pricing', ...extra }
}
