// Lets search-engine crawlers read the public pages while Clerk (the sign-in service) is still a development instance.
//
// Found on 4 Nov 2026: a Clerk DEVELOPMENT instance answers every request that carries no browser cookie and asks for HTML with a
// redirect to Clerk's own handshake address, which sets a cookie and sends the browser back. A person's browser does that in a blink.
// A crawler never keeps the cookie, so it is sent round the same loop, never gets a page, and Google cannot list the site. Even
// /robots.txt and /sitemap.xml were redirected.
//
// Until the production Clerk instance replaces the development one, requests from known crawlers for public pages skip Clerk's
// middleware (see middleware.js). The pages are the same ones a signed-out visitor sees, so nothing is hidden from or shown only to
// crawlers. Pages that need a signed-in user, and every /api route, still go through Clerk exactly as before, whatever the User-Agent.
//
// No imports except the SEO policy, so the Next.js middleware (edge runtime) and the Node tests can both load it.

import { robotsHeaderForPath } from './seo-policy.js'

// Pages that middleware.js sends to Clerk's auth.protect(). middleware.js builds its route matcher from this list, so there is one list.
export const PROTECTED_PREFIXES = [
  '/dashboard', '/resume', '/ats', '/jobs', '/applications',
  '/offers', '/coach', '/companies', '/reports', '/analytics',
  '/settings', '/admin', '/interview', '/roadmap', '/timeline', '/achievements',
]

// Other places that must always go through Clerk: the app page /mock-interview (its layout asks Clerk who is signed in), the sign-in and
// sign-up pages, and every API route.
export const CLERK_ALWAYS_PREFIXES = ['/mock-interview', '/sign-in', '/sign-up', '/sso-callback', '/api', '/trpc']

// Files that never need to know who is asking: they skip Clerk for every visitor, crawler or not.
export const NO_CLERK_PATHS = ['/robots.txt', '/sitemap.xml', '/feed.xml', '/gsc-verify']

const KNOWN_CRAWLERS = new RegExp([
  'googlebot', 'google-inspectiontool', 'google-site-verification', 'googleother', 'adsbot-google', 'mediapartners-google', 'apis-google',
  'feedfetcher-google', 'storebot-google', 'google-read-aloud',
  'bingbot', 'bingpreview', 'adidxbot', 'msnbot', 'duckduckbot', 'duckduckgo', 'yandex', 'baiduspider', 'applebot', 'petalbot',
  'seznambot', 'sogou', 'exabot', 'ia_archiver',
  'facebookexternalhit', 'facebot', 'twitterbot', 'linkedinbot', 'slackbot', 'slack-imgproxy', 'whatsapp', 'telegrambot', 'discordbot',
  'pinterest', 'redditbot', 'embedly', 'skypeuripreview', 'vkshare', 'w3c_validator', 'chrome-lighthouse', 'pagespeed',
  'gptbot', 'chatgpt-user', 'oai-searchbot', 'claudebot', 'claude-user', 'claude-searchbot', 'anthropic-ai', 'perplexitybot', 'perplexity-user',
  'ccbot', 'bytespider', 'amazonbot', 'ahrefsbot', 'semrushbot', 'mj12bot', 'dotbot', 'screaming frog',
].join('|'), 'i')

// Any other agent that calls itself a bot, crawler or spider.
const GENERIC_CRAWLER = /bot\b|crawler|spider|slurp/i

export function isCrawlerUserAgent(userAgent) {
  const ua = String(userAgent || '')
  if (!ua) return false
  return KNOWN_CRAWLERS.test(ua) || GENERIC_CRAWLER.test(ua)
}

// "/Dashboard/", "//dashboard" and "/%64ashboard" all mean the same place to Clerk's matcher, so compare in one clean form.
export function cleanPath(pathname) {
  let p = String(pathname || '/').split('?')[0].split('#')[0]
  try { p = decodeURIComponent(p) } catch (_) { /* keep the raw text */ }
  p = p.replace(/\/{2,}/g, '/').toLowerCase()
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p || '/'
}

function hasPrefix(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`)
}

// True for any place that needs Clerk's middleware to have run first.
export function needsClerk(pathname) {
  const p = cleanPath(pathname)
  return PROTECTED_PREFIXES.some((x) => hasPrefix(p, x)) || CLERK_ALWAYS_PREFIXES.some((x) => hasPrefix(p, x))
}

export function isNoClerkPath(pathname) {
  return NO_CLERK_PATHS.includes(cleanPath(pathname))
}

// Should this request skip Clerk's middleware? Only plain reads (GET or HEAD) of public pages.
export function shouldBypassClerk({ method, pathname, userAgent } = {}) {
  const m = String(method || 'GET').toUpperCase()
  if (m !== 'GET' && m !== 'HEAD') return false
  if (isNoClerkPath(pathname)) return true
  if (needsClerk(pathname)) return false
  return isCrawlerUserAgent(userAgent)
}

// The X-Robots-Tag header to put on a bypassed response (a closed group of generated pages must say "noindex" in the header too).
export function robotsHeaderFor(pathname, env) {
  return robotsHeaderForPath(cleanPath(pathname), env)
}
