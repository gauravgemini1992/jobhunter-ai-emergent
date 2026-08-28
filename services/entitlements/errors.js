// Standardized error codes for entitlement / subscription / payment.
// Every gated endpoint must throw / return one of these — never a bare 500.
export const ERR = {
  UNAUTHORIZED:            { code: 'UNAUTHORIZED',            status: 401, message: 'Sign in to use this feature.' },
  SUBSCRIPTION_EXPIRED:    { code: 'SUBSCRIPTION_EXPIRED',    status: 402, message: 'Your subscription has expired. Renew to continue.' },
  QUOTA_EXCEEDED:          { code: 'QUOTA_EXCEEDED',          status: 402, message: 'You have used your monthly quota for this feature.' },
  FAIR_USAGE_EXCEEDED:     { code: 'FAIR_USAGE_EXCEEDED',     status: 402, message: 'Fair-usage AI limit reached for this month.' },
  PLAN_REQUIRED:           { code: 'PLAN_REQUIRED',           status: 402, message: 'This feature requires a higher plan.' },
  FEATURE_DISABLED:        { code: 'FEATURE_DISABLED',        status: 403, message: 'This feature is disabled on your current plan.' },
  PAYMENT_PENDING:         { code: 'PAYMENT_PENDING',         status: 402, message: 'A payment is pending confirmation.' },
  PAYMENT_FAILED:          { code: 'PAYMENT_FAILED',          status: 402, message: 'Payment failed. Please try again.' },
  UNKNOWN_FEATURE:         { code: 'UNKNOWN_FEATURE',         status: 400, message: 'Unknown feature code.' },
  UNKNOWN_PLAN:            { code: 'UNKNOWN_PLAN',            status: 400, message: 'Unknown plan code.' },
}

export function entitlementError(errKey, extra = {}) {
  const e = ERR[errKey] || ERR.PLAN_REQUIRED
  return { error: e.message, code: e.code, status: e.status, upgrade_url: '/pricing', ...extra }
}
