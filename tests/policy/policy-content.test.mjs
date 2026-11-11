#!/usr/bin/env node
// Public policy pages — content and consistency tests.
//
// What this protects: the Terms, Privacy, Cancellation and Refund, Shipping and Delivery, Contact and Pricing pages are the
// pages a payment provider and a customer read before they pay. They must never promise something the product does not do,
// quote a price or limit that differs from the plan catalog, link to a page that does not exist, or show an email address
// that is not ours. The text lives in plain data modules (packages/seo/policies/*.js) so it can be checked here without a
// browser; tests/e2e/policy-pages.spec.js then checks how the pages look.
//
// Run:    node --import ./scripts/lib/register-at-alias.mjs tests/policy/policy-content.test.mjs
// Modes:  the pages follow NCJ_BILLING_MODE (passes: one payment per period, nothing renews = the default; subscriptions: the paid plans
//         renew). The text must describe what really happens in the mode it was built for, so run it in both:
//         NCJ_BILLING_MODE=subscriptions node --import ./scripts/lib/register-at-alias.mjs tests/policy/policy-content.test.mjs
// Strict: NCJ_POLICY_STRICT=1 ...  also FAILS while the operator details (legal name, address, phone, Grievance Officer's
//         name) are still empty in packages/seo/business.js. Without it the gap is only printed as a WARNING, so the
//         build stays green while the details are being collected. Run it strict before the pages go live.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const STRICT = process.env.NCJ_POLICY_STRICT === '1'

let passed = 0
let failed = 0
function check(cond, label, detail) {
  if (cond) { passed++; return true }
  failed++
  console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`)
  return false
}
function section(name) { console.log(`\n== ${name}`) }

async function load(spec) {
  try { return await import(spec) } catch (err) {
    check(false, `can import ${spec}`, String(err?.message || err).split('\n')[0])
    return null
  }
}
function read(rel) { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8') } catch { return null } }
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)) }
// A file's code without its comments (block comments, also the ones inside JSX braces, and // line comments), so a check that looks for a
// word in the code cannot be satisfied by a comment that mentions it. The file is read from left to right, so whatever comes first wins:
// text in quotes is kept as it is (a quoted "//" or "/*" is not a comment), a "/*" inside a // comment belongs to that comment and does not
// open a block (a path such as "internal/*" in a comment used to swallow the imports below it), and a "//" right after a colon is part of an
// address written in plain text (https://), not a comment.
function stripComments(src) {
  return String(src || '').replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*/g,
    (match, quoted) => quoted || '',
  )
}
function code(rel) { const src = read(rel); return src === null ? null : stripComments(src) }
const squash = (text) => String(text || '').replace(/\s+/g, ' ')

// The files the interviewer screens are made of. The section "video interview: the nine interviewers on the screen" reads them one by one;
// the "promoted" section only needs to know that none of them quotes a price.
const SCREEN_FILES = [
  'packages/seo/InterviewerStage.jsx', 'packages/seo/HomeInterviewer.jsx', 'packages/seo/InterviewerStageSlot.jsx',
  'packages/seo/InterviewerFace.jsx', 'packages/seo/InterviewerPicker.jsx', 'packages/seo/InterviewerInitials.jsx', 'packages/seo/InterviewerLine.jsx',
  'packages/seo/useInterviewerClip.js', 'packages/seo/useInView.js', 'packages/seo/interviewer-copy.js', 'packages/seo/interviewer-clips.js',
]

// What a file imports with a plain `import ... from '...'` (or `export ... from '...'`), as paths under the project. A dynamic import(...) is NOT
// followed: it is a separate piece that the browser fetches later, which is exactly what the checks that use this want to tell apart. Packages
// (react, framer-motion) are not followed either; only our own files are.
function staticImports(rel) {
  const src = stripComments(read(rel) || '')
  const specs = []
  for (const re of [
    /^[ \t]*import\s+(?:[\w$]+\s*,?\s*)?(?:\*\s*as\s+[\w$]+\s*|\{[^}]*\}\s*)?(?:from\s*)?['"]([^'"]+)['"]/gm,
    /^[ \t]*export\s+(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/gm,
  ]) for (const match of src.matchAll(re)) specs.push(match[1])
  const out = []
  for (const spec of specs) {
    let base = null
    if (spec.startsWith('@/')) base = spec.slice(2)
    else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))
    if (!base) continue
    const tries = [base, ...['.js', '.jsx', '.mjs'].map((ext) => base + ext), `${base}/index.js`, `${base}/index.jsx`]
    const hit = tries.find((candidate) => { try { return fs.statSync(path.join(ROOT, candidate)).isFile() } catch { return false } })
    if (hit) out.push(hit)
  }
  return out
}
// Everything a file brings in through plain imports, itself included.
function staticClosure(entry) {
  const seen = new Set()
  const queue = [entry]
  while (queue.length) {
    const rel = queue.pop()
    if (seen.has(rel)) continue
    seen.add(rel)
    for (const next of staticImports(rel)) if (!seen.has(next)) queue.push(next)
  }
  return seen
}
const isClientFile = (rel) => /^(['"])use client\1/.test(stripComments(read(rel) || '').trimStart())
// The pieces of a page that are sent to the browser, found the way the build finds them: from the page down through files that run on the server,
// stopping at each file marked 'use client'; everything such a file imports is sent with it. Returns the file and everything it brings.
function clientPieces(page) {
  const pieces = new Map()
  const seen = new Set()
  const queue = [page]
  while (queue.length) {
    const rel = queue.pop()
    if (seen.has(rel)) continue
    seen.add(rel)
    if (isClientFile(rel)) { pieces.set(rel, staticClosure(rel)); continue }
    for (const next of staticImports(rel)) queue.push(next)
  }
  return pieces
}

// ---------------------------------------------------------------------------------------------------------------------
// Load everything under test. A missing module is reported as a failure and its checks are skipped.
// ---------------------------------------------------------------------------------------------------------------------
section('loading modules')
const bizMod = await load('@/packages/seo/business')
const markup = await load('@/packages/seo/policies/markup')
const catalog = await load('@/services/entitlements/plan.catalog')
const retentionMod = await load('@/services/maintenance/retention.policy')
const shared = await load('@/packages/seo/policies/_shared')

const SLUGS = ['terms', 'privacy', 'refund', 'shipping', 'cookies', 'contact', 'pricing-faq']
const MODS = {}
for (const slug of SLUGS) {
  const m = await load(`@/packages/seo/policies/${slug}`)
  MODS[slug] = m?.default || null
}

const BUSINESS = bizMod?.BUSINESS
const P = BUSINESS?.policy
const ready = !!(BUSINESS && P && markup && catalog && retentionMod)

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------
function collectRoutes() {
  const statics = new Set()
  const dynamics = []
  const appDir = path.join(ROOT, 'app')
  const walk = (dir, segs) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (segs.length === 0 && ent.name === 'api') continue
        walk(path.join(dir, ent.name), [...segs, ent.name])
      } else if (/^page\.(jsx|js|tsx|ts)$/.test(ent.name)) {
        const parts = segs.filter((s) => !(s.startsWith('(') && s.endsWith(')')))
        if (parts.some((s) => s.startsWith('['))) {
          const re = parts.map((s) => (s.startsWith('[[...') ? '.*' : s.startsWith('[...') ? '.+' : s.startsWith('[') ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')
          dynamics.push(new RegExp(`^/${re}/?$`))
        } else {
          statics.add('/' + parts.join('/'))
        }
      }
    }
  }
  walk(appDir, [])
  return { statics, dynamics }
}
const ROUTES = collectRoutes()
function routeExists(p) {
  const clean = p === '/' ? '/' : p.replace(/\/+$/, '')
  return ROUTES.statics.has(clean) || ROUTES.dynamics.some((re) => re.test(clean))
}

// Every string a policy module shows, with the markup still in it.
function textsOf(policy) {
  const out = []
  const add = (where, text) => { if (typeof text === 'string') out.push({ where, text }) }
  add('title', policy.title)
  add('summary', policy.summary)
  const walkSections = (sections, tag) => {
    for (const s of sections || []) {
      add(`${tag}:${s.id}:heading`, s.heading)
      for (const b of s.blocks || []) {
        if (b.type === 'p') add(`${tag}:${s.id}`, b.text)
        else if (b.type === 'ul' || b.type === 'ol') (b.items || []).forEach((it, i) => add(`${tag}:${s.id}:item${i}`, it))
        else if (b.type === 'table') {
          ;(b.head || []).forEach((h, i) => add(`${tag}:${s.id}:head${i}`, h))
          ;(b.rows || []).forEach((r, ri) => (r || []).forEach((c, ci) => add(`${tag}:${s.id}:r${ri}c${ci}`, c)))
        }
      }
    }
  }
  walkSections(policy.sections, 'sections')
  walkSections(policy.faq, 'faq')
  for (const c of policy.channels || []) { add(`channel:${c.label}`, c.label); add(`channel:${c.label}`, c.who); add(`channel:${c.label}`, c.reply) }
  for (const g of policy.glance || []) { add(`glance:${g.title}`, g.title); add(`glance:${g.title}`, g.text) }
  return out
}
const plainOf = (policy) => textsOf(policy).map((t) => markup.stripInline(t.text)).join('\n')

function sectionIds(policy) { return (policy.sections || []).map((s) => s.id) }
function sectionText(policy, id) {
  const s = [...(policy.sections || []), ...(policy.faq || [])].find((x) => x.id === id)
  if (!s) return ''
  return textsOf({ sections: [s] }).map((t) => markup.stripInline(t.text)).join('\n')
}

const LOADED = SLUGS.filter((s) => MODS[s])

if (!ready) {
  console.error('\nCannot run the content checks: one or more modules above are missing.')
}

if (ready) {
  const plans = catalog.SEED_PLANS
  const planOf = (code) => plans.find((p) => p.code === code)
  const fmt = catalog.formatInr
  const limits = (code) => catalog.planLimits(planOf(code))

  // -------------------------------------------------------------------------------------------------------------------
  section('business.js — the single source of truth')
  check(BUSINESS.brand === 'Not Cooked Jobs', 'brand is Not Cooked Jobs')
  check(BUSINESS.shortName === 'NCJ', 'short name is NCJ')
  check(BUSINESS.domain === 'notcookedjobs.com', 'domain is notcookedjobs.com')
  check(BUSINESS.siteUrl === 'https://www.notcookedjobs.com', 'site URL is https://www.notcookedjobs.com')
  check(typeof BUSINESS.serviceDescription === 'string' && BUSINESS.serviceDescription.length > 120, 'service description is a real paragraph')
  check(BUSINESS.operator && 'legalName' in BUSINESS.operator && 'addressLines' in BUSINESS.operator && 'phone' in BUSINESS.operator, 'operator has legalName, addressLines and phone slots')
  check(BUSINESS.operator?.tradingName === 'Not Cooked Jobs', 'operator trading name is Not Cooked Jobs')
  check(BUSINESS.grievanceOfficer?.designation === 'Grievance Officer', 'grievance officer designation')
  check(BUSINESS.grievanceOfficer?.email === 'grievance@notcookedjobs.com', 'grievance officer email')
  for (const key of ['support', 'billing', 'privacy', 'legal', 'grievance', 'security', 'hello', 'sales', 'teams', 'partners', 'press']) {
    const addr = BUSINESS.emails?.[key]
    check(typeof addr === 'string' && addr === `${key}@notcookedjobs.com`, `email ${key}@notcookedjobs.com is defined`, `got ${addr}`)
  }
  check(P.minAge === 18, 'minimum age is 18')
  check(P.updated === '9 November 2026', 'policies are dated 9 November 2026')
  check(P.refundWindowWorkingDays === 7, 'refund window is 7 working days')
  check(P.lightUsePercent === 10, 'light-use threshold is 10 percent')
  check(P.repeatRefundHours === 48, 'a repeat purchase can be refunded within 48 hours')
  check(P.refundCreditWorkingDays === 7, 'an approved refund normally reaches the payer within 7 working days')
  check(P.supportReplyWorkingDays === 2, 'support replies within 2 working days')
  check(P.grievanceAckHours === 24, 'grievance acknowledged within 24 hours')
  check(P.grievanceResolveDays === 15, 'grievance resolved within 15 days')
  check(typeof P.workingDays === 'string' && /Monday to Friday/.test(P.workingDays) && /public holidays/.test(P.workingDays), 'a working day is defined as Monday to Friday, excluding public holidays')
  for (const gone of ['refundWindowDays', 'renewalRefundHours', 'supportReplyBusinessDays', 'refundProcessBusinessDays', 'bankShowBusinessDays']) check(!(gone in P), `the old key ${gone} is gone from business.js (it was replaced by a working-day key)`)
  check(P.governingLaw === 'India' && /Bengaluru, Karnataka/.test(P.courts || ''), 'governing law India, courts at Bengaluru, Karnataka')
  check(Number.isInteger(P.privacyRequestReplyDays) && Number.isInteger(P.activationCheckMinutes) && Number.isInteger(P.liabilityCapMonths), 'privacy-reply days, activation minutes and liability months are numbers')
  check(typeof P.supportHours === 'string' && /^Monday to Friday, 09:00 to 21:00 IST$/.test(P.supportHours), 'support hours are Monday to Friday, 09:00 to 21:00 IST')
  check(typeof bizMod.missingOperatorDetails === 'function', 'missingOperatorDetails() is exported')
  const missing = typeof bizMod.missingOperatorDetails === 'function' ? bizMod.missingOperatorDetails() : []
  check(Array.isArray(missing), 'missingOperatorDetails() returns a list')
  if (BUSINESS.operator.legalName === null) check(missing.includes('operator.legalName'), 'a null legal name is reported as missing')
  if (BUSINESS.operator.addressLines === null) check(missing.includes('operator.addressLines'), 'a null address is reported as missing')
  if (BUSINESS.operator.phone === null) check(missing.includes('operator.phone'), 'a null phone is reported as missing')
  if (BUSINESS.grievanceOfficer.name === null) check(missing.includes('grievanceOfficer.name'), 'a null grievance officer name is reported as missing')

  // -------------------------------------------------------------------------------------------------------------------
  section('plan catalog — the numbers the pages depend on')
  const APPROVED = { free: 0, trial_pass: 19900, basic_monthly: 49900, premium_monthly: 60000, basic_yearly: 250000, premium_yearly: 350000 }
  for (const [code, paise] of Object.entries(APPROVED)) check(planOf(code)?.price_paise === paise, `catalog price of ${code} is the approved ${paise / 100} rupees`, `got ${planOf(code)?.price_paise}`)
  check(catalog.VOICE_PACK?.price_paise === 9900 && catalog.VOICE_PACK?.credits === 1, 'extra video interview pack is 99 rupees for 1 credit')
  check(/video interview/i.test(catalog.VOICE_PACK?.name || '') && /video/i.test(catalog.VOICE_PACK?.description || ''), 'the extra interview is called an extra video interview, and its description says video')
  check(planOf('trial_pass')?.duration_days === 7 && planOf('trial_pass')?.renewable === false, 'Trial Pass lasts 7 days and does not renew')
  for (const code of ['basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly']) check(planOf(code)?.renewable === true, `${code} renews`)
  for (const p of plans) {
    for (const code of ['resume_builder', 'job_tracker', 'analytics_dashboard']) {
      check(p.entitlements?.[code]?.enabled && p.entitlements?.[code]?.unlimited, `${p.code} includes ${code} without a limit (the pricing page says so for every plan)`)
    }
  }
  const hasNum = (line, n) => new RegExp(`(^|[^\\d])${n}([^\\d]|$)`).test(line)
  const bm = limits('basic_monthly'); const by = limits('basic_yearly'); const pm = limits('premium_monthly'); const py = limits('premium_yearly')
  // Basic Yearly matches Basic Monthly on AI actions and text interviews but has FEWER video interviews a month, and every page must say so
  // (the Pricing FAQ and the plan card are checked below against these same numbers).
  check(by.aiActions === bm.aiActions && by.textInterviews === bm.textInterviews && by.voiceInterviews < bm.voiceInterviews, 'Basic Yearly matches Basic Monthly on AI actions and text interviews and has fewer video interviews a month')
  check(py.aiActions < pm.aiActions && py.textInterviews < pm.textInterviews && py.voiceInterviews < pm.voiceInterviews, 'Premium Yearly has lower monthly limits than Premium Monthly, on every line')
  check(planOf('basic_yearly').price_paise < 12 * planOf('basic_monthly').price_paise, 'Basic Yearly costs less than twelve Basic Monthly payments')
  check(planOf('premium_yearly').price_paise < 12 * planOf('premium_monthly').price_paise, 'Premium Yearly costs less than twelve Premium Monthly payments')
  const fl = limits('free')
  check(fl.voiceInterviews === 0 && fl.careerCoach === false && fl.linkedinReview === false, 'Free has no video interviews, coach or LinkedIn review')
  check(fl.textInterviews === 0 && fl.pdfExports === 0, 'Free has no text interviews and no PDF export (the owner wants little to be free)')
  // The Free plan is a few days from sign-up, then the tools lock (the owner asked for 2 days); no other plan has such a window.
  check(catalog.accessDays(planOf('free')) === 2, 'the Free plan works for 2 days from sign-up')
  for (const p of plans.filter((x) => x.code !== 'free')) check(!catalog.accessDays(p), `${p.code} has no access window (only the Free plan is a few days)`)
  // The approved video interview allowances ("Balanced" owner choice): Trial Pass 2, Basic Monthly 3, Premium Monthly 4 a month, Premium Yearly 2 a
  // month, Basic Yearly 1 a month. A change to the catalog has to be a decision, so it has to break this line.
  const APPROVED_VIDEO = { trial_pass: 2, basic_monthly: 3, premium_monthly: 4, basic_yearly: 1, premium_yearly: 2 }
  for (const [code, n] of Object.entries(APPROVED_VIDEO)) check(limits(code).voiceInterviews === n, `${code} includes the approved ${n} video interview${n === 1 ? '' : 's'}`, `got ${limits(code).voiceInterviews}`)
  check(plans.filter((x) => x.price_paise > 0).every((x) => catalog.planLimits(x).voiceInterviews >= 1), 'every paid plan includes at least one video interview (the pages say video interviews lead every paid plan)')

  // The pages follow the billing mode, so every check below that depends on it asks the same helper the pages ask.
  const MODE = shared?.MODE
  const PASSES = shared?.PASSES === true
  check(MODE === 'passes' || MODE === 'subscriptions', `billing mode is passes or subscriptions (this run: ${MODE})`)
  check(PASSES === (MODE === 'passes'), 'PASSES agrees with MODE')
  console.log(`       (billing mode for this run: ${MODE})`)

  // -------------------------------------------------------------------------------------------------------------------
  section('markup helper — the only inline formatting the pages allow')
  const t1 = markup.parseInline('a **b** [c](/x) d')
  check(JSON.stringify(t1.map((t) => t.type)) === JSON.stringify(['text', 'bold', 'text', 'link', 'text']), 'parses text, bold and a link', JSON.stringify(t1))
  check(t1[3]?.label === 'c' && t1[3]?.href === '/x', 'link keeps label and href')
  const t2 = markup.parseInline('[x](javascript:alert(1))')
  check(!t2.some((t) => t.type === 'link'), 'a javascript: link is never turned into a link')
  const t3 = markup.parseInline('[x](//evil.example/a)')
  check(!t3.some((t) => t.type === 'link'), 'a protocol-relative link is refused')
  const t4 = markup.parseInline('[x](http://insecure.example)')
  check(!t4.some((t) => t.type === 'link'), 'a plain http link is refused')
  const t5 = markup.parseInline('<script>alert(1)</script> **bold')
  check(t5.every((t) => t.type === 'text') && t5.map((t) => t.text).join('') === '<script>alert(1)</script> **bold', 'html and an unclosed ** stay literal text')
  check(markup.parseInline('[m](mailto:support@notcookedjobs.com)').some((t) => t.type === 'link'), 'a mailto link is allowed')
  check(markup.parseInline('[m](https://razorpay.com/privacy/)').some((t) => t.type === 'link'), 'an https link is allowed')
  check(markup.stripInline('see **this** [page](/privacy#cookies).') === 'see this page.', 'stripInline keeps only the words')
  check(markup.extractLinks('[a](/terms) and [b](mailto:billing@notcookedjobs.com)').length === 2, 'extractLinks finds both links')

  // -------------------------------------------------------------------------------------------------------------------
  const FORBIDDEN_WORDS = [
    [/\bTBD\b/i, 'TBD'], [/\bTODO\b/i, 'TODO'], [/lorem ipsum|\blorem\b/i, 'lorem'], [/\bnull\b/, 'null'], [/\bundefined\b/, 'undefined'],
    [/\[object/, '[object'], [/JobHunter/i, 'JobHunter'], [/NaN/, 'NaN'], [/\{\{|\}\}|\$\{/, 'template token'],
    [/Founding Member|Founding Access|free during beta|Beta access/i, 'Founding / free-during-Beta promise'],
    [/\p{Extended_Pictographic}/u, 'emoji'],
    [/24\/7|within 8\s?h\b|\bP0\b|twitter\.com|linkedin\.com/i, 'claim the product cannot back up'],
  ]
  const FALSE_FEATURES = [
    [/Settings\s*(→|->|>)\s*Account/i, 'a "Settings → Account" path (there is no such page)'],
    [/Delete Account/i, 'a "Delete Account" button (there is none)'],
    [/(export|download) (all )?(of )?your data (from|in) (the )?(Settings|dashboard)/i, 'a self-serve data export (there is none)'],
  ]
  const OWN_EMAILS = new Set(Object.values(BUSINESS.emails))
  const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

  const retentionDays = new Set()
  for (const pol of retentionMod.RETENTION_POLICIES) retentionDays.add(pol.maxAgeDays)

  const dayNumbersFor = (slug) => {
    // "N days": the length of a plan (7, 30; a year is written "a year"), the grievance and privacy-request promises.
    const base = new Set([...plans.map((x) => x.duration_days).filter(Number.isFinite), ...plans.map((x) => catalog.accessDays(x)).filter(Number.isFinite), P.grievanceResolveDays, P.privacyRequestReplyDays])
    if (slug === 'privacy') for (const d of retentionDays) base.add(d)
    return base
  }

  for (const slug of LOADED) {
    const doc = MODS[slug]
    section(`${slug} — structure and hygiene`)
    check(typeof doc.slug === 'string' && doc.slug === slug, `${slug}: slug is "${slug}"`, `got ${doc.slug}`)
    check(typeof doc.title === 'string' && doc.title.length > 3, `${slug}: has a title`)
    check(typeof doc.summary === 'string' && doc.summary.length > 40, `${slug}: has a summary`)
    check(doc.updated === P.updated, `${slug}: updated date comes from business.js`, `got ${doc.updated}`)
    check(Array.isArray(doc.sections) && doc.sections.length >= 1, `${slug}: has sections`)
    const ids = [...sectionIds(doc), ...(doc.faq || []).map((s) => s.id)]
    check(new Set(ids).size === ids.length, `${slug}: section ids are unique`, ids.join(','))
    for (const s of [...(doc.sections || []), ...(doc.faq || [])]) {
      check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id || ''), `${slug}: section id "${s.id}" is a clean anchor`)
      check(typeof s.heading === 'string' && s.heading.trim().length > 2, `${slug}/${s.id}: has a heading`)
      check(Array.isArray(s.blocks) && s.blocks.length > 0, `${slug}/${s.id}: has content`)
      for (const [bi, b] of (s.blocks || []).entries()) {
        const where = `${slug}/${s.id} block ${bi}`
        if (b.type === 'p') check(typeof b.text === 'string' && b.text.trim().length > 0, `${where}: paragraph has text`)
        else if (b.type === 'ul' || b.type === 'ol') check(Array.isArray(b.items) && b.items.length > 0 && b.items.every((i) => typeof i === 'string' && i.trim()), `${where}: list has items`)
        else if (b.type === 'table') check(Array.isArray(b.head) && b.head.length >= 2 && Array.isArray(b.rows) && b.rows.length > 0 && b.rows.every((r) => Array.isArray(r) && r.length === b.head.length && r.every((c) => typeof c === 'string' && c.trim())), `${where}: table rows match the header`)
        else check(false, `${where}: unknown block type "${b.type}"`)
      }
    }

    // The small cards under the heading ("at a glance"): each one leads to a real section and uses an icon the page can draw.
    if (['terms', 'privacy', 'refund', 'shipping', 'cookies'].includes(slug)) check(Array.isArray(doc.glance) && doc.glance.length > 0, `${slug}: has "at a glance" cards`)
    if (doc.glance !== undefined) {
      const glance = doc.glance
      check(Array.isArray(glance) && glance.length >= 3 && glance.length <= 4, `${slug}: has 3 or 4 "at a glance" cards`, `got ${glance?.length}`)
      const titles = (glance || []).map((g) => g.title)
      check(new Set(titles).size === titles.length, `${slug}: the glance cards have different titles`, titles.join(' | '))
      for (const g of glance || []) {
        check(typeof g.title === 'string' && g.title.trim().length > 3 && g.title.length <= 48, `${slug}: glance card "${g.title}" has a short title`)
        check(typeof g.text === 'string' && g.text.trim().length > 15 && g.text.length <= 140, `${slug}: glance card "${g.title}" has one short sentence`, g.text)
        check((shared?.GLANCE_ICONS || []).includes(g.icon), `${slug}: glance card "${g.title}" uses an icon the page can draw`, `got ${g.icon}`)
        check(sectionIds(doc).includes(g.to), `${slug}: glance card "${g.title}" leads to a real section`, `got #${g.to}`)
      }
    }

    const texts = textsOf(doc)
    for (const { where, text } of texts) {
      for (const [re, name] of FORBIDDEN_WORDS) if (re.test(markup.stripInline(text))) check(false, `${slug}: no ${name}`, `${where}: ${text.slice(0, 100)}`)
      for (const [re, name] of FALSE_FEATURES) if (re.test(text)) check(false, `${slug}: does not promise ${name}`, `${where}: ${text.slice(0, 100)}`)
      // markup must be fully valid: after the tokenizer takes out bold and links, no bracket or asterisk may be left over
      const leftovers = markup.parseInline(text).filter((t) => t.type === 'text').map((t) => t.text).join('')
      if (/\*\*|\]\(|\[|\]|<|>/.test(leftovers)) check(false, `${slug}: markup is well formed`, `${where}: ${text.slice(0, 100)}`)
    }
    check(true, `${slug}: no placeholder words, emoji, false features or broken markup`)

    // links
    for (const { where, text } of texts) {
      for (const { label, href } of markup.extractLinks(text)) {
        check(label.trim().length > 0, `${slug}: link text is not empty`, where)
        if (href.startsWith('/')) {
          const [pathPart, frag] = href.split('#')
          const clean = pathPart.split('?')[0] || '/'
          check(routeExists(clean), `${slug}: link ${href} points to a page that exists`, where)
          if (frag) {
            const target = MODS[clean.replace(/^\//, '')]
            if (clean === '/pricing') check(['plans', 'video-interview', 'extra-voice-interview', 'compare', 'faq'].includes(frag), `${slug}: ${href} uses a known pricing anchor`, where)
            else if (target) check(sectionIds(target).includes(frag), `${slug}: ${href} points to a real section`, where)
            else check(false, `${slug}: ${href} has an anchor on a page without known sections`, where)
          }
        } else if (href.startsWith('mailto:')) {
          const addr = href.slice(7).split('?')[0]
          check(OWN_EMAILS.has(addr), `${slug}: mailto ${addr} is one of our addresses`, where)
        } else if (href.startsWith('https://')) {
          let ok = false
          try { ok = !!new URL(href).hostname.includes('.') } catch { ok = false }
          check(ok, `${slug}: ${href} is a valid https link`, where)
        } else {
          check(false, `${slug}: link ${href} must be /path, mailto: or https://`, where)
        }
      }
    }

    // emails in plain text
    for (const { where, text } of texts) {
      for (const e of markup.stripInline(text).match(EMAIL_RE) || []) check(OWN_EMAILS.has(e), `${slug}: email ${e} is one of ours`, where)
    }

    // prices
    const allowedPrices = new Set([...plans.map((p) => fmt(p.price_paise)), fmt(catalog.VOICE_PACK.price_paise)])
    for (const { where, text } of texts) {
      for (const m of markup.stripInline(text).match(/₹\s?[\d,]+(?:\.\d+)?/g) || []) {
        check(allowedPrices.has(m.replace(/\s/g, '')), `${slug}: price ${m} is a catalog price`, where)
      }
    }

    // numbers followed by a unit must be one of the policy numbers
    const plain = markup.stripInline(texts.map((t) => t.text).join('\n'))
    const days = dayNumbersFor(slug)
    for (const m of plain.matchAll(/(\d+)\s*-?\s*hours?\b/gi)) check([P.repeatRefundHours, P.grievanceAckHours].includes(Number(m[1])), `${slug}: "${m[0]}" is a policy number`)
    // "working days" are the one kind of day the pages use for support, refunds and credit; "business days" is not used any more.
    for (const m of plain.matchAll(/(\d+)(?:\s+to\s+(\d+))?\s+working\s+days?\b/gi)) {
      check([P.refundWindowWorkingDays, P.supportReplyWorkingDays, P.refundCreditWorkingDays].includes(Number(m[1])) && !m[2], `${slug}: "${m[0]}" is a policy number`)
    }
    check(!/business\s+days?/i.test(plain), `${slug}: says "working days", never "business days" (one word for one thing)`)
    for (const m of plain.matchAll(/(\d+)\s*-?\s*days?\b/gi)) check(days.has(Number(m[1])), `${slug}: "${m[0]}" is a policy number`)
    for (const m of plain.matchAll(/(\d+)\s*minutes?\b/gi)) check(Number(m[1]) === P.activationCheckMinutes, `${slug}: "${m[0]}" is a policy number`)
    for (const m of plain.matchAll(/(\d+)\s*%/g)) check(Number(m[1]) === P.lightUsePercent, `${slug}: "${m[0]}" is a policy number`)
    const aheadMonths = Math.round(catalog.MAX_PASS_AHEAD_DAYS / 30.4)
    for (const m of plain.matchAll(/(\d+)\s*months?\b/gi)) check([P.liabilityCapMonths, aheadMonths].includes(Number(m[1])), `${slug}: "${m[0]}" is a policy number`)
    for (const m of plain.matchAll(/(\d+)\s*years?\b/gi)) check(Number(m[1]) === P.minAge, `${slug}: "${m[0]}" is a policy number`)
  }

  // -------------------------------------------------------------------------------------------------------------------
  const requireSections = (slug, wanted) => {
    const doc = MODS[slug]
    if (!doc) return
    const have = new Set([...sectionIds(doc), ...((doc.faq || []).map((s) => s.id))])
    for (const id of wanted) check(have.has(id), `${slug}: has the "${id}" section`)
  }
  const has = (slug, re, label) => { if (MODS[slug]) check(re.test(plainOf(MODS[slug])), `${slug}: ${label}`, String(re)) }
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const grievanceBlock = (slug) => {
    const doc = MODS[slug]
    if (!doc) return
    const t = sectionText(doc, 'grievance-officer')
    check(t.length > 0, `${slug}: has the Grievance Officer section`)
    check(/Grievance Officer/.test(t), `${slug}: Grievance Officer section names the role`)
    check(t.includes(BUSINESS.grievanceOfficer.email), `${slug}: Grievance Officer section shows ${BUSINESS.grievanceOfficer.email}`)
    check(new RegExp(`${P.grievanceAckHours} hours`).test(t), `${slug}: Grievance Officer section promises acknowledgement in ${P.grievanceAckHours} hours`)
    check(new RegExp(`${P.grievanceResolveDays} days`).test(t), `${slug}: Grievance Officer section promises resolution in ${P.grievanceResolveDays} days`)
    if (BUSINESS.grievanceOfficer.name) check(t.includes(BUSINESS.grievanceOfficer.name), `${slug}: Grievance Officer section shows the officer's name`)
  }

  section('terms — what it must say')
  requireSections('terms', ['agreement', 'eligibility', 'accounts', 'service', 'ai', 'acceptable-use', 'your-content', 'plans-and-payments', 'cancellation', 'intellectual-property', 'third-party-services', 'disclaimers', 'liability', 'indemnity', 'suspension-termination', 'changes', 'governing-law', 'grievance-officer', 'contact'])
  has('terms', new RegExp(`at least ${P.minAge} years`), `says users must be at least ${P.minAge}`)
  has('terms', /Clerk/, 'names Clerk as the sign-in provider')
  has('terms', /not the employer|not an employer/i, 'says we are not the employer')
  has('terms', /recruiter/i, 'says we are not a recruiter')
  has('terms', /company'?s own (career )?(portal|site|website)|company career portal|company'?s own career/i, 'says applying on a company portal happens on that company\'s site')
  has('terms', /public company career pages and job boards/i, 'says where listings come from')
  has('terms', /simulation/i, 'calls the interview a simulation')
  has('terms', /AI interviewer/i, 'says the interviewer is AI')
  has('terms', /can be wrong/i, 'says AI output can be wrong')
  has('terms', /Razorpay/, 'names Razorpay as the payment processor')
  if (PASSES) {
    has('terms', /One payment, no renewal/, 'passes: says a paid plan is one payment and does not renew')
    has('terms', /nothing to cancel/i, 'passes: says there is nothing to cancel')
    has('terms', /does not renew/i, 'passes: says the plans do not renew')
    has('terms', /Adding time, or changing plan/, 'passes: explains adding time and changing plan')
    has('terms', /do not keep your card or UPI details/i, 'passes: says no card or UPI details are kept for charging again')
    has('terms', /not from the day you pay/i, 'says allowances follow the calendar month, not the day of payment')
    check(!/Cancel renewal|Renews automatically/i.test(plainOf(MODS.terms || { title: '', summary: '', sections: [] })), 'passes: the Terms never tell people to cancel a renewal that does not exist')
  } else {
    has('terms', /renew automatically/i, 'subscriptions: says paid plans renew automatically')
    has('terms', /Renews automatically until you cancel/, 'subscriptions: the plans table says they renew until cancelled')
  }
  has('terms', new RegExp(`${esc(fmt(planOf('trial_pass').price_paise))}`), 'quotes the Trial Pass price')
  has('terms', /one-time/i, 'says the Trial Pass is one-time')
  has('terms', /does not renew/i, 'says the Trial Pass does not renew')
  has('terms', /first day of each (calendar )?month/i, 'says allowances reset on the first day of each month')
  has('terms', /do not roll over/i, 'says allowances do not roll over')
  has('terms', new RegExp(`${esc(fmt(catalog.VOICE_PACK.price_paise))}`), 'quotes the extra voice interview price')
  has('terms', /no cash value/i, 'says the voice credit has no cash value')
  has('terms', /transferred|not transferable/i, 'says the voice credit is not transferable')
  if (!PASSES) has('terms', /Settings\s*→\s*Billing\s*→\s*"?Cancel renewal"?/, 'subscriptions: tells users where to cancel: Settings → Billing → Cancel renewal')
  has('terms', /electronic record/i, 'says the Terms are an electronic record (IT Act, 2000)')
  has('terms', /Cookie Policy/, 'lists the Cookie Policy among the policies that are part of the Terms')
  has('terms', /unused (part|days)[^.]*counted by the day|counted by the day/i, 'promises a refund of the unused part when we end access or take a feature away')
  has('terms', /only to the extent that you caused them/i, 'limits the indemnity to what the user caused')
  has('terms', new RegExp(`${P.liabilityCapMonths} months`), 'caps liability at fees paid in the last 3 months')
  has('terms', /governed by the laws of India/i, 'is governed by Indian law')
  has('terms', /Bengaluru, Karnataka/, 'names the Bengaluru courts')
  has('terms', /consumer/i, 'keeps consumer rights')
  grievanceBlock('terms')
  if (MODS.terms) {
    const links = textsOf(MODS.terms).flatMap((t) => markup.extractLinks(t.text).map((l) => l.href))
    check(links.some((h) => h.startsWith('/refund')), 'terms: links to the refund policy')
    check(links.some((h) => h.startsWith('/privacy')), 'terms: links to the privacy policy')
    check(links.some((h) => h.startsWith('/pricing')), 'terms: links to the pricing page')
    check(links.some((h) => h.startsWith('/shipping')), 'terms: links to the delivery policy')
    check(links.some((h) => h.startsWith('/cookies')), 'terms: links to the cookie policy')
  }

  section('refund — what it must say')
  requireSections('refund', ['cancel', 'duplicate-or-wrong-charge', 'first-payment', 'renewal', 'trial-pass', 'voice-pack', 'technical-faults', 'we-end-access', 'how-to-ask', 'disagree', 'chargebacks', 'contact'])
  if (PASSES) {
    requireSections('refund', ['cancel'])
    has('refund', /Nothing renews/, 'passes: says nothing renews')
    has('refund', /nothing to cancel/i, 'passes: says there is nothing to cancel')
    has('refund', /ends by itself/i, 'passes: says a plan ends by itself on its end date')
    has('refund', /Time you added/, 'passes: covers time added to a running plan')
    has('refund', /bought again/i, 'passes: covers a plan bought again')
    check(!MODS.refund?.sections.some((x) => x.id === 'failed-renewals'), 'passes: there is no "failed renewals" section when nothing renews')
    check(!/Cancel renewal/.test(plainOf(MODS.refund || { title: '', summary: '', sections: [] })), 'passes: the refund policy never tells people to cancel a renewal that does not exist')
  } else {
    requireSections('refund', ['failed-renewals'])
    has('refund', /Settings\s*→\s*Billing\s*→\s*"?Cancel renewal"?/, 'subscriptions: tells users where to cancel')
    has('refund', /end of (the|your) (paid )?(billing )?period/i, 'subscriptions: says cancelling takes effect at the end of the paid period')
    has('refund', /RBI/, 'subscriptions: mentions that recurring-payment notices follow RBI rules')
    has('refund', /Razorpay/, 'subscriptions: mentions Razorpay for retries and notices')
  }
  has('refund', /A working day is Monday to Friday, excluding public holidays in India/, 'defines a working day')
  has('refund', /day after you paid|counted from the next working day/i, 'says how working days are counted from the payment')
  has('refund', /Reserve Bank of India/, 'refers to the Reserve Bank of India rules for failed payments that left the account')
  has('refund', /Grievance Officer/, 'sends an unresolved refund complaint to the Grievance Officer')
  has('refund', /consumer commission/i, 'keeps the right to approach a consumer commission')
  has('refund', /full refund/i, 'offers a full refund in the clear cases')
  has('refund', /twice|duplicate/i, 'covers duplicate charges')
  has('refund', /did not activate/i, 'covers a payment where the plan did not activate')
  has('refund', new RegExp(`${P.refundWindowWorkingDays} working days`), 'states the 7 working day window')
  has('refund', new RegExp(`${P.lightUsePercent}%`), 'states the 10% usage limit')
  has('refund', /text, voice or video interview/i, 'says starting an interview ends first-payment eligibility')
  has('refund', new RegExp(`${P.repeatRefundHours} hours`), 'states the 48-hour window for a repeat purchase')
  has('refund', new RegExp(esc(fmt(planOf('trial_pass').price_paise))), 'quotes the Trial Pass price')
  has('refund', /not refundable|non-refundable/i, 'says the Trial Pass is not refundable')
  has('refund', new RegExp(esc(fmt(catalog.VOICE_PACK.price_paise))), 'quotes the voice pack price')
  has('refund', /unused/i, 'says an unused voice pack can be refunded')
  has('refund', /restore/i, 'says a failed interview restores the credit')
  has('refund', /technical fault/i, 'names technical faults')
  has('refund', /returns to the Free plan|back to the Free plan/i, 'says the account returns to Free when a plan ends')
  has('refund', /data stays|keep your data|stays in your account/i, 'says data stays when a plan ends')
  has('refund', /Razorpay/, 'mentions Razorpay')
  has('refund', new RegExp(`${P.supportReplyWorkingDays} working days`), 'replies within 2 working days')
  has('refund', new RegExp(`within ${P.refundCreditWorkingDays} working days of our approval`), 'says an approved refund normally reaches the payer within 7 working days')
  has('refund', /full amount you paid/i, 'refunds the full amount paid')
  has('refund', /original payment method/i, 'refunds go to the original payment method')
  has('refund', new RegExp(esc(BUSINESS.emails.billing)), 'asks users to email billing')
  has('refund', /payment ID/i, 'asks for the payment ID')
  has('refund', /chargeback|dispute/i, 'covers chargebacks')

  section('shipping — what it must say')
  requireSections('shipping', ['digital-service', 'delivery-time', 'not-active', 'availability', 'contact'])
  has('shipping', /nothing is shipped/i, 'says nothing is shipped')
  has('shipping', /electronically/i, 'says access is delivered electronically')
  has('shipping', /no (shipping|delivery)( or (shipping|delivery))? charges/i, 'says there are no delivery charges')
  has('shipping', new RegExp(`${P.activationCheckMinutes} minutes`), 'gives the 30-minute activation check')
  has('shipping', new RegExp(esc(BUSINESS.emails.billing)), 'asks users to email billing')
  has('shipping', /refund/i, 'offers a refund if it cannot be fixed')
  has('shipping', new RegExp(`${P.supportReplyWorkingDays} working days`), 'replies within 2 working days')
  if (PASSES) has('shipping', /Nothing renews/, 'passes: says a paid plan runs for the period bought and nothing renews')

  section('cookies — what it must say, and that it matches the code that loads the tools')
  requireSections('cookies', ['what-they-are', 'essential', 'analytics', 'marketing', 'payments', 'without-cookies', 'your-choices', 'contact'])
  has('cookies', /Clerk/, 'names Clerk for sign-in cookies')
  has('cookies', /local storage/i, 'says the cookie choice is kept in local storage')
  has('cookies', /Google Analytics 4/, 'names Google Analytics 4')
  has('cookies', /Microsoft Clarity/, 'names Microsoft Clarity')
  has('cookies', /anonymise/i, 'says Google Analytics anonymises IP addresses')
  has('cookies', /only if you accept|unless you accept/i, 'says analytics load only after consent')
  has('cookies', /Razorpay/, 'discloses the payment window')
  has('cookies', /"Cookie settings" link at the bottom of every page/, 'tells people where to change their choice: the Cookie settings link in the footer')
  has('cookies', /Sentry/, 'discloses error monitoring')
  has('cookies', /whether or not you accept/i, 'is honest that visit records and error monitoring do not depend on the choice')
  has('cookies', /hash/i, 'says only a one-way hash of the IP address is kept')
  has('cookies', /We do not use marketing or advertising cookies/i, 'says there are no marketing cookies')
  has('cookies', new RegExp(esc(BUSINESS.emails.privacy)), 'gives the privacy email')
  if (MODS.cookies) {
    const NOT_USED = /Plausible|PostHog|Mixpanel|Hotjar|Facebook|Meta Pixel|LinkedIn Insight|Segment|Amplitude/i
    const m = plainOf(MODS.cookies).match(NOT_USED)
    check(!m, 'cookies: names no tracking tool we do not load', m ? `found "${m[0]}"` : '')
    check(!/shield icon|Settings\s*(→|->)/i.test(plainOf(MODS.cookies)), 'cookies: does not point to a control that does not exist (a shield icon, a Settings switch)')
    // The page says analytics wait for consent and Sentry does not: check the loader really works that way.
    const loader = read('packages/ui/analytics/AnalyticsProviders.jsx') || ''
    check(/allowAnalytics\s*&&\s*gaId/.test(loader), 'cookies: Google Analytics loads only when analytics are allowed (AnalyticsProviders.jsx)')
    check(/allowAnalytics\s*&&\s*clarityId/.test(loader), 'cookies: Microsoft Clarity loads only when analytics are allowed (AnalyticsProviders.jsx)')
    check(/sentryDsn\s*&&/.test(loader) && !/allowAnalytics[^\n]*sentry/i.test(loader), 'cookies: Sentry does not wait for the analytics choice (AnalyticsProviders.jsx)')
    const banner = read('packages/ui/consent/CookieConsent.jsx') || ''
    check(/const rejectAll[^\n]*analytics:\s*false/.test(banner) && /onClick=\{rejectAll\}\s+className="[^"]*"\s+aria-label="Dismiss"/.test(banner), 'cookies: closing the banner counts as Reject (CookieConsent.jsx)')
    check(/localStorage\.setItem\(LS_KEY/.test(banner), 'cookies: the choice is saved in local storage (CookieConsent.jsx)')
    check(/export function openCookieSettings/.test(banner) && /ncj:open-cookie-settings/.test(banner), 'cookies: the banner file can be reopened from anywhere (openCookieSettings)')
    check(/location\.reload\(\)/.test(banner), 'cookies: turning analytics off reloads the page so the tools really stop (CookieConsent.jsx)')
    const button = read('components/billing/razorpay-checkout-button.jsx') || ''
    check(/checkout\.razorpay\.com/.test(button) && /handleClick[\s\S]*await loadCheckoutScript\(\)/.test(button), 'cookies: the Razorpay script loads only when someone starts to pay (razorpay-checkout-button.jsx)')
    const app = read('app/cookies/page.jsx') || ''
    check(/PolicyPage/.test(app) && /policies\/cookies/.test(app), 'cookies: the page draws the policy module')
  }

  section('privacy — what it must say')
  requireSections('privacy',['about', 'data-we-collect', 'how-we-use', 'service-providers', 'audio-video', 'retention', 'cookies', 'security', 'transfers', 'your-rights', 'children', 'changes', 'grievance-officer', 'contact'])
  has('privacy', /Digital Personal Data Protection Act, 2023/, 'refers to the DPDP Act 2023')
  has('privacy', /"Cookie settings" link at the bottom of every page/, 'tells people where to change their analytics choice')
  if (PASSES) {
    has('privacy', /do not keep your card or UPI details for charging you again/i, 'passes: says no card or UPI details are kept for charging again')
    check(!/subscription IDs?/i.test(plainOf(MODS.privacy || { title: '', summary: '', sections: [] })), 'passes: does not claim to hold subscription IDs')
    has('privacy', /process refunds/i, 'passes: says Razorpay processes refunds (not renewals)')
  } else {
    has('privacy', /manage renewals and refunds/i, 'subscriptions: says Razorpay manages renewals and refunds')
  }
  has('privacy', /Information Technology Act, 2000/, 'refers to the IT Act 2000')
  has('privacy', /do not (keep|store) the original/i, 'says the original resume file is not kept')
  has('privacy', /AES-256-GCM/, 'names the real encryption')
  has('privacy', /HTTPS/, 'mentions HTTPS')
  has('privacy', /do not sell/i, 'says we do not sell data')
  has('privacy', /consent/i, 'explains consent as the basis')
  has('privacy', /\/cookies|Cookie Policy/i, 'points to the cookie policy')
  has('privacy', /Sentry/, 'discloses error monitoring')
  has('privacy', /do(es)? not depend on your (cookie )?choice|whether or not you (accept|allow)/i, 'is honest that some monitoring does not depend on the cookie choice')
  has('privacy', /hash/i, 'says only a one-way hash of the IP address is kept')
  has('privacy', new RegExp(esc(BUSINESS.emails.privacy)), 'gives the privacy email')
  has('privacy', new RegExp(`${P.privacyRequestReplyDays} days`), 'answers rights requests within 30 days')
  has('privacy', /no (self-service|self-serve)|do not (yet )?have a (self-service|self-serve)|not (yet )?a (self-service|self-serve)/i, 'is honest that there is no self-serve export or delete button')
  has('privacy', new RegExp(`${P.minAge}`), 'states the minimum age')
  has('privacy', /outside India/i, 'says some processing happens outside India')
  has('privacy', /Clerk[^.]*profile picture/i, 'says Clerk holds the profile picture (the Settings photo picker keeps the photo with Clerk, not in our own database)')
  has('privacy', /recording/i, 'covers recordings')
  has('privacy', /transcript/i, 'covers transcripts')
  has('privacy', /delete a recording|deleting a recording|delete any recording|delete the recording/i, 'says a recording can be deleted on request')
  has('privacy', /Simli/, 'names Simli')
  has('privacy', /OpenAI/, 'names OpenAI')

  // The details asked for at first sign-in (the welcome step), the record of what people agreed to, and the offers choice. Every promise
  // below is checked against the code that keeps it, so the page cannot say something the app does not do.
  has('privacy', /Your details\./, 'has a "Your details" entry in what we collect')
  has('privacy', /full name/i, 'says the app asks for a full name')
  has('privacy', /mobile number/i, 'says the app asks for a mobile number')
  has('privacy', /Both are required to use the app/, 'says the name and the mobile number are both required')
  has('privacy', /record of what you agreed to/i, 'says what the person agreed to is recorded')
  has('privacy', /date and the version of the wording/i, 'says each agreement is recorded with its date and the version of the wording')
  has('privacy', /offers? (and product news )?by email/i, 'covers offers by email')
  has('privacy', /never ticked for you/i, 'says the offers box is never ticked for the person')
  has('privacy', /only if you said yes/i, 'says offers are sent only to people who said yes')
  has('privacy', /do not use it for offers/i, 'says the mobile number is not used for offers')
  has('privacy', /Settings, under Profile/, 'says where to change the name, mobile number and offers choice')
  if (MODS.privacy) {
    const settings = code('app/(dashboard)/settings/page.jsx') || ''
    check(/key:\s*'profile',\s*label:\s*'Profile'/.test(settings) && /<YourDetailsCard\s*\/>/.test(settings), 'privacy: Settings has a Profile tab that shows the "Your details" card')
    const card = code('packages/ui/welcome/YourDetailsCard.jsx') || ''
    check(/id="details-name"/.test(card) && /id="details-phone"/.test(card) && /id="details-offers"/.test(card), 'privacy: the card lets people change their name, mobile number and offers choice')
    const gate = code('packages/ui/welcome/WelcomeGate.jsx') || ''
    check(/id="welcome-name"/.test(gate) && /id="welcome-phone"/.test(gate) && /id="welcome-terms"/.test(gate) && /id="welcome-offers"/.test(gate), 'privacy: the welcome step asks for a name, a mobile number, the Terms tick and the offers tick')
    check(/useState\(\{[^}]*offers_opt_in:\s*OFFERS_DEFAULT_TICKED/.test(gate), 'privacy: the welcome step starts the offers box from OFFERS_DEFAULT_TICKED')
    const wording = code('services/users/consent-wording.js') || ''
    check(/OFFERS_DEFAULT_TICKED\s*=\s*false/.test(wording), 'privacy: the offers box is never ticked for the person (OFFERS_DEFAULT_TICKED is false)')
    const termsDoc = MODS.terms
    if (termsDoc) check(/tick a box agreeing to these Terms/i.test(sectionText(termsDoc, 'accounts')) && /Privacy Policy/.test(sectionText(termsDoc, 'accounts')), 'terms: the account section describes the first-sign-in agreement')
  }
  grievanceBlock('privacy')
  if (MODS.privacy) {
    const providerSection = MODS.privacy.sections.find((s) => s.id === 'service-providers')
    const table = (providerSection?.blocks || []).find((b) => b.type === 'table')
    check(!!table, 'privacy: the service-providers section has a table')
    const names = (table?.rows || []).map((r) => markup.stripInline(r[0]).trim())
    const EXPECTED = ['Clerk', 'MongoDB Atlas', 'Render', 'OpenAI', 'Google Gemini', 'Simli', 'Razorpay', 'Resend', 'Sentry', 'Google Analytics 4', 'Microsoft Clarity']
    check(JSON.stringify([...names].sort()) === JSON.stringify([...EXPECTED].sort()), 'privacy: lists exactly the integrated service providers', `got ${names.join(', ')}`)
    const NOT_INTEGRATED = /Cloudflare|\bR2\b|Amazon|\bAWS\b|\bS3\b|Backblaze|Stripe|PayPal|PhonePe|Paytm|Cashfree|Twilio|SendGrid|Mailchimp|Mixpanel|Segment|Amplitude|Hotjar|Plausible|PostHog|Facebook|Meta Pixel|LinkedIn Insight|Anthropic|ElevenLabs|Deepgram|HeyGen|D-ID/i
    const m = plainOf(MODS.privacy).match(NOT_INTEGRATED)
    check(!m, 'privacy: names no provider we do not use', m ? `found "${m[0]}"` : '')
    const src = read('packages/seo/policies/privacy.js') || ''
    check(/retention\.policy/.test(src) && /RETENTION_POLICIES/.test(src), 'privacy: retention periods are read from services/maintenance/retention.policy.js, not retyped')
    const personal = ['visits', 'ai_usage', 'client_errors', 'perf_samples', 'audit_logs', 'ats_report_cache']
    for (const c of personal) {
      const pol = retentionMod.RETENTION_POLICIES.find((x) => x.collection === c)
      check(!!pol, `privacy: retention policy for ${c} exists in code`)
      if (pol) check(new RegExp(`${pol.maxAgeDays} days`).test(sectionText(MODS.privacy, 'retention')), `privacy: retention section states ${pol.maxAgeDays} days (${c})`)
    }
    check(/until you (ask us to )?delete|until you ask/i.test(sectionText(MODS.privacy, 'retention')), 'privacy: account data is kept until deletion is requested')
    check(/not (yet )?set an automatic|no automatic deletion/i.test(sectionText(MODS.privacy, 'audio-video') + sectionText(MODS.privacy, 'retention')), 'privacy: is honest that recordings have no automatic deletion date yet')
  }

  section('contact — what it must say')
  requireSections('contact', ['support-hours', 'before-you-write', 'grievance-officer', 'policies'])
  grievanceBlock('contact')
  if (MODS.contact) {
    check(Array.isArray(MODS.contact.channels) && MODS.contact.channels.length >= 8, 'contact: has the channel cards')
    const chanEmails = new Set((MODS.contact.channels || []).map((c) => c.email))
    for (const key of ['support', 'billing', 'privacy', 'grievance', 'security', 'teams', 'partners', 'press', 'hello']) {
      check(chanEmails.has(BUSINESS.emails[key]), `contact: has a card for ${BUSINESS.emails[key]}`)
    }
    for (const c of MODS.contact.channels || []) {
      check(OWN_EMAILS.has(c.email), `contact: card email ${c.email} is ours`)
      check(typeof c.label === 'string' && typeof c.who === 'string' && typeof c.reply === 'string' && c.reply.length > 5, `contact: card "${c.label}" has a label, a description and a reply time`)
    }
    check(plainOf(MODS.contact).includes(P.supportHours), 'contact: shows the support hours')
    check(new RegExp(`${P.supportReplyWorkingDays} working days`).test(plainOf(MODS.contact)), 'contact: says replies come within 2 working days')
    if (BUSINESS.operator.phone) check(plainOf(MODS.contact).includes(BUSINESS.operator.phone), 'contact: shows the phone number once there is one')
    else check(/no (phone|telephone)/i.test(plainOf(MODS.contact)), 'contact: is clear that there is no phone support while there is no phone number')
    const hasOperator = !!MODS.contact.sections.find((s) => s.id === 'operator-details')
    const opKnown = !!BUSINESS.operator.legalName
    check(hasOperator === opKnown, 'contact: the operator block appears exactly when the legal name is known', `block=${hasOperator} legalName=${opKnown}`)
    const faq = markup.faqFromSections(MODS.contact.faq)
    check(faq.length >= 5 && faq.every((f) => f.q.endsWith('?') && f.a.length > 20), 'contact: the FAQ has at least 5 questions with real answers')
    check(markup.stripInline(JSON.stringify(faq)).includes(BUSINESS.emails.security), 'contact: the FAQ says how to report a security problem')
  }

  section('pricing FAQ — what it must say')
  requireSections('pricing-faq', ['what-is-an-ai-action', 'at-the-limit', 'text-vs-voice', 'yearly-vs-monthly', 'renewals', 'refunds', 'taxes', 'payment-methods', 'free-plan', 'trial-pass', 'extra-voice'])
  if (PASSES) requireSections('pricing-faq', ['adding-time'])
  else check(!MODS['pricing-faq']?.sections.some((x) => x.id === 'adding-time'), 'subscriptions: there is no "adding time" question when plans renew')
  if (MODS['pricing-faq']) {
    const doc = MODS['pricing-faq']
    const whole = plainOf({ sections: doc.sections, title: '', summary: '' })
    check(whole.includes('Prices are in Indian rupees and include applicable taxes, if any'), 'pricing FAQ: has the exact tax line')
    for (const w of ['UPI', 'cards', 'netbanking', 'wallets', 'Razorpay']) check(whole.includes(w), `pricing FAQ: payment methods mention ${w}`)
    check(/language model/i.test(sectionText(doc, 'what-is-an-ai-action')), 'pricing FAQ: explains an AI action as a language-model request')
    for (const w of ['resume', 'cover letter', 'LinkedIn', 'coach']) check(new RegExp(w, 'i').test(sectionText(doc, 'what-is-an-ai-action')), `pricing FAQ: AI action list mentions ${w}`)
    check(/text interviews? and video interviews? are (counted|separate)|separate (monthly )?allowance/i.test(sectionText(doc, 'what-is-an-ai-action') + sectionText(doc, 'text-vs-voice')), 'pricing FAQ: says text and video interviews have separate allowances')
    check(/first day of (the )?next month|resets? on the first day/i.test(sectionText(doc, 'at-the-limit')), 'pricing FAQ: says allowances reset on the first day of the month')
    check(/never charge|not charge|no extra charge/i.test(sectionText(doc, 'at-the-limit')), 'pricing FAQ: says going over a limit costs nothing extra')
    check(sectionText(doc, 'at-the-limit').includes(fmt(catalog.VOICE_PACK.price_paise)), 'pricing FAQ: mentions the extra video interview price at the limit')
    // per-plan interview allowances must match the catalog exactly
    const tv = sectionText(doc, 'text-vs-voice')
    for (const p of plans) {
      const l = catalog.planLimits(p)
      const line = tv.split('\n').find((x) => x.startsWith(p.name))
      check(!!line, `pricing FAQ: text-vs-voice has a line for ${p.name}`)
      if (line) {
        check(l.textInterviews === 0 ? /no text/i.test(line) : hasNum(line, l.textInterviews), `pricing FAQ: ${p.name} line shows ${l.textInterviews} text interviews`, line)
        check(l.voiceInterviews === 0 ? /no video/i.test(line) : hasNum(line, l.voiceInterviews), `pricing FAQ: ${p.name} line shows the video allowance`, line)
      }
    }
    const yv = sectionText(doc, 'yearly-vs-monthly')
    for (const n of [py.aiActions, py.textInterviews, py.voiceInterviews, pm.aiActions, pm.textInterviews, pm.voiceInterviews, by.aiActions, by.textInterviews, by.voiceInterviews]) check(yv.includes(String(n)), `pricing FAQ: yearly-vs-monthly quotes ${n}`)
    check(/lower/i.test(yv) && /Premium Yearly/.test(yv), 'pricing FAQ: says Premium Yearly has lower limits, plainly')
    // Each yearly plan is compared with its monthly twin the way the numbers really compare. "The same" next to a lower line, or "lower" when
    // everything is equal, would be a false sentence on a pricing page. A heading that names the lines names exactly the lines that differ.
    {
      const KEYS = ['aiActions', 'textInterviews', 'voiceInterviews']
      const NOUN = { aiActions: 'AI action', textInterviews: 'text interview', voiceInterviews: 'video interview' }
      const paras = (doc.sections.find((x) => x.id === 'yearly-vs-monthly')?.blocks || []).map((b) => markup.stripInline(b.text))
      for (const [yc, mc] of [['basic_yearly', 'basic_monthly'], ['premium_yearly', 'premium_monthly']]) {
        const yl = limits(yc); const ml = limits(mc)
        const para = paras.find((t) => t.startsWith(planOf(yc).name)) || ''
        const first = para.split('. ')[0]
        const differing = KEYS.filter((k) => yl[k] !== ml[k])
        const allLower = differing.every((k) => yl[k] < ml[k])
        check(!!para, `pricing FAQ: has a paragraph about ${planOf(yc).name}`)
        if (!para) continue
        if (!differing.length) {
          check(/has the same monthly allowances as/.test(first) && !/lower/i.test(para), `pricing FAQ: ${planOf(yc).name} is said to match ${planOf(mc).name} (it does)`, para)
        } else if (allLower && differing.length === KEYS.length) {
          check(/has lower monthly allowances than/.test(first) && !/same monthly allowances/.test(para), `pricing FAQ: ${planOf(yc).name} is said to be lower than ${planOf(mc).name} on every line (it is)`, para)
        } else if (allLower) {
          check(/has (a )?lower/.test(first) && !/same monthly allowances|lower monthly allowances/.test(para), `pricing FAQ: ${planOf(yc).name} is said to be lower only where it is`, para)
          for (const k of KEYS) check(first.includes(NOUN[k]) === differing.includes(k), `pricing FAQ: the ${planOf(yc).name} heading ${differing.includes(k) ? 'names' : 'does not name'} ${NOUN[k]}s`, first)
        } else {
          check(/different monthly allowances/.test(para), `pricing FAQ: ${planOf(yc).name} is said to differ from ${planOf(mc).name}`, para)
        }
        check(para.includes(planOf(mc).name) && /every month/.test(para), `pricing FAQ: ${planOf(yc).name} is set against ${planOf(mc).name}, month by month`)
        if (differing.length && allLower) check(para.includes(`choose ${planOf(mc).name}`), `pricing FAQ: ${planOf(yc).name} points the person who needs more to ${planOf(mc).name}`)
      }
    }
    check(/less than (twelve|12) /i.test(yv), 'pricing FAQ: says the yearly plans cost less than twelve monthly payments')
    const r = sectionText(doc, 'renewals')
    if (PASSES) {
      check(/^Do the plans renew automatically\?/.test(r) && /\bNo\./.test(r) && /nothing to cancel/i.test(r) && /one-time/i.test(r), 'pricing FAQ (passes): answers "No", says there is nothing to cancel and that the Trial Pass and voice interview are one-time')
      const adding = sectionText(doc, 'adding-time')
      check(/same plan again/i.test(adding) && /the day the running one ends/i.test(adding) && /about \d+ months/.test(adding), 'pricing FAQ (passes): explains adding time, when it starts and how far ahead')
    } else {
      check(/renew automatically/i.test(r) && /Cancel renewal/.test(r) && /does not renew/i.test(r), 'pricing FAQ (subscriptions): explains renewals, cancelling and the Trial Pass')
    }
    check(textsOf(doc).some((t) => /\]\(\/refund/.test(t.text)), 'pricing FAQ: links to the refund policy')
    check(textsOf(doc).some((t) => /\]\(\/terms/.test(t.text)), 'pricing FAQ: links to the terms')
    const fp = sectionText(doc, 'free-plan')
    // Free is read from the catalog: the AI tools it has (each with its own small number), the job searches, and what it leaves out.
    const freeCatalog = plans.find((p) => p.code === 'free')
    check(hasNum(fp, fl.jobSearches), `pricing FAQ: the Free plan section states ${fl.jobSearches} job searches`, fp)
    check(fl.textInterviews === 0 ? /does not include[^.]*text interviews/i.test(fp) : hasNum(fp, fl.textInterviews), 'pricing FAQ: the Free plan section matches the catalog on text interviews')
    check(fl.voiceInterviews === 0 ? /does not include[^.]*video interviews/i.test(fp) : hasNum(fp, fl.voiceInterviews), 'pricing FAQ: the Free plan section matches the catalog on video interviews')
    check(fl.pdfExports === 0 ? /does not include[^.]*PDF export/i.test(fp) : hasNum(fp, fl.pdfExports), 'pricing FAQ: the Free plan section matches the catalog on PDF export')
    const leftOut = fp.includes('does not include') ? fp.slice(fp.indexOf('does not include')) : ''
    const TOOL_WORDS = { resume_rewrite: /resume rewrite/i, cover_letter_generation: /cover letters/i, interview_preparation: /interview preparation/i, skill_gap_analysis: /skill-gap analysis/i, linkedin_analysis: /LinkedIn review/i, career_coach: /career coach/i }
    for (const [code, word] of Object.entries(TOOL_WORDS)) {
      const off = !freeCatalog.entitlements[code]?.enabled
      check(word.test(leftOut) === off, `pricing FAQ: the Free plan section lists ${code} as not included exactly when the catalog says so`)
    }
    // The Free plan's pool is larger than what its three capped tools can use. Anything that headlines the pool would make Free
    // look bigger than the paid Trial Pass, so the pages lead with the number of actions the plan really allows.
    const freePlan = plans.find((p) => p.code === 'free')
    const freeUsable = shared?.usableAiActions?.(freePlan)
    check(Number.isFinite(freeUsable) && freeUsable > 0 && freeUsable <= fl.aiActions, 'Free plan: usableAiActions() is a real number and never above the pool')
    // The Free plan is a few days, then the tools lock: the Free section says so, and says the same thing as the Terms.
    if (catalog.accessDays(freePlan)) {
      const days = shared.FREE_DAYS_TEXT
      check(!!days && fp.includes(days), `pricing FAQ: the Free plan section says it works for ${days} after sign-up`, fp)
      check(/lock/i.test(fp) && /still sign in|see everything you saved/i.test(fp), 'pricing FAQ: says the tools lock after the free days, and that signing in and saved work stay')
      check(/never charge you/i.test(fp), 'pricing FAQ: says nothing is charged unless the person chooses to buy')
      check(!/no time limit/i.test(fp), 'pricing FAQ: does not say the Free plan has no time limit')
      check(/already existed/i.test(fp), 'pricing FAQ: says when the days count for an account that already existed')
    }
    const tp = sectionText(doc, 'trial-pass')
    check(/video interview/i.test(tp) && !/does not include voice/i.test(tp), 'pricing FAQ: the Trial Pass section says it includes a video interview')
    check(hasNum(fp, freeUsable), 'pricing FAQ: the Free plan section states the number of AI actions the plan really allows')
    const freeCaps = shared?.cappedTools?.(freePlan) || []
    check(freeCaps.length > 0 && freeCaps.every((c) => fp.includes(c)), `pricing FAQ: the Free plan section names its capped tools with their numbers (${freeCaps.join(', ')})`)
    for (const p of plans.filter((x) => x.price_paise > 0)) check(shared?.usableAiActions?.(p) === catalog.planLimits(p).aiActions, `${p.name}: usable AI actions equal its pool (every tool draws on the pool without its own cap)`)
    const faq = markup.faqFromSections(doc.sections)
    check(faq.length === doc.sections.length && faq.every((f) => f.q.endsWith('?') && f.a.length > 15), 'pricing FAQ: every entry is a question with an answer (usable as FAQ markup)')
  }

  // -------------------------------------------------------------------------------------------------------------------
  section('billing mode — the pages describe what really happens')
  {
    const allText = LOADED.map((s) => plainOf(MODS[s])).join('\n')
    if (PASSES) {
      check(!/Renews automatically until you cancel|Cancel renewal|Paid every (month|year)/.test(allText), 'passes: no page says a plan renews or tells people to cancel a renewal')
      check(/Nothing renews/.test(allText) && /does not renew/i.test(allText), 'passes: the pages say nothing renews')
    } else {
      check(/Renews automatically until you cancel/.test(allText) && /Cancel renewal/.test(allText), 'subscriptions: the pages say the plans renew, and where to cancel')
      check(!/Nothing renews|nothing to cancel|One payment, no renewal/i.test(allText), 'subscriptions: no page claims that nothing renews')
    }
    // The wording must be the same whichever page a person reads: the 7 working day window appears on the refund page and in the FAQ.
    check(MODS.refund && MODS['pricing-faq'] && /7 working days/.test(plainOf(MODS.refund)) && /7 working days/.test(plainOf(MODS['pricing-faq'])), 'the refund window is stated the same way on the refund page and in the pricing questions')
  }

  // -------------------------------------------------------------------------------------------------------------------
  section('operator details')
  if (missing.length) {
    const msg = `operator details are still missing: ${missing.join(', ')}`
    if (STRICT) check(false, `NCJ_POLICY_STRICT=1: ${msg}`)
    else {
      check(true, `non-strict: ${msg}`)
      console.warn(`\nWARNING: ${msg}.\n         The pages say nothing about these until they are filled in packages/seo/business.js.\n         Razorpay and Indian e-commerce rules expect them. Re-run with NCJ_POLICY_STRICT=1 before going live.\n`)
    }
  } else {
    check(true, 'all operator details are filled in')
  }

  // The details the owner supplied really reach the public pages: who runs the service, where, and how to call.
  if (BUSINESS.operator.legalName && Array.isArray(BUSINESS.operator.addressLines) && BUSINESS.operator.addressLines.length) {
    const op = BUSINESS.operator
    const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const address = op.addressLines.join(', ')
    const sentence = typeof shared?.operatorSentence === 'function' ? shared.operatorSentence() : ''
    check(sentence.includes(op.legalName) && sentence.includes(address) && sentence.includes(op.tradingName), 'the operator sentence names the legal name, the trading name and the address', sentence)
    if (op.legalForm) check(new RegExp(`${escRe(op.legalName)}, an? ${escRe(op.legalForm)}, trading as`).test(sentence), 'the operator sentence reads "<name>, a <legal form>, trading as <brand>"', sentence)
    else check(new RegExp(`${escRe(op.legalName)}, trading as`).test(sentence), 'the operator sentence reads "<name>, trading as <brand>" when no legal form is set', sentence)
    for (const slug of ['terms', 'privacy']) {
      if (MODS[slug]) check(plainOf(MODS[slug]).includes(sentence), `${slug}: the operator sentence is on the page`)
    }
    for (const slug of ['terms', 'contact']) {
      const doc = MODS[slug]
      if (!doc) continue
      const plain = plainOf(doc)
      check(plain.includes(`Legal name: ${op.legalName}`), `${slug}: the operator list shows the legal name`)
      check(plain.includes(`Address: ${address}`), `${slug}: the operator list shows the address`)
      if (op.phone) check(plain.includes(`Phone: ${op.phone}`), `${slug}: the operator list shows the phone number`)
      if (op.legalForm) check(plain.includes(`Business form: ${op.legalForm.charAt(0).toUpperCase()}${op.legalForm.slice(1)}`), `${slug}: the operator list shows the business form`)
    }
    if (MODS.contact && op.phone) check(/call \+?[\d ]+ during the same hours/.test(plainOf(MODS.contact)), 'contact: says people can call the number during the support hours')
    if (BUSINESS.grievanceOfficer.name) for (const slug of ['terms', 'privacy', 'contact']) {
      if (MODS[slug]) check(sectionText(MODS[slug], 'grievance-officer').includes(`Name: ${BUSINESS.grievanceOfficer.name}`), `${slug}: the Grievance Officer section lists the name`)
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  section('pricing helper: which plan fits me?')
  {
    const finderMod = await load('@/app/pricing/finder')
    const textMod = await load('@/app/pricing/plan-text')
    if (finderMod && textMod) {
      const shown = textMod.shownPlans()
      const table = finderMod.buildFinder(shown)
      const { durations, needs, results } = table
      check(JSON.stringify(JSON.parse(JSON.stringify(table))) === JSON.stringify(table), 'finder: the whole table is plain data (it is handed to a client component)')
      const hasWindow = plans.some((x) => !x.price_paise && catalog.accessDays(x))
      check(durations.length === (hasWindow ? 4 : 3) && needs.length === 5, `finder: ${hasWindow ? 'a quick look and three lengths' : 'three lengths'} of time and five needs`, `got ${durations.length} and ${needs.length}`)
      check(!hasWindow || durations[0].key === 'quick', 'finder: "just a quick look" is the first answer when the Free plan only lasts a few days')
      check(Object.keys(results).length === durations.length * needs.length, 'finder: one suggestion for every pair of answers')
      check(new Set([...durations.map((d) => d.key), ...needs.map((n) => n.key)]).size === durations.length + needs.length, 'finder: every answer has its own key')
      for (const o of [...durations, ...needs]) check(typeof o.label === 'string' && o.label.length > 5 && typeof o.hint === 'string' && o.hint.length > 5, `finder: answer "${o.key}" has a label and a hint`)

      // What each need asks a plan to include. Written out here a second time on purpose: if finder.js and the catalog drift apart, this fails.
      const REQUIRED = { check: ['resume_analysis', 'ats_analysis'], improve: ['resume_rewrite', 'cover_letter_generation', 'pdf_export'], text: ['text_interviews'], voice: ['voice_interviews'], coach: ['career_coach', 'linkedin_analysis'] }
      const ORDER = ['check', 'improve', 'text', 'voice', 'coach']
      const kind = (p) => (!p.price_paise ? (catalog.accessDays(p) ? 'quick' : 'free') : p.trial || p.duration_days <= 7 ? 'week' : p.duration_days >= 360 ? 'year' : 'month')
      const pack = catalog.VOICE_PACK
      // The rupee amounts the suggestions may show: a plan, a plan plus one extra voice interview, or what a yearly plan saves.
      const allowedPriceSet = new Set([...plans.map((x) => fmt(x.price_paise)), fmt(pack.price_paise), ...plans.map((x) => fmt(x.price_paise + pack.price_paise))])
      for (const x of plans.filter((q) => q.duration_days === 365)) {
        const twin = planOf(x.code.replace(/_yearly$/, '_monthly'))
        if (twin) allowedPriceSet.add(fmt(twin.price_paise * 12 - x.price_paise))
      }
      // Everything a plan lacks for a need, and what that costs if the only gap is voice (one extra voice interview closes it).
      const gap = (p, needKey) => ORDER.slice(0, ORDER.indexOf(needKey) + 1).flatMap((k) => REQUIRED[k]).filter((code) => !p.entitlements?.[code]?.enabled)
      const total = (p, needKey) => { const g = gap(p, needKey); return g.length === 0 ? p.price_paise : g.every((c) => c === 'voice_interviews') ? p.price_paise + pack.price_paise : null }

      for (const d of durations) {
        for (const n of needs) {
          const r = results[`${d.key}:${n.key}`]
          const tag = `finder ${d.key}:${n.key}`
          check(!!r, `${tag}: has a suggestion`)
          if (!r) continue
          const p = planOf(r.planCode)
          check(!!p && shown.includes(p), `${tag}: suggests a plan that is on the page (${r.planCode})`)
          if (!p) continue
          check(r.planName === p.name, `${tag}: names the plan as the catalog does`, `${r.planName} vs ${p.name}`)
          const g = gap(p, n.key)
          check(g.every((c) => c === 'voice_interviews'), `${tag}: ${p.name} has everything the answer asks for (missing: ${g.join(', ') || 'nothing'})`)
          const packs = g.length ? 1 : 0
          check((r.extraText !== '') === (packs === 1) && (r.totalText !== '') === (packs === 1), `${tag}: an extra voice interview is added exactly when the plan has no voice interviews`)
          if (packs) check(r.totalText === `${fmt(p.price_paise + pack.price_paise)} in all` && r.extraText.includes(fmt(pack.price_paise)), `${tag}: the total is the plan plus one extra voice interview`, `${r.extraText} / ${r.totalText}`)
          check(r.priceText === (p.price_paise ? fmt(p.price_paise) : 'Free'), `${tag}: shows the catalog price`, r.priceText)
          // nothing cheaper of the same length fits: the cheapest plan wins
          const sameKind = shown.filter((x) => kind(x) === kind(p) && total(x, n.key) !== null)
          check(sameKind.every((x) => total(x, n.key) >= total(p, n.key)), `${tag}: no cheaper plan of the same length also fits`)
          // the length asked for is respected whenever a plan of that length fits
          const wanted = shown.filter((x) => kind(x) === d.key && total(x, n.key) !== null)
          const free = shown.find((x) => x.price_paise === 0 && total(x, n.key) === 0)
          // A Free plan with no time limit wins at any length; one that lasts a few days wins only for "just a quick look".
          const freeWins = free && (kind(free) === 'free' || d.key === 'quick')
          if (freeWins) check(p.code === free.code, `${tag}: a plan that costs nothing and has everything wins`)
          else if (wanted.length) check(kind(p) === d.key, `${tag}: a plan of the length asked for is suggested when one fits (got ${kind(p)})`)
          if (d.key !== 'quick') check(kind(p) !== 'quick', `${tag}: a plan that only lasts a few days is never suggested for a longer need`)
          // the words
          check(Array.isArray(r.reasons) && r.reasons.length >= 2 && r.reasons.every((x) => typeof x === 'string' && x.trim().length > 3), `${tag}: has reasons`)
          check(new RegExp(`^${shared.usableAiActions(p)} AI actions`).test(r.reasons[0]), `${tag}: the first reason is the number of AI actions the plan really allows`, r.reasons[0])
          const all = [r.planName, r.priceText, r.periodText, r.extraText, r.totalText, ...r.reasons, ...r.notes].join('\n')
          check(!/undefined|NaN|\bnull\b|\[object|\{\{/.test(all), `${tag}: shows no broken value`)
          for (const m of all.match(/₹\s?[\d,]+/g) || []) check(allowedPriceSet.has(m.replace(/\s/g, '')), `${tag}: ${m} is a catalog price or a figure worked out from it`)
          if (p.price_paise) {
            check(r.notes.includes(shared.billingNote(p)), `${tag}: says how the plan is paid for, in the words of the plan card`)
            if (PASSES) check(!/\/ (month|year)/.test(r.periodText), `${tag}: never says "/ month" or "/ year" when nothing renews`, r.periodText)
          }
          check(ORDER.indexOf(n.key) < 1 || r.reasons.some((x) => /^Resume rewrite and cover letters$/.test(x)), `${tag}: names the rewrite and cover letters once the need asks for them`)
          check(ORDER.indexOf(n.key) < 4 || r.reasons.some((x) => /Career coach/.test(x)), `${tag}: names the career coach when the need is the coach`)
        }
      }
      // A few answers whose result a person can predict, so a wrong rule shows up as plainly as a wrong number.
      const free = planOf('free')
      const checkOnly = gap(free, 'check').length === 0
      const freeWindow = !!catalog.accessDays(free)
      if (checkOnly) {
        for (const d of durations) {
          const got = planOf(results[`${d.key}:check`]?.planCode)
          if (!freeWindow || d.key === 'quick') check(got?.code === 'free', `finder: ${d.key} + check my resume suggests the Free plan`)
          else check(!!got && kind(got) === d.key, `finder: ${d.key} + check my resume suggests a paid plan of that length (the Free plan only lasts ${shared.FREE_DAYS_TEXT})`, `got ${got?.code}`)
        }
      }
      if (freeWindow) {
        check(results['quick:improve']?.planCode === 'trial_pass' && /shortest/.test(results['quick:improve'].notes.join(' ')), 'finder: a quick look that needs the rewrite suggests the Trial Pass, the shortest plan that has it, and says so')
        check(results['quick:check']?.notes.some((x) => /lock/.test(x)), 'finder: the Free suggestion says the tools lock after the free days')
      }
      check(results['week:improve']?.planCode === 'trial_pass', 'finder: a week and a better resume suggests the Trial Pass')
      check(results['month:improve']?.planCode === 'basic_monthly', 'finder: a month or two and a better resume suggests Basic Monthly')
      check(results['year:improve']?.planCode === 'basic_yearly', 'finder: most of a year and a better resume suggests Basic Yearly')
      check(results['week:voice']?.planCode === 'trial_pass' && results['week:voice']?.extraText === '' && results['week:voice'].reasons.some((x) => /video interview/.test(x)), 'finder: a week of video interviews suggests the Trial Pass, which already includes one (no extra is added)')
      check(results['month:voice']?.planCode === 'basic_monthly' && results['month:voice']?.extraText === '', 'finder: a month of voice interviews suggests Basic Monthly, which already has one')
      check(results['week:coach']?.planCode === 'premium_monthly' && /shortest/.test(results['week:coach'].notes.join(' ')), 'finder: no 7-day plan has the coach, so the shortest plan that does is suggested, and the page says so')
      check(results['year:coach']?.planCode === 'premium_yearly' && results['year:coach'].notes.some((x) => /Lower monthly limits/.test(x)), 'finder: Premium Yearly is suggested for the coach, with the lower monthly limits said plainly')
      check(results['year:improve'].notes.some((x) => /less than twelve/.test(x)), 'finder: a yearly suggestion says what it saves against twelve monthly payments')
      if (free && checkOnly) check(results[freeWindow ? 'quick:check' : 'month:check'].notes.some((x) => /cheapest way in/.test(x) && x.includes(fmt(planOf('trial_pass').price_paise))), 'finder: the Free suggestion points to the cheapest paid plan, from the catalog')
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  section('plan card questions: the dropdowns inside each plan')
  {
    const tq = await load('@/app/pricing/tile-questions')
    const textMod = await load('@/app/pricing/plan-text')
    if (tq && textMod) {
      const shown = textMod.shownPlans()
      const faqIds = new Set((MODS['pricing-faq']?.sections || []).map((x) => x.id))
      const KNOWN_ANCHORS = new Set(['plans', 'video-interview', 'extra-voice-interview', 'compare', 'faq', ...faqIds])
      const priceOk = new Set([...plans.map((x) => fmt(x.price_paise)), fmt(catalog.VOICE_PACK.price_paise)])
      // a yearly answer also says what the year saves against twelve payments of its monthly twin (worked out from the catalog)
      for (const x of plans.filter((q) => q.duration_days === 365)) {
        const twin = planOf(x.code.replace(/_yearly$/, '_monthly'))
        if (twin) priceOk.add(fmt(twin.price_paise * 12 - x.price_paise))
      }
      const windowDays = shared.FREE_DAYS_TEXT
      for (const plan of shown) {
        const items = tq.tileQuestions(plan, shown)
        const tag = `card questions, ${plan.name}`
        check(Array.isArray(items) && items.length >= 1 && items.length <= 4, `${tag}: one to four questions`, `got ${items?.length}`)
        check(new Set(items.map((i) => i.key)).size === items.length, `${tag}: every question has its own key`)
        const plainAll = items.map((i) => `${i.question}\n${i.blocks.map((b) => markup.stripInline(b.text)).join('\n')}`).join('\n')
        check(!/undefined|NaN|\bnull\b|\[object|\{\{|\$\{/.test(plainAll), `${tag}: shows no broken value`)
        check(!/Founding|Free during Beta|JobHunter|\bTBD\b/i.test(plainAll) && !/\p{Extended_Pictographic}/u.test(plainAll), `${tag}: no placeholder words or emoji`)
        for (const item of items) {
          const where = `${tag} / ${item.key}`
          check(/^[a-z]+$/.test(item.key), `${where}: the key is one lower-case word`)
          check(typeof item.question === 'string' && item.question.endsWith('?') && item.question.length >= 12 && item.question.length <= 60, `${where}: "${item.question}" is a short question`)
          check(item.blocks.length >= 1 && item.blocks.length <= 3 && item.blocks.every((b) => b.type === 'p' && typeof b.text === 'string' && b.text.trim().length > 20), `${where}: one to three paragraphs`)
          for (const b of item.blocks) {
            const leftovers = markup.parseInline(b.text).filter((t) => t.type === 'text').map((t) => t.text).join('')
            check(!/\*\*|\]\(|\[|\]|<|>/.test(leftovers), `${where}: the markup is well formed`, b.text.slice(0, 80))
            for (const m of markup.stripInline(b.text).match(/₹\s?[\d,]+/g) || []) check(priceOk.has(m.replace(/\s/g, '')), `${where}: ${m} is a catalog price`)
            for (const e of markup.stripInline(b.text).match(EMAIL_RE) || []) check(OWN_EMAILS.has(e), `${where}: email ${e} is one of ours`)
            for (const { href } of markup.extractLinks(b.text)) {
              const [pathPart, frag] = href.split('#')
              check(href.startsWith('/') && routeExists(pathPart.split('?')[0] || '/'), `${where}: ${href} points to a page that exists`)
              if (frag && pathPart === '/pricing') check(KNOWN_ANCHORS.has(frag), `${where}: ${href} points to a section of the Pricing page`)
              else if (frag) check(sectionIds(MODS[pathPart.replace(/^\//, '')] || {}).includes(frag), `${where}: ${href} points to a real section`)
            }
          }
        }

        // what each plan's questions must say (all worked out from the catalog, so a changed catalog changes the words)
        const say = (key) => { const q = items.find((i) => i.key === key); return q ? q.blocks.map((b) => markup.stripInline(b.text)).join('\n') : '' }
        const l = catalog.planLimits(plan)
        // the video interview comes first on every card, and says what this plan gives
        check(items[0]?.key === 'video', `${tag}: the first question is about the video interview`)
        const vid = say('video')
        if (l.voiceInterviews > 0) {
          const one = l.voiceInterviews === 1 ? '1 video interview' : `${l.voiceInterviews} video interviews`
          check(vid.includes(one), `${tag}: the video answer gives the plan's own number (${one})`)
        } else {
          const trialLimits = catalog.planLimits(planOf('trial_pass'))
          check(vid.includes(fmt(planOf('trial_pass').price_paise)) && vid.includes(fmt(catalog.VOICE_PACK.price_paise)) && hasNum(vid, trialLimits.voiceInterviews), `${tag}: a plan with no video interview points to the Trial Pass and the extra video interview, with their catalog prices`)
        }
        check(/\(\/video-interview\)/.test(items.find((i) => i.key === 'video')?.blocks.map((b) => b.text).join(' ') || ''), `${tag}: the video answer links to the video interview page`)
        if (!plan.price_paise) {
          const inc = say('includes')
          check(items.some((i) => i.key === 'includes'), `${tag}: asks what the plan includes`)
          check(shared.cappedTools(plan).every((c) => inc.includes(c)) && hasNum(inc, l.jobSearches), `${tag}: names the tools it allows with their numbers, and the job searches`)
          check(shared.notIncluded(plan).every((n) => inc.includes(n)), `${tag}: lists everything the plan leaves out`)
          check(catalog.accessDays(plan) ? inc.includes(windowDays) && /no card/i.test(inc) : /no time limit/i.test(inc), `${tag}: says how long the plan lasts`)
          if (catalog.accessDays(plan)) {
            const after = say('after')
            check(items.some((i) => i.key === 'after') && /lock/i.test(after) && /still sign in/i.test(after) && /never charge/i.test(after), `${tag}: says what happens when the free days end`)
            check(after.includes(fmt(planOf('trial_pass').price_paise)), `${tag}: points to the Trial Pass, with its catalog price`)
          }
        } else if (plan.trial) {
          const what = say('what')
          const trialVideoWords = l.voiceInterviews === 1 ? '1 video interview' : `${l.voiceInterviews} video interviews`
          check(what.includes(fmt(plan.price_paise)) && what.includes(`${plan.duration_days} days`) && what.includes(trialVideoWords), `${tag}: says what it costs, how long it lasts and that it includes ${trialVideoWords}`)
          check(hasNum(what, l.aiActions) && hasNum(what, l.textInterviews) && hasNum(what, l.jobSearches) && hasNum(what, l.pdfExports), `${tag}: gives the numbers of the plan`)
          const renew = say('renew')
          check(/^No\./.test(renew) && /nothing to cancel/i.test(renew) && /not refundable/i.test(renew), `${tag}: says it does not renew, and that it is not refundable once it has started`)
        } else {
          const renew = say('renew')
          const refund = say('refund')
          check(PASSES ? /^No\./.test(renew) && /nothing to cancel/i.test(renew) && !/Cancel renewal/.test(renew) : /^Yes\./.test(renew) && /Cancel renewal/.test(renew) && !/nothing to cancel/i.test(renew), `${tag}: the renewal answer says what really happens (${MODE})`)
          check(hasNum(refund, P.refundWindowWorkingDays) && /duplicate or wrong charge/i.test(refund) && /\(\/refund\)|refund policy/i.test(refund), `${tag}: the refund answer gives the refund window and the cases`)
          if (plan.duration_days === 365) {
            const yearly = say('yearly')
            const twin = shown.find((x) => x.code === plan.code.replace(/_yearly$/, '_monthly'))
            check(!!twin && yearly.includes(twin.name) && yearly.includes(fmt(twin.price_paise * 12 - plan.price_paise)) && /less than twelve/.test(yearly), `${tag}: the yearly answer says what it saves against twelve monthly payments`)
          } else check(!items.some((i) => i.key === 'yearly'), `${tag}: a monthly plan has no yearly question`)
        }
      }
      // every plan can be asked "does it renew?" except the Free plan, which has nothing to renew, and the answers agree across plans
      const renewals = shown.filter((x) => x.price_paise > 0).map((x) => tq.tileQuestions(x, shown).find((i) => i.key === 'renew'))
      check(renewals.every(Boolean), 'card questions: every paid plan answers whether it renews')
      // the Trial Pass is a single payment in both modes; the four plans that can renew follow the billing mode
      const renewable = shown.filter((x) => x.price_paise > 0 && !x.trial).flatMap((x) => tq.tileQuestions(x, shown)).flatMap((i) => i.blocks.map((b) => b.text)).join('\n')
      const everything = shown.flatMap((x) => tq.tileQuestions(x, shown)).flatMap((i) => i.blocks.map((b) => b.text)).join('\n')
      if (PASSES) check(!/Renews automatically until you cancel|Cancel renewal|Paid every (month|year)/.test(everything), 'passes: no plan card says a plan renews or tells people to cancel a renewal')
      else check(!/is one payment for|Nothing renews|nothing to cancel/i.test(renewable), 'subscriptions: no card of a renewing plan says it is one payment that ends by itself')
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  section('pages, renderer and site chrome')
  const PAGE_FILES = { terms: 'app/terms/page.jsx', privacy: 'app/privacy/page.jsx', refund: 'app/refund/page.jsx', shipping: 'app/shipping/page.jsx', contact: 'app/contact/page.jsx', pricing: 'app/pricing/page.jsx' }
  for (const [name, file] of Object.entries(PAGE_FILES)) {
    const src = read(file)
    check(src !== null, `${file} exists`)
    if (src === null) continue
    check(routeExists('/' + name), `/${name} is a route`)
    check(!/₹\s?\d/.test(src), `${file} has no hard-coded rupee amount`)
    check(!/Founding|Free during Beta|free during beta/.test(src), `${file} has no Founding / free-during-Beta copy`)
    check(!/JobHunter/.test(src), `${file} does not use the old JobHunter name`)
    if (name === 'pricing') {
      check(/plan\.catalog/.test(src) && /pricing-faq/.test(src) && /PlanCta/.test(src), 'app/pricing/page.jsx reads the catalog and FAQ and uses PlanCta')
      check(/NEXT_PUBLIC_RAZORPAY_KEY_ID/.test(src), 'app/pricing/page.jsx checks NEXT_PUBLIC_RAZORPAY_KEY_ID')
      check(/usableAiActions/.test(src), 'app/pricing/page.jsx shows the AI actions a plan can really use (usableAiActions), not the raw pool')
    } else {
      check(new RegExp(`policies/${name}`).test(src), `${file} renders packages/seo/policies/${name}.js`)
    }
  }
  const pageSrc = read('packages/seo/PolicyPage.jsx')
  check(pageSrc !== null, 'packages/seo/PolicyPage.jsx exists')
  if (pageSrc) {
    check(!/dangerouslySetInnerHTML/.test(pageSrc), 'PolicyPage.jsx never uses dangerouslySetInnerHTML')
    check(!/₹\s?\d/.test(pageSrc), 'PolicyPage.jsx has no hard-coded rupee amount')
    check(/On this page/.test(pageSrc) && /Last updated|updated=/.test(pageSrc), 'PolicyPage.jsx has a table of contents and a last-updated line')
    check(/policies\/markup/.test(pageSrc), 'PolicyPage.jsx uses the shared markup parser')
  }
  for (const f of ['packages/seo/business.js', ...SLUGS.map((s) => `packages/seo/policies/${s}.js`), 'packages/seo/policies/_shared.js', 'app/pricing/plan-text.js', 'app/pricing/finder.js', 'app/pricing/tile-questions.js']) {
    const src = read(f)
    check(src !== null, `${f} exists`)
    if (src) check(!/₹\s?\d/.test(src), `${f} has no hard-coded rupee amount (prices come from the catalog)`)
  }
  check(!exists('app/pricing/BetaPricing.jsx'), 'app/pricing/BetaPricing.jsx is deleted')
  check(!exists('app/pricing/PricingClient.jsx'), 'app/pricing/PricingClient.jsx is deleted')
  for (const f of ['app/pricing/PlanCta.jsx', 'app/pricing/PricingJsonLd.jsx']) check(exists(f), `${f} exists`)
  // Search Console (8 Nov 2026) flagged all seven Product items on /pricing with "Missing field image" (critical for merchant listings).
  const ld = read('app/pricing/PricingJsonLd.jsx')
  if (ld) {
    const products = (ld.match(/'@type': 'Product'/g) || []).length
    const withImage = (ld.match(/^\s+image,$/gm) || []).length
    check(products > 0 && products === withImage, 'PricingJsonLd.jsx: every Product (each plan and the voice pack) carries an image')
    check(/\$\{base\}\/og-default\.png/.test(ld) && exists('public/og-default.png'), 'PricingJsonLd.jsx: the image is the shared public/og-default.png, as an absolute address')
  }
  const cta = read('app/pricing/PlanCta.jsx')
  if (cta) {
    check(/^['"]use client['"]/.test(cta.trimStart()), 'PlanCta.jsx is a client component')
    check(/razorpay-checkout-button/.test(cta) && /\/sign-up/.test(cta) && /Payments opening soon/.test(cta), 'PlanCta.jsx: sign-up link, checkout button and the "Payments opening soon" fallback')
  }
  const layout = read('packages/seo/MarketingLayout.jsx')
  if (layout) {
    check(!/Founding/.test(layout), 'MarketingLayout.jsx has no Founding copy')
    check(/href: '\/pricing', +label: 'Pricing'/.test(layout), 'header nav says Pricing')
    check(/import \{ SiteFooter \} from '@\/packages\/seo\/SiteFooter'/.test(layout) && /export function MarketingFooter/.test(layout), 'MarketingLayout.jsx draws the shared SiteFooter')
  } else check(false, 'MarketingLayout.jsx can be read')
  // One footer for every public page, the home page included (the home page is a film with no MarketingLayout). A visitor, and a payment
  // provider's reviewer, must be able to reach the policy pages and the cookie choices from the first page they see.
  const footerSrc = read('packages/seo/SiteFooter.jsx')
  if (footerSrc) {
    check(/^['"]use client['"]/.test(footerSrc.trimStart()), 'SiteFooter.jsx is a client component')
    check(!/₹\s?\d/.test(footerSrc), 'SiteFooter.jsx has no hard-coded rupee amount')
    check(!/Founding|Free during Beta|free during beta|JobHunter/.test(footerSrc), 'SiteFooter.jsx has no Founding / free-during-Beta / JobHunter copy')
    check(['/pricing', '/terms', '/privacy', '/refund', '/shipping', '/contact', '/cookies'].every((href) => footerSrc.includes(`'${href}'`)), 'footer links to pricing, terms, privacy, refund, delivery, contact and cookies')
    check(/Cookie settings/.test(footerSrc) && /openCookieSettings/.test(footerSrc) && /cookie-settings-link/.test(footerSrc), 'footer has a "Cookie settings" button that reopens the cookie choices')
    check(/import \{ openCookieSettings \} from '@\/packages\/ui\/consent\/CookieConsent'/.test(footerSrc), 'footer imports openCookieSettings from the consent module')
    check(/aria-label="Legal and support"/.test(footerSrc), 'footer: the legal links are a labelled navigation that is always on screen')
    check(/BUSINESS\.policy\.supportReplyWorkingDays/.test(footerSrc) && !/\b\d+ working days\b/.test(footerSrc), 'footer: the reply time is read from business.js, not typed')
    check(/useMediaQuery\('\(min-width: 768px\)', true\)/.test(footerSrc), 'footer: the server draws every link column open (a crawler and a visitor without JavaScript see every link)')
  } else check(false, 'SiteFooter.jsx can be read')
  const home = read('app/page.jsx')
  if (home) {
    check(/import \{ SiteFooter \} from '@\/packages\/seo\/SiteFooter'/.test(home) && /<SiteFooter variant="home"/.test(home), 'home page ends with the shared SiteFooter')
    check(!/<footer/.test(home), 'home page carries no footer of its own')
    check(!/Founding|Free during Beta|free during beta/.test(home), 'home page has no Founding / free-during-Beta copy')
  } else check(false, 'app/page.jsx can be read')
  // The interactive pieces only add behaviour to words the server already drew.
  for (const f of ['packages/seo/PageChrome.jsx', 'packages/seo/CookieChoices.jsx', 'app/pricing/PlanFinder.jsx']) {
    const src = read(f)
    check(src !== null, `${f} exists`)
    if (src === null) continue
    check(/^['"]use client['"]/.test(src.trimStart()), `${f} is a client component`)
    check(!/₹\s?\d/.test(src), `${f} has no hard-coded rupee amount`)
    check(!/dangerouslySetInnerHTML/.test(src), `${f} never uses dangerouslySetInnerHTML`)
    check(!/role=["']status["']/.test(src), `${f} has no status role (the payments notice on /pricing is the only status message)`)
    check(!/localStorage|sessionStorage/.test(src) || f.endsWith('CookieChoices.jsx'), `${f} keeps nothing in the browser`)
  }
  const chrome = read('packages/seo/PageChrome.jsx') || ''
  for (const name of ['ReadingProgress', 'BackToTop', 'CopyButton', 'Spotlight', 'ScrollSpyToc', 'ScrollSpyPills', 'FaqControls', 'CompareRegion', 'DeskStatus']) {
    check(new RegExp(`export function ${name}\\b`).test(chrome), `PageChrome.jsx exports ${name}`)
  }
  check(/aria-label="Back to top"/.test(chrome), 'PageChrome.jsx: the back-to-top button has a name')
  check(/prefers-reduced-motion/.test(chrome), 'PageChrome.jsx: smooth scrolling respects the reduced-motion setting')
  const policySrc = read('packages/seo/PolicyPage.jsx') || ''
  for (const name of ['PolicyFrame', 'PolicyHero', 'PolicyGlance', 'PolicyToc', 'PolicyContactBox', 'PolicyLinks', 'PolicyCard', 'PolicySections', 'FaqItem']) {
    check(new RegExp(`export (default )?function ${name}\\b`).test(policySrc), `PolicyPage.jsx exports ${name}`)
  }
  check(/<details/.test(policySrc) && /<summary/.test(policySrc), 'PolicyPage.jsx: a question is a <details> element, so it works without JavaScript')
  // The questions inside the plan cards: a <details> each (so they work without JavaScript and their answers are in the page), no heading,
  // no price typed in, and the slide is added by TileMotion, which respects the reduced-motion setting.
  const tqSrc = read('app/pricing/TileQuestions.jsx') || ''
  check(/<details/.test(tqSrc) && /<summary/.test(tqSrc) && /className="tq"/.test(tqSrc) && /data-group/.test(tqSrc), 'TileQuestions.jsx: every question is a <details class="tq"> with a group')
  check(!/<h[1-6][\s>]/.test(tqSrc) && !/role=["']status["']/.test(tqSrc) && !/₹\s?\d/.test(tqSrc) && !/dangerouslySetInnerHTML/.test(tqSrc), 'TileQuestions.jsx: no heading, no status role, no typed price, no raw HTML')
  check(/export function TileMotion\b/.test(chrome) && /details\.tq/.test(chrome) && /prefersReducedMotion\(\)/.test(chrome), 'PageChrome.jsx: TileMotion slides the card questions and respects the reduced-motion setting')
  check(/hash|pathname/.test(chrome) && /questionOf/.test(chrome), 'PageChrome.jsx: a link written /pricing#refunds opens that question on the Pricing page')
  const css = read('app/globals.css') || ''
  check(/\.tq\[open\]/.test(css) && /@keyframes tq-line/.test(css) && /\.tq-panel/.test(css), 'globals.css: the card questions have their open state, their rising lines and their panel')
  const pricingSrc = read('app/pricing/page.jsx') || ''
  check(/<TileQuestions/.test(pricingSrc) && /<TileMotion/.test(pricingSrc) && /tileQuestions\(/.test(pricingSrc), 'the Pricing page draws the questions inside every plan card and adds the slide')
  check(/id="video-interview"/.test(pricingSrc) && /id="extra-voice-interview"/.test(pricingSrc), 'the Pricing page has a video interview section and keeps the address of the extra video interview')
  check(!/>\s*Voice interviews?\s*</.test(pricingSrc) && !/'Voice interviews'/.test(pricingSrc), 'the Pricing page calls it a video interview, not a voice interview')
  check(!/₹\s?\d/.test(read('app/contact/page.jsx') || ''), 'app/contact/page.jsx has no hard-coded rupee amount')
  check(/\bMarketingPageShell\b/.test(read('packages/seo/MarketingPageShell.jsx') || '') && !/overflow-hidden/.test((read('packages/seo/MarketingPageShell.jsx') || '').split('\n').filter((l) => l.includes('min-h-screen')).join('\n')), 'MarketingPageShell.jsx does not clip with overflow-hidden (a sticky header would stop sticking)')
  const tax = read('services/seo/taxonomy.js')
  check(!!tax && /'\/shipping'/.test(tax), 'sitemap list includes /shipping')
  check(!!tax && /'\/refund'/.test(tax), 'sitemap list still includes /refund')
}

// ---------------------------------------------------------------------------------------------------------------------
// The video interview is what the product is built around: it must be said where a visitor looks (home page, every footer, the plan
// cards, a page of its own, Google's title), and every number in it must be the catalog's.
// ---------------------------------------------------------------------------------------------------------------------
section('video interview: promoted where a visitor looks')
{
  const vi = await load('@/packages/seo/video-interview')
  const textMod = await load('@/app/pricing/plan-text')
  if (vi && textMod && ready && shared) {
    const shown = textMod.shownPlans()
    const fmt = catalog.formatInr
    const planOf = (code) => shown.find((p) => p.code === code)
    // the numbers come from the catalog, and the words are the ones the Pricing table uses
    const withVideo = shown.filter((p) => catalog.planLimits(p).voiceInterviews !== 0)
    const listed = vi.videoPlans()
    check(listed.length === withVideo.length && listed.every((x, i) => x.code === withVideo[i].code && x.count === catalog.planLimits(withVideo[i]).voiceInterviews), 'video-interview.js: lists exactly the plans that include a video interview, in the order of the Pricing page')
    for (const plan of shown) {
      const n = catalog.planLimits(plan).voiceInterviews
      const text = vi.videoAllowanceText(plan)
      const days = catalog.accessDays(plan)
      const want = n === 0 ? 'Not included' : plan.trial ? `${n} during the ${plan.duration_days} days` : days ? `${n} during the ${days} ${days === 1 ? 'day' : 'days'}` : `${n} a month`
      check(text === want, `video-interview.js: ${plan.name}: "${text}" is how the Pricing table counts it ("${want}")`)
    }
    check(vi.everyPaidPlanHasVideo() === shown.filter((p) => p.price_paise > 0).every((p) => catalog.planLimits(p).voiceInterviews !== 0), 'video-interview.js: says whether every paid plan includes a video interview, as the catalog does')
    check(vi.EXTRA_VIDEO.priceLabel === fmt(catalog.VOICE_PACK.price_paise) && vi.EXTRA_VIDEO.credits === catalog.VOICE_PACK.credits, 'video-interview.js: the extra video interview is priced from the catalog')
    const promise = vi.freePlanPromise()
    check(promise.includes(shared.FREE_DAYS_TEXT) && (!vi.everyPaidPlanHasVideo() || /Video interviews come with every paid plan/.test(promise)), 'video-interview.js: the free-plan promise says how many free days there are, and that video interviews come with every paid plan')
    // a "Start free" button must never suggest that the Free plan includes a video interview when it does not
    const startNote = vi.startFreeNote()
    check(vi.FREE_HAS_VIDEO ? /includes a video interview/.test(startNote) : /needs no payment/.test(startNote) && /Video interviews come with every paid plan/.test(startNote) && !/Free plan includes a video interview/.test(startNote), 'video-interview.js: the note beside a "Start free" button says what Free costs and where the video interview starts')
    check(!/higher limits/i.test(promise), 'video-interview.js: the free-plan promise no longer says paid plans only add higher limits')
    check(vi.VIDEO_POINTS.length === 4 && vi.VIDEO_POINTS.every((p) => p.icon && p.title && p.text), 'video-interview.js: four points, each with an icon name, a title and a sentence')
    check(vi.VIDEO_STEPS.length === 4 && vi.VIDEO_STEPS.every((p) => p.title && p.text), 'video-interview.js: four steps, each with a title and a sentence')

    // the questions: well formed, only catalog prices, links that go somewhere real
    const sections = vi.videoFaqSections()
    check(sections.length >= 5 && new Set(sections.map((x) => x.id)).size === sections.length, 'the video interview questions: at least five, each with its own id')
    const priceOk = new Set([...shown.map((x) => fmt(x.price_paise)), fmt(catalog.VOICE_PACK.price_paise)])
    for (const sec of sections) {
      const raw = [sec.heading, ...sec.blocks.flatMap((b) => (b.type === 'p' ? [b.text] : b.items || []))]
      const plain = raw.map((t) => markup.stripInline(t)).join('\n')
      check(sec.heading.endsWith('?') && sec.blocks.length >= 1, `video question ${sec.id}: a question with an answer`)
      check(!/undefined|NaN|\bnull\b|\[object|\{\{|\$\{/.test(plain) && !/Founding|JobHunter|\bTBD\b/i.test(plain) && !/\p{Extended_Pictographic}/u.test(plain), `video question ${sec.id}: no broken value, placeholder word or emoji`)
      // an amount ends on a digit, so the comma in "for ₹99, which" is not part of it
      for (const m of plain.match(/₹\s?\d(?:[\d,]*\d)?/g) || []) check(priceOk.has(m.replace(/\s/g, '')), `video question ${sec.id}: ${m} is a catalog price`)
      for (const t of raw) {
        for (const { href } of markup.extractLinks(t)) {
          if (href.startsWith('mailto:')) {
            check(Object.values(BUSINESS.emails).includes(href.slice('mailto:'.length)), `video question ${sec.id}: ${href} is one of our own addresses (business.js)`)
            continue
          }
          const [pathPart, frag] = href.split('#')
          check(href.startsWith('/') && routeExists(pathPart || '/'), `video question ${sec.id}: ${href} points to a page that exists`)
          if (frag && pathPart === '/privacy') check(sectionIds(MODS.privacy || {}).includes(frag), `video question ${sec.id}: ${href} points to a real section of the Privacy Policy`)
          if (frag && pathPart === '/pricing') check(['plans', 'video-interview', 'extra-voice-interview', 'compare', 'faq'].includes(frag), `video question ${sec.id}: ${href} points to a section of the Pricing page`)
        }
      }
    }
    // what is said about recording is what the Privacy Policy says
    const rec = sections.find((x) => x.id === 'recorded')
    const recText = rec ? rec.blocks.map((b) => markup.stripInline(b.text)).join('\n') : ''
    check(/Only video interviews are recorded/.test(recText) && /Privacy Policy/.test(recText), 'the video interview questions: say that only video interviews are recorded and point to the Privacy Policy')
    // ... and in the Privacy Policy's own words: these are the facts the question repeats, so the policy has to say them too
    const privacyAv = MODS.privacy ? sectionText(MODS.privacy, 'audio-video') : ''
    for (const wanted of ['separate audio-only copy', 'held in the memory of our application servers', 'encrypted form', 'Text and voice interviews', 'your browser turns your speech into text and sends us the text of your answer', "Some browsers do this with a service run by the browser's maker, under its own privacy terms"]) {
      check(privacyAv.includes(wanted), `the Privacy Policy says "${wanted}"`)
    }
    // a video interview uses the same speech-to-text as a voice one, so the policy says so in its video paragraph as well
    const policyVideoPara = (MODS.privacy?.sections?.find((s) => s.id === 'audio-video')?.blocks || []).map((b) => b.text || '').find((t) => t.startsWith('**Video interviews.**')) || ''
    check(/While you answer, your browser also turns your speech into text, as in a voice interview, and some browsers do this with a service run by the browser's maker, under its own privacy terms\./.test(policyVideoPara), 'the Privacy Policy says, in its video interview paragraph, that the browser turns speech into text there too, and that some browsers use a service run by the browser\'s maker')
    check(/separate audio-only copy/.test(recText) && /memory of our application servers/.test(recText) && /encrypted form/.test(recText) && /Text and voice interviews are not/.test(recText), 'the video interview questions: the recording answer repeats the Privacy Policy (audio-only copy, server memory, encrypted transcript, text and voice not recorded)')
    check(new RegExp(BUSINESS.emails.privacy.replace('.', '\\.')).test(rec ? rec.blocks.map((b) => b.text).join(' ') : ''), 'the video interview questions: the recording answer gives the privacy address from business.js')
    // "only video interviews are recorded" must not leave anyone thinking a voice interview never reaches a third party: the browser turns speech into
    // text in a voice and a video interview, and some browsers use a service run by the browser's maker. Both answers that talk about recording say so.
    const camText = sections.find((x) => x.id === 'camera')?.blocks.map((b) => markup.stripInline(b.text)).join('\n') || ''
    const makerSentence = "Some browsers do this with a service run by the browser's maker, under its own privacy terms."
    check(/Only video interviews are recorded\./.test(camText) && /your browser turns your speech into text, and some browsers do this with a service run by the browser's maker, under its own privacy terms\./.test(camText), 'the video interview questions: "Do I have to be on camera?" says that in a voice interview the browser turns speech into text, and that some browsers use a service run by the browser\'s maker')
    check(recText.includes('in a voice or a video interview your browser turns your speech into text and sends us the text of your answer. ' + makerSentence) && recText.includes('A text interview uses only the text you type.'), 'the video interview questions: "What is recorded?" says the same, in the Privacy Policy\'s words, apart from the recording')
    // the set-up steps are the real set-up screen (app/(dashboard)/interview/page.jsx), not a guess
    const interviewPage = read('app/(dashboard)/interview/page.jsx') || ''
    const setup = vi.VIDEO_STEPS[0]?.text || ''
    check(['Behavioral', 'Technical', 'HR', 'Scenario'].every((t) => interviewPage.includes(`label: '${t}'`)) && /behavioral, technical, HR or scenario/.test(setup), 'the set-up step names the four interview types the interview page offers')
    check(/<SelectItem value="easy">/.test(interviewPage) && /<SelectItem value="medium">/.test(interviewPage) && /<SelectItem value="hard">/.test(interviewPage) && /easy, medium or hard/.test(setup), 'the set-up step names the three levels the interview page offers')
    check(/\[3, 5, 7, 10\]/.test(interviewPage) && /3, 5, 7 or 10 questions/.test(setup), 'the set-up step gives the numbers of questions the interview page offers')
    check(/placeholder="Target role \(optional\)"/.test(interviewPage) && /placeholder="Target company \(optional\)"/.test(interviewPage) && /role and company if you like/.test(setup), 'the set-up step says the role and company are optional, as the interview page does')
    check(/Try Chrome, Edge, or Safari 14\.5\+/.test(interviewPage) && /Chrome, Edge or Safari 14\.5 or later/.test(sections.find((x) => x.id === 'what-you-need')?.blocks.map((b) => b.text).join(' ') || ''), 'the "what do I need" answer names the browsers the interview page names, for speech recognition')
    // nothing says or implies more than the product does
    const copyOfVideo = [
      sections.flatMap((x) => [x.heading, ...x.blocks.flatMap((b) => (b.type === 'p' ? [b.text] : b.items || []))]).join('\n'),
      vi.videoFaqSections({ paymentsEnabled: false }).flatMap((x) => [x.heading, ...x.blocks.flatMap((b) => (b.type === 'p' ? [b.text] : b.items || []))]).join('\n'),
      vi.VIDEO_POINTS.map((x) => `${x.title}. ${x.text}`).join('\n'),
      vi.VIDEO_STEPS.map((x) => `${x.title}. ${x.text}`).join('\n'),
      vi.VIDEO_INTRO, vi.VIDEO_PILLAR_TEXT, vi.VIDEO_TAGLINE, vi.PAYMENTS_SOON_NOTE, vi.videoOfferAnswer(),
    ].join('\n')
    check(!/\bbuy\b/i.test(copyOfVideo), 'the video interview copy never says "buy" (payments open later; the Pricing page shows the live state)')
    check(!/\bon a live call\b/i.test(copyOfVideo) && !/\bpanel\b/i.test(copyOfVideo), 'the video interview copy does not suggest a human on a call or a panel of interviewers')
    check(!/(or typed|a typed interview|typed interviews?)\b/i.test(copyOfVideo), 'the video interview copy calls the written interview a "text" interview, as the plans and the interview page do')
    check(!/changes how you sound|guarantee|you will (get|land|pass)/i.test(copyOfVideo + (read('app/video-interview/page.jsx') || '')), 'the video interview copy makes no promise about the outcome')
    check(/usually/.test(vi.VIDEO_POINTS[1].text) && /usually/.test(vi.VIDEO_STEPS[2].text), 'the follow-up is said to happen "usually", because only a thin answer gets one')
    const realPerson = sections.find((x) => x.id === 'real-person')?.blocks.map((b) => b.text).join(' ') || ''
    check(/AI, not a person/.test(realPerson) && /synthetic voice/.test(realPerson) && /a face moves with the voice when our video service is available/.test(realPerson) && /carries on with the voice alone/.test(realPerson) && /never promise a job/.test(realPerson) && !/\bhuman\b/i.test(realPerson), 'the "is it a real person" answer says it is an AI with a synthetic voice, that a face only moves when the video service is available (the voice alone otherwise), and that no job is promised')
    // while payments are off the answer to "can I try one" says so (the page decides the same way the Pricing page does); once they are on it does not
    const tryIt = (flag) => vi.videoFaqSections({ paymentsEnabled: flag }).find((x) => x.id === 'try-it')?.blocks.map((b) => b.text).join(' ') || ''
    check(/Payments are opening soon/.test(tryIt(false)) && /cannot be bought yet/.test(tryIt(false)) && /Free plan is available now/.test(tryIt(false)) && !/Payments are opening soon/.test(tryIt(true)), 'the "can I try one" answer says payments are opening soon only while they are off')
    const paymentsLine = vi.videoFaqSections({ paymentsEnabled: false }).find((x) => x.id === 'try-it')?.blocks.map((b) => b.text).find((text) => /Payments are opening soon/.test(text)) || ''
    check(paymentsLine.length > 0 && !/₹|\d/.test(paymentsLine) && !/\bbuy\b/i.test(paymentsLine), 'the payments sentence quotes no price and offers nothing to buy')
    check(paymentsLine === `${vi.PAYMENTS_SOON_NOTE} The Free plan is available now.`, 'the "can I try one" answer says it with the same words as every other page that carries the payments note, then says the Free plan is available now', paymentsLine)
    // the words around the site: no "the way hiring software reads it" promise, and a "Start free" button never sits beside a free video interview
    for (const [name, file] of [['the footer', 'packages/seo/SiteFooter.jsx'], ['the site description', 'app/layout.js'], ['the structured data', 'packages/seo/JsonLd.jsx'], ['the home page', 'app/page.jsx']]) {
      check(exists(file) && !/the way hiring software (reads|does)/i.test(read(file)), `${name}: exists and does not promise to read a resume "the way hiring software" does`)
    }
    check(/startFreeNote\(\)/.test(code('packages/seo/SiteFooter.jsx') || '') && /startFreeNote\(\)/.test(code('app/video-interview/VideoCta.jsx') || ''), 'the footer and the video interview buttons say what the Free plan does and does not include, next to "Start free"')
    const homeSrc = code('app/page.jsx') || ''
    check(/Example conversation/.test(homeSrc) && /Example report scores/.test(homeSrc), 'the home page: the sample conversation and the sample scores are labelled as examples')
    check(homeSrc.length > 0 && !/italic">panel</.test(homeSrc) && !/Preview a live interview/.test(homeSrc), 'the home page: no "panel" of interviewers, and no button that promises a live preview it does not give')
    // the other places that quote the Trial Pass's video allowance read it from the plans
    const trialVideoN = catalog.planLimits(planOf('trial_pass')).voiceInterviews
    const termsText = MODS.terms ? sectionText(MODS.terms, 'plans-and-payments') : ''
    check(termsText.includes(trialVideoN === 1 ? 'including 1 video interview' : `including ${trialVideoN} video interviews`), `the Terms say the Trial Pass includes ${trialVideoN} video interview${trialVideoN === 1 ? '' : 's'}, as the catalog does`)
    const siteFaq = read('app/faq/page.jsx') || ''
    check(/videoOfferAnswer\(\)/.test(siteFaq) && !/One video interview is included/.test(siteFaq), 'the site FAQ reads its video interview answer from the plans')
    const offer = vi.videoOfferAnswer()
    check(offer.includes(trialVideoN === 1 ? '1 video interview' : `${trialVideoN} video interviews`) && offer.includes(vi.EXTRA_VIDEO.priceLabel) && /Free plan does not include a video interview/.test(offer), 'the site FAQ answer gives the Trial Pass count, the extra video interview price, and says the Free plan has none')
    // The footer, the home page and the site FAQ are built once, and each of them quotes a price or names a paid plan. While no payment key is set
    // (the same public key the Pricing page reads) they say that the paid plans cannot be bought yet; once it is set they say nothing about it.
    {
      const keyWas = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID
      const withKey = (value) => { if (value === undefined) delete process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID; else process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = value }
      let off; let on; let blank
      try {
        withKey(undefined); off = { soon: vi.paymentsSoonNote(), offer: vi.videoOfferAnswer(), start: vi.startFreeNote(), enabled: vi.paymentsEnabledAtBuild() }
        withKey('rzp_test_policyCheck0001'); on = { soon: vi.paymentsSoonNote(), offer: vi.videoOfferAnswer(), start: vi.startFreeNote(), enabled: vi.paymentsEnabledAtBuild() }
        withKey('   '); blank = { soon: vi.paymentsSoonNote(), enabled: vi.paymentsEnabledAtBuild() }
      } finally { withKey(keyWas) }
      const note = vi.PAYMENTS_SOON_NOTE
      check(typeof note === 'string' && /^Payments are opening soon, so the paid plans and the extra video interview cannot be bought yet\.$/.test(note) && !/₹|\d/.test(note) && !/\bbuy\b/i.test(note), 'the payments note: says payments are opening soon and what cannot be bought yet, quotes no price and offers nothing to buy')
      check(off.enabled === false && off.soon === note && on.enabled === true && on.soon === '' && blank.enabled === false && blank.soon === note, 'the payments note: shown while no payment key is set (a blank key counts as none, as on the Pricing page) and left out once one is set')
      check(off.offer.includes(`${note} The Pricing page has the numbers.`) && !/Payments are opening soon/.test(on.offer) && off.offer.replace(` ${note}`, '') === on.offer, 'the site FAQ answer about video interviews: carries the payments note, before it points to the Pricing page, only while no payment key is set')
      check(!/Payments are opening soon/.test(off.start) && !/Payments are opening soon/.test(on.start), 'the note beside "Start free" buttons does not carry the payments note itself (the video interview page has its own, so it would be said twice)')
      const viCode = code('packages/seo/video-interview.js') || ''
      check(/process\.env\.NEXT_PUBLIC_RAZORPAY_KEY_ID/.test(viCode) && !/process\.env\[/.test(viCode), 'video-interview.js: reads the public payment key by its full name (a build puts a public variable into the browser only when it is written that way)')
      // The three pages that are built once only agree with the Pricing pages (which read the key on every request) if the key reaches `next build`.
      // On Render a Docker service gets a dashboard variable at build time only through a matching ARG, so the Dockerfile must declare it in the
      // stage that runs the build and put it into that stage's environment. Only the public key id: no payment secret is ever a build argument.
      const dockerfile = (read('Dockerfile') || '').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n')
      const builderAt = dockerfile.indexOf('AS builder')
      const buildAt = dockerfile.indexOf('RUN yarn build')
      const builderStage = builderAt >= 0 && buildAt > builderAt ? dockerfile.slice(builderAt, buildAt) : ''
      check(builderStage.length > 0 && /^ARG NEXT_PUBLIC_RAZORPAY_KEY_ID\s*$/m.test(builderStage) && /\bNEXT_PUBLIC_RAZORPAY_KEY_ID=\$NEXT_PUBLIC_RAZORPAY_KEY_ID\b/.test(builderStage), 'the Dockerfile: the stage that builds the site is given the public payment key (an ARG, passed on to the build), so the footer, the home page and the FAQ agree with the Pricing pages after a rebuild')
      check(dockerfile.length > 0 && !/RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET|RAZORPAY_KEY_ID=\$RAZORPAY_KEY_ID/.test(dockerfile) && !/^ARG RAZORPAY_/m.test(dockerfile), 'the Dockerfile: no payment secret (and not even the server-side key) is a build argument; only the public key id is')
      // the people who change the key are told it needs a rebuild, in the two places they look
      const billingDoc = squash(read('docs/billing.md'))
      const envDoc = squash(read('docs/ENV_VARIABLES.md'))
      check(/NEXT_PUBLIC_RAZORPAY_KEY_ID[^|]*\|[^|]*\|[^|]*Save, rebuild, and deploy/.test(billingDoc), 'docs/billing.md: the public payment key row says the site has to be rebuilt ("Save, rebuild, and deploy" on Render), not only restarted')
      check(/NEXT_PUBLIC_RAZORPAY_KEY_ID[^|]*\|[^|]*Save, rebuild, and deploy/.test(envDoc), 'docs/ENV_VARIABLES.md: the public payment key row says the same')
      const footerSrc = code('packages/seo/SiteFooter.jsx') || ''
      const freeNoteAt = footerSrc.indexOf('{startFreeNote()}')
      const footerNoteAt = footerSrc.indexOf('data-testid="footer-payments-note"')
      check(/import \{[^}]*\bpaymentsSoonNote\b[^}]*\} from '@\/packages\/seo\/video-interview'/.test(footerSrc) && freeNoteAt > 0 && footerNoteAt > freeNoteAt && /\{paymentsSoonNote\(\) \? </.test(footerSrc), 'the footer: says payments are opening soon right after what the Free plan includes, while no payment key is set')
      const homeSrcNow = code('app/page.jsx') || ''
      const priceAt = homeSrcNow.indexOf('An extra video interview is {EXTRA_VIDEO.priceLabel} on any plan.')
      const homeNoteAt = homeSrcNow.indexOf('data-testid="home-payments-note"')
      const startAt = homeSrcNow.indexOf('<Link href="/sign-up">', priceAt)
      check(/import \{[^}]*\bpaymentsSoonNote\b[^}]*\} from '@\/packages\/seo\/video-interview'/.test(homeSrcNow) && priceAt > 0 && homeNoteAt > priceAt && startAt > homeNoteAt && /\{paymentsSoonNote\(\) \? </.test(homeSrcNow), 'the home page: says payments are opening soon right after the extra video interview price and before the Start free button, while no payment key is set')
    }
    // the note under a yearly plan card says how its monthly limits compare, line by line, the way the numbers compare
    for (const yearly of shown.filter((p) => p.duration_days === 365)) {
      const twin = shown.find((p) => p.code === yearly.code.replace(/_yearly$/, '_monthly'))
      if (!twin) continue
      const note = textMod.yearlyNotes(yearly, shown).join(' ')
      const yl = catalog.planLimits(yearly); const ml = catalog.planLimits(twin)
      const lines = [shared.usableAiActions(yearly) !== shared.usableAiActions(twin), yl.textInterviews !== ml.textInterviews, yl.voiceInterviews !== ml.voiceInterviews]
      const count = lines.filter(Boolean).length
      if (count === 0) check(/Same monthly limits as/.test(note), `${yearly.name} card: says it has the same monthly limits as ${twin.name} (it does)`, note)
      else if (count === 3) check(/Lower monthly limits than/.test(note) && !/Same monthly limits/.test(note), `${yearly.name} card: says its monthly limits are lower than ${twin.name} (every line is)`, note)
      else check(/^.*Fewer /.test(note) && /The other monthly limits are the same\./.test(note) && !/Same monthly limits|Lower monthly limits/.test(note), `${yearly.name} card: names only the lines that are lower than ${twin.name}`, note)
      if (lines[2] && yl.voiceInterviews < ml.voiceInterviews) check(note.includes('video interviews') && note.includes(`${ml.voiceInterviews} video interviews`), `${yearly.name} card: says ${twin.name} has ${ml.voiceInterviews} video interviews a month`, note)
      if (!lines[0]) check(!/AI actions/.test(note), `${yearly.name} card: does not call the AI actions lower when they are equal`, note)
    }
    const glance = (MODS.privacy?.glance || []).map((g) => g.text).join(' ')
    check(/Video interviews are recorded\. Text and voice interviews are not\./.test(glance), 'the Privacy Policy still says that only video interviews are recorded (the video interview page repeats it)')

    // the places: home page, footer, Pricing page, the page itself, sitemap, title. The pages are read as code with their comments taken
    // out, so a comment that mentions a link or a word cannot stand in for the link or the word.
    const home = code('app/page.jsx') || ''
    // the video scene of the home page (#s7), up to the next scene: its links and its plan list are looked for there and nowhere else
    const sceneStart = home.indexOf('id="s7"')
    const sceneEnd = home.indexOf('id="s8"')
    const scene = sceneStart >= 0 && sceneEnd > sceneStart ? home.slice(sceneStart, sceneEnd) : ''
    check(scene.length > 1000, 'the home page has a video scene (#s7) that is followed by another scene (#s8)')
    check(/live AI interviewer/i.test(scene) && /Video interviews in each plan/.test(scene) && /videoPlans\(\)/.test(scene) && /<HomeInterviewer\s*\/>/.test(scene), 'the home page: the video scene has the interviewer (the real face of one of the nine), the words "live AI interviewer" and the plans that include a video interview')
    check(/<Link href="\/sign-up">/.test(scene) && /<Link href="\/video-interview"/.test(scene) && /<Link href="\/pricing#video-interview"/.test(scene), 'the home page: the video scene links to sign-up, to the video interview page and to the plans')
    check(/<a href="#s7"[^>]*>Video interview<\/a>/.test(home), 'the home page: the top menu has a link to the video scene')
    // the only rupee figures on the home page are sample salaries on the demo job cards ("₹65–85 LPA"); those are not plan prices
    const homeWithoutSalaries = home.replace(/₹\s?\d+(?:\s?[–-]\s?\d+)?\s?LPA/g, '')
    check(home.length > 0 && !/₹\s?\d/.test(homeWithoutSalaries), 'the home page: no hard-coded plan price (the sample salaries on the demo job cards are not prices)')
    check(home.length > 0 && !/Start voice mock|Nine rubrics/.test(home), 'the home page: no longer calls the interview a voice mock')
    const footer = code('packages/seo/SiteFooter.jsx') || ''
    check(/freePlanPromise\(\)/.test(footer) && !/higher limits/i.test(footer), 'the footer: reads the free-plan promise from the plans, and no longer says paid plans only add higher limits')
    check(/title: 'Practise on video', text: VIDEO_PILLAR_TEXT, href: '\/video-interview'/.test(footer) && /<Link href="\/video-interview"/.test(footer), 'the footer: leads with a "Practise on video" block that links to the video interview page')
    check(/\['Video interviews', '\/video-interview'\]/.test(footer), 'the footer: has a link to the video interview page in the Product column')
    const page = code('app/video-interview/page.jsx') || ''
    const pricingText = code('app/pricing/page.jsx') || ''
    check(/FAQJsonLd/.test(page) && /BreadcrumbJsonLd/.test(page) && /videoFaqSections\(\{ paymentsEnabled \}\)/.test(page) && /policyMetadata\(/.test(page), 'the video interview page: has FAQ and breadcrumb markup, answers that follow whether payments are on, and its own title and description')
    // payments: the page decides the way the Pricing page does (the same public key, read by name when the page is drawn, on every request)
    const keyVar = (src) => (src.match(/const PAYMENT_KEY_VAR = '([A-Z0-9_]+)'/) || [])[1]
    check(keyVar(page) === 'NEXT_PUBLIC_RAZORPAY_KEY_ID' && keyVar(page) === keyVar(pricingText), 'the video interview page and the Pricing page decide whether payments are on from the same public key')
    check(/process\.env\[PAYMENT_KEY_VAR\]/.test(page) && /export const dynamic = 'force-dynamic'/.test(page) && /export const dynamic = 'force-dynamic'/.test(pricingText), 'both pages read that key by name when they are drawn, on every request, so setting it is enough')
    check(/\{!paymentsEnabled \? \(\s*<p role="status" data-testid="video-payments-note"/.test(page) && /Payments are opening soon, so the paid plans and the extra video interview cannot be bought yet\. The Free plan is available now\./.test(squash(page)), 'the video interview page says payments are opening soon, and that the Free plan is available, while they are off')
    const noRupee = ['app/video-interview/page.jsx', 'packages/seo/video-interview.js', 'packages/seo/video-interviewers.js', ...SCREEN_FILES]
    check(noRupee.every((file) => exists(file) && !/₹\s?\d/.test(read(file))), 'the video interview page, its text module and every piece of the interviewer screens have no hard-coded rupee amount')
    check(/id="plans"/.test(page) && /id="faq"/.test(page) && /id="how-it-works"/.test(page) && /<VideoCta\b/.test(page), 'the video interview page: has its steps, plans and questions, and the start buttons')
    check(routeExists('/video-interview'), 'the route /video-interview exists')
    // the search result: the words people look for come first, and the title and description are short enough to be shown whole
    const pageMeta = vi.VIDEO_PAGE
    // the tab title is the page's title and the site name the root layout adds ("%s · Not Cooked Jobs"): that whole line is what a search result shows
    const layoutSrc = code('app/layout.js') || ''
    const titleSuffix = (layoutSrc.match(/template: '%s([^']*)'/) || [])[1] || ''
    const tabTitle = `${pageMeta.title}${titleSuffix}`
    check(titleSuffix === ` · ${BUSINESS.brand}` && /video interviews?/i.test(pageMeta.title) && tabTitle.length <= 60, `the video interview page title says "video interview" and, with the site name the layout adds, is at most 60 characters (${tabTitle.length}: "${tabTitle}")`)
    check(/twitter: \{ card: 'summary_large_image', title: `\$\{policy\.title\} · \$\{BUSINESS\.brand\}`, description: text(?:, images: \[[^\]]*\])? \}/.test(code('packages/seo/PolicyPage.jsx') || ''), 'every page made with policyMetadata (the video interview page too) has its own card for X, not the home page\'s')
    check(/video interviews?/i.test(pageMeta.description) && pageMeta.description.length >= 80 && pageMeta.description.length <= 160, `the video interview page description says "video interview" and is 80 to 160 characters (${pageMeta.description.length})`)
    const videoCta = code('app/video-interview/VideoCta.jsx') || ''
    check(/href="\/sign-up"/.test(videoCta) && /href="\/interview"/.test(videoCta) && /href="\/pricing#video-interview"/.test(videoCta), 'the video interview buttons lead to sign-up (signed out), the interview page (signed in) and the plans')
    const tax = code('services/seo/taxonomy.js') || ''
    check(/push\('\/video-interview'/.test(tax), 'the sitemap list includes /video-interview')
    const layout = code('app/layout.js') || ''
    check(/default: '[^']*video interview[^']*'/i.test(layout) && /description: '[^']*video[^']*'/i.test(layout), 'the site title and description say video interviews')
    check(/<Link href="\/video-interview"/.test(pricingText) && /VIDEO_POINTS\.map\(/.test(pricingText) && /<InterviewerStageSlot\s*\/>/.test(pricingText), 'the Pricing page links to the video interview page and shares its four points and the interviewer screen')
    check(/<InterviewerStageSlot\s*\/>/.test(page), 'the video interview page shows the interviewer screen')
    // both pages place the screen through the server slot (which works out the nine interviewers on the server and hands them over as data),
    // never the screen itself, which would send the roster of interviewers to the browser with the page
    for (const [name, src] of [['the video interview page', page], ['the Pricing page', pricingText]]) {
      check(/import InterviewerStageSlot from '@\/packages\/seo\/InterviewerStageSlot'/.test(src) && !/<InterviewerStage\b/.test(src) && !/packages\/seo\/InterviewerStage'/.test(src), `${name}: places the interviewer screen through the server slot, not the screen itself`)
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The interviewer screens (packages/seo/InterviewerStage.jsx on /video-interview and /pricing, packages/seo/HomeInterviewer.jsx on the home
// page): the nine REAL faces of the people a candidate meets in the live video interview, and a recording of each one saying an example line.
//
// Release 12 drew these people as cartoons, and a visitor said what any visitor would: a page that sells a realistic video interview must not
// show drawings. So the checks below pin the things that went wrong: every picture is a photograph of the face the live call animates (not a
// drawing, and not a different face), no drawing code is sent with any of the three pages, a recording says exactly the words on the screen,
// the page never claims a recording it does not have, and nothing leaves the visitor's device.
//
// The people are the product's own roster, and what they say is an EXAMPLE line each, so every line is held to the same rules as the rest of
// the page: no claim to be a person, no promise about the outcome, no figure, short enough to be spoken in a few seconds.
// ---------------------------------------------------------------------------------------------------------------------
section('video interview: the nine interviewers on the screen')
{
  const roster = await load('@/services/interview/interviewer-persona')
  const people = await load('@/packages/seo/video-interviewers')
  const copy = await load('@/packages/seo/interviewer-copy')
  const manifest = await load('@/packages/seo/interviewer-clips')
  const assets = await load('@/services/interview/avatar/character-assets')
  const speech = await load('@/services/interview/avatar/speech-style')

  // The size of a JPEG, read from its header (no image library needed): { width, height }, or null when the bytes are not a JPEG.
  const jpegSize = (buf) => {
    if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue }
      const marker = buf[i + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
      const len = buf.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      i += 2 + len
    }
    return null
  }
  const bytesOf = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel)) } catch { return null } }
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

  if (roster && people && copy && manifest && assets && speech) {
    const all = people.videoInterviewers({})
    const characters = roster.INTERVIEWER_CHARACTERS
    check(all.length === 9 && all.length === characters.length, 'the interviewer screen has nine interviewers, the whole roster')
    check(all.every((p, i) => p.id === characters[i].id) && new Set(all.map((p) => p.id)).size === all.length, 'the interviewers come in roster order, each once')
    check(all.every((p, i) => p.name === characters[i].displayName), 'each interviewer is shown under the name the roster gives them (nobody is invented)')
    for (const p of all) {
      const character = characters.find((c) => c.id === p.id)
      const words = p.line.trim().split(/\s+/).length
      const tag = `interviewer ${p.id} (${p.name})`
      check(p.firstName && p.name.startsWith(p.firstName) && !/\s/.test(p.firstName) && !p.firstName.endsWith('.'), `${tag}: the first name is the first word of the name, without the initial's full stop`, p.firstName)
      check(new RegExp(`\\bI['’]m ${p.firstName}\\b`).test(p.line), `${tag}: the example line greets by the first name`, p.line)
      check(/^(Hi|Hello|Hey|Good day), I['’]m /.test(p.line), `${tag}: the example line opens with a greeting and the name, as an interviewer opens`, p.line)
      check(words >= 8 && words <= 25, `${tag}: the example line is between 8 and 25 words (${words})`)
      check(/[?.]$/.test(p.line) && (/\?/.test(p.line) || /\b(tell me|describe|please give|walk me through)\b/i.test(p.line)), `${tag}: the example line ends cleanly and asks for an answer (a question, or "tell me", "describe", "please give")`, p.line)
      check(!/\d|₹|%/.test(p.line), `${tag}: the example line has no figure`)
      check(!/\b(human|real person|a person|recruiter|hiring manager|guarantee|promise|you will (get|land|pass)|job offer)\b/i.test(p.line), `${tag}: the example line makes no claim to be a person and no promise about the outcome`, p.line)
      check(!/\p{Extended_Pictographic}/u.test(p.line), `${tag}: the example line has no emoji`)
      check(p.manner && /^[A-Z]/.test(p.manner) && !p.manner.includes('—') && p.manner.length <= 80, `${tag}: the manner is the roster's short description, capitalised`, p.manner)
      check(character.personality.baseCommunicationStyle.toLowerCase().startsWith(p.manner.toLowerCase()), `${tag}: the manner is read from the roster, not typed again`)
      check(p.alt === `${p.name}, an AI interviewer`, `${tag}: the picture is described by the interviewer's name and as an AI interviewer`, p.alt)
    }
    check(new Set(all.map((p) => p.line)).size === all.length, 'the nine example lines are all different')

    // --- the pictures: photographs of the faces the live call animates
    // The nine pictures were taken from Simli's gallery, one per preset face. If the face that plays an interviewer in the live call changes, the
    // picture on the pages must change with it, or a visitor meets someone else in the interview than the person they saw here.
    const PHOTO_OF = { 1: 'Mei', 2: 'Victor', 3: 'Tina', 4: 'Hank', 5: 'Sara', 6: 'Jordan', 7: 'Zahra', 8: 'Daniel', 9: 'Sophie' }
    const faces = assets.SIMLI_PRESET_FACES
    check(Object.keys(faces).length === 9 && all.every((p) => faces[p.id]?.name === PHOTO_OF[p.id]), 'each interviewer is played in the live call by the face their picture on the pages was taken from', all.map((p) => `${p.id}: ${faces[p.id]?.name}`).join(', '))
    // The interviewers have to look like people who interview: a blazer, a smart shirt or a blouse, in a mix of ages, never a young casual look
    // only. Of Simli's 28 gallery faces these are the ones that are casual (a knitted jumper, a T-shirt), in costume or drawn, and none of them
    // may play an interviewer. Sara is the one relaxed look allowed among the nine, and the avatar document says so (checked below).
    const NOT_FOR_INTERVIEWERS = ['Anna', 'Lukas', 'Kate', 'Elena', 'Lina', 'Fred', 'Ethan', 'Mateo', 'Claire', 'Doctor', 'Margaret', 'Kenji', 'Nova', 'Professor Gearwright', 'Grace', 'Hana', 'Ruby', 'Caesar', 'Big Foot']
    const RELAXED_LOOKS_ALLOWED = ['Sara']
    const playedBy = Object.values(faces).map((f) => f.name)
    check(playedBy.every((name) => !NOT_FOR_INTERVIEWERS.includes(name)), 'no interviewer is played by a casual, costume or drawn face from the gallery (the home page must not look like a gallery of young casual faces)', playedBy.filter((name) => NOT_FOR_INTERVIEWERS.includes(name)).join(', '))
    check(playedBy.filter((name) => RELAXED_LOOKS_ALLOWED.includes(name)).length <= 1, 'at most one of the nine interviewers has a relaxed look')
    check(faces[1]?.name === 'Mei', 'the first interviewer, the first face on every page and in a candidate\'s first interview, is the most formal of the nine')
    check(new Set(Object.values(faces).map((f) => f.id)).size === 9 && Object.values(faces).every((f) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(f.id)), 'the nine live-call faces are nine different faces, each with a real face id')
    const photoHashes = new Set()
    for (const p of all) {
      const character = characters.find((c) => c.id === p.id)
      const tag = `interviewer ${p.id} (${p.name})`
      const big = bytesOf(`public/interviewers/${character.slug}-${copy.PHOTO_SIZE}.jpg`)
      const small = bytesOf(`public/interviewers/${character.slug}-${copy.THUMB_SIZE}.jpg`)
      const bigSize = jpegSize(big)
      const smallSize = jpegSize(small)
      check(!!big && bigSize && bigSize.width === 512 && bigSize.height === 512, `${tag}: the picture is a JPEG, 512 by 512 pixels`, bigSize ? `${bigSize.width}x${bigSize.height}` : 'missing or not a JPEG')
      // A photograph of a face has detail; a flat drawing of the same size is a few kilobytes. This is the line between them.
      check(!!big && big.length >= 10_000 && big.length <= 90_000, `${tag}: the picture has a photograph's worth of detail and is light enough for a phone (${big ? big.length : 0} bytes, between 10 and 90 KB)`)
      check(!!small && smallSize && smallSize.width === 96 && smallSize.height === 96 && small.length <= 12_000, `${tag}: the small round picture is a JPEG, 96 by 96 pixels, under 12 KB`, smallSize ? `${smallSize.width}x${smallSize.height}, ${small.length} bytes` : 'missing or not a JPEG')
      if (big) photoHashes.add(sha(big))
      check(p.photo === `/interviewers/${character.slug}-512.jpg?v=${people.INTERVIEWER_ASSET_VERSION}` && p.thumb === `/interviewers/${character.slug}-96.jpg?v=${people.INTERVIEWER_ASSET_VERSION}`, `${tag}: the page asks for exactly these two files, with the picture version on the address`, `${p.photo} ${p.thumb}`)
    }
    check(photoHashes.size === 9, 'the nine pictures are nine different pictures')
    const folder = fs.existsSync(path.join(ROOT, 'public/interviewers')) ? fs.readdirSync(path.join(ROOT, 'public/interviewers')).filter((name) => name !== 'clips').sort() : []
    const wanted = characters.flatMap((c) => [`${c.slug}-512.jpg`, `${c.slug}-96.jpg`]).sort()
    check(JSON.stringify(folder) === JSON.stringify(wanted), 'the pictures folder holds the eighteen pictures and nothing else (no drawing, no leftover)', folder.filter((n) => !wanted.includes(n)).join(', '))
    check(/^\d+$/.test(people.INTERVIEWER_ASSET_VERSION), 'the picture version is a plain number that is raised when a picture is replaced')

    // --- the recordings: none yet, or all nine, each saying exactly the words on the screen
    const entries = Object.entries(manifest.INTERVIEWER_CLIPS)
    check(entries.length === 0 || entries.length === 9, `the list of recordings holds none or all nine, never some (${entries.length}): a visitor is not offered a recording of some interviewers and not others`)
    const clipsDir = 'public/interviewers/clips'
    const listed = new Set()
    for (const [key, entry] of entries) {
      const id = Number(key)
      const person = all.find((p) => p.id === id)
      const tag = `recording of interviewer ${key}`
      check(!!person, `${tag}: belongs to an interviewer in the roster`)
      if (!person) continue
      const mp4 = bytesOf(`${clipsDir}/${entry.file}`)
      const poster = bytesOf(`${clipsDir}/${entry.poster}`)
      listed.add(entry.file)
      listed.add(entry.poster)
      check(/^[a-z0-9-]+\.mp4$/.test(entry.file) && /^[a-z0-9-]+\.jpg$/.test(entry.poster), `${tag}: the recording is an .mp4 and its first frame a .jpg, with plain file names`, `${entry.file} ${entry.poster}`)
      check(!!mp4 && mp4.length > 8 && mp4.slice(4, 8).toString('latin1') === 'ftyp', `${tag}: the file is an MP4 (it starts with an ftyp box)`)
      check(!!mp4 && mp4.length === entry.bytes && mp4.length <= 2_000_000, `${tag}: the recorded size is the real size, and under 2 MB (${mp4 ? mp4.length : 0} bytes)`)
      check(!!mp4 && entry.hash === sha(mp4).slice(0, 10), `${tag}: the fingerprint on its address is the fingerprint of the file, so a recording that is made again is never shown from an old copy`)
      check(!!poster && !!jpegSize(poster), `${tag}: the first frame is a JPEG`)
      check(entry.line === person.line, `${tag}: it says exactly the words on the screen, so a line cannot be changed without making the recording again`, `${entry.line} | ${person.line}`)
      check(entry.voice === speech.AVATAR_VOICES[id], `${tag}: it is spoken in the voice the live interview gives this interviewer`, `${entry.voice} vs ${speech.AVATAR_VOICES[id]}`)
      check(entry.faceId === assets.resolveCharacterAsset(id, 'simli', {}).faceId, `${tag}: it animates the face the live interview uses for this interviewer`)
      check(typeof entry.seconds === 'number' && entry.seconds >= 3 && entry.seconds <= 20, `${tag}: it runs between 3 and 20 seconds (${entry.seconds})`)
      check(/^\d{4}-\d{2}-\d{2}$/.test(entry.madeAt), `${tag}: it records the day it was made`)
    }
    const clipFolder = fs.existsSync(path.join(ROOT, clipsDir)) ? fs.readdirSync(path.join(ROOT, clipsDir)).filter((name) => name !== '.gitkeep') : []
    check(clipFolder.every((name) => listed.has(name)) && [...listed].every((name) => clipFolder.includes(name)), 'the recordings folder holds exactly the files the list names (no leftover, nothing missing)', clipFolder.filter((n) => !listed.has(n)).join(', '))

    // --- what the pages build from the list of recordings (the function run on a made-up list)
    const fake = Object.fromEntries(all.map((p) => [p.id, { file: `interviewer-0${p.id}.mp4`, poster: `interviewer-0${p.id}.jpg`, seconds: 7.5, bytes: 1000, hash: 'abc123def0', line: p.line, voice: 'coral', faceId: 'x', madeAt: '2026-11-04' }]))
    const withClips = people.videoInterviewers(fake)
    check(withClips.every((p) => p.clip && p.clip.src === `/interviewers/clips/interviewer-0${p.id}.mp4?v=abc123def0` && p.clip.poster === `/interviewers/clips/interviewer-0${p.id}.jpg?v=abc123def0` && p.clip.seconds === 7.5), 'with recordings, each interviewer gets the address of theirs, carrying its fingerprint')
    check(withClips.every((p) => p.still === p.clip.poster && p.photo.includes('-512.jpg')), 'with a recording, the picture shown at rest is its first frame, so nothing jumps when it starts')
    check(all.every((p) => p.clip === null && p.still === p.photo), 'with no recordings, each interviewer has no clip and the picture is their photograph')
    const partial = people.videoInterviewers({ 3: fake[3] })
    check(partial.filter((p) => p.clip).map((p) => p.id).join() === '3' && partial.every((p) => p.photo && p.thumb), 'an interviewer without a recording still has a picture, a name and a line')
  }

  // --- the words around the screens (packages/seo/interviewer-copy.js), run
  if (copy) {
    check(copy.captionFor(true) === copy.CAPTION_WITH_CLIPS && copy.captionFor(false) === copy.CAPTION_WITHOUT_CLIPS && copy.CAPTION_WITH_CLIPS !== copy.CAPTION_WITHOUT_CLIPS, 'the note under the screen depends on whether there are recordings')
    check(/^A recording made in advance\./.test(copy.CAPTION_WITH_CLIPS) && !/recording/i.test(copy.CAPTION_WITHOUT_CLIPS), 'the note says "a recording" only when a recording can be played, and never otherwise')
    check(/^An example opening line\./.test(copy.CAPTION_WITHOUT_CLIPS), 'with no recording the note says the screen shows an example opening line')
    for (const text of [copy.CAPTION_WITH_CLIPS, copy.CAPTION_WITHOUT_CLIPS]) {
      check(/The interviewers are AI\./.test(text) && /A real interview is live, follows up on your own answers and takes the nine interviewers in turn; the face shows when the video service is on\.$/.test(text), 'the note says the interviewers are AI, and what a real interview is: live, built on your own answers, with the nine in turn, and the face only when the video service is on')
      check(!/drawn|cartoon|illustrat|stylis|device|browser/i.test(text), 'the note says nothing about drawn faces or the visitor\'s own voice: the faces are real and the voice is the interviewer\'s own')
    }
    const who = { name: 'Amara O.', line: 'Hi, I\'m Amara. A line.' }
    check(copy.spokenStatus({ person: who, speaking: false }) === '' && copy.spokenStatus({ person: null, speaking: true }) === '', 'nothing is announced to a screen reader while nothing plays')
    check(copy.spokenStatus({ person: who, speaking: true }) === 'Amara O. is asking an example question.' && !copy.spokenStatus({ person: who, speaking: true }).includes(who.line), 'while a recording plays, a screen reader is told who is asking, not the line (the recording says it)')
    check(copy.spokenStatus({ person: who, speaking: false, failed: true }) === copy.CLIP_FAILED_TEXT && copy.spokenStatus({ person: who, speaking: true, failed: true }) === 'Amara O. is asking an example question.', 'when a recording could not be played a screen reader is told so (and a recording that plays wins over an old failure)')
    check(/could not be played/.test(copy.CLIP_FAILED_TEXT) && /as text/.test(copy.CLIP_FAILED_TEXT), 'the failure note says the recording could not be played and that the question is there as text')
  }

  // --- the pieces of the screens, read as code with the comments taken out, so a comment that mentions a word cannot stand in for the code
  const PIECES = [
    'packages/seo/InterviewerStage.jsx', 'packages/seo/HomeInterviewer.jsx', 'packages/seo/InterviewerStageSlot.jsx',
    'packages/seo/InterviewerFace.jsx', 'packages/seo/InterviewerPicker.jsx', 'packages/seo/InterviewerInitials.jsx', 'packages/seo/InterviewerLine.jsx',
    'packages/seo/useInterviewerClip.js', 'packages/seo/useInView.js', 'packages/seo/interviewer-copy.js', 'packages/seo/interviewer-clips.js',
  ]
  check(PIECES.every((file) => exists(file)) && SCREEN_FILES.every((file) => exists(file)), 'every piece of the interviewer screen exists')
  const [stage, homeScene, slot, face, picker, initials, lineBox, hook, inViewSrc, copySrc] = PIECES.map((file) => code(file) || '')
  const screens = [['the interviewer screen', stage, 'people'], ['the home page scene', homeScene, 'PEOPLE']]
  const everything = PIECES.map((file) => code(file) || '').join('\n')
  const homePage = code('app/page.jsx') || ''
  const hasNone = (src, re) => !re.test(src)

  // what the screens say they are
  for (const [name, src, list] of screens) {
    check(/<p [^>]*data-testid="stage-caption">\{captionFor\(hasClips\)\}<\/p>/.test(src) && (src.match(/data-testid="stage-caption"/g) || []).length === 1, `${name}: the note under it is written once, by captionFor(hasClips), so it can only describe what the screen really has`)
    check(/AI interviewer<\/span>/.test(src) && />Example</.test(src), `${name}: calls the interviewer an AI interviewer and marks the line as an example`)
    check(hasNone(src, /aria-live/) && hasNone(src, /aria-pressed/), `${name}: the line is not a live region, and the button that changes its own label has no pressed state`)
    check(/<p role="status" className="sr-only" data-testid="stage-status">\{spokenStatus\(\{ person, speaking, failed \}\)\}<\/p>/.test(src), `${name}: a hidden status line tells a screen reader who is asking, and when a recording could not be played`)
    check(/\{ready \? /.test(src), `${name}: the buttons appear once the page's scripts run (nobody sees a button that does nothing)`)
    check(/\{person\.clip && \(/.test(src) && /data-testid="stage-speak"/.test(src), `${name}: the play button is there only for an interviewer who has a recording`)
    check(/\{failed && <p [^>]*data-testid="stage-failed">\{CLIP_FAILED_TEXT\}<\/p>\}/.test(src), `${name}: says so when a recording could not be played`)
    check(/= useInterviewerClip\(\{ people/.test(src) && /<InterviewerFace\b/.test(src) && new RegExp(`<InterviewerPicker people=\\{${list}\\} selected=\\{selected\\} onPick=\\{play\\}`).test(src) && /withVideo=\{hasClips\}/.test(src) && /canPlay=\{canPlay\}/.test(src) && /onTap=\{toggle\}/.test(src), `${name}: uses the shared recording logic, the real face, and the nine small pictures; the video exists only where there are recordings`)
    check(/\{busy \? 'Stop' : `Hear \$\{person\.firstName\} ask a question`\}/.test(src), `${name}: the button says "Hear <first name> ask a question" and turns into "Stop" while a recording plays or loads`)
    check(src.includes(`<span className="block">{person.name}</span>{' '}<span className="block`) && /whitespace-nowrap[^"]*"\s+data-testid="stage-name"/.test(src), `${name}: the name and "AI interviewer" are on two rows that do not wrap, whatever the name`)
    check(new RegExp(`<InterviewerLine person=\\{person\\} lines=\\{${list}\\.map\\(\\(p\\) => p\\.line\\)\\} className="[^"]*" />`).test(src) && !/data-testid="stage-line"/.test(src), `${name}: the line sits in the box that is as tall as the tallest of the nine lines, with no height guessed for it`)
    // (and the classes given to that box set no height of their own, whatever they are called: not h-, not min-h-, not max-h-, at any width)
    const lineBoxClasses = (src.match(/<InterviewerLine\b[\s\S]*?className="([^"]*)"\s*\/>/) || [])[1]
    check(typeof lineBoxClasses === 'string' && lineBoxClasses.length > 0 && !/(^|[\s:])(min-|max-)?h-/.test(lineBoxClasses), `${name}: the classes given to the line box set no height (it is as tall as its tallest line and no taller)`, lineBoxClasses)
  }
  check(!/\bchoos(e|ing|en)\b/i.test(everything), 'no screen offers the visitor a choice of who interviews them: a real interview brings the nine in turn')
  check(/hasClips \? 'min-h-\[11\.75rem\]' : 'min-h-\[8\.25rem\]'/.test(stage) && /hasClips \? 'min-h-\[13rem\]' : 'min-h-\[8\.5rem\]'/.test(homeScene), 'the space for the buttons is held until the scripts run, and is smaller when there is no play button to hold it for')
  check(/min-h-\[3\.75rem\] min-\[360px\]:min-h-11/.test(stage), 'the main button of the interviewer screen is two rows tall on a narrow screen, where its words need two rows for some names, so turning into "Stop" moves nothing')
  check(/export const STAGE_FACE_CLASS = 'h-full w-auto aspect-square'/.test(stage) && /className=\{STAGE_FACE_CLASS\}/.test(stage) && /export const HOME_TILE_CLASS = 'h-full w-full'/.test(homeScene) && /className=\{HOME_TILE_CLASS\}/.test(homeScene), 'each screen gives the face one fixed frame')

  // the line box (nothing below the line may move when another interviewer is chosen)
  check(/export function InterviewerLine\(\{ person, lines = \[\], className = '' \}\)/.test(lineBox) && /<p className="col-start-1 row-start-1 text-foreground\/85" data-testid="stage-line">\{person\.line\}<\/p>/.test(lineBox) && /className=\{`grid \$\{className\}`\}/.test(lineBox), 'the line box shows the interviewer\'s line as a paragraph, always on the screen as text, in a grid')
  check(/<span key=\{line\} aria-hidden="true" data-line=\{line\} className="invisible col-start-1 row-start-1 before:content-\[attr\(data-line\)\]" \/>/.test(lineBox) && (lineBox.match(/data-testid="stage-line"/g) || []).length === 1, 'the other lines are held in the same cell, invisible and empty (drawn from an attribute, so they are not text for a screen reader or a search engine), and only the line shown is marked as the line')

  // the face: always a real picture, the recording laid over it
  check(/<img\b/.test(face) && /src=\{person\.still\}/.test(face) && /alt=\{person\.alt\}/.test(face) && /width=\{PHOTO_SIZE\}/.test(face) && /height=\{PHOTO_SIZE\}/.test(face) && /loading="lazy"/.test(face) && /data-testid="stage-photo"/.test(face), 'the face is always a real picture in the page itself, described by the interviewer\'s name, with its size given and loaded lazily')
  // (each of these is read from the element it belongs to: the video and the button over the face both carry aria-hidden and tabIndex, so a
  // word found anywhere in the file could be the other one's)
  const videoTag = (face.match(/<video\b[\s\S]*?\/>/) || [''])[0]
  const tapTag = (face.match(/<button\b[^>]*\/>/) || [''])[0]
  check(videoTag !== '' && tapTag !== '', 'the face has one video and one button laid over the picture (so the checks below read the right elements)')
  check(/\{withVideo && \(\s*<video\b/.test(face) && /\bpreload="none"/.test(videoTag) && /\bplaysInline\b/.test(videoTag) && /\baria-hidden="true"/.test(videoTag) && /\btabIndex=\{-1\}/.test(videoTag) && hasNone(face, /<video[^>]*\ssrc=/) && hasNone(face, /autoPlay|autoplay|\bloop\b|\bcontrols\b|\bmuted\b/), 'the recording is a video with no source until a press gives it one, that downloads nothing in advance, plays inline, never by itself, and with its own sound; it is hidden from a screen reader and out of the tab order (the question is on the screen as text)')
  check(/speaking \? 'opacity-100' : 'opacity-0'/.test(face) && /transition-opacity/.test(face), 'the recording is laid over the picture and shows only while it plays, so the face never goes blank')
  const badgeTag = (face.match(/<span\b[^>]*data-testid="stage-play-badge"[^>]*>/) || [''])[0]
  check(badgeTag !== '' && /\baria-hidden="true"/.test(badgeTag) && /\bpointer-events-none\b/.test(badgeTag), 'the "Play" badge over the face is for the eye only: hidden from a screen reader (the button under it says it) and out of the way of a press')
  check(/onError=\{\(\) => setBrokenFor\(person\.id\)\}/.test(face) && /<InterviewerInitials name=\{person\.name\} \/>/.test(face) && /image\.complete && image\.naturalWidth === 0/.test(face), 'if a picture cannot be loaded (even before the page\'s scripts ran), two letters on a plain tile stand in for it, not a broken-image mark')
  check(/\bdata-testid="stage-face-tap"/.test(tapTag) && /\baria-hidden="true"/.test(tapTag) && /\btabIndex=\{-1\}/.test(tapTag) && /\bonClick=\{onTap\}/.test(tapTag) && /\{canPlay && onTap && \(/.test(face), 'pressing the face does what the button does, for a finger that lands there first; a keyboard or screen reader uses the button, so the face\'s own is out of their way (its own button is hidden from them and out of the tab order)')

  // the logic: sound only after a press, one recording at a time, and it stops when the visitor moves on
  check(/const started = el\.play\(\)/.test(hook) && /el\.setAttribute\('src', who\.clip\.src\)/.test(hook) && hasNone(hook, /useEffect\(\(\) => \{[^}]*\.play\(\)/), 'a recording is started inside the press itself (Safari allows sound only from the press that asked for it), never by an effect')
  check(/error\.name === 'AbortError'/.test(hook) && /setFailed\(true\)/.test(hook) && /onError: \(\) => \{[^}]*setFailed\(true\)/.test(hook), 'a press that replaced another is not an error, and a recording that cannot be played is reported on the screen')
  check(/let stopThePlayingOne = null/.test(hook) && /stopThePlayingOne\(\)/.test(hook) && /stopThePlayingOne === halt/.test(hook), 'only one recording plays on a page at a time')
  check(/addEventListener\('visibilitychange'/.test(hook) && /document\.hidden/.test(hook) && /removeEventListener\('visibilitychange'/.test(hook), 'a recording stops when the tab is hidden')
  check(/useInView\(rootRef, \{ rootMargin: '240px 0px', initial: true \}\)/.test(hook) && /if \(!inView\) halt\(\)/.test(hook) && /return \(\) => \{[^}]*el\.pause\(\)/.test(hook), 'a recording stops once the screen is scrolled out of view, and when the visitor leaves the page')
  check(/event\.currentTarget\.paused === false/.test(hook), 'a pause that belongs to a recording another press already replaced does not clear the new one')
  check(/export function useInView\(ref, \{ rootMargin = '240px 0px', initial = true \} = \{\}\)/.test(inViewSrc) && /if \(!element \|\| typeof IntersectionObserver === 'undefined'\) \{ setInView\(true\); return undefined \}/.test(inViewSrc) && /observer\.disconnect\(\)/.test(inViewSrc) && hasNone(inViewSrc, /useNear/), 'useInView answers true at once where there is no observer to ask, and lets go of the observer when done; the old "fetch when near" helper is gone')
  check(/const hasClips = useMemo\(\(\) => people\.some\(\(p\) => p\.clip\), \[people\]\)/.test(hook), 'whether the screen has recordings is read from the nine interviewers it is given')

  // the nine small pictures
  check(/role="group"/.test(picker) && /aria-label=\{withSound \? 'Hear an example question from each interviewer' : 'Meet each interviewer'\}/.test(picker) && /aria-pressed=\{chosen\}/.test(picker) && /aria-label=\{p\.clip \? `Hear a question from \$\{p\.name\}, /.test(picker) && /`Show \$\{p\.name\}, /.test(picker), 'the interviewers are a labelled group of buttons, each named for what it does (play, or just show), and the one selected is marked as pressed')
  check(/grid-cols-5/.test(picker) && /grid-cols-4/.test(picker) && /FIRST_ROW = 5/.test(picker) && hasNone(picker, /flex-wrap/), 'the nine small pictures are two rows (5 and 4) that share the width they are given, so they cannot run out of a small card')
  check(/<img src=\{p\.thumb\} alt="" width=\{THUMB_SIZE\} height=\{THUMB_SIZE\} loading="lazy"/.test(picker) && /if \(!ready\) return null/.test(picker), 'each small picture is the interviewer\'s own, with its size given, and the row appears only once the scripts run')

  // nothing here draws a face any more
  check(hasNone(everything, /getInternalLook|renderAvatarSvg|InternalInterviewerFace|avatar\/internal|\bsvg\b|<canvas|speechSynthesis|createBrowserVoiceProvider/i), 'no piece of the interviewer screens draws a face or speaks with the device voice: the faces are real pictures and the voice is the interviewer\'s own recording')

  // the server slot, and how the pages place the screens
  check(!isClientFile('packages/seo/InterviewerStageSlot.jsx') && /import InterviewerStage from '@\/packages\/seo\/InterviewerStage'/.test(slot) && /import \{ videoInterviewers \} from '@\/packages\/seo\/video-interviewers'/.test(slot) && /return <InterviewerStage people=\{videoInterviewers\(\)\} \/>/.test(slot), 'the server slot works out the nine interviewers on the server and hands them to the screen as plain data')
  check(isClientFile('packages/seo/InterviewerStage.jsx') && isClientFile('packages/seo/HomeInterviewer.jsx') && isClientFile('packages/seo/useInterviewerClip.js'), 'the screens and their logic are client files')
  check(/import HomeInterviewer from '@\/packages\/seo\/HomeInterviewer'/.test(homePage) && /<HomeInterviewer \/>/.test(homePage) && !/Lazy(Home)?Interviewer/.test(homePage) && !/See the interviewer listen/.test(homePage), 'the home page shows the interviewer scene in place of the purple orb')
  check(hasNone(homeScene, /\bLazy\w*Interviewer|\blazy\(/) && hasNone(stage, /\bLazy\w*Interviewer|\blazy\(/) && !exists('packages/seo/LazyHomeInterviewer.jsx') && !exists('packages/seo/LazyInterviewerStage.jsx') && !exists('packages/seo/InterviewerStageView.jsx') && !exists('packages/seo/HomeInterviewerView.jsx') && !exists('packages/seo/useInterviewerVoice.js'), 'the lazy wrappers, the views and the device-voice logic of the old drawn screens are gone')

  // what is sent to the browser with each page: no drawing code anywhere, and on the two server pages not even the roster
  const DRAWING = [
    'services/interview/avatar/internal/rig.js', 'services/interview/avatar/internal/looks.js', 'services/interview/avatar/internal/lipsync.js',
    'services/interview/avatar/internal/face-driver.js', 'services/interview/avatar/internal/animator.js', 'services/interview/avatar/internal/voice-profile.js',
    'packages/ui/interview/InternalInterviewerFace.jsx',
  ]
  const ROSTER = 'services/interview/interviewer-persona.js'
  const VOICE_PROVIDER = 'packages/voice/browser-provider.js'
  check([...DRAWING, ROSTER, VOICE_PROVIDER].every((file) => exists(file)), 'the files named as heavy exist (so the checks below cannot pass on a wrong path)')
  for (const [pageFile, heavy] of [['app/page.jsx', DRAWING], ['app/pricing/page.jsx', [...DRAWING, ROSTER, VOICE_PROVIDER, 'packages/seo/video-interviewers.js']], ['app/video-interview/page.jsx', [...DRAWING, ROSTER, VOICE_PROVIDER, 'packages/seo/video-interviewers.js']]]) {
    const pieces = clientPieces(pageFile)
    const carried = [...pieces.values()].flatMap((files) => [...files].filter((file) => heavy.includes(file)))
    check(pieces.size > 0 && carried.length === 0, `${pageFile}: nothing sent with the page draws a face${pageFile === 'app/page.jsx' ? '' : ', carries the roster of interviewers or speaks with the device voice (the server hands the screen its nine interviewers as data)'}`, carried.join(', '))
  }
  check(staticClosure('packages/seo/InterviewerStageSlot.jsx').has(ROSTER) && !clientPieces('app/video-interview/page.jsx').has('packages/seo/InterviewerStageSlot.jsx') && clientPieces('app/video-interview/page.jsx').has('packages/seo/InterviewerStage.jsx'), 'the roster is reached from the server slot only (which is not sent to the browser), and the screen itself is')
  check([...staticClosure('packages/seo/InterviewerStage.jsx')].every((file) => !file.startsWith('services/')), 'the interviewer screen brings in no file from the services (only what it is given)')

  // nothing leaves the device
  const withoutManifest = PIECES.filter((file) => file !== 'packages/seo/interviewer-clips.js').map((file) => code(file) || '').join('\n')
  check(hasNone(withoutManifest, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|getUserMedia|mediaDevices|localStorage|sessionStorage|document\.cookie|new Image\s*\(/), 'the interviewer screen sends nothing anywhere and uses no microphone, camera, storage or cookie')
  check(hasNone(withoutManifest, /simli|openai|api\/|https?:\/\//i) && hasNone(code('packages/seo/interviewer-clips.js') || '', /https?:\/\//i), 'the interviewer screen names no outside service and no address: pictures and recordings come from this site')

  // the home page scene
  check(/data-testid="home-interviewer"/.test(homeScene) && /import \{[^}]*useReducedMotion[^}]*\} from 'framer-motion'/.test(homeScene) && /const reduce = !!useReducedMotion\(\)/.test(homeScene) && /speaking && !reduce/.test(homeScene), 'the home page scene respects the visitor\'s reduced-motion setting')
  // The tile has no entrance animation. A start state that depends on the reduced-motion setting is not the same on the server as in the browser,
  // which React reports as a hydration error. What moves here is only the rings and the bars, and only while a recording plays. The only start
  // state allowed is `initial={false}` ("start in the state you are in"): the rings and the 28 bars are sent already drawn at rest.
  check(!/\binitial=\{(?!false\})/.test(homeScene) && (homeScene.match(/\binitial=\{false\}/g) || []).length === 3 && !/\bwhileInView=\{/.test(homeScene) && !/\bviewport=\{/.test(homeScene), 'the home page scene: the rings and the bars start where they are (initial={false}) and nothing has an entrance or any other start state (no mismatch between the server and the browser)')
  check((homeScene.match(/repeat: speaking && !reduce \? Infinity : 0/g) || []).length === 2 && (homeScene.match(/repeat: Infinity/g) || []).length === 1 && /speaking \? \{ duration: 0\.7 \+ \(i % 5\) \* 0\.15, repeat: Infinity, delay: \(i % 14\) \* 0\.04 \} : \{ duration: 0\.3 \}/.test(homeScene), 'the home page scene: the rings and the bars repeat only while a recording plays, and settle on their own when it ends')
  check(/animate=\{\{ height: speaking \? \(reduce \? 8 \+ \(i % 9\) \* 3 : \[6, 20 \+ \(i % 9\) \* 4, 6\]\) : 5 \}\}/.test(homeScene) && /animate=\{\{ scale: speaking && !reduce \? \[1, 1\.06, 1\] : 1 \}\}/.test(homeScene) && /opacity: speaking \? \(reduce \? 0\.6 : \[0\.6, 0, 0\.6\]\) : 0\.35 \}\}/.test(homeScene), 'the home page scene: at rest the bars are 5px, the rings are not scaled and the outer one is faint, whatever the reduced-motion setting')

  // the pictures and the recordings are kept for a year, which is safe because their addresses carry a version or a fingerprint
  const nextConfig = read('next.config.js') || ''
  check(/source: '\/\(\.\*\)\\\\\.\(png\|jpg\|jpeg\|webp\|svg\|ico\|woff\|woff2\|mp4\)'/.test(nextConfig) && /max-age=31536000, immutable/.test(nextConfig), 'the pictures and the recordings are cached for a year (their addresses change when they do)')

  // the old still picture is gone, and nothing refers to it
  const mentions = (dir, re) => {
    const hits = []
    const walk = (rel) => {
      for (const ent of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
        const next = `${rel}/${ent.name}`
        if (ent.isDirectory()) walk(next)
        else if (/\.(jsx?|mjs)$/.test(ent.name) && re.test(read(next) || '')) hits.push(next)
      }
    }
    walk(dir)
    return hits
  }
  check(mentions('app', /InterviewMock/).length === 0 && mentions('packages/seo', /InterviewMock/).length === 0, 'nothing refers to the old still picture of the interview screen')

  // the documents say where the faces and the recordings come from
  const avatarsDoc = read('docs/interview-avatars.md') || ''
  check(/\| 1 \| Amara O\. \| Mei \| coral \|/.test(avatarsDoc) && /\| 5 \| Camila R\. \| Sara \| nova \|/.test(avatarsDoc) && !/\| (Lina|Elena) \| nova/.test(avatarsDoc), 'the avatar document lists Mei as interviewer 1 and Sara as interviewer 5, and neither Lina nor Elena')
  check(/professional/.test(avatarsDoc) && /relaxed look/.test(avatarsDoc) && /watercolour painting/.test(avatarsDoc) && /character-01-amara\.png/.test(avatarsDoc), 'the avatar document says the faces were chosen to look professional, names the one relaxed look, says why Elena was not used and points to the custom face for Amara')
  check(/### The same faces on the public pages/.test(avatarsDoc) && /\*\*Licence\.\*\*/.test(avatarsDoc) && /in writing/.test(avatarsDoc), 'the avatar document says where the pictures on the pages come from and that Simli should confirm their use in writing')
  const clipsDoc = read('docs/interviewer-clips.md') || ''
  check(/\/admin\/interviewer-clips/.test(clipsDoc) && /ingest-clips\.mjs/.test(clipsDoc) && /27 starts in any 24 hours/.test(clipsDoc) && /do not release while a set is being made/i.test(clipsDoc) && /confirm in writing/i.test(clipsDoc), 'the recordings document says how they are made and put on the site, the daily limit, what a restart does, and that Simli should confirm the use of the faces in writing')
  const packageScripts = (() => { try { return JSON.parse(read('package.json') || '{}').scripts || {} } catch { return {} } })()
  check(/clip-maker\.mjs/.test(packageScripts['test:interviewer-clips'] || '') && /ingest-clips\.mjs/.test(packageScripts['test:interviewer-clips'] || '') && /test:interviewer-clips/.test(packageScripts['test:avatars'] || ''), 'the recordings\' tests are among the project\'s test commands (test:interviewer-clips, which test:avatars runs)')
}

// ---------------------------------------------------------------------------------------------------------------------
// The first screen of the home page. A first-time visitor has a few seconds: the page must say in plain words what this is, what
// starting costs, and offer one button, and the opening logo film must not hold the whole page back for long.
// (tests/e2e/home-hero.spec.js checks the same screen in a real browser at phone, tablet, laptop and desktop sizes.)
// ---------------------------------------------------------------------------------------------------------------------
section('home page: the first screen says what this is and offers one button')
{
  const homeFirst = code('app/page.jsx') || ''
  check(homeFirst !== '', 'app/page.jsx can be read')
  const intro = /<p [^>]*data-testid="home-plain-intro"[^>]*>\s*([\s\S]*?)\s*<\/p>/.exec(homeFirst)
  check(!!intro, 'home page: a plain sentence under the headline says what the product is (data-testid="home-plain-intro")')
  const introText = intro ? intro[1] : ''
  check(/live AI interviewer/.test(introText) && /ATS-style score/.test(introText) && /track every application/.test(introText), 'home page: the plain sentence names the video interview with an AI interviewer, the ATS-style resume score and the application tracker')
  check(!/free forever|number one|\bbest\b|unlimited|guarantee/i.test(introText), 'home page: the plain sentence makes no ranking, guarantee, "unlimited" or "free forever" claim')
  check(/<Link href="\/sign-up" data-testid="home-hero-start-free"[^>]*>\s*<GradientButton[^>]*>Start free<\/GradientButton>\s*<\/Link>/.test(homeFirst), 'home page: the first-screen button says "Start free" and goes to /sign-up')
  check(/<span [^>]*data-testid="home-hero-promise">\{freePlanPromise\(\)\}<\/span>/.test(homeFirst) && /import \{[^}]*\bfreePlanPromise\b[^}]*\} from '@\/packages\/seo\/video-interview'/.test(homeFirst), 'home page: the line beside the button is freePlanPromise(), read from the plan catalog and never typed')
  check(/<GradientButton variant="gold" size="sm" icon=\{ArrowRight\}>Start free<\/GradientButton>/.test(homeFirst), 'home page: the button in the top bar says "Start free" too')
  check(!/Enter the OS/.test(homeFirst) && (homeFirst.match(/>Start free<\/GradientButton>/g) || []).length >= 4, 'home page: every sign-up button says "Start free" (top bar, first screen, video interview scene, closing scene), none says "Enter the OS"')
  const stage3 = /setTimeout\(\(\) => setLogoStage\(3\), (\d+)\)/.exec(homeFirst)
  check(!!stage3 && Number(stage3[1]) <= 2000, 'home page: the opening logo film ends within two seconds (it covers the whole page until it does)', stage3 ? `it ends at ${stage3[1]} ms` : 'the stage-3 timer was not found')
}

console.log(`\npolicy-content: ${passed} passed, ${failed} failed${STRICT ? ' (strict)' : ''}`)
process.exit(failed ? 1 : 0)
