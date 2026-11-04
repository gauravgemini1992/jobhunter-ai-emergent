#!/usr/bin/env node
// Nov 2026 — a page whose AI call ran past the 20-second wait used to be saved as a "This guide is being generated" placeholder, marked
// published, with the finished AI answer thrown away; a sample of 499 live pages found 97% of the interview-question pages were such
// placeholders. services/seo/seo.service.js now keeps the AI call running after the wait, saves the real page when it arrives, never
// saves a placeholder, retries an old saved placeholder on the next visit (then at most every 10 minutes) and writes only a few pages
// at once. This test drives the service with a fake database and a fake AI (no Mongo, no network, no OpenAI).
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/seo/seo-placeholder-pages.mjs

import { SeoService, MAX_PARALLEL_GENERATIONS, RETRY_AFTER_FAILURE_MS, MIN_INTRO_CHARS, hasUsableContent } from '../../services/seo/seo.service.js'
import { ROLES, slugify } from '../../services/seo/taxonomy.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// `findDelays`: a delay (ms) for each findByKey call in turn. The row is read at the moment of the call and handed back after the delay, so a
// slow read returns what the database held when it started (a "stale" read), which is how two visitors can race.
function fakeRepo(seed = [], { findDelays = [] } = {}) {
  const rows = new Map(seed.map((r) => [`${r.category}::${r.slug}`, { ...r }]))
  const delays = [...findDelays]
  return {
    rows,
    saves: [],
    async findByKey(category, slug) {
      const r = rows.get(`${category}::${slug}`)
      const snapshot = r ? { ...r } : null
      const d = delays.length ? delays.shift() : 0
      if (d) await sleep(d)
      return snapshot
    },
    async upsertByKey(category, slug, data) {
      const now = new Date().toISOString()
      const prev = rows.get(`${category}::${slug}`) || { createdAt: now }
      const next = { ...prev, ...data, category, slug, updatedAt: now }
      rows.set(`${category}::${slug}`, next)
      this.saves.push({ category, slug, data })
      return { ...next }
    },
    async listLastmods() {
      return [...rows.values()].map((d) => ({ category: d.category, slug: d.slug, lastmod: d.updatedAt || null, placeholder: d.fallback === true || !!(d.content && d.content.stub) }))
    },
  }
}

const REAL_INTRO = 'A real introduction: it is long enough to count as the opening of a finished page, the way the AI writes it. '.repeat(2)

// `answer`: what the fake AI returns instead of a real page (for example `{}`), as an object or a function of the call.
function fakeAi({ delayMs = 0, fail = false, answer = null } = {}) {
  const calls = []
  const fn = async ({ category, slug }) => {
    calls.push(`${category}::${slug}`)
    await sleep(delayMs)
    if (fail) throw new Error('provider error')
    if (answer) return typeof answer === 'function' ? answer({ category, slug }) : answer
    return { title: `Real page ${slug}`, meta_description: 'real', intro: REAL_INTRO, faqs: [{ q: 'q', a: 'a' }] }
  }
  fn.calls = calls
  return fn
}

const SLUGS = ROLES.slice(0, 6).map(slugify)
const [A, B, C, D, E] = SLUGS
const CAT = 'interview-questions'

// 1. A finished page is a hit and starts no AI call.
{
  const repo = fakeRepo([{ category: CAT, slug: A, content: { title: 'Saved', intro: 'x' }, published: true }])
  const ai = fakeAi()
  const svc = new SeoService({ repo, generate: ai })
  const r = await svc.getOrGenerate(CAT, A)
  assert(r.cache === 'hit' && r.content.title === 'Saved' && ai.calls.length === 0, 'a saved real page is served with no AI call')
}

// 2. A miss is written, saved and returned.
{
  const repo = fakeRepo()
  const ai = fakeAi()
  const svc = new SeoService({ repo, generate: ai })
  const r = await svc.getOrGenerate(CAT, A)
  assert(r.cache === 'miss' && r.content.title === `Real page ${A}`, 'a missing page is written and returned')
  assert(repo.rows.get(`${CAT}::${A}`)?.fallback === false && repo.rows.get(`${CAT}::${A}`)?.published === true, 'it is saved as a real, published page')
  const again = await svc.getOrGenerate(CAT, A)
  assert(again.cache === 'hit' && ai.calls.length === 1, 'the next visit is a hit, still one AI call in total')
}

// 3. The AI is slower than the wait: the visitor sees a placeholder, nothing placeholder-like is saved, and the real page lands later.
{
  const repo = fakeRepo()
  const ai = fakeAi({ delayMs: 120 })
  const svc = new SeoService({ repo, generate: ai })
  const t0 = Date.now()
  const r = await svc.getOrGenerate(CAT, B, { timeoutMs: 30 })
  assert(Date.now() - t0 < 110, 'the visitor waits only the short wait, not the whole AI call')
  assert(r.cache === 'fallback' && r.content.stub === true && r.fallback === true && r.published === false, 'the visitor gets a placeholder marked fallback')
  assert(!repo.rows.has(`${CAT}::${B}`), 'the placeholder is NOT saved')
  await sleep(200)
  const saved = repo.rows.get(`${CAT}::${B}`)
  assert(saved && saved.content.title === `Real page ${B}` && saved.fallback === false, 'when the AI call finishes the REAL page is saved (before: thrown away)')
  const next = await svc.getOrGenerate(CAT, B)
  assert(next.cache === 'hit' && next.content.title === `Real page ${B}` && ai.calls.length === 1, 'the next visit gets the real page, still one AI call')
}

// 4. Two visitors at once share one AI call.
{
  const repo = fakeRepo()
  const ai = fakeAi({ delayMs: 60 })
  const svc = new SeoService({ repo, generate: ai })
  const [r1, r2] = await Promise.all([svc.getOrGenerate(CAT, C), svc.getOrGenerate(CAT, C)])
  assert(ai.calls.length === 1, 'two simultaneous visits start one AI call')
  assert(r1.content.title === `Real page ${C}` && r2.content.title === `Real page ${C}`, 'both get the real page')
}

// 5. A placeholder saved by an older release is tried again, and replaced when the AI succeeds.
{
  const old = { category: CAT, slug: D, content: { title: 'old stub', intro: 'This guide is being generated.', stub: true }, published: true, fallback: true, updatedAt: '2026-10-01T00:00:00.000Z' }
  const repo = fakeRepo([old])
  const ai = fakeAi()
  const svc = new SeoService({ repo, generate: ai })
  const r = await svc.getOrGenerate(CAT, D)
  assert(r.cache === 'miss' && r.content.title === `Real page ${D}`, 'an old saved placeholder is replaced by the real page on the next visit')
  assert(repo.rows.get(`${CAT}::${D}`).fallback === false && !repo.rows.get(`${CAT}::${D}`).content.stub, 'the saved row is no longer flagged as a placeholder')
}

// 6. A failing AI call: placeholder to the visitor, nothing saved, no retry within 10 minutes, retry after.
{
  let clock = 1_000_000
  const old = { category: CAT, slug: E, content: { title: 'old stub', stub: true }, published: true, fallback: true }
  const repo = fakeRepo([old])
  const ai = fakeAi({ fail: true })
  const svc = new SeoService({ repo, generate: ai, now: () => clock })
  const r1 = await svc.getOrGenerate(CAT, E)
  assert(r1.cache === 'fallback' && r1.reason === 'provider error' && r1.error === undefined, 'a failed AI call gives the visitor a placeholder')
  assert(repo.saves.length === 0, 'a failed AI call saves nothing')
  const r2 = await svc.getOrGenerate(CAT, E)
  assert(r2.cache === 'placeholder' && ai.calls.length === 1, 'within 10 minutes the stored placeholder is served with no new AI call')
  clock += RETRY_AFTER_FAILURE_MS + 1
  await svc.getOrGenerate(CAT, E)
  assert(ai.calls.length === 2, 'after 10 minutes the page is tried again')
}

// 7. A missing page that just failed is not retried at once either.
{
  let clock = 5_000_000
  const repo = fakeRepo()
  const ai = fakeAi({ fail: true })
  const svc = new SeoService({ repo, generate: ai, now: () => clock })
  await svc.getOrGenerate(CAT, A)
  const r = await svc.getOrGenerate(CAT, A)
  assert(r.cache === 'fallback' && ai.calls.length === 1, 'a page with no saved row that just failed is not retried at once')
  assert(repo.rows.size === 0, 'and still nothing is saved')
}

// 8. Only a few pages are written at once; the extra one gets a placeholder and may be tried again straight away.
{
  const repo = fakeRepo()
  const ai = fakeAi({ delayMs: 80 })
  const svc = new SeoService({ repo, generate: ai })
  const slugs = ROLES.slice(0, MAX_PARALLEL_GENERATIONS + 1).map(slugify)
  const results = await Promise.all(slugs.map((s) => svc.getOrGenerate(CAT, s)))
  const placeholders = results.filter((r) => r.cache === 'fallback')
  assert(ai.calls.length === MAX_PARALLEL_GENERATIONS, `only ${MAX_PARALLEL_GENERATIONS} pages are written at once`)
  assert(placeholders.length === 1 && placeholders[0].reason === 'busy', 'the extra page gets a placeholder because the service is busy')
  const retry = await svc.getOrGenerate(CAT, placeholders[0].slug)
  assert(retry.cache === 'miss', 'busy is not a failure of the page: it is written on the next visit')
}

// 9. Unknown slugs.
{
  const svc = new SeoService({ repo: fakeRepo(), generate: fakeAi() })
  assert((await svc.getOrGenerate(CAT, 'no-such-role-xyz')).code === 404, 'an unknown role is not_found')
  assert((await svc.getOrGenerate('not-a-category', A)).code === 404, 'an unknown group is not_found')
}

// 10. lastmod: real pages only, and cached for ten minutes.
{
  let clock = 9_000_000
  const repo = fakeRepo([
    { category: CAT, slug: A, content: { title: 't' }, updatedAt: '2026-11-01T00:00:00.000Z' },
    { category: CAT, slug: B, content: { title: 'stub', stub: true }, fallback: true, updatedAt: '2026-11-02T00:00:00.000Z' },
  ])
  const svc = new SeoService({ repo, generate: fakeAi(), now: () => clock })
  const m = await svc.lastmodMap()
  assert(m.get(`${CAT}::${A}`) === '2026-11-01T00:00:00.000Z' && !m.has(`${CAT}::${B}`), 'lastmod lists real pages and leaves out placeholders')
  repo.rows.set(`${CAT}::${C}`, { category: CAT, slug: C, content: { title: 'x' }, updatedAt: '2026-11-03T00:00:00.000Z' })
  assert(!(await svc.lastmodMap()).has(`${CAT}::${C}`), 'the lastmod answer is kept for ten minutes')
  clock += 10 * 60 * 1000 + 1
  assert((await svc.lastmodMap()).has(`${CAT}::${C}`), 'and refreshed after ten minutes')
}

// 11. An empty or thin AI answer is refused, not saved as a finished page (before: `{}` was saved as a published, final page).
{
  assert(hasUsableContent({ intro: REAL_INTRO, faqs: [{ q: 'q', a: 'a' }] }), 'a page with an introduction and a question is usable')
  assert(!hasUsableContent({}) && !hasUsableContent(null) && !hasUsableContent('text') && !hasUsableContent({ title: 'only a title' }), 'an empty answer, only a title, or a non-object is not usable')
  assert(!hasUsableContent({ intro: 'short', faqs: [{ q: 'q', a: 'a' }] }) && !hasUsableContent({ intro: REAL_INTRO, faqs: [] }) && !hasUsableContent({ intro: REAL_INTRO, faqs: [{ q: '', a: '' }] }), 'a short introduction, or no question with an answer, is not usable')
  assert(MIN_INTRO_CHARS <= REAL_INTRO.length, 'the test introduction passes the minimum')
  for (const answer of [{}, { title: 'Only a title' }, { title: 't', intro: 'short', faqs: [{ q: 'q', a: 'a' }] }, { title: 't', intro: REAL_INTRO, faqs: [] }]) {
    const repo = fakeRepo()
    const ai = fakeAi({ answer })
    const svc = new SeoService({ repo, generate: ai })
    const r = await svc.getOrGenerate(CAT, A)
    assert(r.cache === 'fallback' && r.reason === 'empty_content' && r.published === false, `an empty answer ${JSON.stringify(answer).slice(0, 40)} gives the visitor a placeholder`)
    assert(repo.saves.length === 0 && !repo.rows.has(`${CAT}::${A}`), 'and nothing is saved')
    const r2 = await svc.getOrGenerate(CAT, A)
    assert(r2.cache === 'fallback' && ai.calls.length === 1, 'and it is not tried again straight away (ten-minute wait)')
  }
}

// 12. A forced regenerate that comes back empty keeps the good page (before: it overwrote it).
{
  const good = { category: CAT, slug: A, content: { title: 'Good page', intro: REAL_INTRO, faqs: [{ q: 'q', a: 'a' }] }, title: 'Good page', published: true, fallback: false }
  const repo = fakeRepo([good])
  const svc = new SeoService({ repo, generate: fakeAi({ answer: {} }) })
  const r = await svc.getOrGenerate(CAT, A, { regenerate: true })
  assert(r.fallback === true && r.reason === 'empty_content', 'a forced regenerate that comes back empty reports a placeholder')
  assert(repo.saves.length === 0 && repo.rows.get(`${CAT}::${A}`).content.title === 'Good page', 'and the good page stays as it was')
}

// 13. A visitor whose first read was stale (the page was saved while it was still reading) does not start a second AI call.
{
  const repo = fakeRepo([], { findDelays: [0, 0, 80, 0] }) // visitor A: read, read again; visitor B: a slow read, then read again
  const ai = fakeAi({ delayMs: 40 })
  const svc = new SeoService({ repo, generate: ai })
  const a = svc.getOrGenerate(CAT, A)
  await sleep(10)
  const b = svc.getOrGenerate(CAT, A)
  const [ra, rb] = await Promise.all([a, b])
  assert(ra.cache === 'miss' && rb.cache === 'hit' && rb.content.title === `Real page ${A}`, 'the second visitor, whose first read was stale, gets the saved page')
  assert(ai.calls.length === 1 && repo.saves.length === 1, 'one AI call and one save in total (before: a second call ran and saved again)')
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll placeholder-page assertions passed.')
