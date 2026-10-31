// The free interviewer avatar in a (simulated) browser: the real hooks and the real face component,
// mounted in jsdom, talking to a fake speechSynthesis. Checks the whole chain a candidate relies on:
//   voice starts -> mouth moves in time -> voice ends / is cancelled -> mouth closes,
//   plus idle life, the fallbacks, reduced motion, hidden tabs and clean-up.
//
// jsdom + esbuild, same approach as scripts/verify-voice-lifecycle.mjs (a real headless browser cannot
// reach a dev server started inside this sandbox).
//
// Run: node --no-warnings tests/interview/internal-avatar-client.mjs
import { JSDOM } from 'jsdom'
import * as esbuild from 'esbuild'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'

const t = createSuite('internal-avatar-client')
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

// ---- 1. jsdom + the browser bits the code touches ------------------------------------------------------
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
const { window } = dom
const G = globalThis
G.window = window; G.document = window.document
Object.defineProperty(G, 'navigator', { value: window.navigator, configurable: true, writable: true })
for (const k of ['HTMLElement', 'Element', 'Node', 'MouseEvent', 'Event', 'SVGElement', 'Text', 'Comment', 'DocumentFragment']) G[k] = window[k]
G.getComputedStyle = window.getComputedStyle.bind(window)
G.IS_REACT_ACT_ENVIRONMENT = true
// Speech events arrive from real timers, outside act(); React's reminder about that is noise here.
const realConsoleError = console.error
console.error = (...a) => { if (typeof a[0] === 'string' && /not wrapped in act|not configured to support act/.test(a[0])) return; realConsoleError(...a) }
G.ResizeObserver = window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }

// animation frames we can count
const raf = { pending: new Set(), scheduled: 0, cancelled: 0 }
G.requestAnimationFrame = window.requestAnimationFrame = (cb) => { const id = setTimeout(() => { raf.pending.delete(id); cb(performance.now()) }, 16); raf.pending.add(id); raf.scheduled++; return id }
G.cancelAnimationFrame = window.cancelAnimationFrame = (id) => { if (raf.pending.delete(id)) raf.cancelled++; clearTimeout(id) }

// "reduce motion" and "tab hidden" switches
const motion = { reduce: false, listeners: new Set() }
G.matchMedia = window.matchMedia = (q) => ({
  matches: motion.reduce && /reduce/.test(q), media: q,
  addEventListener(_t, fn) { motion.listeners.add(fn) }, removeEventListener(_t, fn) { motion.listeners.delete(fn) },
  addListener() {}, removeListener() {},
})
let hidden = false
Object.defineProperty(window.document, 'hidden', { configurable: true, get: () => hidden })
const setHidden = v => { hidden = v; window.document.dispatchEvent(new window.Event('visibilitychange')) }

// a fake speech engine: starts after a moment, reports word boundaries, ends when told (or by itself)
const V = (name, lang, extra = {}) => ({ name, lang, voiceURI: name, localService: true, default: false, ...extra })
const VOICES = [V('Samantha', 'en-US', { default: true }), V('Alex', 'en-US'), V('Daniel', 'en-GB'), V('Karen', 'en-AU'), V('Moira', 'en-IE'), V('Tessa', 'en-ZA')]
class FakeUtterance { constructor(text) { Object.assign(this, { text, voice: null, rate: 1, pitch: 1, volume: 1, lang: '', onstart: null, onend: null, onerror: null, onboundary: null }) } }
const engine = {
  spoken: [], current: null, speaking: false, pending: false, paused: false, timers: [], boundaries: true, wordGapMs: 110,
  getVoices: () => VOICES, addEventListener() {}, removeEventListener() {}, pause() {}, resume() {},
  speak(u) {
    this.spoken.push(u); this.current = u; this.speaking = true
    this.timers.push(setTimeout(() => {
      u.onstart?.({})
      if (!this.boundaries) return
      const re = /\S+/g; let m; let i = 0
      while ((m = re.exec(u.text))) { const at = m.index; this.timers.push(setTimeout(() => { if (this.current === u) u.onboundary?.({ name: 'word', charIndex: at }) }, 30 + i++ * this.wordGapMs)) }
    }, 5))
  },
  finish() { const u = this.current; if (!u) return; this.current = null; this.speaking = false; u.onend?.({}) },
  cancel() { const u = this.current; this.current = null; this.speaking = false; if (u) u.onerror?.({ error: 'canceled' }) },
  reset() { this.timers.forEach(clearTimeout); this.timers = []; this.spoken = []; this.current = null; this.speaking = false; this.boundaries = true },
}
window.speechSynthesis = G.speechSynthesis = engine
window.SpeechSynthesisUtterance = G.SpeechSynthesisUtterance = FakeUtterance
window.localStorage.clear()

// ---- 2. bundle the real production code --------------------------------------------------------------
const tmpDir = path.join(repoRoot, '.tmp-test-bundles')
fs.mkdirSync(tmpDir, { recursive: true })
const outfile = path.join(tmpDir, `internal-avatar-client-${Date.now()}.mjs`)
await esbuild.build({
  entryPoints: [path.join(repoRoot, 'tests/interview/internal-avatar-client.harness.jsx')],
  bundle: true, platform: 'node', format: 'esm', outfile, jsx: 'automatic', logLevel: 'warning',
  external: ['react', 'react-dom', 'react-dom/client', 'simli-client'],
  alias: { '@': repoRoot },
})

const sleep = ms => new Promise(r => setTimeout(r, ms))
const part = (c, name) => c.querySelector(`[data-part="${name}"]`)
const attr = (c, name, a) => part(c, name)?.getAttribute(a)
async function sample(c, name, a, ms, every = 25) { const seen = []; const end = Date.now() + ms; while (Date.now() < end) { seen.push(attr(c, name, a)); await sleep(every) } return seen }
const distinct = arr => new Set(arr).size
// how far the lips are apart, read back from the mouth outline "M-w,-l Q0,cU w,-l Q0,cL -w,-l Z" (0 = closed)
const openness = d => { const m = /Q0,(-?[\d.]+)\s.*?Q0,(-?[\d.]+)\s/.exec(d || ''); return m ? (Number(m[2]) - Number(m[1])) / 2 : NaN }
const SENTENCE = 'Tell me about a time you led a team through a difficult change and what you learned from it.'
const META = id => ({ available: true, provider: 'internal', character_id: id, reason: undefined })
const PARTS = ['head', 'hairBack', 'body', 'features', 'cheeks', 'browL', 'browR', 'irisL', 'irisR', 'lidL', 'lidR', 'mouthInner', 'upperLip', 'lowerLip', 'mouthLine', 'teeth', 'tongue']

try {
  const { mount, ctx, act } = await import(pathToFileURL(outfile).href)
  const speakAndWait = async (text, extra) => { let p; await act(async () => { p = ctx.speakAs(text, extra) }); return p }

  // -----------------------------------------------------------------------------------------------------
  t.section('1. when the avatar is (not) there')
  for (const [label, meta, enabled] of [
    ['no avatar block', null, true], ['not available', { available: false, provider: 'internal', character_id: 3 }, true],
    ['paid provider', { available: true, provider: 'simli', character_id: 1 }, true], ['switched off', { available: false, provider: 'null', character_id: 1, reason: 'avatar_disabled' }, true],
    ['not a video interview', META(2), false], ['unknown character', META(42), true], ['no character id', { available: true, provider: 'internal' }, true],
  ]) {
    const m = mount({ avatarMeta: meta, enabled })
    await m.render()
    t.eq(ctx.ia.active, false, `${label}: the in-house avatar stays off`)
    t.eq(ctx.ia.optionsFor('Hello'), undefined, `${label}: speech options are undefined, so Nova speaks as before`)
    t.eq(m.container.querySelector('[data-testid="internal-interviewer-face"]'), null, `${label}: no face is drawn`)
    await m.unmount()
  }
  {
    const m = mount({ avatarMeta: META(3) })
    await m.render()
    t.eq([ctx.ia.active, ctx.ia.characterId, ctx.ia.displayName, ctx.ia.look?.id], [true, 3, 'Yuki T.', 3], 'an internal-provider session activates that character')
    t.eq(ctx.simli.available, false, 'the paid-avatar hook stays inert for it, so no Simli connection is ever attempted')
    await m.render({ avatarMeta: { available: true, provider: 'simli', character_id: 1 } })
    t.eq(ctx.simli.available, true, 'the paid-avatar hook still works for a Simli session')
    t.eq(ctx.ia.active, false, 'and the free avatar steps aside for it')
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('2. the face')
  {
    ctx.optionsIdentities.clear()
    const m = mount({ avatarMeta: META(7) })
    await m.render()
    const face = m.container.querySelector('[data-testid="internal-interviewer-face"]')
    t.ok(!!face, 'the face is on the page')
    t.eq(face?.getAttribute('role'), 'img', 'it is an image for assistive technology')
    t.ok(/Leila H\./.test(face?.getAttribute('aria-label') || ''), 'labelled with the interviewer\'s name', face?.getAttribute('aria-label'))
    t.eq(face?.getAttribute('data-character'), '7', 'and tagged with the character')
    for (const p of PARTS) t.ok(!!part(m.container, p), `part "${p}" is in the drawing`)
    t.ok(!/\[object|undefined|NaN/.test(face?.innerHTML || ''), 'the markup has no stray "undefined" or "NaN"')
    t.eq(ctx.optionsIdentities.size, 1, 'optionsFor keeps one identity across re-renders (safe inside an effect)')
    await m.unmount()
  }
  {
    const m = mount({ avatarMeta: META(2), extraFaces: 2 })
    await m.render()
    const ids = [...m.container.querySelectorAll('[id]')].map(e => e.id)
    t.eq(ids.length, new Set(ids).size, 'several faces on one page never share an element id')
    t.ok(ids.length > 0, 'and the drawing does use ids (gradients, clips)')
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('3. it is alive while idle')
  {
    const m = mount({ avatarMeta: META(1) })
    await m.render()
    const heads = await sample(m.container, 'head', 'transform', 900, 30)
    t.ok(distinct(heads) > 3, 'the head sways gently', `${distinct(heads)} distinct poses`)
    t.ok(raf.scheduled > 10, 'it runs an animation loop', String(raf.scheduled))
    await sleep(300)
    t.ok(openness(attr(m.container, 'mouthInner', 'd')) < 0.1, 'while silent the mouth stays closed')
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('4. speaking: the mouth follows the voice')
  {
    engine.reset()
    const m = mount({ avatarMeta: META(5), text: SENTENCE })
    await m.render()
    const done = speakAndWait(SENTENCE)
    await sleep(60)
    t.eq(ctx.voice.isSpeaking, true, 'the hook says it is speaking')
    t.eq(ctx.ia.controller.active, true, 'the lip-sync clock started from the voice\'s own start event')
    const u = engine.spoken[0]
    t.eq(u.text, SENTENCE, 'the question is spoken as given')
    t.ok(!(u.rate === 1.02 && u.pitch === 1), 'with this interviewer\'s own pace and pitch, not the default Nova ones', `${u.rate}/${u.pitch}`)
    t.eq(u.voice && /^en/.test(u.voice.lang), true, 'in an English voice')
    t.eq(m.container.querySelector('[data-testid="internal-interviewer-face"]')?.getAttribute('data-status'), 'speaking', 'the tile says it is speaking')
    const shapes = await sample(m.container, 'mouthInner', 'd', 900, 25)
    t.ok(distinct(shapes) >= 6, 'the mouth takes many shapes while talking', `${distinct(shapes)} distinct`)
    t.ok(shapes.some(d => openness(d) > 1.5), 'and opens clearly')
    const teeth = await sample(m.container, 'teeth', 'height', 600, 25)
    t.ok(distinct(teeth) >= 3, 'teeth and tongue move too', `${distinct(teeth)} distinct`)
    await act(async () => { engine.finish() })
    await done
    t.eq(ctx.voice.isSpeaking, false, 'when the voice ends the hook is quiet again')
    t.eq(ctx.ia.controller.active, false, 'and so is the lip-sync clock')
    await sleep(350)
    t.ok(openness(attr(m.container, 'mouthInner', 'd')) < 0.1, 'the mouth settles back to closed')
    t.eq(m.container.querySelector('[data-testid="internal-interviewer-face"]')?.getAttribute('data-status'), 'idle', 'and the tile is idle')
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('5. interrupted: the mouth closes')
  {
    engine.reset()
    const m = mount({ avatarMeta: META(4), text: SENTENCE })
    await m.render()
    const done = speakAndWait(SENTENCE)
    await sleep(400)
    t.eq(ctx.ia.controller.active, true, 'talking')
    await act(async () => { ctx.voice.cancelSpeak() })
    await done
    await sleep(350)
    t.eq(ctx.ia.controller.active, false, 'the lip-sync clock stops when the candidate cuts in')
    t.ok(openness(attr(m.container, 'mouthInner', 'd')) < 0.1, 'and the mouth closes')
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('6. a voice that never tells us when it starts')
  {
    engine.reset()
    const m = mount({ avatarMeta: META(6), text: SENTENCE, wire: false })
    await m.render()
    const done = speakAndWait(SENTENCE)
    await sleep(1500)
    t.eq(ctx.ia.controller.active, true, 'the face starts its own estimate from the question text')
    const shapes = await sample(m.container, 'mouthInner', 'd', 700, 25)
    t.ok(distinct(shapes) >= 5 && shapes.some(d => openness(d) > 1.5), 'and still talks', `${distinct(shapes)} distinct`)
    await act(async () => { engine.finish() })
    await done
    await sleep(300)
    t.ok(openness(attr(m.container, 'mouthInner', 'd')) < 0.1, 'and stops with the voice')
    await m.unmount()
  }
  {
    engine.reset(); engine.boundaries = false
    const m = mount({ avatarMeta: META(8), text: SENTENCE })
    await m.render()
    const done = speakAndWait(SENTENCE)
    await sleep(80)
    const shapes = await sample(m.container, 'mouthInner', 'd', 900, 25)
    t.ok(distinct(shapes) >= 5, 'a browser that reports no word boundaries still gets a moving mouth', `${distinct(shapes)} distinct`)
    await act(async () => { engine.finish() })
    await done
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('7. thinking, listening, reduced motion, hidden tabs')
  {
    const m = mount({ avatarMeta: META(9), thinking: true })
    await m.render()
    t.eq(m.container.querySelector('[data-testid="internal-interviewer-face"]')?.getAttribute('data-status'), 'thinking', 'the tile shows it is thinking while the answer is evaluated')
    const irisA = await sample(m.container, 'irisL', 'transform', 700, 30)
    t.ok(distinct(irisA) >= 2, 'and the eyes drift away while it does')
    await m.unmount()
  }
  {
    motion.reduce = true
    const m = mount({ avatarMeta: META(1) })
    await m.render()
    const heads = await sample(m.container, 'head', 'transform', 700, 30)
    t.eq(distinct(heads), 1, 'with "reduce motion" the head does not sway')
    const irises = await sample(m.container, 'irisL', 'transform', 500, 30)
    t.eq(distinct(irises), 1, 'and the eyes do not wander')
    engine.reset()
    const done = speakAndWait(SENTENCE)
    await sleep(60)
    const shapes = await sample(m.container, 'mouthInner', 'd', 700, 25)
    t.ok(distinct(shapes) >= 5 && shapes.some(d => openness(d) > 1.5), 'but the mouth still follows speech, which is information, not decoration', `${distinct(shapes)} distinct`)
    await act(async () => { engine.finish() })
    await done
    await m.unmount()
    motion.reduce = false
  }
  {
    const m = mount({ avatarMeta: META(3) })
    await m.render()
    setHidden(true)
    await sleep(80)
    const before = raf.scheduled
    const heads = await sample(m.container, 'head', 'transform', 400, 40)
    t.ok(raf.scheduled - before <= 1, 'a hidden tab runs no animation loop', `${raf.scheduled - before} frames`)
    t.eq(distinct(heads), 1, 'and nothing moves')
    setHidden(false)
    await sleep(100)
    const after = raf.scheduled
    await sleep(300)
    t.ok(raf.scheduled - after > 5, 'the loop resumes when the tab is shown again')
    await m.unmount()
  }

  // -----------------------------------------------------------------------------------------------------
  t.section('8. clean-up and failure')
  {
    engine.reset()
    const m = mount({ avatarMeta: META(2), text: SENTENCE })
    await m.render()
    const done = speakAndWait(SENTENCE)
    await sleep(200)
    await m.unmount()
    await act(async () => { engine.cancel() })
    await done.catch(() => {})
    await sleep(80)
    t.eq(raf.pending.size, 0, 'unmounting leaves no animation frame behind')
    t.eq(ctx.ia.controller.active, false, 'and no mouth moving')
  }
  {
    const warn = console.warn; console.warn = () => {}
    const err = console.error; console.error = () => {}
    const m = mount({ avatarMeta: META(1), characterIdOverride: 99 })
    await m.render()
    t.ok(!!m.container.querySelector('[data-testid="fallback-orb"]'), 'an unknown character shows the fallback orb instead of a broken tile')
    await m.unmount()
    console.warn = warn; console.error = err
  }
  {
    // the drawing code throwing mid-animation must fall back, not crash the interview
    const warn = console.warn; console.warn = () => {}
    const m = mount({ avatarMeta: META(5), expression: 'SPEAKING' })
    await m.render()
    const face = m.container.querySelector('[data-testid="internal-interviewer-face"]')
    t.ok(!!face, 'sanity: a face is up before the failure')
    const svgEl = face.querySelector('svg')
    const orig = svgEl.querySelectorAll.bind(svgEl)
    // break the very next attribute write the loop makes
    const target = svgEl.querySelector('[data-part="head"]')
    const realSet = target.setAttribute.bind(target)
    target.setAttribute = () => { throw new Error('boom') }
    await sleep(150)
    t.ok(!!m.container.querySelector('[data-testid="fallback-orb"]'), 'a failure inside the animation loop swaps in the fallback orb')
    target.setAttribute = realSet; void orig
    await m.unmount()
    console.warn = warn
  }
} finally {
  fs.rm(outfile, { force: true }, () => {})
}

t.finish()
