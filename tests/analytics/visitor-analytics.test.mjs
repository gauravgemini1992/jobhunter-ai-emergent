// Visitor analytics: what the tracker stores, how a visit is sorted into a source, and what the Admin report counts.
//
// Part 1 needs nothing but the code. Part 2 runs the real visits service against a throwaway MongoDB (the same helper the migration
// tests use); on a machine that cannot start one it is skipped out loud, and Part 1 still has to pass.
//
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/analytics/visitor-analytics.test.mjs   (npm run test:visitor-analytics)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanTag, normalizeCampaign, readCampaign, buildTaggedLink } from '../../packages/utils/visit-tags.js'
import { isPrivatePath, PRIVATE_SEGMENTS } from '../../packages/ui/analytics/private-paths.js'
import {
  classifySource, isArrivalKind, isAutomationUA, cleanCountry, countryFromHeaders, cleanReferrer, referrerHost, ownHostList,
} from '../../services/analytics/visit-sources.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
let passed = 0
let failed = 0
function check(cond, label, detail) {
  if (cond) { passed++; return true }
  failed++
  console.error(`FAIL: ${label}${detail !== undefined ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
  return false
}
const section = (name) => console.log(`\n== ${name}`)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
setTimeout(() => { console.error('FAIL: the test did not finish in 150 s'); process.exit(1) }, 150000).unref()

// ---------------------------------------------------------------------------------------------------------------------
section('campaign tags are short and plain')
{
  check(cleanTag('LinkedIn') === 'linkedin', 'a tag is lower-cased')
  check(cleanTag('  Launch Nov!  ') === 'launch nov', 'punctuation is dropped and spaces are trimmed', cleanTag('  Launch Nov!  '))
  const markup = cleanTag('<script>alert(1)</script>')
  check(/^[a-z0-9._ -]*$/.test(markup), 'no markup character survives', markup)
  check(cleanTag('x'.repeat(100)).length === 60, 'a tag is at most 60 characters')
  check(cleanTag(null) === '' && cleanTag(42) === '' && cleanTag(undefined) === '', 'anything that is not text becomes empty')
  check(same(normalizeCampaign({ src: 'peerlist' }), { utm_source: 'peerlist' }), '"src" works as a short name for utm_source')
  check(same(normalizeCampaign({ utm_source: 'a', src: 'b' }), { utm_source: 'a' }), 'utm_source wins over src')
  check(same(normalizeCampaign({ ref: 'abc', utm_source: 'x' }), { utm_source: 'x' }), '"ref" is not read (it is kept for a future referral link)')
  check(same(normalizeCampaign(null), {}) && same(normalizeCampaign('text'), {}), 'a body that is not an object gives no tags')
  check(same(readCampaign('?utm_source=LinkedIn&utm_medium=Social&utm_campaign=launch-1&ref=zzz&foo=bar'),
    { utm_source: 'linkedin', utm_medium: 'social', utm_campaign: 'launch-1' }), 'the tags are read from an address')
  check(same(readCampaign(''), {}) && same(readCampaign(undefined), {}), 'no query string gives no tags')

  const link = buildTaggedLink('https://www.notcookedjobs.com/', { source: 'linkedin', medium: 'social', campaign: 'launch' })
  check(link === 'https://www.notcookedjobs.com/?utm_source=linkedin&utm_medium=social&utm_campaign=launch', 'a tagged link is built', link)
  check(same(readCampaign(new URL(link).search), { utm_source: 'linkedin', utm_medium: 'social', utm_campaign: 'launch' }), 'a built link reads back as the same tags')
  const again = buildTaggedLink('https://www.notcookedjobs.com/pricing?utm_source=old&x=1', { source: 'reddit', medium: 'social', campaign: 'c' })
  check(again.includes('utm_source=reddit') && !again.includes('utm_source=old') && again.includes('x=1'), 'building over an old tag replaces it and keeps other parameters', again)
  check(buildTaggedLink('not a link', { source: 'x' }) === '' && buildTaggedLink('javascript:alert(1)', { source: 'x' }) === '', 'only web addresses are accepted')
}

// ---------------------------------------------------------------------------------------------------------------------
section('where a visit came from')
{
  const own = ['notcookedjobs.com', 'localhost']
  const c = (referrer_domain, utm_source = '') => classifySource({ referrer_domain, utm_source, ownHosts: own })
  const is = (r, label, kind) => r.label === label && r.kind === kind

  check(is(c('google.com', 'LinkedIn'), 'LinkedIn', 'campaign'), 'a tagged link wins over the site it was clicked on', c('google.com', 'LinkedIn'))
  check(is(c('', 'producthunt'), 'Product Hunt', 'campaign') && is(c('', 'hn'), 'Hacker News', 'campaign') && is(c('', 'ph'), 'Product Hunt', 'campaign'), 'common spellings of a tag get one name')
  check(is(c('', 'some-new-list'), 'some-new-list', 'campaign'), 'an unknown tag is shown as written')
  check(is(c(''), 'Direct', 'direct') && is(c('direct'), 'Direct', 'direct') && is(c(undefined), 'Direct', 'direct'), 'no referrer is Direct')

  for (const h of ['notcookedjobs.com', 'accounts.notcookedjobs.com', 'clerk.notcookedjobs.com', 'localhost']) {
    check(is(c(h), 'This site', 'internal') && !isArrivalKind(c(h).kind), `${h} is this site, not an arrival`, c(h))
  }
  for (const h of ['accounts.google.com', 'foo-12.clerk.accounts.dev', 'appleid.apple.com', 'login.microsoftonline.com']) {
    check(c(h).kind === 'signin' && !isArrivalKind(c(h).kind), `${h} is a sign-in page, not an arrival`, c(h))
  }
  check(isArrivalKind('direct') && isArrivalKind('search') && isArrivalKind('campaign') && isArrivalKind('referral'), 'direct, search, campaign and referral visits are arrivals')

  check(is(c('google.com'), 'Google search', 'search') && is(c('google.co.in'), 'Google search', 'search') && is(c('google.com.au'), 'Google search', 'search'), 'Google search, in any country')
  check(is(c('com.google.android.googlequicksearchbox'), 'Google app (Android)', 'search'), 'the Google app on Android')
  check(is(c('mail.google.com'), 'Gmail', 'email') && is(c('gemini.google.com'), 'Gemini', 'ai'), 'Gmail and Gemini are not "Google search"')
  check(is(c('news.google.com'), 'news.google.com', 'referral'), 'another Google address is shown as it is', c('news.google.com'))
  check(is(c('bing.com'), 'Bing', 'search') && is(c('duckduckgo.com'), 'DuckDuckGo', 'search'), 'Bing and DuckDuckGo')
  check(is(c('lnkd.in'), 'LinkedIn', 'social') && is(c('www.linkedin.com'), 'LinkedIn', 'social') && is(c('com.linkedin.android'), 'LinkedIn', 'social'), 'LinkedIn: short link, site and Android app')
  check(is(c('t.co'), 'X', 'social') && is(c('l.facebook.com'), 'Facebook', 'social') && is(c('old.reddit.com'), 'Reddit', 'social'), 'X, Facebook and Reddit')
  check(is(c('producthunt.com'), 'Product Hunt', 'social') && is(c('peerlist.io'), 'Peerlist', 'social') && is(c('news.ycombinator.com'), 'Hacker News', 'social'), 'Product Hunt, Peerlist and Hacker News')
  check(is(c('chatgpt.com'), 'ChatGPT', 'ai') && is(c('perplexity.ai'), 'Perplexity', 'ai'), 'AI assistants are named')
  check(is(c('example-blog.com'), 'example-blog.com', 'referral'), 'any other site is shown by its address')

  // look-alike addresses must not be taken for the real thing
  check(c('notlinkedin.com').kind === 'referral' && c('notlinkedin.com').label === 'notlinkedin.com', 'a look-alike of LinkedIn is not LinkedIn', c('notlinkedin.com'))
  check(c('evilnotcookedjobs.com').kind === 'referral', 'a look-alike of our own address is not this site', c('evilnotcookedjobs.com'))
  check(c('google.com.evil.example').label !== 'Google search', 'google.com.evil.example is not Google', c('google.com.evil.example'))
  check(c('notaccounts.dev').kind === 'referral', 'a look-alike sign-in address is not a sign-in page', c('notaccounts.dev'))

  const hosts = ownHostList({ NEXT_PUBLIC_APP_URL: 'https://www.example-staging.onrender.com', RENDER_EXTERNAL_HOSTNAME: 'my-app.onrender.com' })
  check(hosts.includes('notcookedjobs.com') && hosts.includes('example-staging.onrender.com') && hosts.includes('my-app.onrender.com'), 'our own addresses include the ones the host is configured with', hosts)
}

// ---------------------------------------------------------------------------------------------------------------------
section('automated visits are told apart from people')
{
  const people = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
    'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
    'Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 11; CUBOT_X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.104 Mobile Safari/537.36',
  ]
  for (const ua of people) check(isAutomationUA(ua) === false, `a person is not flagged: ${ua.slice(0, 60)}`)
  const programs = [
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse',
    'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
    'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)',
    // Google's renderer, as its own requests can arrive: the old Nexus 5X name and no "Googlebot" part.
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.122 Mobile Safari/537.36',
    'python-requests/2.31.0', 'curl/8.4.0', 'node-fetch/1.0 (+https://github.com/bitinn/node-fetch)', 'Go-http-client/2.0',
    'UptimeRobot/2.0', 'Pingdom.com_bot_version_1.4_(http://www.pingdom.com/)', 'Java/17.0.2', 'Apache-HttpClient/4.5.13 (Java/17.0.2)',
  ]
  for (const ua of programs) check(isAutomationUA(ua) === true, `a program is flagged: ${ua.slice(0, 60)}`)
  check(isAutomationUA('') === false && isAutomationUA(null) === false && isAutomationUA(undefined) === false, 'no user agent is not flagged')
}

// ---------------------------------------------------------------------------------------------------------------------
section('country: two letters, never the address')
{
  check(cleanCountry('in') === 'IN' && cleanCountry(' GB ') === 'GB', 'a country code is upper-cased and trimmed')
  for (const bad of ['XX', 'T1', 'A1', 'ZZ', 'USA', '', 'I', '1A', null, undefined, 42]) check(cleanCountry(bad) === null, `${JSON.stringify(bad)} is not a country`)
  check(countryFromHeaders(new Headers({ 'cf-ipcountry': 'GB' })) === 'GB', 'read from the Cloudflare header')
  check(countryFromHeaders(new Headers({ 'cf-ipcountry': 'XX', 'x-vercel-ip-country': 'DE' })) === 'DE', 'an unknown country falls through to the next header')
  check(countryFromHeaders({ 'cf-ipcountry': 'in' }) === 'IN', 'a plain object of headers works')
  check(countryFromHeaders(new Headers({ 'x-forwarded-for': '203.0.113.9' })) === null && countryFromHeaders(null) === null, 'no country header gives nothing (the address is never used)')
}

// ---------------------------------------------------------------------------------------------------------------------
section('the referrer is kept as an address and a path only')
{
  check(cleanReferrer('https://www.google.com/search?q=secret+token&x=1#frag') === 'https://www.google.com/search', 'the query string and fragment are dropped')
  check(cleanReferrer('android-app://com.google.android.googlequicksearchbox/') === 'android-app://com.google.android.googlequicksearchbox/', 'an Android app referrer is kept')
  check(referrerHost('android-app://com.google.android.googlequicksearchbox/') === 'com.google.android.googlequicksearchbox', 'its host is the app name')
  check(cleanReferrer('not a url') === '' && cleanReferrer('') === '' && cleanReferrer(undefined) === '', 'something that is not an address becomes empty')
  check(referrerHost('https://WWW.LinkedIn.com/feed/') === 'linkedin.com' && referrerHost('') === 'direct', 'the host is lower-cased without www, and empty is "direct"')
  check(cleanReferrer(`https://example.com/${'a'.repeat(500)}`).length <= 300, 'a very long referrer is cut to 300 characters')
}

// ---------------------------------------------------------------------------------------------------------------------
section('Microsoft Clarity never starts in the signed-in app')
{
  for (const p of ['/dashboard', '/dashboard/x', '/admin/analytics', '/interview/abc', '/resume', '/sign-in', '/sign-in/factor-one', '/sign-up', '/api/log/visit', '/settings', '/jobs/123', '/Dashboard', '/ats']) {
    check(isPrivatePath(p) === true, `${p} is private`)
  }
  for (const p of ['/', '/pricing', '/interview-questions', '/interview-questions/tell-me-about-yourself', '/resume-examples/engineer', '/tools/ats-checker', '/blog/x', '/privacy', '/video-interview']) {
    check(isPrivatePath(p) === false, `${p} is public`)
  }
  check(isPrivatePath(null) && isPrivatePath(undefined) && isPrivatePath(''), 'an unknown path counts as private (the safe answer)')

  const folders = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .filter(d => d.isDirectory() && !/^[_(\[]/.test(d.name)).map(d => d.name)
  const privateFolders = [...folders('app/(dashboard)'), ...folders('app/(auth)')]
  const missing = privateFolders.filter(n => !PRIVATE_SEGMENTS.includes(n))
  check(missing.length === 0, 'every folder of the signed-in app and the sign-in pages is on the private list', missing)
  const stale = PRIVATE_SEGMENTS.filter(n => n !== 'api' && !privateFolders.includes(n))
  check(stale.length === 0, 'nothing on the private list is a folder that no longer exists', stale)
  check(fs.existsSync(path.join(ROOT, 'app/api')), 'the api folder exists')
  const publicTop = folders('app').filter(n => n !== 'api')
  const clash = publicTop.filter(n => PRIVATE_SEGMENTS.includes(n))
  check(clash.length === 0, 'no public top-level page is on the private list', clash)
}

// ---------------------------------------------------------------------------------------------------------------------
section('what the browser loader and the policies promise')
{
  const loader = read('packages/ui/analytics/AnalyticsProviders.jsx')
  const ignore = read('packages/ui/analytics/ignore-me.js')
  const tags = read('packages/utils/visit-tags.js')
  check(/allowAnalytics\s*&&\s*gaId\s*&&/.test(loader), 'Google Analytics loads only with consent and an ID')
  check(/allowAnalytics\s*&&\s*clarityId\s*&&\s*!isPrivatePath\(pathname\)/.test(loader), 'Clarity loads only with consent, an ID and on a public page')
  check(/safeId\(process\.env\.NEXT_PUBLIC_GA_ID\)/.test(loader) && /safeId\(process\.env\.NEXT_PUBLIC_CLARITY_ID\)/.test(loader), 'both IDs are checked before they go into a script')
  check(/allow_google_signals:\s*false/.test(loader) && /allow_ad_personalization_signals:\s*false/.test(loader) && /ad_storage:\s*'denied'/.test(loader), 'the advertising features of Google Analytics are off')
  check(/consentv2/.test(loader), 'Clarity is told about consent')
  check(!/anonymize_ip/.test(loader), 'the no-op anonymize_ip setting is gone (Google Analytics 4 always anonymises)')
  check(!/window\.gtag\('event',\s*'page_view'/.test(loader), 'no hand-sent page_view (Google Analytics measures route changes itself, so it would count twice)')
  check(!/document\.cookie|sessionStorage|localStorage/.test(loader + tags), 'the visit record sets no cookie and keeps no session id (the loader and the tag reader touch no storage)')
  check(!/document\.cookie|sessionStorage/.test(ignore) && (ignore.match(/setItem\(/g) || []).length === 1 && /setItem\(IGNORE_KEY, '1'\)/.test(ignore),
    'the only thing ever saved in the browser is the owner\'s own "don\'t count this browser" flag')
  check(/if \(isIgnored\(\)\) return/.test(loader) && /!!consent\?\.analytics && !ignored/.test(loader), 'a browser switched off in Admin sends no record and loads no tool')
  check(!/get\('ref'\)/.test(tags + loader), '"ref" is not read from the address')
  check(/data-clarity-mask="true"/.test(read('packages/ui/layout/Shell.jsx')), 'the signed-in app is marked for Clarity')
  check(/setAttribute\('data-clarity-mask', 'true'\)/.test(loader), 'dialogs outside the app shell are masked too (the whole page on private paths)')

  // The two IDs only reach the live site if the Docker build is handed them: Next.js writes NEXT_PUBLIC_* into the
  // bundle at `next build`, and Render passes a dashboard variable into a Docker build only when a matching ARG is
  // declared. Both IDs were saved in the dashboard on 9 November 2026 and the live bundle still had neither.
  {
    const docker = read('Dockerfile')
    const from = docker.search(/^FROM .* AS builder\s*$/m)
    const build = docker.indexOf('RUN yarn build')
    const builder = from >= 0 && build > from ? docker.slice(from, build) : ''
    check(builder.length > 0, 'the Dockerfile has a builder stage that ends in "RUN yarn build"')
    for (const name of ['NEXT_PUBLIC_GA_ID', 'NEXT_PUBLIC_CLARITY_ID']) {
      check(new RegExp(`^ARG ${name}\\s*$`, 'm').test(builder), `the Docker build declares ${name} as a build argument, so a dashboard value reaches the build`)
      check(new RegExp(`${name}=\\$${name}(\\s|\\\\|$)`).test(builder), `the Docker build passes ${name} on to "next build"`)
    }
  }

  const route = read('app/api/[[...path]]/route.js')
  check(/\.\.\.body,\s*userId: uid, ip: ip0,\s*\n\s*headerUserAgent: request\.headers\.get\('user-agent'\) \|\| '',\s*\n\s*country: countryFromHeaders\(request\.headers\),/.test(route),
    'the visit route takes the user, address, user agent and country from the request, after the body, so the body cannot override them')

  for (const [file, label] of [['packages/seo/policies/privacy.js', 'Privacy Policy'], ['packages/seo/policies/cookies.js', 'Cookies policy']]) {
    const src = read(file)
    check(/campaign tag/.test(src), `${label} says the campaign tag in a link is kept`)
    check(/your country/.test(src) && /only where our hosting provider reports it/.test(src), `${label} says the country (only) is kept when the host reports it`)
    check(/first page of your visit/.test(src), `${label} says whether it was the first page of a visit is kept`)
    check(/starts only on our public pages/.test(src), `${label} says Clarity starts only on public pages`)
    check(/It does not keep the IP address itself/.test(src), `${label} says the IP address itself is not kept`)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
section('the report against a real database')
let mongo = null
try {
  const { createDisposableMongo } = await import('../../scripts/migration/lib/disposable-mongo.mjs')
  mongo = await createDisposableMongo()
} catch (e) {
  console.log(`SKIPPED: no throwaway MongoDB could be started here (${String(e?.message || e).slice(0, 120)}). The checks above still ran.`)
}

if (mongo) {
  process.env.MONGO_URL = mongo.getUri()
  process.env.DB_NAME = 'visitor_analytics_test'
  const { visitsService } = await import('../../services/analytics/visits.service.js')
  const { getDb } = await import('../../repositories/mongo/mongo.client.js')
  const db = await getDb()
  const now = new Date()
  const iso = (ms) => new Date(now.getTime() + ms).toISOString()
  const DAY = 24 * 3600e3

  // an empty database answers with zeros, not an error
  {
    const s = await visitsService.summary({ days: 7, now })
    check(s.views === 0 && s.visitors === 0 && s.arrivals === 0 && s.sources.length === 0 && s.recent.length === 0, 'an empty database gives an empty report', s)
    check(s.hidden.owner === 0 && s.hidden.automation === 0 && s.signups.window === 0 && s.lastVisitAt === null && s.lastOutsideVisitAt === null, 'and zero hidden, no sign-ups, no last visit')
    check(s.byDay.length === 8, 'the chart still has one entry for each day of the window', s.byDay.length)
  }

  // The owner's address comes from the real built-in list, so this test never types it out. One account has it in capitals.
  const { BUILT_IN_OWNER_EMAILS } = await import('../../services/admin/admin-users.service.js')
  const OWNER = BUILT_IN_OWNER_EMAILS[0]
  const OWNER_CAPS = OWNER.split('').map((ch, i) => (i % 2 ? ch : ch.toUpperCase())).join('')
  check(OWNER_CAPS !== OWNER && OWNER_CAPS.toLowerCase() === OWNER, 'the capitals variant of the owner address differs only in case')
  await db.collection('users').insertMany([
    { clerk_id: 'user_owner', email: OWNER, createdAt: iso(-20 * DAY) },
    { clerk_id: 'user_owner_caps', email: OWNER_CAPS, createdAt: iso(-10 * DAY) },
    { clerk_id: 'user_out1', email: 'someone@example.com', createdAt: iso(-1 * DAY) },
    { clerk_id: 'user_out2', email: 'older@example.com', createdAt: iso(-40 * DAY) },
  ])

  const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
  const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
  const IP_OWNER = '203.0.113.10', IP_B = '198.51.100.7', IP_C = '198.51.100.8', IP_BOT = '192.0.2.50'

  // the oldest rows go in first, directly: a row from before the fix has a Date in createdAt, a row outside the window is old
  await db.collection('visits').insertOne({ path: '/', createdAt: new Date(now.getTime() - 2 * DAY), referrer_domain: 'direct', device: 'desktop', browser: 'Chrome', os: 'Windows', anonId: 'legacyanon000001' })
  await db.collection('visits').insertOne({ path: '/', createdAt: new Date(now.getTime() - 40 * DAY), referrer_domain: 'direct', device: 'desktop', browser: 'Chrome', os: 'Windows', anonId: 'legacyanon000002' })
  await db.collection('visits').insertOne({ path: '/', createdAt: iso(-40 * DAY), referrer_domain: 'direct', device: 'desktop', browser: 'Chrome', os: 'Windows', anonId: 'oldanon00000003' })

  const rec = async (o) => { const r = await visitsService.record(o); check(r.ok === true, `record ok: ${o.path} ${o.userAgent?.slice(0, 20) || ''}`, r) }
  await rec({ path: '/', userAgent: CHROME_ANDROID, ip: IP_B, country: 'IN', landing: true, referrer: 'https://www.google.com/search?q=secret+words', language: 'en-IN' })            // 1 arrival: Google search
  await rec({ path: '/pricing', userAgent: CHROME_ANDROID, ip: IP_B, country: 'IN', landing: false, language: 'en-IN' })                                                          // 2 view
  await rec({ path: '/', userAgent: CHROME_WIN, ip: IP_C, country: 'GB', landing: true, utm_source: 'LinkedIn', utm_medium: 'Social', utm_campaign: 'Launch', language: 'en-GB' }) // 3 arrival: tagged LinkedIn
  await rec({ path: '/tools/ats-checker', userAgent: CHROME_ANDROID, ip: IP_C, country: 'GB', landing: true, referrer: 'android-app://com.google.android.googlequicksearchbox/', language: 'en-GB' }) // 4 arrival: Google app
  await rec({ path: '/dashboard', userAgent: CHROME_ANDROID, ip: IP_B, country: 'IN', landing: true, referrer: 'https://accounts.google.com/', userId: 'user_out1' })           // 5 coming back from sign-in: not an arrival
  await rec({ path: '/pricing', userAgent: CHROME_ANDROID, ip: IP_B, country: 'IN', landing: true, referrer: 'https://www.notcookedjobs.com/pricing' })                          // 6 click from our own page: not an arrival
  await rec({ path: '/dashboard', userAgent: CHROME_WIN, ip: IP_OWNER, landing: true, userId: 'user_owner' })                                                                    // 7 the owner, signed in
  await rec({ path: '/', userAgent: CHROME_WIN, ip: IP_OWNER, landing: true })                                                                                                    // 8 the owner's network, signed out
  await rec({ path: '/', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0.0.0 Safari/537.36', ip: IP_BOT, landing: true })  // 9 automation by user agent
  await rec({ path: '/', userAgent: CHROME_WIN, ip: IP_BOT, landing: true, wd: 1 })                                                                                              // 10 automation by webdriver flag
  await rec({ path: '/', userAgent: CHROME_ANDROID, headerUserAgent: 'Googlebot/2.1 (+http://www.google.com/bot.html)', ip: IP_BOT, landing: true })                              // 11 automation by the request's own user agent
  await rec({ path: '/', userAgent: CHROME_ANDROID, ip: IP_B, country: 'IN', landing: false, referrer: 'https://www.google.com/' })                                              // 12 a reload: a view, not an arrival

  const stored = await db.collection('visits').find({ anonId: { $ne: null } }).toArray()
  const tagged = stored.find(d => d.utm_source === 'linkedin')
  const googled = stored.find(d => String(d.referrer).startsWith('https://www.google.com/search'))
  check(!!tagged && tagged.utm_medium === 'social' && tagged.utm_campaign === 'launch' && tagged.country === 'GB' && tagged.landing === true, 'a tagged arrival is stored with its tags, country and landing flag', tagged)
  check(googled && googled.referrer === 'https://www.google.com/search', 'the stored referrer has no query string', googled?.referrer)
  const ALLOWED = new Set(['_id', 'path', 'userAgent', 'referrer', 'referrer_domain', 'language', 'screen', 'userId', 'anonId', 'device', 'browser', 'os', 'landing', 'utm_source', 'utm_medium', 'utm_campaign', 'country', 'createdAt', 'excluded'])
  const extra = new Set()
  for (const d of stored) for (const k of Object.keys(d)) if (!ALLOWED.has(k)) extra.add(k)
  check(extra.size === 0, 'a record holds only the fields the policies describe', [...extra])
  const recorded = stored.filter(d => !/^(legacy|old)/.test(d.anonId))
  check(recorded.length === 12 && recorded.every(d => /^[0-9a-f]{16}$/.test(d.anonId)), 'every visitor code is a 16-character one-way hash', recorded.map(d => d.anonId))
  const dump = JSON.stringify(stored)
  check(![IP_OWNER, IP_B, IP_C, IP_BOT].some(ip => dump.includes(ip)), 'no IP address is stored anywhere in a record')
  check(stored.filter(d => d.excluded === true).length === 3, 'the three automated visits are stored but marked excluded', stored.filter(d => d.excluded).length)

  // hostile tags are cleaned on the way in
  await rec({ path: '/x', userAgent: CHROME_WIN, ip: '192.0.2.99', landing: true, utm_source: '<img src=x onerror=1>', utm_campaign: 'a'.repeat(200) })
  const hostile = await db.collection('visits').findOne({ path: '/x' })
  check(/^[a-z0-9._ -]{0,60}$/.test(hostile.utm_source) && hostile.utm_campaign.length === 60, 'hostile campaign tags are cleaned and cut', hostile)
  await db.collection('visits').deleteOne({ path: '/x' })

  // an iPhone says "like Mac OS X" in its user agent: it must still be stored as iOS, and a real Mac as macOS
  await rec({ path: '/os-check-phone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', ip: '192.0.2.98', landing: true })
  await rec({ path: '/os-check-mac', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', ip: '192.0.2.97', landing: true })
  const osPhone = await db.collection('visits').findOne({ path: '/os-check-phone' })
  const osMac = await db.collection('visits').findOne({ path: '/os-check-mac' })
  check(osPhone?.os === 'iOS' && osPhone?.device === 'mobile' && osMac?.os === 'macOS' && osMac?.device === 'desktop', 'an iPhone is stored as iOS and a Mac as macOS', [osPhone?.os, osMac?.os])
  await db.collection('visits').deleteMany({ path: { $in: ['/os-check-phone', '/os-check-mac'] } })

  const s7 = await visitsService.summary({ days: 7, now })
  check(s7.views === 8, 'views: rows 1-6 and 12 from two outside networks, plus the old-format row', s7.views)
  check(s7.visitors === 3 && s7.uniques === 3, 'visitors: two outside networks and the old-format row', s7.visitors)
  check(s7.arrivals === 3, 'arrivals: Google search, the tagged LinkedIn link and the Google app (not the sign-in return, the click from our own page or the reload)', s7.arrivals)
  check(same(s7.sources.map(x => [x.source, x.kind, x.count]).sort(), [['Google app (Android)', 'search', 1], ['Google search', 'search', 1], ['LinkedIn', 'campaign', 1]]),
    'sources are named and counted', s7.sources)
  check(same(s7.landingPages, [{ path: '/', count: 2 }, { path: '/tools/ats-checker', count: 1 }]), 'landing pages', s7.landingPages)
  check(same(s7.countries, [{ country: 'IN', count: 5 }, { country: 'GB', count: 2 }]), 'countries are counted by page view', s7.countries)
  check(same(s7.topPaths.map(x => [x.path, x.count]), [['/', 4], ['/pricing', 2], ['/dashboard', 1], ['/tools/ats-checker', 1]]), 'top pages (ties in path order)', s7.topPaths)
  check(s7.hidden.owner === 2 && s7.hidden.automation === 3, 'the owner\'s visits (account and network) and the automated visits are counted as hidden', s7.hidden)
  check(s7.signups.window === 1 && s7.signups.allTime === 2, 'sign-ups leave out the owner\'s accounts, whatever the capitals', s7.signups)
  check(s7.byDay.length === 8 && s7.byDay.reduce((n, d) => n + d.count, 0) === 8, 'the chart has every day of the window and adds up to the views', s7.byDay)
  check(same(s7.languages.map(x => [x.language, x.count]), [['en-gb', 2], ['en-in', 2]]), 'languages are counted (lower case, ties in name order)', s7.languages)
  check(s7.lastVisitAt && s7.lastOutsideVisitAt, 'the last visit times are known')
  check(s7.recent.length === 12, 'recent visits: every row that is not automated, whatever its age (3 old, 2 of the owner, 7 outside)', s7.recent.length)

  // the list is newest first by when it was written, even though one old row holds a Date and the rest hold text
  const order = s7.recent.map(r => r.path + (r.mine ? '*' : ''))
  check(s7.recent[0].path === '/' && s7.recent[0].country === 'IN' && s7.recent[0].landing === false, 'the newest row is first (the reload)', s7.recent[0])
  const last = s7.recent[s7.recent.length - 1]
  check(last.anonId === 'legacyan' && last.path === '/', 'the old Date-typed row is last, not first', order)
  const mineRows = s7.recent.filter(r => r.mine)
  check(mineRows.length === 2, 'the owner\'s rows are flagged so the page can fade them', mineRows)
  check(s7.recent.every(r => !('userId' in r) && !('userAgent' in r)), 'the list carries no user ID and no raw user agent')
  check(!s7.recent.some(r => r.device === 'bot'), 'automated visits are not in the list')

  const s1 = await visitsService.summary({ days: 1, now })
  check(s1.views === 7, 'a one-day window leaves out the row from two days ago', s1.views)
  const s90 = await visitsService.summary({ days: 90, now })
  check(s90.views === 10 && s90.visitors === 5, 'a 90-day window also counts the 40-day-old text row and the 40-day-old Date row', { views: s90.views, visitors: s90.visitors })
  check(s90.signups.window === 2, '90 days of sign-ups: two outside accounts', s90.signups)

  // someone who is not the owner shows up as soon as they arrive
  await rec({ path: '/', userAgent: CHROME_WIN, ip: '198.51.100.99', country: 'US', landing: true, referrer: 'https://news.ycombinator.com/' })
  const s7b = await visitsService.summary({ days: 7, now: new Date() })
  check(s7b.arrivals === 4 && s7b.sources.some(x => x.source === 'Hacker News'), 'a new outside arrival appears in the report at once', s7b.sources)

  try { await mongo.stop() } catch { /* already stopped */ }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
