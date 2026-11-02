// The "limit reached" reader (lib/billing/limit-error.js) and its notice (components/billing/LimitReachedNotice.jsx): what the page
// shows when starting an interview comes back 402. The notice is bundled with esbuild and rendered to HTML (no browser needed).
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/limit-notice.test.mjs
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { suite } from './_helpers.mjs'
import * as esbuild from 'esbuild'

const t = suite('limit-notice')
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
// The bundle must sit inside the repo so that `react` resolves from node_modules; it is removed at the end.
const out = path.join(fs.mkdtempSync(path.join(here, '.tmp-limit-notice-')), 'bundle.mjs')
// Removed on every way out (a failing test, an exception), so a failed run never leaves the folder behind.
process.on('exit', () => { try { fs.rmSync(path.dirname(out), { recursive: true, force: true }) } catch { /* already gone */ } })

await esbuild.build({
  stdin: {
    contents: `
      import LimitReachedNotice from '@/components/billing/LimitReachedNotice'
      import { parseLimitError } from '@/lib/billing/limit-error'
      export { LimitReachedNotice, parseLimitError }
    `,
    resolveDir: root, loader: 'js',
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, jsx: 'automatic', logLevel: 'warning',
  packages: 'external', // every npm package is loaded from node_modules at run time; only our own files are bundled
  alias: { '@': root, 'next/link': path.join(here, '_next-link-stub.jsx') },
})
const { LimitReachedNotice, parseLimitError } = await import(pathToFileURL(out).href)
const React = (await import('react')).default
const { renderToStaticMarkup } = await import('react-dom/server')
const html = (limit, props = {}) => renderToStaticMarkup(React.createElement(LimitReachedNotice, { limit, ...props }))

const PACK = { code: 'voice_pack_1', price_paise: 9900, price_label: '₹99', credits: 1 }
const body = (over = {}) => ({
  error: 'x', code: 'QUOTA_EXCEEDED', status: 402, limit_reached: true, feature: 'voice_interviews', mode: 'video', plan: 'basic_monthly',
  limit: 1, used: 1, remaining: 0, resets_at: '2026-12-01T00:00:00.000Z', credits: 0, can_buy_voice_pack: true, voice_pack: PACK, upgrade_url: '/pricing', ...over,
})

await t.test('only a limit error is read as one; anything else is left to the page\'s normal error handling', () => {
  t.eq(parseLimitError({ error: 'No resume found', code: 'NO_RESUME' }, 400), null)
  t.eq(parseLimitError(null, 402), null)
  t.eq(parseLimitError('nope', 402), null)
  t.eq(parseLimitError({ code: 'QUOTA_EXCEEDED' }, 402).code, 'QUOTA_EXCEEDED')
  t.ok(parseLimitError(body(), 402), 'the real body')
  t.eq(parseLimitError({ code: 'SOMETHING_ELSE' }, 402), null, '402 alone is not enough')
})

await t.test('a Free person asking for voice or video is offered the Rs 99 interview and the plans', () => {
  const limit = parseLimitError(body({ code: 'VOICE_NOT_INCLUDED', plan: 'free', limit: 0, used: 0 }), 402)
  t.eq([limit.kind, limit.canBuyVoicePack, limit.voicePack.priceLabel], ['voice', true, '₹99'])
  const h = html(limit)
  t.ok(h.includes('data-testid="limit-reached-notice"') && h.includes('role="alert"'), 'announced to screen readers')
  t.ok(h.includes('Video interviews are not part of your plan'), 'headline')
  t.ok(h.includes('Buy extra video interview, ₹99'), 'the buy button, with the server\'s price')
  t.ok(h.includes('data-plan="voice_pack_1"'), 'for the voice pack')
  t.ok(/<a [^>]*href="\/pricing"[^>]*>See plans<\/a>/.test(h), 'link to the plans')
  t.ok(!h.includes('used this month'), 'no "0 of 0 used"')
  t.ok(!h.includes('Not now'), 'no dismiss button unless the page gives one')
})

await t.test('a used-up monthly voice allowance says when it starts again, and still offers the extra interview', () => {
  const limit = parseLimitError(body(), 402)
  const h = html(limit)
  t.ok(h.includes('You have used your video interviews for this month'))
  t.ok(h.includes('Your allowance starts again on 1 December 2026.'), 'reset date, UTC calendar')
  t.ok(h.includes('1 of 1 used this month'))
  t.ok(h.includes('Buy extra video interview, ₹99'))
})

await t.test('a used-up typed-interview allowance has no voice-pack button, only the date and the plans', () => {
  const limit = parseLimitError(body({ feature: 'text_interviews', mode: 'text', plan: 'free', can_buy_voice_pack: false, voice_pack: PACK }), 402)
  t.eq([limit.kind, limit.canBuyVoicePack], ['text', false])
  const h = html(limit)
  t.ok(h.includes('You have used your typed interviews for this month'))
  t.ok(h.includes('Your allowance starts again on 1 December 2026.'))
  t.ok(!h.includes('Buy extra video interview'), 'a voice credit does not help a typed interview')
  t.ok(h.includes('See plans'))
})

await t.test('a Free person asking for a typed interview is told it is not part of the plan and pointed to the Trial Pass and the plans', () => {
  const limit = parseLimitError(body({
    code: 'TEXT_NOT_INCLUDED', feature: 'text_interviews', mode: 'text', plan: 'free', limit: 0, used: 0, remaining: 0, can_buy_voice_pack: false, voice_pack: PACK, resets_at: null,
    error: 'Typed interviews are not part of your plan. They are included in the Trial Pass (₹199 for 7 days) and the paid plans.',
  }), 402)
  t.eq([limit.kind, limit.code, limit.canBuyVoicePack, limit.headline], ['text', 'TEXT_NOT_INCLUDED', false, 'Typed interviews are not part of your plan'])
  t.ok(limit.detail.includes('Trial Pass') && limit.detail.includes('pricing'), limit.detail)
  const h = html(limit)
  t.ok(h.includes('data-testid="limit-reached-notice"') && h.includes('role="alert"'))
  t.ok(h.includes('Typed interviews are not part of your plan'), 'headline')
  t.ok(!h.includes('used this month') && !h.includes('starts again'), 'no "0 of 0 used" and no reset date on something that is not included')
  t.ok(!h.includes('Buy extra video interview'), 'a voice credit does not help a typed interview')
  t.ok(/<a [^>]*href="\/pricing"[^>]*>See plans<\/a>/.test(h), 'link to the plans')
})

await t.test('the server decides whether the extra interview can be bought; the notice never invents the offer', () => {
  const limit = parseLimitError(body({ can_buy_voice_pack: false }), 402)
  t.ok(!html(limit).includes('Buy extra video interview'))
  const noPack = parseLimitError(body({ voice_pack: null }), 402)
  t.ok(!html(noPack).includes('Buy extra video interview'))
})

await t.test('a Free person whose two days are over is told so, that their saved things stay, and is offered the plans and the extra video interview', () => {
  const limit = parseLimitError(body({
    code: 'FREE_WINDOW_ENDED', plan: 'free', limit: 0, used: 0, remaining: 0, resets_at: null, credits: 0,
    free_window: { days: 2, starts_at: '2026-11-03T05:00:00.000Z', ends_at: '2026-11-05T05:00:00.000Z', open: false, locked: true },
    error: 'Your 2 free days are over.',
  }), 402)
  t.eq([limit.code, limit.headline, limit.canBuyVoicePack], ['FREE_WINDOW_ENDED', 'Your 2 free days are over', true])
  t.ok(limit.detail.includes('Everything you saved is still here') && limit.detail.includes('Trial Pass'), limit.detail)
  const h = html(limit)
  t.ok(h.includes('role="alert"') && h.includes('Your 2 free days are over'), 'announced, with the headline')
  t.ok(!h.includes('used this month') && !h.includes('starts again'), 'no "0 of 0 used" and no reset date: nothing starts again by itself')
  t.ok(/<a [^>]*href="\/pricing"[^>]*>See plans<\/a>/.test(h), 'link to the plans')
  const tool = parseLimitError({ code: 'FREE_WINDOW_ENDED', error: 'x', feature: 'ats_analysis', free_window: { days: 2 }, status: 402 }, 402)
  t.ok(tool && !tool.canBuyVoicePack, 'a locked AI tool is read as a limit too, with no extra-interview offer')
})

await t.test('an ended plan is named as ended and points to the plans', () => {
  const limit = parseLimitError({ code: 'SUBSCRIPTION_EXPIRED', error: 'Your plan has ended.', feature: 'voice_interviews', status: 402 }, 402)
  const h = html(limit)
  t.ok(h.includes('Your plan has ended'))
  t.ok(h.includes('See plans'))
})

await t.test('a page that wants to let the person step away gets a "Not now" button; with no limit nothing is drawn', () => {
  const limit = parseLimitError(body(), 402)
  t.ok(html(limit, { onDismiss: () => {} }).includes('Not now'))
  t.eq(html(null), '')
  t.eq(html(undefined), '')
})

await t.test('reset dates are the UTC calendar day, whatever the viewer\'s time zone', async () => {
  const { formatResetDate } = await import('@/lib/billing/limit-error')
  t.eq(formatResetDate('2026-12-01T00:00:00.000Z'), '1 December 2026')
  t.eq(formatResetDate('2027-01-01T00:00:00.000Z'), '1 January 2027')
  t.eq(formatResetDate(null), null)
  t.eq(formatResetDate('nonsense'), null)
})

fs.rmSync(path.dirname(out), { recursive: true, force: true })
await t.done()
