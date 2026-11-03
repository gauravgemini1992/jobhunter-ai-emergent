// The browser voice provider, extended for the in-house avatar: it can speak with an interviewer's own
// voice profile, and it reports when speech starts, which word it is on, and when it ends -- the
// signals the face uses to move its mouth. Plain node with a fake speechSynthesis engine.
//
// Everything that existed before (default voice choice, rate/pitch/volume, cancel semantics, error
// handling) has to behave exactly as it did, so those are checked here too.
//
// Run: node --no-warnings tests/interview/internal-avatar-speech.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { createBrowserVoiceProvider } from '../../packages/voice/browser-provider.js'
import { resolveSpeechVoice } from '../../packages/voice/voice-selection.js'
import { voiceProfileForCharacter } from '../../services/interview/avatar/internal/voice-profile.js'

const t = createSuite('internal-avatar-speech')

const V = (name, lang, extra = {}) => ({ name, lang, voiceURI: name, localService: true, default: false, ...extra })
const VOICES = [
  V('Samantha', 'en-US', { default: true }), V('Alex', 'en-US'), V('Daniel', 'en-GB'), V('Karen', 'en-AU'), V('Moira', 'en-IE'), V('Tessa', 'en-ZA'),
  V('Microsoft Aria Online (Natural) - English (United States)', 'en-US', { localService: false }),
  V('Microsoft Guy Online (Natural) - English (United States)', 'en-US', { localService: false }),
  V('Microsoft Sonia Online (Natural) - English (United Kingdom)', 'en-GB', { localService: false }),
  V('Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB', { localService: false }),
  V('Zarvox', 'en-US'), V('Amelie', 'fr-CA'), V('Kyoko', 'ja-JP'),
]

class FakeUtterance {
  constructor(text) { Object.assign(this, { text, voice: null, rate: 1, pitch: 1, volume: 1, lang: '', onstart: null, onend: null, onerror: null, onboundary: null, onpause: null, onresume: null }) }
}

function installEngine({ voices = VOICES, autoEnd = true } = {}) {
  const engine = {
    voices, spoken: [], current: null, speaking: false, pending: false, paused: false,
    getVoices() { return this.voices },
    addEventListener() {}, removeEventListener() {},
    speak(u) {
      this.spoken.push(u); this.current = u; this.speaking = true
      setTimeout(() => { u.onstart?.({}); if (autoEnd) setTimeout(() => this.finish(), 2) }, 1)
    },
    finish() { const u = this.current; if (!u) return; this.current = null; this.speaking = false; u.onend?.({}) },
    fail(error) { const u = this.current; if (!u) return; this.current = null; this.speaking = false; u.onerror?.({ error }) },
    cancel() { const u = this.current; this.current = null; this.speaking = false; if (u) u.onerror?.({ error: 'canceled' }) },
    pause() {}, resume() {},
  }
  globalThis.window = globalThis
  globalThis.window.speechSynthesis = engine
  globalThis.window.SpeechSynthesisUtterance = FakeUtterance
  return engine
}
const tick = (ms = 12) => new Promise(r => setTimeout(r, ms))

// ---------------------------------------------------------------------------------------------------
t.section('1. nothing changes for callers that do not use the new options')
{
  const engine = installEngine()
  const p = createBrowserVoiceProvider()
  const starts = []
  let ended = 0
  await p.speak('Welcome to your interview.', { onStart: info => starts.push(info), onEnd: () => { ended++ } })
  const u = engine.spoken[0]
  t.eq(u.text, 'Welcome to your interview.', 'the text is spoken as given')
  t.eq([u.rate, u.pitch, u.volume], [1, 1, 1], 'default rate, pitch and volume are untouched')
  t.ok(u.voice && /^en/i.test(u.voice.lang), 'a natural English voice is picked as before', u.voice?.name)
  t.eq(u.onboundary, null, 'no word-boundary handler is attached unless someone asks for it')
  t.eq(ended, 1, 'onEnd fires once')
  t.eq(starts.length, 1, 'onStart fires once')
  t.ok(starts[0] && typeof starts[0].voiceKey === 'string' && starts[0].voiceKey.length > 0, 'onStart now also says which voice is speaking')
  t.eq(starts[0].rate, 1, 'and at what rate')

  await p.speak('  ')
  await p.speak('')
  t.eq(engine.spoken.length, 1, 'blank text is never spoken')

  const e2 = installEngine({ voices: [] })
  await p.speak('No voices installed at all.')
  t.eq(e2.spoken.length, 1, 'with no voices the browser default is used, as before')
  t.eq(e2.spoken[0].voice, null, 'and no voice is forced')

  const e3 = installEngine()
  await p.speak('Rate and pitch', { rate: 1.2, pitch: 0.8, volume: 0.5, lang: 'en-GB' })
  t.eq([e3.spoken[0].rate, e3.spoken[0].pitch, e3.spoken[0].volume, e3.spoken[0].lang], [1.2, 0.8, 0.5, 'en-GB'], 'explicit rate, pitch, volume and language still apply')

  const e4 = installEngine()
  await p.speak('Preferred voice', { voice: 'Daniel' })
  t.eq(e4.spoken[0].voice.name, 'Daniel', 'a preferred voice by name still wins')
}

// ---------------------------------------------------------------------------------------------------
t.section('2. speaking as a particular interviewer')
{
  const p = createBrowserVoiceProvider()
  const seen = new Map()
  for (let id = 1; id <= 9; id++) {
    const engine = installEngine()
    const profile = voiceProfileForCharacter(id)
    const expected = resolveSpeechVoice(VOICES, profile, { localeHint: 'en-US' })
    let info = null
    await p.speak(`Hello, I am interviewer number ${id}.`, { voiceProfile: profile, onStart: i => { info = i } })
    const u = engine.spoken[0]
    t.eq(u.voice?.voiceURI, expected.voice?.voiceURI, `character ${id}: the voice is the one chosen for that profile`)
    t.eq([u.pitch, u.rate], [expected.pitch, expected.rate], `character ${id}: pitch and rate come from the profile`)
    t.eq(u.lang, expected.lang, `character ${id}: the language matches the voice`)
    t.eq(info?.voiceKey, expected.voiceKey, `character ${id}: onStart names the voice (so the lip-sync can learn its speed)`)
    t.eq(info?.rate, expected.rate, `character ${id}: onStart reports the real rate`)
    seen.set(id, u.voice?.voiceURI)

    // same character, same voice, every time
    const again = installEngine()
    await p.speak('A second question.', { voiceProfile: profile })
    t.eq(again.spoken[0].voice?.voiceURI, u.voice?.voiceURI, `character ${id}: the voice is the same on the next question`)
  }
  t.ok(new Set(seen.values()).size >= 5, 'the nine interviewers do not all sound alike', JSON.stringify([...seen.values()]))

  // an explicit voice or rate still wins over the profile
  const engine = installEngine()
  await p.speak('Override', { voiceProfile: voiceProfileForCharacter(3), voice: 'Daniel', rate: 1.3, pitch: 0.9 })
  t.eq(engine.spoken[0].voice.name, 'Daniel', 'an explicit voice overrides the profile')
  t.eq([engine.spoken[0].rate, engine.spoken[0].pitch], [1.3, 0.9], 'an explicit rate and pitch override the profile')

  // a garbage profile is harmless
  const e2 = installEngine()
  await p.speak('Garbage profile', { voiceProfile: 'nope' })
  t.ok(e2.spoken[0].voice === null || /^en/i.test(e2.spoken[0].voice.lang), 'a nonsense profile still gives a sensible English voice')
  t.eq([e2.spoken[0].rate, e2.spoken[0].pitch].every(Number.isFinite), true, 'with finite rate and pitch')
}

// ---------------------------------------------------------------------------------------------------
t.section('3. word boundaries and the end of speech')
{
  const p = createBrowserVoiceProvider()
  const engine = installEngine({ autoEnd: false })
  const events = []
  const done = p.speak('One two three', {
    voiceProfile: voiceProfileForCharacter(1),
    onStart: info => events.push(['start', info.voiceKey]),
    onBoundary: e => events.push(['word', e.charIndex]),
    onEnd: () => events.push(['end']),
  })
  await tick()
  const u = engine.spoken[0]
  t.eq(typeof u.onboundary, 'function', 'a boundary handler is attached when requested')
  u.onboundary({ name: 'word', charIndex: 0, charLength: 3 })
  u.onboundary({ name: 'word', charIndex: 4, charLength: 3 })
  u.onboundary({ name: 'sentence', charIndex: 8 })
  engine.finish()
  await done
  t.eq(events.map(e => e[0]), ['start', 'word', 'word', 'word', 'end'], 'start, then every boundary, then end')
  t.eq(events.filter(e => e[0] === 'word').map(e => e[1]), [0, 4, 8], 'boundaries carry the character index')

  // a throwing listener never breaks the speech
  const e2 = installEngine({ autoEnd: false })
  const d2 = p.speak('Resilient', { onBoundary: () => { throw new Error('listener bug') }, onStart: () => { throw new Error('listener bug') } })
  await tick()
  e2.spoken[0].onboundary({ charIndex: 1 })
  e2.finish()
  await d2
  t.ok(true, 'a listener that throws does not stop the speech or reject it')
}

// ---------------------------------------------------------------------------------------------------
t.section('4. cancelling and failing')
{
  const p = createBrowserVoiceProvider()
  const engine = installEngine({ autoEnd: false })
  let ended = 0
  let errored = 0
  const d1 = p.speak('Cancel me please', { onEnd: () => { ended++ }, onError: () => { errored++ } })
  await tick()
  p.cancelSpeak()
  await d1
  t.eq([ended, errored], [0, 0], 'cancelling resolves quietly: not an end, not an error (the page decides what to show)')

  const e2 = installEngine({ autoEnd: false })
  let errSeen = null
  const d2 = p.speak('This will fail', { onError: e => { errSeen = e } })
  await tick()
  e2.fail('synthesis-failed')
  let rejected = null
  try { await d2 } catch (e) { rejected = e }
  t.ok(rejected && /synthesis-failed/.test(rejected.message), 'a real failure still rejects')
  t.eq(errSeen?.error, 'synthesis-failed', 'and still reaches onError')

  // a new utterance replaces the one in flight instead of stacking
  const e3 = installEngine({ autoEnd: false })
  const first = p.speak('First question')
  await tick()
  const second = p.speak('Second question')
  await tick()
  await first
  t.eq(e3.spoken.map(u => u.text), ['First question', 'Second question'], 'the second question starts after the first was cut off')
  e3.finish()
  await second
}

// ---------------------------------------------------------------------------------------------------
// The two options for a caller that must not leave a line playing after the visitor moved on, or send it to an online voice. (The public pages used them
// for their preview until release 13 replaced it with recordings; the options stay.) `shouldSpeak`, so a line the visitor already stopped is not heard
// afterwards, and `localOnly`, so the example line never leaves the device (a "network" voice sends its text to the browser maker).
t.section('5. only while it is still wanted, and only with a voice that runs on this device')
{
  const p = createBrowserVoiceProvider()
  const isLocal = (u) => !!u && !!u.voice && u.voice.localService === true
  const locals = VOICES.filter((v) => v.localService === true)
  const onlineVoices = VOICES.filter((v) => v.localService === false)
  // The browser's voice list can arrive late (Chrome). This engine holds the provider's wait until the test says the list is in.
  const lateEngine = () => {
    const engine = installEngine({ voices: [] })
    const wait = { fire: null }
    engine.addEventListener = (type, fn) => { if (type === 'voiceschanged') wait.fire = fn }
    return { engine, wait, deliver: (list) => { engine.voices = list; wait.fire?.() } }
  }
  // An engine whose (empty) voice list is final: the provider does not wait the full nine tenths of a second for it.
  const bareEngine = (voices) => {
    const engine = installEngine({ voices })
    engine.addEventListener = (type, fn) => { if (type === 'voiceschanged') fn() }
    return engine
  }

  // --- shouldSpeak
  const late = lateEngine()
  let wanted = true
  let startedLate = 0
  const waiting = p.speak('A line nobody wants any more.', { shouldSpeak: () => wanted, onStart: () => { startedLate++ } })
  await tick(5)
  t.ok(typeof late.wait.fire === 'function', 'with no voice list yet, the provider waits for the browser to fill it in')
  wanted = false // the visitor pressed Stop, or another interviewer, while the list was still on its way
  late.deliver(VOICES)
  await waiting
  t.eq(late.engine.spoken.length, 0, 'a line withdrawn while the voice list was loading is never spoken (shouldSpeak is asked once the list is in)')
  t.eq(startedLate, 0, 'and it never reports that it started')

  const late2 = lateEngine()
  const still = p.speak('A line that is still wanted.', { shouldSpeak: () => true, localOnly: true, voiceProfile: voiceProfileForCharacter(2) })
  await tick(5)
  late2.deliver(VOICES)
  await still
  t.eq(late2.engine.spoken.length, 1, 'a line that is still wanted is spoken once the list arrives')
  t.ok(isLocal(late2.engine.spoken[0]), 'and, with localOnly, by a voice on this device', late2.engine.spoken[0]?.voice?.name)

  const e1 = installEngine()
  let asked = 0
  await p.speak('Counting the questions.', { shouldSpeak: () => { asked++; return true } })
  t.eq([asked, e1.spoken.length], [1, 1], 'shouldSpeak is asked once for a line')
  asked = 0
  await p.speak('   ', { shouldSpeak: () => { asked++; return true } })
  t.eq(asked, 0, 'a blank line is dropped before anyone is asked')

  const e2 = installEngine()
  await p.speak('The check is broken.', { shouldSpeak: () => { throw new Error('page bug') } })
  t.eq(e2.spoken.length, 1, 'a shouldSpeak that throws never silences the interview: only a clear false does')
  const e3 = installEngine()
  await p.speak('The check says nothing.', { shouldSpeak: () => undefined })
  t.eq(e3.spoken.length, 1, 'and neither does one that answers with nothing')

  // --- the wait for the voice list leaves nothing behind (a browser that never reports its voices must not collect a listener for every line)
  {
    const quiet = installEngine({ voices: [] })
    const added = []; const removed = []
    quiet.addEventListener = (type, fn) => { added.push({ type, fn }) }
    quiet.removeEventListener = (type, fn) => { removed.push({ type, fn }) }
    const began = Date.now()
    await p.speak('A device with no voices at all.', { localOnly: true })
    t.ok(Date.now() - began >= 800 && Date.now() - began < 3000, 'a browser that never reports its voices is waited for about nine tenths of a second, and no longer')
    t.eq(added.map((a) => a.type), ['voiceschanged'], 'one listener is added to hear when the voice list arrives')
    t.eq(removed.length === 1 && removed[0].type === 'voiceschanged' && removed[0].fn === added[0].fn, true, 'and that same listener is taken away when the wait ends, so asking for many lines leaves none behind')
    t.eq(quiet.spoken.length, 0, 'with no voice on the device, nothing is spoken')

    const arrives = lateEngine()
    const removedEarly = []
    arrives.engine.removeEventListener = (type, fn) => { removedEarly.push({ type, fn }) }
    const pending = p.speak('The list arrives in time.', { localOnly: true })
    await tick(5)
    const listener = arrives.wait.fire
    arrives.deliver(VOICES)
    await pending
    t.eq(removedEarly.length === 1 && removedEarly[0].fn === listener, true, 'when the voice list arrives first, the listener is taken away too (and the timer is cleared)')
    t.eq(arrives.engine.spoken.length, 1, 'and the line is spoken')
  }

  // --- localOnly
  const open = installEngine()
  await p.speak('No restriction.', {})
  t.ok(open.spoken[0].voice && open.spoken[0].voice.localService === false, 'without localOnly, the best-ranked voice in this list is an online one (so the checks below are not vacuous)', open.spoken[0].voice?.name)

  for (let id = 1; id <= 9; id++) {
    const engine = installEngine()
    const profile = voiceProfileForCharacter(id)
    const expected = resolveSpeechVoice(locals, profile, { localeHint: 'en-US' })
    let info = null
    await p.speak(`Hello, I am interviewer number ${id}.`, { voiceProfile: profile, localOnly: true, onStart: (i) => { info = i } })
    const u = engine.spoken[0]
    t.ok(isLocal(u), `character ${id}: a voice that runs on this device speaks`, u?.voice?.name)
    t.eq(u?.voice?.voiceURI, expected.voice?.voiceURI, `character ${id}: it is the voice chosen from the ones on this device`)
    t.eq([u?.pitch, u?.rate], [expected.pitch, expected.rate], `character ${id}: with the profile's pitch and rate`)
    t.eq(info?.voiceKey, expected.voiceKey, `character ${id}: onStart names that voice`)
  }

  const only = installEngine()
  await p.speak('Local only.', { localOnly: true })
  t.ok(isLocal(only.spoken[0]), 'with localOnly and no profile, a voice on this device is picked although an online one ranks higher', only.spoken[0]?.voice?.name)

  const named = installEngine()
  await p.speak('Asked for an online voice by name.', { localOnly: true, voice: 'Microsoft Aria Online (Natural) - English (United States)' })
  t.ok(isLocal(named.spoken[0]), 'an online voice asked for by name is not used', named.spoken[0]?.voice?.name)

  const localNamed = installEngine()
  await p.speak('Asked for a local voice by name.', { localOnly: true, voice: 'Daniel' })
  t.eq(localNamed.spoken[0]?.voice?.name, 'Daniel', 'a voice on this device asked for by name is used')

  const e5 = installEngine({ voices: onlineVoices })
  let started5 = 0
  let ended5 = 0
  const settled5 = await p.speak('Only online voices here.', { localOnly: true, voiceProfile: voiceProfileForCharacter(4), onStart: () => { started5++ }, onEnd: () => { ended5++ } })
  t.eq(e5.spoken.length, 0, 'with only online voices installed, nothing is spoken (the line would leave the device)')
  t.eq([started5, ended5, settled5], [0, 0, undefined], 'and the caller is told nothing started, and the call still settles quietly')

  const e6 = bareEngine([])
  await p.speak('No voices at all.', { localOnly: true })
  t.eq(e6.spoken.length, 0, 'with no voices listed, localOnly does not fall back to the browser\'s default voice (it could be an online one)')

  const e7 = bareEngine([{ name: 'Mystery', lang: 'en-US', voiceURI: 'Mystery' }])
  await p.speak('A voice that does not say where it runs.', { localOnly: true })
  t.eq(e7.spoken.length, 0, 'a voice that does not say it runs on this device is not trusted to')

  // the line before it is always cut off, silent or not
  const e8 = installEngine({ autoEnd: false })
  const before = p.speak('The earlier line.')
  await tick()
  e8.voices = onlineVoices
  await p.speak('A later line with no local voice.', { localOnly: true })
  await before
  t.eq([e8.spoken.length, e8.speaking], [1, false], 'a silent localOnly line still cuts off the one that was playing')
}

// ---------------------------------------------------------------------------------------------------
t.section('6. the browser does not support speech')
{
  delete globalThis.window
  const p = createBrowserVoiceProvider()
  let err = null
  try { await p.speak('hello', { voiceProfile: voiceProfileForCharacter(1) }) } catch (e) { err = e }
  t.eq(err?.message, 'speech-synthesis-unavailable', 'it says so, exactly as before')

  let asked = 0
  let err2 = null
  try { await p.speak('hello', { localOnly: true, shouldSpeak: () => { asked++; return true } }) } catch (e) { err2 = e }
  t.eq([err2?.message, asked], ['speech-synthesis-unavailable', 0], 'also with the new options, and nobody is asked whether to speak')
}

t.finish()
