// Pages where Microsoft Clarity (screen recordings) must never start: the signed-in app, the sign-in and sign-up pages and the API.
//
// The first path segment decides, and it must match EXACTLY: "/interview" is the private app but "/interview-questions" and
// "/resume-examples" are public pages. tests/analytics/visitor-analytics.test.mjs reads app/(dashboard) and app/(auth) and fails when a
// folder there is missing from this list, so a new private page cannot be added without being listed.
export const PRIVATE_SEGMENTS = Object.freeze([
  // app/(dashboard) -- the signed-in app
  'achievements', 'admin', 'analytics', 'applications', 'ats', 'companies', 'dashboard', 'interview', 'jobs', 'mock-interview',
  'offers', 'reports', 'resume', 'roadmap', 'settings', 'timeline',
  // app/(auth)
  'sign-in', 'sign-up',
  // the API is never a page, but nothing should ever be recorded there either
  'api',
])

/** True for a private page, and when the path is not known (the safe answer is "do not record"). */
export function isPrivatePath(pathname) {
  if (typeof pathname !== 'string' || !pathname) return true
  const first = pathname.split(/[?#]/)[0].split('/').filter(Boolean)[0] || ''
  return PRIVATE_SEGMENTS.includes(first.toLowerCase())
}
