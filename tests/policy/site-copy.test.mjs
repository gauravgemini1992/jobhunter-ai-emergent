// Keeps the public site honest now that there are paid plans. It reads the source of every page and component a visitor can see
// and fails if one of them:
//   - still promises what the plans no longer give ("free during Beta", "uncapped", "unlimited beta access", "claim Founding Access"),
//   - describes an account page or button that does not exist ("Settings -> Account -> Delete Account", a self-serve data export),
//   - links to an email address that nobody reads (a wrong domain, or a mailbox that is not forwarded),
//   - shows the retired "JobHunter AI" name,
//   - types a price into a marketing page instead of reading it from the plan catalog.
// It also checks that the price lines in packages/seo/pricing-copy.js really are the catalog's prices.
//
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/policy/site-copy.test.mjs   (npm run test:site-copy)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
let passed = 0
let failed = 0
function check(cond, label, detail) {
  if (cond) { passed++; return true }
  failed++
  console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`)
  return false
}
function section(name) { console.log(`\n== ${name}`) }

const { BUSINESS } = await import('@/packages/seo/business')
const catalog = await import('@/services/entitlements/plan.catalog')
const copy = await import('@/packages/seo/pricing-copy')

// ---------------------------------------------------------------------------------------------------------------------
// Every file a visitor can reach. Admin screens and the history page are left out on purpose: the admin area is not public, and
// /updates is a dated log of what shipped, which is allowed to say what was true on that day.
// ---------------------------------------------------------------------------------------------------------------------
const DIRS = ['app', 'components', 'packages', 'content', 'lib', 'hooks']
const SKIP_DIRS = new Set(['node_modules', '.next', 'api', 'admin'])
const SKIP_FILES = new Set(['app/updates/page.jsx'])
const files = []
function walk(rel) {
  const abs = path.join(ROOT, rel)
  if (!fs.existsSync(abs)) return
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) walk(path.join(rel, ent.name)) }
    else if (/\.(jsx?|mjs)$/.test(ent.name)) {
      const f = path.join(rel, ent.name).split(path.sep).join('/')
      if (!SKIP_FILES.has(f)) files.push(f)
    }
  }
}
for (const d of DIRS) walk(d)

// A line that is only a comment is not shown to anyone, so it may mention the old words (this file's own header does).
function visibleLines(src) {
  return src.split('\n').map((line, i) => ({ line, n: i + 1 })).filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line))
}

const SOURCES = files.map((f) => ({ f, lines: visibleLines(fs.readFileSync(path.join(ROOT, f), 'utf8')) }))
check(SOURCES.length > 200, `scanned ${SOURCES.length} public source files`)

const FORBIDDEN = [
  [/Free during Beta/i, 'a "Free during Beta" promise'],
  [/\buncapped\b/i, 'an "uncapped" promise'],
  [/unlimited (beta )?access/i, 'an "unlimited access" promise'],
  [/Founding Access/, 'the "Founding Access" offer'],
  [/Free full access/i, 'a "free full access" promise'],
  [/premium plans (are )?coming soon|when will premium plans launch/i, 'a "premium plans coming soon" line'],
  [/Settings\s*(→|->|>)\s*Account/i, 'a "Settings, Account" path (there is no such page)'],
  [/Delete Account/, 'a "Delete Account" button (there is none)'],
  [/(export|erase|delete)[^.\n]{0,40}(all )?your data[^.\n]{0,30}(from|in) <a href="\/settings">/i, 'a self-serve export or delete in Settings (there is none)'],
  [/JobHunter|Job Hunter/i, 'the retired "JobHunter AI" name'],
]
section('no stale promises, no missing features, no old brand')
const seen = new Map()
for (const { f, lines } of SOURCES) {
  for (const { line, n } of lines) {
    for (const [re, name] of FORBIDDEN) {
      if (re.test(line)) {
        const key = `${f}:${n}:${name}`
        if (!seen.has(key)) { seen.set(key, true); check(false, `${f}:${n} contains ${name}`, line.trim().slice(0, 140)) }
      }
    }
  }
}
check(seen.size === 0, 'no public file carries a stale promise, a missing feature or the old brand')

// ---------------------------------------------------------------------------------------------------------------------
// The early-bird words. The thank-you label is "Early Member" (the sidebar chip and the account menu say so). "Founding Member" and
// "Beta" belonged to the time before paid plans; a visitor must not meet them as the product's state or as a promise's condition.
// The referral pages were left alone until the owner decided; they are now reworded (they say what is planned and that nothing is
// switched on), so they are checked like every other page. The program names "The Founding Ten" and "Founding Cohort leaderboard"
// stay; these patterns do not match them.
// ---------------------------------------------------------------------------------------------------------------------
section('the old Founding Member and Beta wording is gone')
const OLD_WORDING = [
  [/Founding Members?/, 'the old "Founding Member" label (the label is "Early Member")'],
  [/Founding Beta|Public Beta|Beta (access|stabilises)/, 'a "Beta" status (the product is not labelled Beta any more)'],
  [/[Pp]ost-Beta|(?:\bin|\bduring|\bthroughout|\bafter) Beta\b/, 'a promise that waits for, or lasts during, "Beta"'],
]
const OLD_WORDING_LEFT_FOR_THE_OWNER = new Set([])
let oldWordingHits = 0
for (const { f, lines } of SOURCES) {
  if (OLD_WORDING_LEFT_FOR_THE_OWNER.has(f)) continue
  for (const { line, n } of lines) {
    if (/^\s*\{\/\*/.test(line)) continue // a JSX comment is not shown either
    for (const [re, name] of OLD_WORDING) {
      if (re.test(line)) { oldWordingHits++; check(false, `${f}:${n} contains ${name}`, line.trim().slice(0, 140)) }
    }
  }
}
check(oldWordingHits === 0, 'no public page uses the old Founding Member or Beta wording')
// The pages that were cleaned say what replaced it, so a clean-up cannot pass by emptying a page.
const CLEANED_PAGES = ['app/about/page.jsx', 'app/faq/page.jsx', 'app/support/page.jsx', 'app/waitlist/page.jsx', 'app/ambassadors/page.jsx', 'app/case-studies/page.jsx']
for (const f of CLEANED_PAGES) {
  check(/Early Member/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), `${f} says "Early Member"`)
}
check(!/\/admin/.test(fs.readFileSync(path.join(ROOT, 'app/accessibility/page.jsx'), 'utf8')), 'the Accessibility page does not describe the owner-only /admin screens')
// The six quotes that used to be on the Testimonials page (names and roles nobody could vouch for) must not come back by accident.
const testimonialsSrc = fs.readFileSync(path.join(ROOT, 'app/testimonials/page.jsx'), 'utf8')
for (const name of ['Maya R.', 'Kenji T.', 'Priya M.', 'Alex C.', 'Sam L.', 'Jordan D.']) {
  check(!testimonialsSrc.includes(name), `the Testimonials page does not show the unverified quote of ${name}`)
}
check(/No testimonials yet/.test(testimonialsSrc), 'the Testimonials page says there are none yet')

// ---------------------------------------------------------------------------------------------------------------------
// Programmes that are not switched on are described as planned, never as running. Nothing records a referral today (no personal link, no
// count), and the Roadmap has no vote button. Change these checks in the same commit that builds either feature.
// ---------------------------------------------------------------------------------------------------------------------
section('referral rewards and roadmap voting are described as not open yet')
const readSrc = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')
const referSrc = readSrc('app/refer/page.jsx') + '\n' + readSrc('app/refer/ReferralClient.jsx')
check(!/FOUNDING100|demo counter|setInvited|Unlocked|You jump to the front|The moment three sign up/.test(referSrc), 'the referral page has no shared code, no demo counter and no "Unlocked" state')
check(/Referrals open[\s\S]{0,40}at public launch/.test(referSrc) && /Nothing is counted/.test(referSrc), 'the referral page says that referrals open at public launch and that nothing is counted yet')
check(/robots:\s*\{\s*index:\s*false/.test(referSrc), 'the referral page is kept out of search results while referrals are not switched on')
const { listedInSitemap } = await import('@/lib/seo-policy')
check(!listedInSitemap('/refer', '', { NCJ_SEO_INDEX_GROUPS: 'salary,company' }), 'the referral page is not in the sitemap')
const communitySrc = readSrc('app/community/page.jsx')
check(!/is votable|votes count 3×\. We ship/.test(communitySrc), 'the Community page does not say that roadmap voting is open')
check(/Voting opens at public launch/.test(communitySrc), 'the Community page says that voting opens at public launch')
check(/once voting opens at public launch/.test(readSrc('app/ambassadors/page.jsx')), 'the Ambassadors page says that the voting weight starts when voting opens')

// ---------------------------------------------------------------------------------------------------------------------
section('every address on our domain is one that is forwarded')
const OURS = new Set(Object.values(BUSINESS.emails))
const ADDRESS = /[A-Za-z0-9._%+-]+@notcookedjobs\.[a-z]+/g
let addressCount = 0
for (const { f, lines } of SOURCES) {
  for (const { line, n } of lines) {
    for (const addr of line.match(ADDRESS) || []) {
      addressCount++
      check(OURS.has(addr), `${f}:${n} uses ${addr}, which is not one of our forwarded addresses`, `allowed: ${[...OURS].join(', ')}`)
    }
  }
}
check(addressCount > 20, `found and checked ${addressCount} addresses on our domain`)

// ---------------------------------------------------------------------------------------------------------------------
section('marketing pages read prices from the plan catalog')
const NO_TYPED_PRICES = [
  'app/faq/page.jsx', 'app/about/page.jsx', 'app/why/page.jsx', 'app/mission/page.jsx', 'app/media-kit/page.jsx',
  'app/how-it-works/page.jsx', 'app/press/page.jsx', 'app/founder-story/page.jsx', 'app/beta/page.jsx', 'app/cookies/page.jsx',
  'app/refer/ReferralClient.jsx', 'app/waitlist/WaitlistClient.jsx', 'content/comparisons.js',
]
for (const f of NO_TYPED_PRICES) {
  const src = fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : null
  check(src !== null, `${f} exists`)
  if (src === null) continue
  const typed = visibleLines(src).filter(({ line }) => /₹\s?\d/.test(line))
  check(typed.length === 0, `${f} has no hard-coded rupee amount`, typed.map((t) => `${t.n}: ${t.line.trim().slice(0, 100)}`).join(' | '))
}
for (const f of ['app/faq/page.jsx', 'app/about/page.jsx', 'app/how-it-works/page.jsx', 'content/comparisons.js', 'app/media-kit/page.jsx']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
  check(/packages\/seo\/pricing-copy/.test(src) && /FROM_PRICE/.test(src), `${f} takes the "from" price from pricing-copy.js`)
}

section('pricing-copy.js matches the catalog')
const monthly = catalog.SEED_PLANS.filter((p) => p.renewable && p.duration_days === 30 && p.price_paise > 0)
const cheapest = Math.min(...monthly.map((p) => p.price_paise))
check(copy.FROM_PRICE === catalog.formatInr(cheapest), `FROM_PRICE is the cheapest monthly plan (${catalog.formatInr(cheapest)})`, `got ${copy.FROM_PRICE}`)
check(copy.FROM_PRICE === '₹499', 'FROM_PRICE is ₹499 for the approved catalog', `got ${copy.FROM_PRICE}`)
check(copy.VOICE_PACK_PRICE === catalog.formatInr(catalog.VOICE_PACK.price_paise), 'VOICE_PACK_PRICE is the catalog voice pack price')
check(copy.PRICING_LINE.includes(copy.FROM_PRICE) && /free/i.test(copy.PRICING_LINE), 'PRICING_LINE says "free" and quotes the from price')
check(!copy.FREE_DAYS_TEXT || (copy.PRICING_LINE.includes(copy.FREE_DAYS_TEXT) && copy.PRICING_FRAGMENT.includes(copy.FREE_DAYS_TEXT)), 'when the Free plan lasts a few days, the shared price lines say how many')
check(copy.TRIAL_PRICE === catalog.formatInr(catalog.SEED_PLANS.find((p) => p.code === 'trial_pass').price_paise) && copy.TRIAL_DAYS === 7, 'TRIAL_PRICE and TRIAL_DAYS come from the Trial Pass in the catalog')
check(copy.PRICING_FRAGMENT.includes(copy.FROM_PRICE), 'PRICING_FRAGMENT quotes the from price')
check(!/[Bb]eta|uncapped|unlimited/i.test(`${copy.PRICING_LINE} ${copy.PRICING_FRAGMENT} ${copy.NO_CARD_LINE}`), 'the shared price lines make no Beta / uncapped / unlimited promise')

// ---------------------------------------------------------------------------------------------------------------------
section('the FAQ says only what the app does')
const faqSrc = fs.readFileSync(path.join(ROOT, 'app/faq/page.jsx'), 'utf8')
check(/emails\.privacy/.test(faqSrc) && /privacyRequestReplyDays/.test(faqSrc), 'FAQ sends data requests to the privacy address and quotes the reply time from business.js')
check(!/post-Beta/i.test(faqSrc), 'FAQ does not push video interviews into a post-Beta roadmap')
// The answer is written in packages/seo/video-interview.js from the plans (so its numbers cannot drift), and the FAQ page calls it.
const videoOffer = (await import('@/packages/seo/video-interview')).videoOfferAnswer()
check(/videoOfferAnswer\(\)/.test(faqSrc) && /video interviews/i.test(videoOffer) && /voice-only/i.test(videoOffer), 'FAQ says video interviews exist, and that voice only is a choice')
check(/Cancel renewal/.test(faqSrc), 'FAQ tells people where to cancel (Settings, Billing, Cancel renewal)')

// ---------------------------------------------------------------------------------------------------------------------
section('a visitor without JavaScript is not left on the loading screen')
// Next.js draws every page behind the loading screen (app/loading.jsx) and swaps the real page in with a script. Without scripts the
// loading screen would stay and the page would stay hidden, for a visitor and for a crawler that does not run JavaScript.
const layoutSrc = fs.readFileSync(path.join(ROOT, 'app/layout.js'), 'utf8')
const loadingSrc = fs.readFileSync(path.join(ROOT, 'app/loading.jsx'), 'utf8')
check(/<noscript>[\s\S]*\[data-ncj-loading\]\{display:none!important\}[\s\S]*<\/noscript>/.test(layoutSrc), 'the root layout hides the loading screen when scripts are off')
check(/<noscript>[\s\S]*div\[hidden\]\[id\^="S:"\]\{display:block!important\}[\s\S]*<\/noscript>/.test(layoutSrc), 'the root layout shows the streamed page when scripts are off')
check(/<head>[\s\S]*<noscript>[\s\S]*<\/head>/.test(layoutSrc), 'the no-script rule sits in the <head>')
check(/data-ncj-loading/.test(loadingSrc), 'the loading screen carries the marker that the no-script rule hides')

// ---------------------------------------------------------------------------------------------------------------------
section('the home page and How it works show examples as examples and name only employers we really read')
{
  const homeSrc = visibleLines(fs.readFileSync(path.join(ROOT, 'app/page.jsx'), 'utf8')).map((l) => l.line).join('\n')
  const howSrc = visibleLines(fs.readFileSync(path.join(ROOT, 'app/how-it-works/page.jsx'), 'utf8')).map((l) => l.line).join('\n')
  // every employer named in the marquee has an enabled career-page board in the job-source list
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'services/jobs/sources/registry.json'), 'utf8'))
  const enabled = new Set((registry.companies || []).filter((e) => e.enabled).map((e) => String(e.company).trim().toLowerCase()))
  check(enabled.size > 150, `the job-source list has ${enabled.size} enabled boards to check the marquee against`)
  const listMatch = homeSrc.match(/const COMPANIES = \[([^\]]*)\]/)
  const named = listMatch ? [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : []
  check(named.length >= 8, `the home page names ${named.length} employers in its marquee`)
  const notRead = named.filter((n) => !enabled.has(n.trim().toLowerCase()))
  check(notRead.length === 0, 'every employer named on the home page has an enabled board in the job-source list', notRead.join(', '))
  check(/Some of the employers whose career pages we read/.test(homeSrc), 'the home page says the marquee shows some of the employers whose career pages we read')
  const BAD_HOME = [
    [/top 1%/i, 'a "top 1% of teams" claim'],
    [/Recruiter reply detected/i, 'a "recruiter reply detected" feed line (there is no reply detection)'],
    [/Applied by\s*<span[^>]*>\s*12\s*<\/span>\s*similar profiles/i, 'an "applied by 12 similar profiles" count'],
    [/confidence 92%|Confidence<\/div>|value=\{roadmapReady \? 92/i, 'a made-up "confidence 92%" figure'],
    [/Live\s*·\s*System Activity/i, 'a feed called "Live" that is an example'],
    [/36 active applications|3 offers pending|next follow-up in 2 hours/i, 'made-up pipeline totals presented as the visitor’s own'],
    [/Deterministic/i, 'a "deterministic" ATS claim'],
    [/Analysing your strengths and gaps|three alternate five-year futures/i, 'a roadmap that claims to have read the visitor or simulated futures'],
    [/Interview scheduled|Offer draft received/i, 'feed lines for calendar or offer-email features that do not exist'],
    [/'reply now'|'panel Thu'|'draft in'/i, 'pipeline footers that promise reply alerts, panel scheduling or offer drafts'],
  ]
  for (const [re, label] of BAD_HOME) check(!re.test(homeSrc), `the home page does not carry ${label}`)
  check(/Example cards\./.test(homeSrc) && /Example card · not a live listing/.test(homeSrc), 'the home page labels its job cards as examples, not live listings')
  check(/Example · Activity/.test(homeSrc) && /An example pipeline/.test(homeSrc), 'the home page labels the activity feed and the pipeline as examples')
  check(/Example roadmap/.test(homeSrc), 'the home page labels the roadmap as an example')
  check(/Example score · weighted checks/.test(homeSrc), 'the home page labels the ATS dial as an example score from weighted checks')
  check(!/deterministic|rule set, not an AI guess|every point traces/i.test(howSrc), 'How it works does not call the ATS score deterministic or say every point traces to a rule')
  check(/weighted checks/.test(howSrc) && /AI meaning-match/.test(howSrc), 'How it works says the score is weighted checks plus, with a job description, an AI meaning-match')
}

console.log(`\nsite-copy: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
