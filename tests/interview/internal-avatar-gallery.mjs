// The preview gallery (npm run build:avatar-gallery): it must build into ONE self-contained page, and that page
// must come alive when opened -- nine faces, a voice line for each, Speak / Stop / Hear all nine working, and
// an honest message on a browser with no speech engine. The page is opened in jsdom with a fake speech engine.
//
// Run: node --no-warnings tests/interview/internal-avatar-gallery.mjs
import { JSDOM, VirtualConsole } from 'jsdom'
import { execFileSync } from 'node:child_process'
import vm from 'node:vm'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'

const t = createSuite('internal-avatar-gallery')
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const sleep = ms => new Promise(r => setTimeout(r, ms))

// ---- 1. it builds, and what it builds stands alone ------------------------------------------------------
t.section('build')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-gallery-'))
const out = path.join(dir, 'gallery.html')
execFileSync(process.execPath, ['--no-warnings', 'scripts/avatar/build-internal-avatar-gallery.mjs', out], { cwd: repoRoot, stdio: 'pipe' })
const html = fs.readFileSync(out, 'utf8')
t.ok(html.startsWith('<!doctype html>'), 'a complete HTML document')
t.inRange(html.length, 30_000, 600_000, 'a sensible size (all code, no images)')
t.eq(html.match(/<script\b/gi)?.length, 1, 'exactly one <script> tag')
t.eq(html.match(/<\/script/gi)?.length, 1, 'no "</script" hidden inside the bundled code')
t.ok(!/<script[^>]*\ssrc=/i.test(html) && !/<link\b/i.test(html) && !/@import/i.test(html), 'loads nothing from outside')
t.ok(!/\b(?:src|href)\s*=\s*["']?https?:/i.test(html), 'no remote src/href')
const js = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))
let parses = true
try { new vm.Script(js) } catch { parses = false }
t.ok(parses, 'the bundled code is valid JavaScript')
t.ok(/<title>[^<]+<\/title>/.test(html) && /name="viewport"/.test(html), 'has a title and a mobile viewport')
t.ok(/prefers-color-scheme: light/.test(html), 'follows the visitor\'s light/dark preference')

// ---- 2. opened in a browser with speech ------------------------------------------------------------------
t.section('with a speech engine')
const spoken = []
function installFakeSpeech(window) {
  const voices = [['Samantha', 'en-US'], ['Alex', 'en-US'], ['Daniel', 'en-GB'], ['Karen', 'en-AU'], ['Victoria', 'en-US'], ['Rishi', 'en-IN'], ['Anna', 'de-DE']]
    .map(([name, lang], i) => ({ name, lang, voiceURI: name, localService: true, default: i === 0 }))
  class Utterance { constructor(text) { this.text = text; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1; this.lang = '' } }
  let timers = []
  let current = null
  const synth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => voices, addEventListener() {}, removeEventListener() {},
    speak(u) {
      current = u; synth.speaking = true
      spoken.push({ text: u.text, voice: u.voice && u.voice.name, pitch: u.pitch, rate: u.rate, lang: u.lang })
      timers.push(setTimeout(() => u.onstart && u.onstart({}), 4))
      u.text.split(' ').reduce((at, w) => { timers.push(setTimeout(() => u.onboundary && u.onboundary({ name: 'word', charIndex: at }), 8 + at)); return at + w.length + 1 }, 0)
      // never ends on its own inside the test: the test presses Stop
    },
    cancel() {
      timers.forEach(clearTimeout); timers = []
      if (current) { const u = current; current = null; synth.speaking = false; setTimeout(() => u.onerror && u.onerror({ error: 'interrupted' }), 0) }
    },
    pause() {}, resume() {},
  }
  window.SpeechSynthesisUtterance = Utterance
  window.speechSynthesis = synth
}
function open({ speech }) {
  const problems = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', e => problems.push(`jsdomError: ${e.message}`))
  virtualConsole.on('error', (...a) => problems.push(`console.error: ${a.join(' ')}`))
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: pathToFileURL(out).href, virtualConsole,
    beforeParse(window) {
      window.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
      if (speech) installFakeSpeech(window)
    },
  })
  return { dom, window: dom.window, document: dom.window.document, problems }
}

const page = open({ speech: true })
await sleep(80)
const { document, window } = page
const cards = [...document.querySelectorAll('.card')]
t.eq(cards.length, 9, 'nine interviewer cards')
t.ok(cards.every(c => c.querySelector('.face svg')), 'every card has its drawn face')
const names = cards.map(c => c.querySelector('h3').textContent)
t.ok(names.every(n => n.trim().length > 2) && new Set(names).size === 9, `nine different names (${names.join(', ')})`)
t.ok(cards.every(c => /^voice: .+\(en-/.test(c.querySelector('.voice').textContent)), 'each card names the English device voice it will use')
t.ok(new Set(cards.map(c => c.querySelector('.voice').textContent)).size >= 4, 'the voices are spread across the interviewers')
t.ok(/English voices? found/.test(document.querySelector('#voice-count').textContent), 'says how many English voices the device has')
t.ok(document.querySelector('#nospeech').hidden, 'no "no speech" warning when the engine exists')
t.ok(cards.every(c => c.querySelectorAll('select option').length === 13), 'each card offers "automatic" + the 12 expressions')

const card = i => cards[i]
const status = i => card(i).querySelector('.status').textContent
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
const btn = (i, label) => [...card(i).querySelectorAll('button')].find(b => b.textContent.includes(label))

click(btn(2, 'Speak'))
await sleep(60)
t.eq(status(2), 'speaking', 'Speak: the card says it is speaking')
t.ok(card(2).classList.contains('speaking'), 'Speak: the card is highlighted')
t.eq(spoken.length, 1, 'Speak: the browser was asked to speak once')
t.ok(spoken[0].voice && spoken[0].lang.startsWith('en') && typeof spoken[0].pitch === 'number', 'Speak: with an English device voice, a pitch and a rate')

click(btn(5, 'Speak'))
await sleep(60)
t.eq([0, 1, 2, 3, 4, 5, 6, 7, 8].map(status).filter(s => s === 'speaking').length, 1, 'only one interviewer speaks at a time')
t.eq(status(5), 'speaking', 'the one pressed last is the one speaking')
t.eq(status(2), 'idle', 'the one that was interrupted is quiet again (and stays quiet)')

click(document.querySelector('#stop-all'))
await sleep(40)
t.ok([0, 1, 2, 3, 4, 5, 6, 7, 8].every(i => status(i) === 'idle'), 'Stop: everyone is idle')
t.ok(window.__gallery.state.cards.every(c => !c.inputs.speaking), 'Stop: no face is left in its "speaking" pose')

spoken.length = 0
document.querySelector('#sample').value = 'Tell me about yourself.'
click(document.querySelector('#hear-all'))
await sleep(60)
t.eq(status(0), 'speaking', 'Hear all nine: starts with the first interviewer')
t.ok(/^Hi, I'm Amara\./.test(spoken[0].text), 'Hear all nine: they introduce themselves by first name')
const beforeStop = spoken.length
click(document.querySelector('#stop-all'))
await sleep(200)
t.eq(spoken.length, beforeStop, 'Stop ends the whole queue: nobody else starts talking afterwards')
t.ok([0, 1, 2, 3, 4, 5, 6, 7, 8].every(i => status(i) === 'idle'), 'Stop (queue): everyone is idle')

// choosing an expression is passed on to the face
const sel = card(0).querySelector('select')
sel.value = sel.options[2].value
sel.dispatchEvent(new window.Event('change', { bubbles: true }))
t.eq(window.__gallery.state.cards[0].inputs.expression, sel.options[2].value, 'the expression menu reaches the face')
sel.value = ''
sel.dispatchEvent(new window.Event('change', { bubbles: true }))
t.eq(window.__gallery.state.cards[0].inputs.expression, undefined, '"automatic" hands control back to the interviewer')

t.eq(page.problems, [], 'no script errors while all of this happened')
window.close()

// ---- 3. opened in a browser with no speech engine --------------------------------------------------------
t.section('without a speech engine')
const mute = open({ speech: false })
await sleep(60)
t.eq(mute.document.querySelectorAll('.card .face svg').length, 9, 'the nine faces still appear')
t.ok(!mute.document.querySelector('#nospeech').hidden, 'a plain-language warning is shown')
t.ok([...mute.document.querySelectorAll('.card button')].filter(b => b.textContent.includes('Speak')).every(b => b.disabled), 'Speak is disabled')
t.eq(mute.problems, [], 'no script errors')
mute.window.close()

fs.rmSync(dir, { recursive: true, force: true })
t.finish()
