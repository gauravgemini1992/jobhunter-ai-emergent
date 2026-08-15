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

function hasWindow() { return typeof window !== 'undefined' }

function getSpeechRecognition() {
  if (!hasWindow()) return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function hasSynthesis() {
  return hasWindow() && typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined'
}

function hasRecognition() { return !!getSpeechRecognition() }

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
  // Chrome fires voiceschanged asynchronously the first time.
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(window.speechSynthesis.getVoices() || []), 900)
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      clearTimeout(t)
      resolve(window.speechSynthesis.getVoices() || [])
    }, { once: true })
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
      const voices = await loadVoicesAsync()
      const voice = bestVoice(voices, opts.voice)
      return new Promise((resolve, reject) => {
        try {
          const u = new window.SpeechSynthesisUtterance(String(text))
          if (voice) u.voice = voice
          u.rate   = typeof opts.rate   === 'number' ? opts.rate   : 1.0
          u.pitch  = typeof opts.pitch  === 'number' ? opts.pitch  : 1.0
          u.volume = typeof opts.volume === 'number' ? opts.volume : 1.0
          if (opts.lang) u.lang = opts.lang
          u.onstart = () => { opts.onStart?.() }
          u.onend   = () => { currentUtterance = null; opts.onEnd?.(); resolve() }
          u.onerror = (e) => {
            currentUtterance = null
            // 'canceled' + 'interrupted' are expected — do not reject.
            if (e?.error === 'canceled' || e?.error === 'interrupted') { resolve(); return }
            opts.onError?.(e); reject(new Error(e?.error || 'speech-synthesis-failed'))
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
    listen({ continuous = false, interimResults = true, lang = 'en-US', maxDurationMs = 20000, onPartial, onFinal, onError, onStart, onEnd } = {}) {
      const SR = getSpeechRecognition()
      if (!SR) { onError?.(new Error('speech-recognition-unavailable')); return { stop() {} } }
      // Cancel any prior session.
      this.stopListen()
      const rec = new SR()
      rec.continuous = !!continuous
      rec.interimResults = !!interimResults
      rec.lang = lang
      rec.maxAlternatives = 1
      let finalBuf = ''
      let watchdog = null
      let sessionEnded = false        // Set true when caller explicitly stops
      let sessionStartedAt = Date.now()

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
        if (finalBuf && onFinal) onFinal(finalBuf, false) // isEnd=false until onend
      }
      rec.onerror = (e) => {
        // 'no-speech', 'aborted', 'network' — report but do not throw.
        onError?.(new Error(e?.error || 'speech-recognition-failed'))
      }
      rec.onend = () => {
        // iOS Safari + some Android browsers END recognition after each
        // utterance even when continuous:true. If the caller wanted a
        // continuous session AND hasn't explicitly stopped AND we're still
        // within the max-duration window, restart it transparently.
        if (continuous && !sessionEnded && (Date.now() - sessionStartedAt) < maxDurationMs) {
          try { rec.start(); return } catch { /* fall through to end */ }
        }
        if (watchdog) clearTimeout(watchdog)
        currentRecognition = null
        onEnd?.(finalBuf)
      }
      try { rec.start() } catch (e) { onError?.(e); return { stop() {} } }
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
