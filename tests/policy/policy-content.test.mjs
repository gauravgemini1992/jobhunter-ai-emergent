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
  check(P.updated === '2 November 2026', 'policies are dated 2 November 2026')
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
  check(typeof P.supportHours === 'string' && /09:00/.test(P.supportHours) && /19:00/.test(P.supportHours) && /IST/.test(P.supportHours), 'support hours are 09:00 to 19:00 IST')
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
  check(by.aiActions === bm.aiActions && by.textInterviews === bm.textInterviews && by.voiceInterviews === bm.voiceInterviews, 'Basic Yearly has the same monthly limits as Basic Monthly')
  check(py.aiActions < pm.aiActions && py.textInterviews < pm.textInterviews && py.voiceInterviews < pm.voiceInterviews, 'Premium Yearly has lower monthly limits than Premium Monthly')
  check(planOf('basic_yearly').price_paise < 12 * planOf('basic_monthly').price_paise, 'Basic Yearly costs less than twelve Basic Monthly payments')
  check(planOf('premium_yearly').price_paise < 12 * planOf('premium_monthly').price_paise, 'Premium Yearly costs less than twelve Premium Monthly payments')
  const fl = limits('free')
  check(fl.voiceInterviews === 0 && fl.careerCoach === false && fl.linkedinReview === false, 'Free has no video interviews, coach or LinkedIn review')
  check(fl.textInterviews === 0 && fl.pdfExports === 0, 'Free has no text interviews and no PDF export (the owner wants little to be free)')
  // The Free plan is a few days from sign-up, then the tools lock (the owner asked for 2 days); no other plan has such a window.
  check(catalog.accessDays(planOf('free')) === 2, 'the Free plan works for 2 days from sign-up')
  for (const p of plans.filter((x) => x.code !== 'free')) check(!catalog.accessDays(p), `${p.code} has no access window (only the Free plan is a few days)`)
  check(catalog.planLimits(planOf('trial_pass')).voiceInterviews === 1, 'the Trial Pass includes one video interview')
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
  has('privacy', /recording/i, 'covers recordings')
  has('privacy', /transcript/i, 'covers transcripts')
  has('privacy', /delete a recording|deleting a recording|delete any recording|delete the recording/i, 'says a recording can be deleted on request')
  has('privacy', /Simli/, 'names Simli')
  has('privacy', /OpenAI/, 'names OpenAI')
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
        check(Array.isArray(items) && items.length >= 1 && items.length <= 3, `${tag}: one to three questions`, `got ${items?.length}`)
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
          check(what.includes(fmt(plan.price_paise)) && what.includes(`${plan.duration_days} days`) && /1 video interview/.test(what), `${tag}: says what it costs, how long it lasts and that it includes a video interview`)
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

console.log(`\npolicy-content: ${passed} passed, ${failed} failed${STRICT ? ' (strict)' : ''}`)
process.exit(failed ? 1 : 0)
