// The text of robots.txt, built here so a test can read it the way Google and Bing do (the longest matching rule wins; "$" means the address ends there).
//
// Two things matter in the rules below:
//  - The signed-in tools (dashboard, resume, interview ...) are closed to crawlers. Their names are the START of the names of two public
//    list pages ("/resume" starts "/resume-examples", "/interview" starts "/interview-questions"), so those list pages are allowed
//    again by name ("Allow: /resume-examples$"). Before this release both were blocked by accident.
//  - The five groups of AI-written guides are kept out of search results for now (lib/seo-policy.js). They are NOT blocked here: a crawler has to
//    be able to open a page to read its "noindex" tag. A page blocked in robots.txt can still be listed, without text, if other sites link to it.

export const PUBLIC_GROUP_PATHS = ['/resume-examples', '/interview-questions', '/career-roadmap', '/company', '/salary']

export const ROBOTS_DISALLOW = [
  '/api/', '/admin', '/admin/', '/dashboard', '/dashboard/', '/resume', '/resume/', '/ats', '/ats/', '/jobs', '/jobs/',
  '/applications', '/applications/', '/coach', '/coach/', '/interview', '/interview/', '/roadmap', '/roadmap/', '/timeline', '/timeline/',
  '/achievements', '/achievements/', '/reports', '/reports/', '/analytics', '/analytics/', '/settings', '/settings/',
  '/offers', '/offers/', '/companies', '/companies/', '/mock-interview', '/mock-interview/',
]

export const ROBOTS_DISALLOW_NOT_FOR_SEARCH = ['/sign-in', '/sign-up', '/search', '/mic-test', '/design-system']

export function buildRobotsTxt(base = '') {
  const lines = [
    'User-agent: *',
    'Allow: /',
    '',
    '# Public pages whose names begin like a signed-in tool (see the note in lib/robots-txt.js)',
    // "$" = the page itself, "/" = pages below it, "?" = the page with a query string (a campaign link such as /resume-examples?utm_source=x)
    ...PUBLIC_GROUP_PATHS.flatMap((p) => [`Allow: ${p}$`, `Allow: ${p}/`, `Allow: ${p}?`]),
    '',
    '# The share-picture maker: the other rules close /api/, but Facebook, LinkedIn and X read robots.txt before they fetch a page picture',
    'Allow: /api/og',
    '',
    '# Signed-in pages: not crawlable',
    ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
    '',
    '# Sign-in pages, the search form and internal pages: no public search use',
    ...ROBOTS_DISALLOW_NOT_FOR_SEARCH.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ]
  return lines.join('\n')
}

// Reads a robots.txt body the way Google does for "User-agent: *": the longest matching path rule wins, and Allow wins a tie.
// `$` ends a rule and `*` matches anything. Returns true when the path may be crawled.
export function robotsAllows(body, path) {
  let best = { len: -1, allow: true }
  for (const raw of String(body).split(/\r?\n/)) {
    const m = /^(allow|disallow)\s*:\s*(\S*)\s*$/i.exec(raw.split('#')[0].trim())
    if (!m) continue
    const allow = m[1].toLowerCase() === 'allow'
    const rule = m[2]
    if (!rule) continue
    const re = new RegExp('^' + rule.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '$'))
    if (!re.test(path)) continue
    const len = rule.length
    if (len > best.len || (len === best.len && allow && !best.allow)) best = { len, allow }
  }
  return best.allow
}
