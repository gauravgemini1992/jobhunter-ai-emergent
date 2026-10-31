// Browser code of the interviewer-avatar gallery (bundled into one HTML file by
// scripts/avatar/build-internal-avatar-gallery.mjs). It runs the very same modules the live interview
// uses -- the portraits, the animation loop, the lip-sync, the voice selection and the browser voice
// provider -- so what you see and hear here is what a candidate gets. Nothing here talks to a server.
import { INTERNAL_LOOK_IDS, getInternalLook } from '../../services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '../../services/interview/avatar/internal/rig.js'
import { createFaceDriver } from '../../services/interview/avatar/internal/face-driver.js'
import { createSpeechSync } from '../../services/interview/avatar/internal/lipsync.js'
import { voiceProfileForCharacter } from '../../services/interview/avatar/internal/voice-profile.js'
import { INTERVIEWER_CHARACTERS, INTERVIEWER_EXPRESSIONS } from '../../services/interview/interviewer-persona.js'
import { createBrowserVoiceProvider } from '../../packages/voice/browser-provider.js'
import { resolveSpeechVoice } from '../../packages/voice/voice-selection.js'

const SAMPLE = 'Tell me about a time you had to change your mind after getting new information. What did you do, and what did you learn?'
const provider = createBrowserVoiceProvider()
const canSpeak = provider.capabilities().canSpeak
const $ = (sel, root = document) => root.querySelector(sel)
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) { if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null) n.setAttribute(k, v) }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)))
  return n
}

// `run` numbers the presses of Speak / Hear all / Stop. Whatever started earlier sees the number has moved on and
// stands down, so a late "finished" from a cancelled voice can never switch off the face that took over.
const state = { reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, cards: [], run: 0 }
const sampleBox = el('textarea', { id: 'sample', rows: 3, 'aria-label': 'What the interviewers say' }, SAMPLE)

// Chrome hands over its voice list a moment after load (a "voiceschanged" event), so "none yet" is only
// believed once we have waited a little.
let voicesSettled = false
const deviceVoices = () => (canSpeak ? speechSynthesis.getVoices() || [] : [])

function voiceNameFor(id) {
  if (!canSpeak) return 'no speech engine in this browser'
  const voices = deviceVoices()
  if (!voices.length) return voicesSettled ? "the browser's default voice" : 'loading voices…'
  const r = resolveSpeechVoice(voices, voiceProfileForCharacter(id), { localeHint: navigator.language })
  return r.voice ? `${r.voice.name} (${r.voice.lang})` : "the browser's default voice"
}

function refreshVoices() {
  for (const c of state.cards) c.voiceLine.textContent = `voice: ${voiceNameFor(c.id)}`
  const n = deviceVoices().filter(v => /^en/i.test(v.lang)).length
  $('#voice-count').textContent = !canSpeak ? 'speech is not available in this browser'
    : n ? `${n} English voice${n === 1 ? '' : 's'} found on this device`
      : voicesSettled ? 'no English voices found on this device, so the browser default is used' : 'looking for voices on this device…'
}

function makeCard(id) {
  const look = getInternalLook(id)
  const person = INTERVIEWER_CHARACTERS.find(c => c.id === id)
  const controller = createSpeechSync()
  const inputs = { speaking: false, listening: false, thinking: false, expression: undefined, speechText: undefined, controller }

  const face = el('div', { class: 'face', role: 'img', 'aria-label': `${person.displayName}, AI interviewer` })
  face.innerHTML = renderAvatarSvg(look, { idPrefix: `gal-${id}` })
  const status = el('div', { class: 'status' }, 'idle')
  const voiceLine = el('div', { class: 'voice' })
  const speakBtn = el('button', { class: 'btn primary', type: 'button', onclick: () => speakCard(card, sampleBox.value) }, '▶ Speak')
  const stopBtn = el('button', { class: 'btn', type: 'button', onclick: () => stopAll() }, '■ Stop')
  const select = el('select', { 'aria-label': 'Expression', onchange: e => { inputs.expression = e.target.value || undefined } },
    el('option', { value: '' }, 'expression: automatic'), INTERVIEWER_EXPRESSIONS.map(x => el('option', { value: x }, x.replace('_', ' ').toLowerCase())))
  if (!canSpeak) speakBtn.disabled = true

  const root = el('article', { class: 'card', 'data-id': id },
    face,
    el('h3', {}, person.displayName),
    el('p', { class: 'meta' }, `${person.visual.attire} · ${person.personality.baseCommunicationStyle}`),
    voiceLine, status,
    el('div', { class: 'row' }, speakBtn, stopBtn), select)

  const driver = createFaceDriver({
    getSvg: () => face.querySelector('svg'), look, characterId: id, warmth: person.personality.baseWarmth,
    getInputs: () => inputs, reducedMotion: state.reduced,
    onError: e => { status.textContent = `stopped: ${e.message}` },
  })
  const card = { id, root, controller, inputs, driver, status, voiceLine, firstName: String(person.displayName).split(/\s+/)[0].replace(/\.$/, '') }
  driver.start()
  return card
}

function setStatus(card, text) { card.status.textContent = text; card.root.classList.toggle('speaking', text === 'speaking') }

function silence() {
  try { provider.cancelSpeak() } catch { /* nothing speaking */ }
  for (const c of state.cards) { c.inputs.speaking = false; c.controller.cancel(); setStatus(c, 'idle') }
}

function stopAll() { state.run++; silence() }

// One interviewer says one text. `mine` is the press that asked for it; when a newer press has taken over,
// this returns without touching the faces.
async function say(card, text, mine) {
  card.inputs.speaking = true; card.inputs.speechText = text; setStatus(card, 'speaking')
  let started = false
  let watchdog = 0
  // A device with no working voice never fires "start"; give up after a few seconds rather than hang the queue.
  const gaveUp = new Promise(resolve => {
    watchdog = setTimeout(() => {
      if (started) return
      try { provider.cancelSpeak() } catch { /* nothing to cancel */ }
      card.voiceLine.textContent = 'voice: this device did not start speaking'
      resolve()
    }, 4000)
  })
  try {
    await Promise.race([gaveUp, provider.speak(text, {
      voiceProfile: voiceProfileForCharacter(card.id),
      onStart: info => {
        started = true
        card.controller.beginSpeech({ text, rate: info.rate, voiceKey: info.voiceKey })
        card.voiceLine.textContent = `voice: ${voiceNameFor(card.id)}`
      },
      onBoundary: e => { if (typeof e.charIndex === 'number') card.controller.boundary(e.charIndex) },
      onEnd: () => card.controller.endSpeech(),
      onError: () => card.controller.cancel(),
    })])
  } catch { /* the browser refused to speak; the face simply stays quiet */ }
  clearTimeout(watchdog)
  if (mine === state.run) { card.inputs.speaking = false; setStatus(card, 'idle') }
}

async function speakCard(card, text) {
  if (!canSpeak) return
  const mine = ++state.run
  silence()
  await say(card, text, mine)
}

async function hearAll() {
  if (!canSpeak) return
  const mine = ++state.run
  silence()
  for (const card of state.cards) {
    if (mine !== state.run) return
    await say(card, `Hi, I'm ${card.firstName}. ${sampleBox.value}`, mine)
  }
}

function build() {
  const grid = $('#grid')
  for (const id of INTERNAL_LOOK_IDS) { const c = makeCard(id); state.cards.push(c); grid.append(c.root) }
  refreshVoices()
  if (canSpeak) {
    speechSynthesis.addEventListener?.('voiceschanged', () => { voicesSettled = true; refreshVoices() })
    setTimeout(() => { voicesSettled = true; refreshVoices() }, 1500)
  }
  $('#sample-slot').append(sampleBox)
  $('#hear-all').addEventListener('click', hearAll)
  $('#stop-all').addEventListener('click', stopAll)
  const reduce = $('#reduce'); reduce.checked = state.reduced
  reduce.addEventListener('change', () => { state.reduced = reduce.checked; for (const c of state.cards) c.driver.setReducedMotion(state.reduced) })
  document.addEventListener('visibilitychange', () => { for (const c of state.cards) { if (document.hidden) c.driver.pause(); else c.driver.start() } })
  if (!canSpeak) $('#nospeech').hidden = false
  window.__gallery = { state, speakCard, hearAll, stopAll } // handle for the build test and for poking at it in the console
}
build()
