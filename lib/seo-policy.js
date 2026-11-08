// What search engines may list, in one place. No imports, so the middleware, the pages, the sitemap and the tests can all use it.
//
// Decision of 4 Nov 2026: five groups of pages (salary guides, company guides, resume examples, interview questions and career
// roadmaps) are written by an AI model the first time someone opens them. Their salary and company figures are estimates, not sourced
// facts, and a number of saved pages are still placeholders, so Google could treat them as thin or mass-produced pages. Until a group
// has been read through by hand it is kept out of search results (a "noindex" tag, no sitemap entry) but stays open to every visitor.
//
// Opening a group later is one setting on the web service, no code change:
//   NCJ_SEO_INDEX_GROUPS=salary,company        (comma-separated, empty or missing = none)

export const GENERATED_GROUPS = ['resume-examples', 'interview-questions', 'career-roadmap', 'salary', 'company']

// Pages that are fine for people but must not be listed: a search form, an internal design page, the sign-in pages, a microphone check, and
// /refer (referral rewards are not switched on yet; the page carries a noindex tag too, and both go when referrals really work).
export const NEVER_LISTED_PATHS = ['/search', '/design-system', '/sign-in', '/sign-up', '/mic-test', '/refer']

// The groups search engines may list right now (only those named in NCJ_SEO_INDEX_GROUPS, and only real group names).
export function indexableGroups(env = process.env) {
  const raw = String((env && env.NCJ_SEO_INDEX_GROUPS) || '')
  const wanted = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return GENERATED_GROUPS.filter((g) => wanted.includes(g))
}

export function isGroupIndexable(group, env = process.env) {
  return indexableGroups(env).includes(group)
}

// The generated group a path belongs to ("/salary" and "/salary/data-analyst-in" are both "salary"), or null.
export function groupOfPath(pathname) {
  const first = String(pathname || '').split('?')[0].split('#')[0].split('/').filter(Boolean)[0]
  return GENERATED_GROUPS.includes(first) ? first : null
}

// True for the stand-in text shown when the AI could not finish a page (older saved rows carry fallback:true or content.stub:true).
export function isPlaceholderPage(page) {
  if (!page) return false
  return page.fallback === true || page.stub === true || page.cache === 'fallback' || page.cache === 'placeholder' || !!(page.content && page.content.stub === true)
}

// The Next.js `robots` metadata for one generated page or group page: hidden unless its group is open AND the page is a real, finished one.
export function robotsForGeneratedPage(group, page, env = process.env) {
  const open = isGroupIndexable(group, env) && !isPlaceholderPage(page)
  return open ? undefined : { index: false, follow: true }
}

// The same for a group's list page (/salary, /company ...): hidden while its group is closed.
export function robotsForGroupIndex(group, env = process.env) {
  return isGroupIndexable(group, env) ? undefined : { index: false, follow: true }
}

// The X-Robots-Tag header value the middleware adds for a path in a closed group (null when nothing needs saying).
export function robotsHeaderForPath(pathname, env = process.env) {
  const group = groupOfPath(pathname)
  if (!group) return null
  return isGroupIndexable(group, env) ? null : 'noindex, follow'
}

// Whether an address belongs in sitemap.xml. `loc` may be absolute (with `base`) or a bare path.
export function listedInSitemap(loc, base = '', env = process.env) {
  let path = String(loc || '')
  if (base && path.startsWith(base)) path = path.slice(base.length)
  else path = path.replace(/^https?:\/\/[^/]+/i, '')
  path = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  if (NEVER_LISTED_PATHS.includes(path)) return false
  const group = groupOfPath(path)
  if (group && !isGroupIndexable(group, env)) return false
  return true
}
