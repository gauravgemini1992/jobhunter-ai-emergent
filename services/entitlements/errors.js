// Standardized error codes for entitlement / subscription / payment.
// Every gated endpoint must throw / return one of these — never a bare 500.
import { VOICE_PACK, formatInr } from './plan.catalog.js'

export const ERR = {
  UNAUTHORIZED:            { code: 'UNAUTHORIZED',            status: 401, message: 'Sign in to use this feature.' },
  SUBSCRIPTION_EXPIRED:    { code: 'SUBSCRIPTION_EXPIRED',    status: 402, message: 'Your subscription has expired. Renew to continue.' },
  QUOTA_EXCEEDED:          { code: 'QUOTA_EXCEEDED',          status: 402, message: 'You have used your monthly quota for this feature.' },
  FAIR_USAGE_EXCEEDED:     { code: 'FAIR_USAGE_EXCEEDED',     status: 402, message: 'Fair-usage AI limit reached for this month.' },
  PLAN_REQUIRED:           { code: 'PLAN_REQUIRED',           status: 402, message: 'This feature requires a higher plan.' },
  FEATURE_DISABLED:        { code: 'FEATURE_DISABLED',        status: 403, message: 'This feature is disabled on your current plan.' },
  // Voice and video interviews are not part of the plan at all (Free, Trial Pass): the person can still buy one interview.
  VOICE_NOT_INCLUDED:      { code: 'VOICE_NOT_INCLUDED',      status: 402, message: `Voice and video interviews are not part of your plan. You can add one interview for ${formatInr(VOICE_PACK.price_paise)}, or see the plans.` },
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
  voice_interviews: 'You have used your voice and video interviews for this month. They start again on the 1st, or you can add one now.',
}

export function entitlementError(errKey, extra = {}) {
  const e = ERR[errKey] || ERR.PLAN_REQUIRED
  return { error: e.message, code: e.code, status: e.status, upgrade_url: '/pricing', ...extra }
}
