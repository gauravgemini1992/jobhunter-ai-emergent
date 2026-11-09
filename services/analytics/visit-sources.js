// Visitor analytics: the rules that turn a raw visit record into words the owner can read.
// Pure functions only (no database, no network), so every rule is tested on its own (tests/analytics/visitor-analytics.test.mjs).
import { cleanTag } from '@/packages/utils/visit-tags.js'

// ---------------------------------------------------------------------------------------------------------------------------------
// Automated visits
// ---------------------------------------------------------------------------------------------------------------------------------

// Browsers that are driven by a program, crawlers, uptime and speed monitors, and command-line clients. They are stored (so the owner can
// see how many there are) but marked `excluded` and left out of every number. Matched on the lower-cased user agent.
// "bot" must end a word ("Googlebot/2.1", "bingbot", "AhrefsBot") so a phone brand that merely contains the letters is not dropped.
const AUTOMATION_UA = new RegExp([
  'bot\\b', 'crawl', 'spider', 'slurp', 'headless', 'lighthouse', 'pagespeed', 'gtmetrix', 'playwright', 'puppeteer', 'phantom',
  'selenium', 'webdriver', 'python', 'curl', 'wget', 'node-fetch', 'undici', 'axios', 'go-http', 'java/', 'libwww', 'scrapy',
  'httpclient', 'postmanruntime', 'monitor', 'uptime', 'pingdom', 'statuscake', 'datadog', 'newrelic', 'mediapartners',
  'apis-google', 'google-inspectiontool', 'googleother', 'google-site-verification', 'facebookexternalhit',
  // Google's page renderer shows itself as an old Nexus 5X phone, and its own requests (the visit beacon among them) can arrive
  // without the "Googlebot" part of the name, so they were counted as people. Nobody browses on that phone and system any more.
  'nexus 5x build/mmb29p',
].join('|'))

export function isAutomationUA(userAgent) {
  if (typeof userAgent !== 'string' || !userAgent) return false
  return AUTOMATION_UA.test(userAgent.toLowerCase())
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Country (never the address)
// ---------------------------------------------------------------------------------------------------------------------------------

// Headers a hosting edge may add. Only the two-letter country is read; the address the edge saw is not looked at here.
const COUNTRY_HEADERS = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code']
// "Unknown", Tor, anonymous proxy, satellite and "other" are not countries.
const NOT_A_COUNTRY = new Set(['XX', 'T1', 'A1', 'A2', 'O1', 'ZZ'])

export function cleanCountry(value) {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code) || NOT_A_COUNTRY.has(code)) return null
  return code
}

/** `headers` is a Headers object (request.headers) or a plain object. Returns a two-letter code or null. */
export function countryFromHeaders(headers) {
  if (!headers) return null
  for (const name of COUNTRY_HEADERS) {
    let raw = null
    try {
      raw = typeof headers.get === 'function' ? headers.get(name) : (headers[name] ?? headers[name.toLowerCase()])
    } catch { raw = null }
    const code = cleanCountry(raw)
    if (code) return code
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Referrer
// ---------------------------------------------------------------------------------------------------------------------------------

/** The referrer as it is stored: address and path only. The query string and fragment are dropped (they can carry tokens). */
export function cleanReferrer(referrer) {
  if (typeof referrer !== 'string' || !referrer) return ''
  try {
    const u = new URL(referrer)
    if (!u.host) return ''
    return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 300)
  } catch { return '' }
}

/** The host a visitor came from ("direct" when there is none). `www.` is dropped. */
export function referrerHost(referrer) {
  try {
    const host = new URL(String(referrer || '')).hostname.replace(/^www\./, '').toLowerCase()
    return host || 'direct'
  } catch { return 'direct' }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Where a visit came from
// ---------------------------------------------------------------------------------------------------------------------------------

/** The hosts that are this site itself, so a click from one page of ours to another is not counted as someone arriving. */
export function ownHostList(env = process.env) {
  const hosts = ['notcookedjobs.com', 'localhost', '127.0.0.1']
  for (const key of ['NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_SITE_URL', 'APP_URL', 'RENDER_EXTERNAL_HOSTNAME']) {
    const v = env?.[key]
    if (!v || typeof v !== 'string') continue
    try { hosts.push(new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, '').toLowerCase()) } catch { /* not an address */ }
  }
  return [...new Set(hosts)]
}

// Sign-in providers: someone coming back from one of these is a person who is already here, not a new arrival.
const SIGNIN_HOSTS = ['accounts.google.com', 'clerk.accounts.dev', 'accounts.dev', 'appleid.apple.com', 'login.microsoftonline.com', 'login.live.com']

// A tag on a link that is spelled in a few ways gets one name.
const TAG_LABELS = {
  linkedin: 'LinkedIn', producthunt: 'Product Hunt', 'product hunt': 'Product Hunt', 'product-hunt': 'Product Hunt', ph: 'Product Hunt',
  peerlist: 'Peerlist', reddit: 'Reddit', x: 'X', twitter: 'X', hn: 'Hacker News', hackernews: 'Hacker News', 'hacker news': 'Hacker News',
  press: 'Press', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', telegram: 'Telegram',
  email: 'Email', newsletter: 'Newsletter', medium: 'Medium', devto: 'DEV', github: 'GitHub', google: 'Google',
}

// [label, kind, domains]. A host matches a domain when it is that domain or a sub-domain of it.
const BY_DOMAIN = [
  ['Bing', 'search', ['bing.com']],
  ['DuckDuckGo', 'search', ['duckduckgo.com']],
  ['Brave Search', 'search', ['search.brave.com']],
  ['Yahoo', 'search', ['search.yahoo.com']],
  ['Ecosia', 'search', ['ecosia.org']],
  ['Yandex', 'search', ['yandex.com', 'yandex.ru', 'ya.ru']],
  ['Baidu', 'search', ['baidu.com']],
  ['ChatGPT', 'ai', ['chatgpt.com', 'chat.openai.com']],
  ['Perplexity', 'ai', ['perplexity.ai']],
  ['Claude', 'ai', ['claude.ai']],
  ['Copilot', 'ai', ['copilot.microsoft.com']],
  ['LinkedIn', 'social', ['linkedin.com', 'lnkd.in']],
  ['X', 'social', ['t.co', 'x.com', 'twitter.com']],
  ['Facebook', 'social', ['facebook.com', 'fb.com', 'fb.me']],
  ['Instagram', 'social', ['instagram.com']],
  ['Threads', 'social', ['threads.net']],
  ['Reddit', 'social', ['reddit.com', 'redd.it']],
  ['Product Hunt', 'social', ['producthunt.com']],
  ['Peerlist', 'social', ['peerlist.io']],
  ['Hacker News', 'social', ['news.ycombinator.com']],
  ['YouTube', 'social', ['youtube.com', 'youtu.be']],
  ['WhatsApp', 'social', ['whatsapp.com', 'wa.me']],
  ['Telegram', 'social', ['t.me', 'telegram.org']],
  ['Quora', 'social', ['quora.com']],
  ['Medium', 'social', ['medium.com']],
  ['DEV', 'social', ['dev.to']],
  ['Discord', 'social', ['discord.com']],
  ['Slack', 'social', ['slack.com']],
]

// Android apps send their package name as the referrer ("android-app://com.linkedin.android/").
const BY_APP = {
  'com.google.android.googlequicksearchbox': ['Google app (Android)', 'search'],
  'com.google.android.gm': ['Gmail', 'email'],
  'com.linkedin.android': ['LinkedIn', 'social'],
  'com.twitter.android': ['X', 'social'],
  'com.facebook.katana': ['Facebook', 'social'],
  'com.instagram.android': ['Instagram', 'social'],
  'com.reddit.frontpage': ['Reddit', 'social'],
  'com.whatsapp': ['WhatsApp', 'social'],
  'org.telegram.messenger': ['Telegram', 'social'],
}

const hostIs = (host, domain) => host === domain || host.endsWith(`.${domain}`)

/**
 * { label, kind } for one visit. kind is one of: campaign (a tagged link), search, ai, social, email, referral, direct,
 * internal (a click from one of our own pages) and signin (coming back from a sign-in provider).
 * A utm_source tag always wins; after that the referrer decides.
 */
export function classifySource({ referrer_domain = '', utm_source = '', ownHosts } = {}) {
  const tag = cleanTag(typeof utm_source === 'string' ? utm_source : '')
  if (tag) return { label: TAG_LABELS[tag] || tag, kind: 'campaign' }

  const host = String(referrer_domain || '').trim().toLowerCase().replace(/^www\./, '')
  if (!host || host === 'direct') return { label: 'Direct', kind: 'direct' }

  const own = Array.isArray(ownHosts) ? ownHosts : ownHostList()
  if (own.some(h => hostIs(host, h))) return { label: 'This site', kind: 'internal' }
  if (SIGNIN_HOSTS.some(h => hostIs(host, h))) return { label: 'Sign-in page', kind: 'signin' }

  if (BY_APP[host]) return { label: BY_APP[host][0], kind: BY_APP[host][1] }

  // Google has many addresses and they mean different things.
  if (hostIs(host, 'google.com') || /^google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host)) {
    if (host === 'mail.google.com') return { label: 'Gmail', kind: 'email' }
    if (host === 'gemini.google.com') return { label: 'Gemini', kind: 'ai' }
    if (host === 'google.com' || /^google\./.test(host)) return { label: 'Google search', kind: 'search' }
    return { label: host, kind: 'referral' }
  }

  for (const [label, kind, domains] of BY_DOMAIN) {
    if (domains.some(d => hostIs(host, d))) return { label, kind }
  }
  return { label: host, kind: 'referral' }
}

/** Someone arriving from somewhere counts as an arrival; a click from our own page or a return from a sign-in page does not. */
export function isArrivalKind(kind) {
  return kind !== 'internal' && kind !== 'signin'
}
