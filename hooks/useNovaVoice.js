'use client'
// v4.1 Phase 6 — useNovaVoice() React hook.
//
// One hook the entire app uses. Wraps whichever voice provider is configured.
// Business code never touches the provider directly.
//
// Returns:
//   supported     boolean — provider is usable in this browser
//   canListen     boolean
//   canSpeak      boolean
//   isListening   boolean
//   isSpeaking    boolean
//   isMuted       boolean — persisted in localStorage
//   partial       string  — in-progress transcript while listening
//   transcript    string  — last finalised transcript
//   error         Error   — last error, if any
//   startListen({ continuous?, lang?, onFinal? })   → stops any prior session
//   stopListen()
//   speak(text, opts?)   → respects mute; auto-cancels previous speech
//   cancelSpeak()
//   pauseSpeak() / resumeSpeak()
//   mute() / unmute() / toggleMute()
//
// The hook cleans up on unmount and cancels any speech + recognition when the
// user navigates away.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getVoiceProvider, NULL_VOICE_PROVIDER } from '@/packages/voice'

const LS_MUTE = 'nova.voice.muted.v1'

function readMuted() {
  if (typeof window === 'undefined') return false
  try { return window.localStorage.getItem(LS_MUTE) === '1' } catch { return false }
}
function writeMuted(v) {
  if (typeof window === 'undefined') return
  try { window.localStorage.setItem(LS_MUTE, v ? '1' : '0') } catch {}
}

async function trackEvent(event, meta = {}) {
  try {
    await fetch('/api/nova/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, meta }),
    })
  } catch {}
}

export function useNovaVoice() {
  // Resolve provider once, on the client only.
  const provider = useMemo(() => (typeof window !== 'undefined' ? getVoiceProvider() : NULL_VOICE_PROVIDER), [])
  const caps = useMemo(() => provider.capabilities(), [provider])

  const [supported,   setSupported]   = useState(false)
  const [canListen,   setCanListen]   = useState(false)
  const [canSpeak,    setCanSpeak]    = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [isSpeaking,  setIsSpeaking]  = useState(false)
  const [isMuted,     setIsMuted]     = useState(false)
  const [partial,     setPartial]     = useState('')
  const [transcript,  setTranscript]  = useState('')
  const [error,       setError]       = useState(null)

  const sessionRef = useRef(null)
  const startedAtRef = useRef(0)

  // Hydrate client-only state after mount so SSR does not thrash.
  useEffect(() => {
    setSupported(provider.isSupported())
    setCanListen(caps.canListen)
    setCanSpeak(caps.canSpeak)
    setIsMuted(readMuted())
  }, [provider, caps])

  // Cleanup on unmount / navigation.
  useEffect(() => {
    return () => {
      try { provider.cancelSpeak() } catch {}
      try { sessionRef.current?.stop() } catch {}
    }
  }, [provider])

  // v4.1 Phase 7 — Voice stability hardening.
  // 1. When the tab is hidden, pause speech + stop listening so we don't burn
  //    a mic session or read audibly into an inactive tab.
  // 2. On beforeunload, cancel everything so the next page load starts clean.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        try { provider.cancelSpeak() } catch {}
        try { sessionRef.current?.stop() } catch {}
        setIsListening(false); setIsSpeaking(false)
      }
    }
    const onBeforeUnload = () => {
      try { provider.cancelSpeak() } catch {}
      try { sessionRef.current?.abort?.() } catch {}
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onBeforeUnload)
    }
  }, [provider])

  const startListen = useCallback(async ({ continuous = false, lang = 'en-US', onFinal, onPartial, onError, skipPermissionCheck = false } = {}) => {
    if (!caps.canListen) {
      const e = new Error('speech-recognition-unavailable')
      e.code = 'unsupported'
      e.userMessage = 'Your browser does not support Web Speech Recognition. Chrome, Edge, or Safari 14.5+ are recommended.'
      setError(e); onError?.(e); return
    }
    // Cancel any in-flight speech so it doesn't bleed into the mic.
    try { provider.cancelSpeak() } catch {}
    // Explicitly request microphone permission via getUserMedia BEFORE starting
    // SpeechRecognition. Chrome sometimes refuses to prompt otherwise, and the
    // recognition just fails silently with `not-allowed`.
    // Phase 8: We always attempt getUserMedia so the browser shows the prompt
    // even if a prior grant existed but was revoked. skipPermissionCheck is
    // still honoured for tight iOS Safari user-gesture loops.
    if (!skipPermissionCheck && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        stream.getTracks().forEach((t) => t.stop())
      } catch (permErr) {
        const e = new Error('mic-permission-denied')
        e.cause = permErr
        e.code = permErr?.name || 'not-allowed'
        e.userMessage = permErr?.name === 'NotFoundError' || permErr?.name === 'DevicesNotFoundError'
          ? 'No microphone detected. Connect a mic and retry.'
          : permErr?.name === 'NotReadableError' || permErr?.name === 'TrackStartError'
          ? 'Your microphone is in use by another app (Zoom, Teams, etc.). Close it and retry.'
          : 'Microphone permission denied. Click the mic icon in the address bar → Allow, then reload.'
        setError(e); onError?.(e)
        trackEvent('nova_voice_permission_denied', { message: permErr?.message, name: permErr?.name })
        return
      }
    }
    setPartial(''); setError(null)
    startedAtRef.current = Date.now()
    trackEvent('nova_voice_started', { mode: continuous ? 'continuous' : 'single' })
    const session = provider.listen({
      continuous, lang, interimResults: true,
      maxDurationMs: continuous ? 180000 : 20000,
      onStart: () => setIsListening(true),
      onPartial: (p) => { setPartial(p); onPartial?.(p) },
      onFinal:   (f) => { setTranscript(f); onFinal?.(f) },
      onError:   (e) => {
        setError(e); setIsListening(false)
        trackEvent('nova_voice_recognition_failed', { message: e?.message, code: e?.code })
        onError?.(e)
      },
      onEnd: (f) => {
        setIsListening(false); setPartial('')
        const duration = Date.now() - startedAtRef.current
        trackEvent('nova_voice_completed', { duration_ms: duration, chars: (f || '').length })
      },
    })
    sessionRef.current = session
  }, [provider, caps])

  const stopListen = useCallback(() => {
    try { sessionRef.current?.stop() } catch {}
    setIsListening(false)
    trackEvent('nova_voice_cancelled', { source: 'stop' })
  }, [])

  const speak = useCallback(async (text, opts = {}) => {
    if (!caps.canSpeak) return
    if (readMuted()) return // mute is authoritative regardless of stale state
    setError(null)
    try {
      setIsSpeaking(true)
      // `voiceProfile` / `onBoundary` and the extra onStart/onEnd/onError listeners are for the
      // in-house interviewer avatar (hooks/useInternalAvatar.js): a profile makes the provider pick
      // that interviewer's own voice, so it must also be the one to choose rate and pitch unless the
      // caller set them explicitly. Without a profile nothing here changes.
      const profiled = !!opts.voiceProfile
      await provider.speak(text, {
        rate: profiled ? opts.rate : (opts.rate ?? 1.02),
        pitch: profiled ? opts.pitch : (opts.pitch ?? 1.0),
        volume: opts.volume ?? 1.0,
        voice: opts.voice,
        lang:  opts.lang,
        voiceProfile: opts.voiceProfile,
        onBoundary: opts.onBoundary,
        onStart: (info) => { setIsSpeaking(true); try { opts.onStart?.(info) } catch {} },
        onEnd:   () => { setIsSpeaking(false); try { opts.onEnd?.() } catch {} },
        onError: (e) => {
          setIsSpeaking(false); setError(e)
          trackEvent('nova_voice_synthesis_failed', { message: e?.error || e?.message })
          try { opts.onError?.(e) } catch {}
        },
      })
    } catch (e) {
      setIsSpeaking(false); setError(e)
    }
  }, [provider, caps])

  const cancelSpeak = useCallback(() => {
    try { provider.cancelSpeak() } catch {}
    setIsSpeaking(false)
  }, [provider])

  const pauseSpeak = useCallback(() => provider.pauseSpeak(),  [provider])
  const resumeSpeak = useCallback(() => provider.resumeSpeak(), [provider])

  const mute = useCallback(() => {
    writeMuted(true); setIsMuted(true)
    try { provider.cancelSpeak() } catch {}
    trackEvent('nova_voice_muted')
  }, [provider])
  const unmute = useCallback(() => {
    writeMuted(false); setIsMuted(false)
    trackEvent('nova_voice_unmuted')
  }, [])
  const toggleMute = useCallback(() => { readMuted() ? unmute() : mute() }, [mute, unmute])

  // Phase 8 — Audio Interview Reliability.
  // Previously this returned a brand-new object literal on every render, so
  // ANY consumer that lists the whole `voice` object (rather than individual
  // fields) as a useEffect/useCallback dependency saw a "changed" dependency
  // on every render of the component that calls useNovaVoice() -- including
  // renders unrelated to voice at all. That is the root mechanism behind a
  // confirmed, severe bug: packages/ui/nova/NovaVoiceControls.jsx's
  // VoiceRouteCleanup runs its cleanup (stopListen/cancelSpeak) whenever its
  // `[voice]` dependency changes, not only on unmount -- so on sites that use
  // it (the sitewide Nova widget, and the mock-interview/browser page), the
  // very first re-render after startListen()'s onStart fires (which calls
  // setIsListening(true) and therefore re-renders the host component with a
  // new `voice` object) tears down the microphone session that had just
  // started, typically before the user has said more than a syllable.
  // Memoizing this return value against its actual state/callbacks (all of
  // which are already individually stable via useCallback/useMemo above)
  // means `voice`'s identity now only changes when something about it
  // actually changed -- fixing that class of bug at the source, for every
  // current and future consumer, not just the one call site.
  return useMemo(() => ({
    supported, canListen, canSpeak,
    isListening, isSpeaking, isMuted,
    partial, transcript, error,
    startListen, stopListen,
    speak, cancelSpeak, pauseSpeak, resumeSpeak,
    mute, unmute, toggleMute,
    provider_name: provider.name,
  }), [
    supported, canListen, canSpeak,
    isListening, isSpeaking, isMuted,
    partial, transcript, error,
    startListen, stopListen,
    speak, cancelSpeak, pauseSpeak, resumeSpeak,
    mute, unmute, toggleMute,
    provider,
  ])
}
