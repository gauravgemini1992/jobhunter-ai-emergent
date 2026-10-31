'use client'
// The free, in-house interviewer avatar -- the face itself.
//
// One of nine portraits drawn in code (services/interview/avatar/internal/*), brought to life in
// the browser: it breathes, blinks, glances away while "thinking", nods, reacts with an
// expression, and moves its mouth in time with the browser's own text-to-speech. No video, no
// WebRTC, no vendor, no per-minute cost.
//
// The mouth is driven by `controller` (hooks/useInternalAvatar.js): the voice reports when it
// starts, which word it is on and when it ends, and every animation frame the face asks the
// controller for the current mouth shape. If the page speaks without wiring those events up, the
// face still talks: after a short grace period it starts its own estimate from `speechText`.
//
// Presentation only, like every avatar provider: it is handed text that was already decided, and
// it never sees an answer, a score or the coverage state.
//
// Cheap on purpose: one SVG, set once; per frame only the few attributes that changed are written
// (no React re-renders). The loop pauses while the tab is hidden, runs at ~45 fps at most, and
// honours "reduce motion" (no sway, breathing or wandering gaze; the mouth still follows speech).
// If anything in the drawing code ever throws, it stops and shows `fallback` instead of a broken tile.
import { Component, useEffect, useId, useMemo, useRef, useState } from 'react'
import { cn } from '@/packages/utils/cn'
import { getInternalLook } from '@/services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '@/services/interview/avatar/internal/rig.js'
import { createFaceDriver } from '@/services/interview/avatar/internal/face-driver.js'
import { getCharacterById } from '@/services/interview/interviewer-persona.js'

const SIZES = {
  lg: 'w-44 h-44 sm:w-56 sm:h-56',
  md: 'w-28 h-28',
  sm: 'w-16 h-16',
}

class FaceBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { /* the fallback below is the whole response */ }
  render() { return this.state.failed ? (this.props.fallback ?? null) : this.props.children }
}

function prefersReducedMotion() {
  try { return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

function Face({ characterId, controller, speaking = false, listening = false, thinking = false, expression, speechText, size = 'lg', className, fallback }) {
  const look = useMemo(() => getInternalLook(characterId), [characterId])
  const name = useMemo(() => getCharacterById(characterId)?.displayName || 'Your interviewer', [characterId])
  const rawId = useId()
  const svg = useMemo(() => (look ? renderAvatarSvg(look, { idPrefix: `ncj-face-${characterId}-${rawId}` }) : ''), [look, characterId, rawId])
  // React 19 writes innerHTML again whenever the dangerouslySetInnerHTML OBJECT changes identity (it no
  // longer compares the string), which would throw away the drawing the loop below is animating.
  const inner = useMemo(() => ({ __html: svg }), [svg])
  const [failed, setFailed] = useState(false)

  const hostRef = useRef(null)
  // Live inputs, read by the animation loop. Kept in a ref so a new prop never restarts the loop.
  const live = useRef({ speaking, listening, thinking, expression, speechText, controller })
  useEffect(() => { live.current = { speaking, listening, thinking, expression, speechText, controller } })

  useEffect(() => {
    if (!look) return undefined
    const driver = createFaceDriver({
      getSvg: () => hostRef.current && hostRef.current.querySelector('svg'),
      look, characterId, warmth: getCharacterById(characterId)?.personality?.baseWarmth ?? 3,
      getInputs: () => live.current,
      reducedMotion: prefersReducedMotion(),
      onError: (e) => { setFailed(true); if (typeof console !== 'undefined') console.warn('[internal-avatar] stopped:', e?.message) },
    })

    // The loop stays out of the way while the tab is hidden, and follows the visitor's motion preference.
    const onVisibility = () => { if (document.hidden) driver.pause(); else driver.start() }
    let mql = null
    const onMotion = (e) => driver.setReducedMotion(!!e.matches)
    try { mql = window.matchMedia?.('(prefers-reduced-motion: reduce)'); mql?.addEventListener?.('change', onMotion) } catch { /* old browsers */ }
    document.addEventListener('visibilitychange', onVisibility)
    if (!document.hidden) driver.start()

    return () => {
      driver.destroy()
      document.removeEventListener('visibilitychange', onVisibility)
      try { mql?.removeEventListener?.('change', onMotion) } catch { /* ignore */ }
    }
  }, [look, characterId, svg])

  if (!look || failed) return fallback ?? null

  const status = speaking ? 'speaking' : thinking ? 'thinking' : listening ? 'listening' : 'idle'
  return (
    <div
      className={cn('relative shrink-0 rounded-3xl overflow-hidden border border-white/[0.1] bg-black/60 shadow-lg', SIZES[size] || SIZES.lg, className)}
      role="img"
      aria-label={`${name}, your AI interviewer${speaking ? ', speaking' : ''}`}
      data-testid="internal-interviewer-face"
      data-character={characterId}
      data-status={status}
    >
      <div ref={hostRef} className="w-full h-full [&>svg]:block [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={inner} />
      {speaking && <span className="pointer-events-none absolute inset-0 rounded-3xl ring-2 ring-primary/50 animate-pulse" aria-hidden="true" />}
    </div>
  )
}

/**
 * @param {{ characterId: number, controller?: object, speaking?: boolean, listening?: boolean, thinking?: boolean,
 *   expression?: string, speechText?: string, size?: 'lg'|'md'|'sm', className?: string, fallback?: import('react').ReactNode }} props
 */
export function InternalInterviewerFace(props) {
  return (
    <FaceBoundary fallback={props.fallback}>
      <Face {...props} />
    </FaceBoundary>
  )
}
