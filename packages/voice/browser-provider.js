// v4.1 Phase 6 — Browser Voice Provider.
//
// Contract used by every UI layer. Any future provider (OpenAI Realtime,
// ElevenLabs, Azure) must implement the SAME shape — flipping providers is a
// configuration change, not a code change.
//
//   provider.capabilities()  → { canSpeak, canListen, provider, streaming }
//   provider.isSupported()   → boolean
//   provider.voices()        → Promise<Array<{ id, name, lang, default }>>
//   provider.speak(text, opts) → Promise<void>  // resolves on end; cancellable via cancelSpeak()
//   provider.pauseSpeak() / resumeSpeak() / cancelSpeak()
//   provider.listen({ continuous, interimResults, lang, onPartial, onFinal, onError, onEnd }) → { stop }
//
// ZERO cost. Uses only `speechSynthesis` and `SpeechRecognition`.
// Everything is guarded so SSR imports do not throw.
//
// speak() also accepts, all optional and additive:
//   voiceProfile   { gender, slot, pitch, rate } -- speak as one particular interviewer. The voice is
//                  chosen deterministically from what this device has installed (see
//                  voice-selection.js) so the same interviewer always sounds the same.
//   onStart(info)  info = { voiceKey, rate, pitch, lang } -- which voice is really speaking
//   onBoundary(e)  every word boundary the browser reports (e.charIndex is where the word starts),
//                  so a face can move its mouth in time with the voice
//   shouldSpeak()  asked once the voice list is loaded, just before anything is spoken; false means the caller has moved on
//                  in the meantime (another press, Stop, the page was left) and nothing is spoken. The voice list can take a
//                  moment on the first call (Chrome fills it in asynchronously), so a late line must be able to stand down.
//   localOnly      speak only with a voice that runs on this device (voice.localService === true). A "network" voice (the Google
//                  voices in Chrome, the "Online" voices in Edge) sends the text to the browser maker's servers to be turned into
//                  sound. When no local voice can say it, nothing is spoken (onStart never fires), and the browser's own default
//                  voice is never used either, because that one may be a network voice too.
// An explicit `voice`, `rate` or `pitch` always wins over the profile.
import { resolveSpeechVoice } from './voice-selection.js'

// ────────────────────────────────────────────────────────────────
// Human-readable translation for browser SpeechRecognition error codes.
// See: https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognitionErrorEvent/error
// ────────────────────────────────────────────────────────────────
function translateRecognitionError(code) {
  const c = String(code || '').toLowerCase()
  if (c === 'not-allowed' || c === 'notallowederror' || c === 'securityerror') return 'Microphone permission denied. Click the mic icon in your browser\'s address bar → Allow, then reload the page.'
  if (c === 'service-not-allowed') return 'Your browser blocked the speech service (org policy or private-window restriction). Try a normal window in Chrome or Edge.'
  if (c === 'audio-capture' || c === 'notfounderror' || c === 'devicesnotfounderror') return 'No microphone detected. Connect a mic or check macOS/Windows sound settings, then retry.'
  if (c === 'network') return 'Your browser\'s speech recognition needs internet — check your connection and retry.'
  if (c === 'bad-grammar' || c === 'language-not-supported') return 'Speech recognition doesn\'t support this language on your browser. Try en-US.'
  if (c === 'no-speech') return 'No speech detected. Speak a little louder and try again.'
  if (c === 'aborted') return 'Recording was interrupted. Tap the mic and try again.'
  if (c === 'invalidstateerror') return 'Recognition is already running or the audio device is busy. Wait a second and retry.'
  if (c === 'unsupported') return 'Your browser does not support Web Speech Recognition. Chrome, Edge, or Safari 14.5+ are recommended.'
  return `Speech recognition failed (${code}). Try reloading the page.`
}

function hasWindow() { return typeof window !== 'undefined' }

function getSpeechRecognition() {
  if (!hasWindow()) return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function hasSynthesis() {
  return hasWindow() && typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined'
}

function hasRecognition() { return !!getSpeechRecognition() }

// The visitor's own language, so a regional voice matching it can be preferred (en-GB for a UK visitor).
function localeHint() {
  try { const l = hasWindow() && window.navigator && window.navigator.language; return typeof l === 'string' ? l : undefined } catch { return undefined }
}

// A caller's listener must never be able to break the speech itself.
function safely(fn, ...args) {
  if (typeof fn !== 'function') return
  try { fn(...args) } catch { /* ignore: a UI bug must not stop the interview from speaking */ }
}

// The caller's "should this still be spoken?" check. Anything but a clear `false` (including a check that throws) means yes.
function stillWanted(fn) {
  if (typeof fn !== 'function') return true
  try { return fn() !== false } catch { return true }
}

// ────────────────────────────────────────────────────────────────
// Voice selection — pick the most natural voice available on device.
// Preference order: en-* neural voices > en-US Google/Alex > any en-* > default.
// ────────────────────────────────────────────────────────────────
function rankVoice(v) {
  const name = (v.name || '').toLowerCase()
  const lang = (v.lang || '').toLowerCase()
  let s = 0
  if (name.includes('natural') || name.includes('neural')) s += 40
  if (name.includes('google')) s += 25
  if (name.includes('samantha') || name.includes('alex') || name.includes('karen') || name.includes('daniel')) s += 20
  if (name.includes('female')) s += 5
  if (lang.startsWith('en-us')) s += 20
  else if (lang.startsWith('en-gb')) s += 15
  else if (lang.startsWith('en')) s += 10
  if (v.default) s += 3
  return s
}

function bestVoice(voices, preferred) {
  if (!Array.isArray(voices) || !voices.length) return null
  if (preferred) {
    const hit = voices.find((v) => v.voiceURI === preferred || v.name === preferred)
    if (hit) return hit
  }
  return [...voices].sort((a, b) => rankVoice(b) - rankVoice(a))[0] || null
}

async function loadVoicesAsync() {
  if (!hasSynthesis()) return []
  const list = window.speechSynthesis.getVoices() || []
  if (list.length) return list
  // Chrome fires voiceschanged asynchronously the first time. Whichever comes first (the event, or 900 ms) ends the wait, and the other is
  // withdrawn: a browser that never fires the event (or has no voice at all) would otherwise be left with one more listener on the speech
  // engine for every line asked for.
  return new Promise((resolve) => {
    const synth = window.speechSynthesis
    let timer = null
    const done = () => {
      clearTimeout(timer)
      synth.removeEventListener?.('voiceschanged', done)
      resolve(synth.getVoices() || [])
    }
    timer = setTimeout(done, 900)
    synth.addEventListener('voiceschanged', done, { once: true })
  })
}

// ────────────────────────────────────────────────────────────────
// The provider itself.
// ────────────────────────────────────────────────────────────────
export function createBrowserVoiceProvider() {
  let currentUtterance = null
  let currentRecognition = null

  const provider = {
    name: 'browser',

    capabilities() {
      return {
        provider: 'browser',
        canSpeak:  hasSynthesis(),
        canListen: hasRecognition(),
        streaming: false, // no real-time streaming from browser
        free: true,
      }
    },

    isSupported() {
      return hasSynthesis() || hasRecognition()
    },

    async voices() {
      if (!hasSynthesis()) return []
      const list = await loadVoicesAsync()
      return list.map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang, default: v.default }))
    },

    // ────── SPEAK ──────
    async speak(text, opts = {}) {
      if (!hasSynthesis()) throw new Error('speech-synthesis-unavailable')
      if (!text || !String(text).trim()) return
      // Cancel anything already speaking so we never stack.
      this.cancelSpeak()
      const installed = await loadVoicesAsync()
      // The voice list may have taken a moment; whoever asked may have moved on since (see shouldSpeak above).
      if (!stillWanted(opts.shouldSpeak)) return
      const voices = opts.localOnly ? installed.filter((v) => v && v.localService === true) : installed
      // Speaking as a particular interviewer: the profile picks the voice (and its pitch and rate).
      const profile = opts.voiceProfile && typeof opts.voiceProfile === 'object' ? opts.voiceProfile : null
      const resolved = profile ? resolveSpeechVoice(voices, profile, { localeHint: localeHint() }) : null
      const named = opts.voice ? voices.find((v) => v.voiceURI === opts.voice || v.name === opts.voice) : null
      const voice = named || (resolved ? resolved.voice : bestVoice(voices, opts.voice))
      // Local voices only, and none can say it: stay silent rather than let the browser pick its default voice (which may be online).
      if (opts.localOnly && !voice) return
      return new Promise((resolve, reject) => {
        try {
          const u = new window.SpeechSynthesisUtterance(String(text))
          if (voice) u.voice = voice
          u.rate   = typeof opts.rate   === 'number' ? opts.rate   : resolved ? resolved.rate  : 1.0
          u.pitch  = typeof opts.pitch  === 'number' ? opts.pitch  : resolved ? resolved.pitch : 1.0
          u.volume = typeof opts.volume === 'number' ? opts.volume : 1.0
          if (opts.lang) u.lang = opts.lang
          else if (resolved) u.lang = resolved.lang
          u.onstart = () => {
            safely(opts.onStart, { voiceKey: voice ? String(voice.voiceURI || voice.name || 'voice') : 'default', rate: u.rate, pitch: u.pitch, lang: u.lang || voice?.lang || '' })
          }
          if (typeof opts.onBoundary === 'function') u.onboundary = (e) => safely(opts.onBoundary, e)
          u.onend   = () => { currentUtterance = null; safely(opts.onEnd); resolve() }
          u.onerror = (e) => {
            currentUtterance = null
            // 'canceled' + 'interrupted' are expected — do not reject.
            if (e?.error === 'canceled' || e?.error === 'interrupted') { resolve(); return }
            safely(opts.onError, e); reject(new Error(e?.error || 'speech-synthesis-failed'))
          }
          u.onpause  = () => opts.onPause?.()
          u.onresume = () => opts.onResume?.()
          currentUtterance = u
          window.speechSynthesis.speak(u)
        } catch (e) { reject(e) }
      })
    },

    pauseSpeak()  { try { if (hasSynthesis() && window.speechSynthesis.speaking && !window.speechSynthesis.paused) window.speechSynthesis.pause() } catch {} },
    resumeSpeak() { try { if (hasSynthesis() && window.speechSynthesis.paused) window.speechSynthesis.resume() } catch {} },
    cancelSpeak() { try { if (hasSynthesis()) window.speechSynthesis.cancel() } catch {} finally { currentUtterance = null } },
    isSpeaking()  { try { return hasSynthesis() && (window.speechSynthesis.speaking || window.speechSynthesis.pending) } catch { return false } },

    // ────── LISTEN ──────
    // Phase 8 hardening:
    //   • Wait for any active TTS to fully cancel before starting recognition
    //     (Bug D — TTS/STT race condition on Chrome/Edge).
    //   • Surface human-readable error codes: not-allowed, no-speech, aborted,
    //     audio-capture, network, service-not-allowed, InvalidStateError…
    //   • On `no-speech` in continuous mode, auto-restart transparently so the
    //     user doesn't have to click the mic again after a brief pause.
    listen({ continuous = false, interimResults = true, lang = 'en-US', maxDurationMs = 20000, onPartial, onFinal, onError, onStart, onEnd } = {}) {
      const SR = getSpeechRecognition()
      if (!SR) {
        const err = new Error('speech-recognition-unavailable')
        err.code = 'unsupported'
        err.userMessage = 'Your browser does not support Web Speech Recognition. Chrome, Edge, or Safari 14.5+ are recommended.'
        onError?.(err)
        return { stop() {}, abort() {} }
      }
      // Cancel any prior recognition or in-flight speech BEFORE creating the
      // new recognition instance. Some browsers throw InvalidStateError if a
      // new .start() is invoked while the audio device is still held by TTS.
      this.stopListen()
      try { if (hasSynthesis() && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) window.speechSynthesis.cancel() } catch {}

      const rec = new SR()
      rec.continuous = !!continuous
      rec.interimResults = !!interimResults
      rec.lang = lang
      rec.maxAlternatives = 1
      let finalBuf = ''
      let watchdog = null
      let sessionEnded = false        // Set true when caller explicitly stops
      let sessionStartedAt = Date.now()
      let restartCount = 0            // guard against infinite restart loops

      rec.onstart = () => {
        onStart?.()
        if (maxDurationMs) watchdog = setTimeout(() => { sessionEnded = true; try { rec.stop() } catch {} }, maxDurationMs)
      }
      rec.onresult = (event) => {
        let interim = ''
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i]
          if (r.isFinal) finalBuf += r[0].transcript
          else interim += r[0].transcript
        }
        if (interim && onPartial) onPartial(interim, finalBuf)
        if (finalBuf && onFinal) onFinal(finalBuf, false)
      }
      rec.onerror = (e) => {
        const code = e?.error || 'unknown'
        // Phase 8 fix: 'aborted'/'no-speech' were previously swallowed
        // UNCONDITIONALLY, including for non-continuous (single-shot)
        // sessions. For continuous mode this is correct -- onend restarts
        // transparently (see below) -- but a single-shot caller (e.g.
        // NovaVoiceControls' MicButton, used by the sitewide Nova widget and
        // mock-interview/browser) got NO error at all: the session just
        // ended via onend with an empty transcript and no explanation. Only
        // suppress these for continuous sessions now.
        if (continuous && (code === 'aborted' || code === 'no-speech')) {
          return
        }
        const err = new Error(code)
        err.code = code
        err.userMessage = translateRecognitionError(code)
        onError?.(err)
      }
      rec.onend = () => {
        // iOS Safari + some Android browsers END recognition after each
        // utterance even when continuous:true. If the caller wanted a
        // continuous session AND hasn't explicitly stopped AND we're still
        // within the max-duration window, restart it transparently.
        if (continuous && !sessionEnded && (Date.now() - sessionStartedAt) < maxDurationMs) {
          if (restartCount < 30) {
            restartCount += 1
            // Phase 8 fix: clear the outgoing watchdog BEFORE restarting.
            // Previously this returned without clearing it, so `onstart`
            // firing again on the restart scheduled a SECOND watchdog while
            // the first (set at the ORIGINAL start time, for the ORIGINAL
            // maxDurationMs) was still pending -- across enough restarts
            // this stacked orphaned timers, the earliest of which could
            // call rec.stop() well before the session's real time budget
            // was exhausted, silently truncating a long continuous answer.
            if (watchdog) { clearTimeout(watchdog); watchdog = null }
            try { rec.start(); return } catch { /* fall through to end */ }
          }
          // Phase 8 fix: hitting the restart-loop safety cap while the user
          // was still actively mid-session (not manually stopped, still
          // within maxDurationMs) is an involuntary stop, not a normal
          // completion -- iOS/Android end continuous recognition after
          // every utterance, so a long answer with many natural pauses can
          // genuinely exhaust 30 restarts. Previously this fell straight
          // through to onEnd with no error at all, leaving the mic button
          // silently revert to idle as if the user had stopped it
          // themselves. Now it's surfaced so the UI's error banner fires.
          const err = new Error('recognition-restart-limit')
          err.code = 'restart-limit'
          err.userMessage = 'Voice recognition had to restart too many times and stopped automatically. Tap the mic to continue.'
          onError?.(err)
        }
        if (watchdog) clearTimeout(watchdog)
        currentRecognition = null
        onEnd?.(finalBuf)
      }
      try {
        // Small delay so cancel of prior TTS can settle. 50ms is invisible
        // to users but prevents InvalidStateError on Chrome / Edge.
        setTimeout(() => { try { rec.start() } catch (startErr) { const err = new Error(startErr?.name || 'start-failed'); err.code = startErr?.name || 'start-failed'; err.userMessage = translateRecognitionError(startErr?.name); onError?.(err) } }, 50)
      } catch (e) {
        const err = new Error(e?.name || 'start-failed')
        err.code = e?.name || 'start-failed'
        err.userMessage = translateRecognitionError(e?.name)
        onError?.(err)
        return { stop() {}, abort() {} }
      }
      currentRecognition = rec
      return {
        stop() { sessionEnded = true; try { rec.stop() } catch {} },
        abort() { sessionEnded = true; try { rec.abort() } catch {} },
      }
    },

    stopListen()  { try { currentRecognition?.stop() } catch {} finally { currentRecognition = null } },
    isListening() { return !!currentRecognition },
  }

  return provider
}

// A convenient singleton — safe to import from any client component.
// (Server-side: capabilities() returns { canSpeak:false, canListen:false }.)
let _singleton = null
export function getBrowserVoiceProvider() {
  if (_singleton) return _singleton
  _singleton = createBrowserVoiceProvider()
  return _singleton
}
