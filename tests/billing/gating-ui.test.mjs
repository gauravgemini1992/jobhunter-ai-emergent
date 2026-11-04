// What a page does with a plan refusal (402): the readers in lib/billing/limit-error.js, the Studio's locked-scene card and the sentence for a
// download the plan refused (packages/ui/studio/SceneLocked.jsx). The card is bundled with esbuild and rendered to HTML (no browser needed).
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-ui.test.mjs
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { suite } from './_helpers.mjs'
import * as esbuild from 'esbuild'

const t = suite('gating-ui')
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
// The bundle must sit inside the repo so that `react` resolves from node_modules; it is removed at the end (and on every way out).
const out = path.join(fs.mkdtempSync(path.join(here, '.tmp-gating-ui-')), 'bundle.mjs')
process.on('exit', () => { try { fs.rmSync(path.dirname(out), { recursive: true, force: true }) } catch { /* already gone */ } })

await esbuild.build({
  stdin: {
    contents: `
      export { SceneLocked, exportFailureMessage } from '@/packages/ui/studio/SceneLocked'
      export { isPlanRefusal, planRefusalMessage, planUpgradeUrl, parseLimitError } from '@/lib/billing/limit-error'
    `,
    resolveDir: root, loader: 'js',
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, jsx: 'automatic', logLevel: 'warning',
  packages: 'external',
  alias: { '@': root, 'next/link': path.join(here, '_next-link-stub.jsx') },
})
const ui = await import(pathToFileURL(out).href)
const { SceneLocked, exportFailureMessage, isPlanRefusal, planRefusalMessage, planUpgradeUrl, parseLimitError } = ui
const React = (await import('react')).default
const { renderToStaticMarkup } = await import('react-dom/server')
const { denialBody } = await import('@/services/gating/feature-gate')

// A real refusal, built by the server's own function from a real decision.
const decision = { ok: false, code: 'PLAN_REQUIRED', status: 402, message: 'LinkedIn Analysis is not part of your plan. It starts with Basic (Rs 499).', plan: 'free', upgrade_url: '/pricing', feature: 'linkedin_analysis', enforced: true, mode: 'use' }
const body = denialBody(decision)

await t.test('only a plan refusal (402 with a sentence) is read as one; every other failure keeps the page\'s own wording', () => {
  t.eq(isPlanRefusal(body, 402), true)
  for (const [payload, status] of [[body, 400], [body, 500], [body, 200], [null, 402], [undefined, 402], ['nope', 402], [[], 402], [{}, 402], [{ error: '' }, 402], [{ error: 42 }, 402], [{ message: 'x' }, 402]]) {
    t.eq(isPlanRefusal(payload, status), false, `${JSON.stringify(payload)} / ${status}`)
    t.eq(planRefusalMessage(payload, status), null)
  }
})

await t.test('the page says the server\'s own sentence, word for word', () => {
  t.eq(planRefusalMessage(body, 402), decision.message)
  t.eq(body.error, decision.message)
  t.eq(['enforced' in body, 'mode' in body], [false, false], 'internal fields are not sent to the page')
})

await t.test('"See plans" goes to a page of this site: the server\'s path when it is one, otherwise pricing', () => {
  t.eq(planUpgradeUrl(body), '/pricing')
  t.eq(planUpgradeUrl({ upgrade_url: '/pricing/plans' }), '/pricing/plans')
  for (const bad of [null, undefined, {}, { upgrade_url: '' }, { upgrade_url: 42 }, { upgrade_url: 'https://evil.example/pay' }, { upgrade_url: '//evil.example/pay' }, { upgrade_url: 'javascript:alert(1)' }, { upgrade_url: '/\\evil.example' }]) {
    t.eq(planUpgradeUrl(bad), '/pricing', JSON.stringify(bad))
  }
})

await t.test('the interview-limit reader reads the same refusal as an ordinary limit with the same sentence (no video-interview offer on it)', () => {
  const limit = parseLimitError(body, 402)
  t.eq([limit.kind, limit.headline, limit.canBuyVoicePack, limit.upgradeUrl], ['other', decision.message, false, '/pricing'])
})

await t.test('the locked-scene card: the plain sentence, what still works, and the way to unlock it', () => {
  const html = renderToStaticMarkup(React.createElement(SceneLocked, { data: { locked: true, message: decision.message, upgrade_url: '/pricing' } }))
  t.ok(html.includes('data-testid="studio-scene-locked"'), 'testable')
  t.ok(html.includes('This scene is not part of your plan'), 'headline')
  t.ok(html.includes(decision.message.replace(/&/g, '&amp;')), 'the server\'s sentence')
  t.ok(html.includes('The other scenes still work'), 'says the walk goes on')
  t.ok(/<a [^>]*href="\/pricing"[^>]*>[\s\S]*See plans/.test(html), 'link to the plans')
})

await t.test('the locked-scene card never shows markup from a message, and has a sentence of its own when the marker has none', () => {
  const evil = renderToStaticMarkup(React.createElement(SceneLocked, { data: { locked: true, message: '<script>alert(1)</script>', upgrade_url: '//evil.example' } }))
  t.ok(!evil.includes('<script>') && evil.includes('&lt;script&gt;'), 'escaped')
  t.ok(evil.includes('href="/pricing"') && !evil.includes('evil.example/'), 'a foreign link is replaced by pricing')
  const bare = renderToStaticMarkup(React.createElement(SceneLocked, { data: { locked: true } }))
  t.ok(bare.includes('This scene is not part of your plan.'), 'default sentence')
  const none = renderToStaticMarkup(React.createElement(SceneLocked, { data: null }))
  t.ok(none.includes('data-testid="studio-scene-locked"'), 'renders without data')
})

await t.test('a download the plan refused says why; any other failure keeps the old "failed" line', async () => {
  const res = (status, json) => ({ status, json: async () => { if (json === 'bad') throw new Error('not json'); return json } })
  t.eq(await exportFailureMessage(res(402, body), 'Resume PDF'), decision.message)
  t.eq(await exportFailureMessage(res(402, 'bad'), 'Resume PDF'), 'Resume PDF is not part of your plan.')
  t.eq(await exportFailureMessage(res(402, {}), 'Resume PDF'), 'Resume PDF is not part of your plan.')
  t.eq(await exportFailureMessage(res(500, body), 'Resume PDF'), 'Resume PDF failed')
  t.eq(await exportFailureMessage(res(404, null), 'ATS Report PDF'), 'ATS Report PDF failed')
  t.eq(await exportFailureMessage(undefined, 'Cover Letter PDF'), 'Cover Letter PDF failed')
})

await t.done({ dropDb: false })
