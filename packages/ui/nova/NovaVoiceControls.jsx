'use client'
// v4.1 Phase 6 — NovaVoiceControls.
// Reusable voice UI: mic button, mute toggle, live status chip, partial
// transcript overlay. Drop this into any page that uses <useNovaVoice/>.

import { useEffect, useRef } from 'react'
import { Mic, MicOff, Volume2, VolumeX, Loader2, StopCircle, AlertTriangle } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { nova } from '@/packages/config/nova.js'

export function MicButton({ voice, onFinal, onError, continuous, disabled, size = 'md', title }) {
  const isMd = size === 'md'
  const active = voice.isListening
  const busy   = voice.isSpeaking
  const unsupported = !voice.canListen

  const onClick = () => {
    if (unsupported || disabled) return
    if (active) { voice.stopListen(); return }
    // Phase 8: pass through onError (previously always omitted here, so
    // every caller of this shared button -- the sitewide Nova widget and
    // the mock-interview/browser page -- had failures surface ONLY via
    // voice.error/VoiceStatusChip below, with no way to react (e.g. a toast
    // or an automatic text-mode fallback) the way app/(dashboard)/interview
    // does. Both are still optional so existing callers are unaffected.
    voice.startListen({ onFinal, onError, continuous })
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || unsupported}
      aria-pressed={active}
      aria-label={active ? `Stop listening` : `Talk to ${nova.name}`}
      title={title || (unsupported ? 'Voice input not supported in this browser' : (active ? 'Stop' : `Talk to ${nova.name}`))}
      className={`relative grid place-items-center rounded-full border transition ${isMd ? 'h-10 w-10' : 'h-8 w-8'} ${
        unsupported
          ? 'border-white/[0.08] text-muted-foreground opacity-50 cursor-not-allowed'
          : active
            ? 'border-primary/60 bg-primary/15 text-primary shadow-[0_0_20px_rgba(245,201,123,0.4)]'
            : 'border-white/[0.12] bg-white/[0.03] text-foreground/85 hover:border-primary/50 hover:text-primary'
      }`}
    >
      {active && (
        <motion.span
          className="absolute inset-0 rounded-full border-2 border-primary/60"
          initial={{ opacity: 0.6, scale: 1 }}
          animate={{ opacity: 0, scale: 1.6 }}
          transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
        />
      )}
      {unsupported ? <MicOff className={isMd ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
        : active   ? <StopCircle className={isMd ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
        :             <Mic className={isMd ? 'w-4 h-4' : 'w-3.5 h-3.5'} />}
      {busy && (
        <span className="absolute -top-1 -right-1 grid h-3 w-3 place-items-center rounded-full bg-black/70 border border-white/10">
          <Loader2 className="w-2 h-2 animate-spin text-primary" />
        </span>
      )}
    </button>
  )
}

export function MuteToggle({ voice, size = 'sm' }) {
  const isMuted = voice.isMuted
  if (!voice.canSpeak) return null
  const isSm = size === 'sm'
  return (
    <button
      type="button"
      onClick={voice.toggleMute}
      aria-pressed={isMuted}
      aria-label={isMuted ? `Unmute ${nova.name}` : `Mute ${nova.name}`}
      title={isMuted ? `Unmute ${nova.name}` : `Mute ${nova.name}`}
      className={`grid place-items-center rounded-full border transition ${isSm ? 'h-8 w-8' : 'h-10 w-10'} ${
        isMuted
          ? 'border-white/[0.15] bg-white/[0.02] text-muted-foreground'
          : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/20'
      }`}
    >
      {isMuted ? <VolumeX className={isSm ? 'w-3.5 h-3.5' : 'w-4 h-4'} /> : <Volume2 className={isSm ? 'w-3.5 h-3.5' : 'w-4 h-4'} />}
    </button>
  )
}

export function VoiceStatusChip({ voice }) {
  const state = !voice.supported ? 'unsupported'
    : voice.error       ? 'error'
    : voice.isListening ? 'listening'
    : voice.isSpeaking  ? 'speaking'
    : voice.isMuted     ? 'muted'
    : 'ready'

  const map = {
    listening:   { label: 'Listening…',    className: 'border-primary/50 bg-primary/15 text-primary' },
    speaking:    { label: `${nova.name} is speaking`, className: 'border-secondary/50 bg-secondary/15 text-secondary' },
    thinking:    { label: 'Thinking…',    className: 'border-cyan-300/40 bg-cyan-400/15 text-cyan-300' },
    ready:       { label: 'Voice ready',   className: 'border-emerald-300/40 bg-emerald-400/10 text-emerald-300' },
    muted:       { label: 'Muted',         className: 'border-white/[0.12] bg-white/[0.02] text-muted-foreground' },
    unsupported: { label: 'Voice not supported — text mode active', className: 'border-white/[0.12] bg-white/[0.02] text-muted-foreground' },
    // Phase 8: prefer the human-readable userMessage (e.g. "Microphone
    // permission denied. Click the mic icon...") over the raw error code
    // (e.g. "not-allowed") that voice.error.message carries. Every consumer
    // of this shared chip -- the sitewide Nova widget and mock-interview/
    // browser -- was showing the raw code with no remediation guidance,
    // unlike app/(dashboard)/interview which already toasts userMessage.
    error:       { label: `Voice error — ${voice.error?.userMessage || voice.error?.message || 'try again'}`, className: 'border-red-500/40 bg-red-500/10 text-red-300' },
  }
  const s = map[state]
  return (
    <span className={`inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.22em] rounded-full border px-2.5 py-1 ${s.className}`}>
      {state === 'unsupported' && <AlertTriangle className="w-3 h-3" />}
      {state === 'listening'   && <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-70 animate-ping" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" /></span>}
      {state === 'speaking'    && <Volume2 className="w-3 h-3" />}
      {s.label}
    </span>
  )
}

// Full-screen live transcript ribbon (used inside Nova drawer + interviews).
export function LiveTranscript({ voice }) {
  return (
    <AnimatePresence>
      {voice.isListening && (voice.partial || voice.transcript) && (
        <motion.div
          initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          className="rounded-2xl border border-primary/25 bg-primary/5 px-3 py-2 text-[13px] text-foreground/85"
        >
          <span className="text-[9px] uppercase tracking-[0.22em] text-primary/80 mr-2">You</span>
          {voice.partial || voice.transcript}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// Convenience wrapper: brief inline row (mic + mute + status).
export function NovaVoiceRow({ voice, onFinal, className = '' }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <MicButton voice={voice} onFinal={onFinal} />
      <MuteToggle voice={voice} />
      <VoiceStatusChip voice={voice} />
    </div>
  )
}

// Auto-cancel speech when route changes.
//
// Phase 8 fix: this must run its cleanup ONLY on unmount, never mid-lifetime.
// The previous implementation used `[voice]` as the effect dependency, which
// is wrong even if `voice`'s identity is now memoized upstream (see
// useNovaVoice.js) -- ANY genuine state change on `voice` (isListening
// flipping true right after startListen(), isSpeaking flipping true/false,
// an error being set) still produces a new memoized object and would still
// re-trigger this effect, running its "stop everything" cleanup in the
// middle of an active session rather than only at true unmount. A ref keeps
// the latest voice handlers available to the cleanup without making the
// cleanup effect itself dependent on voice's identity.
export function VoiceRouteCleanup({ voice }) {
  const voiceRef = useRef(voice)
  useEffect(() => { voiceRef.current = voice })
  useEffect(() => {
    return () => { try { voiceRef.current.cancelSpeak(); voiceRef.current.stopListen() } catch {} }
  }, [])
  return null
}
