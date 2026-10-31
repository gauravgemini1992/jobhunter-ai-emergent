// The animation loop behind the face, tested in plain node with a fake clock and fake animation frames:
// frame pacing, the fallback when the voice never says it started, closing the mouth when speech stops,
// reduced motion, re-binding to a replaced drawing, and failing safe.
//
// Run: node --no-warnings tests/interview/internal-avatar-driver.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { createFaceDriver, MIN_FRAME_MS, FALLBACK_SYNC_AFTER_MS } from '../../services/interview/avatar/internal/face-driver.js'
import { getInternalLook } from '../../services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '../../services/interview/avatar/internal/rig.js'
import { createSpeechSync } from '../../services/interview/avatar/internal/lipsync.js'

const t = createSuite('internal-avatar-driver')

// ---- a tiny fake DOM: just enough of an <svg> for the pose applier ------------------------------------
const PARTS = [...new Set([...renderAvatarSvg(getInternalLook(1), { idPrefix: 'd' }).matchAll(/data-part="([A-Za-z]+)"/g)].map(m => m[1]))]
function fakeSvg() {
  const els = PARTS.map(name => { const attrs = { 'data-part': name }; return { name, attrs, writes: 0, getAttribute: k => attrs[k] ?? null, setAttribute(k, v) { attrs[k] = String(v); this.writes++ } } })
  const svg = { isConnected: true, els, querySelectorAll: () => els, get: n => els.find(e => e.name === n) }
  return svg
}

// ---- fake time and frames ----------------------------------------------------------------------------
function fakeTime() {
  const s = { t: 1000, queue: new Map(), nextId: 1, scheduled: 0, cancelled: 0 }
  s.now = () => s.t
  s.raf = cb => { const id = s.nextId++; s.queue.set(id, cb); s.scheduled++; return id }
  s.caf = id => { if (s.queue.delete(id)) s.cancelled++ }
  // advance by `ms`, running one frame callback per 16 ms tick (like a 60 Hz display)
  s.run = ms => { const end = s.t + ms; while (s.t < end) { s.t += 16; const cbs = [...s.queue.entries()]; s.queue.clear(); for (const [, cb] of cbs) cb(s.t) } }
  return s
}

const inputs = (o = {}) => ({ speaking: false, listening: false, thinking: false, expression: undefined, speechText: undefined, controller: undefined, ...o })
const make = (over = {}) => {
  const time = fakeTime()
  const svg = fakeSvg()
  const state = { in: inputs(over.inputs), svg, errors: [] }
  const driver = createFaceDriver({
    getSvg: () => state.svg, look: getInternalLook(over.id || 1), characterId: over.id || 1, warmth: 4,
    getInputs: () => state.in, reducedMotion: !!over.reduced,
    now: time.now, raf: time.raf, caf: time.caf, onError: e => state.errors.push(e),
  })
  return { time, svg, state, driver }
}
const SENTENCE = 'Tell me about a time you led a team through a difficult change and what you learned from it.'
const openness = d => { const m = /Q0,(-?[\d.]+)\s.*?Q0,(-?[\d.]+)\s/.exec(d || ''); return m ? (Number(m[2]) - Number(m[1])) / 2 : NaN }

// ---------------------------------------------------------------------------------------------------
t.section('1. starting, pacing and stopping')
{
  t.ok(MIN_FRAME_MS >= 16 && MIN_FRAME_MS <= 34, 'frames are paced between 30 and 60 per second', String(MIN_FRAME_MS))
  const { time, svg, driver } = make()
  driver.start()
  t.ok(svg.get('mouthInner').writes >= 1, 'the resting face is painted immediately, before the first frame')
  t.eq(time.scheduled, 1, 'one frame is requested')
  const w0 = svg.get('head').writes
  time.run(2000)
  t.ok(svg.get('head').writes > w0 + 10, 'the head moves over two seconds')
  t.ok(time.scheduled < 2000 / 16 + 5, 'it asks for frames, never in a tight loop')
  const before = time.scheduled
  driver.start(); driver.start()
  t.eq(time.scheduled, before, 'starting twice does not run two loops')
  driver.pause()
  const writes = svg.get('head').writes
  time.run(500)
  t.eq(svg.get('head').writes, writes, 'paused: nothing moves')
  t.eq(time.queue.size, 0, 'and no frame is left queued')
  driver.start()
  time.run(300)
  t.ok(svg.get('head').writes > writes, 'start resumes it')
  driver.destroy()
  t.eq(time.queue.size, 0, 'destroy leaves no frame queued')
  const w2 = svg.get('head').writes
  time.run(300)
  t.eq(svg.get('head').writes, w2, 'and nothing moves afterwards')
  driver.start()
  time.run(100)
  t.eq(svg.get('head').writes, w2, 'a destroyed driver cannot be restarted')
}
{
  // a long pause (tab in the background) must not become one giant animation step
  const { time, svg, driver } = make()
  driver.start()
  time.run(500)
  driver.pause()
  time.t += 60_000
  driver.start()
  time.run(64)
  const head = svg.get('head').attrs.transform
  t.ok(/translate\(-?[\d.]+ -?[\d.]+\) rotate\(-?[\d.]+ 100 134\)/.test(head) && !/NaN/.test(head), 'resuming after a minute away gives a normal pose', head)
}

// ---------------------------------------------------------------------------------------------------
t.section('2. speaking')
{
  const ctl = createSpeechSync({ now: () => 0 })
  const { time, svg, state, driver } = make()
  const realNow = time.now
  const live = createSpeechSync({ now: realNow })
  state.in = inputs({ controller: live, speechText: SENTENCE })
  driver.start()
  time.run(200)
  t.ok(openness(svg.get('mouthInner').attrs.d) < 0.1, 'silent: the mouth is closed')
  live.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'v' })
  state.in = inputs({ controller: live, speechText: SENTENCE, speaking: true })
  const seen = new Set(); let max = 0
  for (let i = 0; i < 60; i++) { time.run(32); const d = svg.get('mouthInner').attrs.d; seen.add(d); max = Math.max(max, openness(d)) }
  t.ok(seen.size >= 8 && max > 1.5, 'talking opens and moves the mouth', `${seen.size} shapes, max ${max.toFixed(2)}`)
  t.ok(live.active, 'the controller stays active while the voice does')
  live.endSpeech()
  state.in = inputs({ controller: live, speechText: SENTENCE, speaking: false })
  time.run(400)
  t.ok(openness(svg.get('mouthInner').attrs.d) < 0.1, 'when the voice ends the mouth closes')
  void ctl
}
{
  // the voice never reported its start: after a grace period the face estimates from the text
  const { time, svg, state, driver } = make()
  const live = createSpeechSync({ now: time.now })
  state.in = inputs({ controller: live, speechText: SENTENCE, speaking: true })
  driver.start()
  time.run(FALLBACK_SYNC_AFTER_MS - 100)
  t.eq(live.active, false, 'it waits for the voice\'s own start event first')
  time.run(300)
  t.eq(live.active, true, `then starts its own estimate after ~${FALLBACK_SYNC_AFTER_MS} ms`)
  let max = 0
  for (let i = 0; i < 40; i++) { time.run(32); max = Math.max(max, openness(svg.get('mouthInner').attrs.d)) }
  t.ok(max > 1.5, 'and the mouth talks')
  state.in = inputs({ controller: live, speechText: SENTENCE, speaking: false })
  time.run(100)
  t.eq(live.active, false, 'speech stopped without an end event (cancelled): the clock is cancelled')
  time.run(400)
  t.ok(openness(svg.get('mouthInner').attrs.d) < 0.1, 'and the mouth closes')
}
{
  // no text, no controller: it must not invent speech
  const { time, svg, state, driver } = make()
  state.in = inputs({ speaking: true })
  driver.start()
  time.run(1500)
  t.ok(openness(svg.get('mouthInner').attrs.d) < 0.1, 'speaking with nothing to say and no controller leaves the mouth closed')
  const live = createSpeechSync({ now: time.now })
  state.in = inputs({ speaking: true, controller: live })
  time.run(1500)
  t.eq(live.active, false, 'a controller with no text is never started from nothing')
}

// ---------------------------------------------------------------------------------------------------
t.section('3. thinking and reduced motion')
{
  const { time, svg, state, driver } = make({ id: 4 })
  state.in = inputs({ thinking: true })
  driver.start()
  const iris = new Set()
  for (let i = 0; i < 60; i++) { time.run(48); iris.add(svg.get('irisL').attrs.transform) }
  t.ok(iris.size >= 2, 'the eyes move while thinking')
}
{
  const calm = make({ reduced: true })
  calm.driver.start()
  const heads = new Set(); const irises = new Set()
  // the iris also dips a little during a blink (y), so the gaze is judged by its sideways position (x) alone
  const irisX = el => /translate\((-?[\d.]+) /.exec(el.attrs.transform)?.[1]
  for (let i = 0; i < 80; i++) { calm.time.run(48); heads.add(calm.svg.get('head').attrs.transform); irises.add(irisX(calm.svg.get('irisL'))) }
  t.eq(heads.size, 1, 'reduced motion: no sway')
  t.eq(irises.size, 1, 'reduced motion: no wandering gaze')
  const live = createSpeechSync({ now: calm.time.now })
  live.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'v' })
  calm.state.in = inputs({ controller: live, speechText: SENTENCE, speaking: true })
  let max = 0
  for (let i = 0; i < 50; i++) { calm.time.run(32); max = Math.max(max, openness(calm.svg.get('mouthInner').attrs.d)) }
  t.ok(max > 1.5, 'reduced motion: the mouth still follows speech')
  calm.driver.setReducedMotion(false)
  const heads2 = new Set()
  for (let i = 0; i < 80; i++) { calm.time.run(48); heads2.add(calm.svg.get('head').attrs.transform) }
  t.ok(heads2.size > 3, 'switching reduced motion off brings the sway back')
}

// ---------------------------------------------------------------------------------------------------
t.section('4. resilience')
{
  // the drawing is replaced by a new one: the loop follows
  const { time, svg, state, driver } = make()
  driver.start()
  time.run(200)
  const fresh = fakeSvg()
  svg.isConnected = false
  state.svg = fresh
  time.run(300)
  t.ok(fresh.get('head').writes > 3, 'a replaced drawing is picked up and animated')
}
{
  // the drawing disappears altogether: wait quietly, do not crash
  const { time, svg, state, driver } = make()
  driver.start()
  time.run(100)
  svg.isConnected = false
  state.svg = null
  time.run(300)
  t.ok(true, 'no drawing yet is not an error')
  t.eq(state.errors.length, 0, 'and nothing is reported')
  state.svg = fakeSvg()
  time.run(200)
  t.ok(state.svg.get('head').writes > 0, 'it resumes when a drawing is back')
}
{
  // an exception stops the loop and is reported once
  const { time, svg, state, driver } = make()
  driver.start()
  time.run(100)
  svg.get('head').setAttribute = () => { throw new Error('boom') }
  svg.els.forEach(e => { e.setAttribute = () => { throw new Error('boom') } })
  time.run(300)
  t.eq(state.errors.length, 1, 'a failure is reported exactly once')
  t.eq(state.errors[0]?.message, 'boom', 'with its message')
  t.eq(time.queue.size, 0, 'and the loop stops')
}
{
  // garbage inputs never produce NaN in the drawing
  const { time, svg, state, driver } = make()
  state.in = { speaking: 'yes', listening: null, thinking: 0, expression: 42, speechText: 7, controller: { active: true, sample: () => ({ active: true, open: NaN, wide: 'x' }), cancel() {}, beginSpeech() {} } }
  driver.start()
  time.run(400)
  const all = svg.els.map(e => Object.values(e.attrs).join(' ')).join(' ')
  t.ok(!/NaN|undefined|Infinity/.test(all), 'nonsense input cannot put NaN into the drawing')
  t.eq(state.errors.length, 0, 'and does not crash the loop')
}
{
  // two drivers are independent
  const a = make({ id: 1 }); const b = make({ id: 2 })
  a.driver.start(); b.driver.start()
  a.time.run(300); b.time.run(300)
  a.driver.destroy()
  const wb = b.svg.get('head').writes
  b.time.run(300)
  t.ok(b.svg.get('head').writes > wb, 'destroying one face does not stop another')
  b.driver.destroy()
}

t.finish()
