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
    if (!caps.canListen) { setError(new Error('speech-recognition-unavailable')); onError?.(new Error('speech-recognition-unavailable')); return }
    // Cancel any in-flight speech so it doesn't bleed into the mic.
    try { provider.cancelSpeak() } catch {}
    // Explicitly request microphone permission via getUserMedia BEFORE starting
    // SpeechRecognition. Chrome sometimes refuses to prompt otherwise, and the
    // recognition just fails silently with `not-allowed`.
    // Callers can pass skipPermissionCheck=true when they've already obtained
    // the grant inside a user gesture (required for iOS Safari).
    if (!skipPermissionCheck && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        stream.getTracks().forEach((t) => t.stop())
      } catch (permErr) {
        const e = new Error('mic-permission-denied')
        e.cause = permErr
        setError(e); onError?.(e)
        trackEvent('nova_voice_permission_denied', { message: permErr?.message })
        return
      }
    }
    setPartial(''); setError(null)
    startedAtRef.current = Date.now()
    trackEvent('nova_voice_started', { mode: continuous ? 'continuous' : 'single' })
    const session = provider.listen({
      continuous, lang, interimResults: true,
      maxDurationMs: continuous ? 180000 : 20000, // 3-min ceiling for continuous
      onStart: () => setIsListening(true),
      onPartial: (p) => { setPartial(p); onPartial?.(p) },
      onFinal:   (f) => { setTranscript(f); onFinal?.(f) },
      onError:   (e) => {
        setError(e); setIsListening(false)
        trackEvent('nova_voice_recognition_failed', { message: e?.message })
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
      await provider.speak(text, {
        rate: opts.rate ?? 1.02,
        pitch: opts.pitch ?? 1.0,
        volume: opts.volume ?? 1.0,
        voice: opts.voice,
        lang:  opts.lang,
        onStart: () => setIsSpeaking(true),
        onEnd:   () => setIsSpeaking(false),
        onError: (e) => {
          setIsSpeaking(false); setError(e)
          trackEvent('nova_voice_synthesis_failed', { message: e?.error || e?.message })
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

  return {
    supported, canListen, canSpeak,
    isListening, isSpeaking, isMuted,
    partial, transcript, error,
    startListen, stopListen,
    speak, cancelSpeak, pauseSpeak, resumeSpeak,
    mute, unmute, toggleMute,
    provider_name: provider.name,
  }
}
