// In-house interviewer avatar -- the animation loop behind a face, with no framework in it.
//
// Every frame it asks the animator for the pose (breathing, blinks, gaze, expression, the mouth
// shape for the word being spoken) and writes only the attributes that changed onto the drawing.
// The React component (packages/ui/interview/InternalInterviewerFace.jsx) and the preview gallery
// (scripts/avatar/build-internal-avatar-gallery.mjs) both run this exact code.
//
// Keeping it free of React and the DOM lets it be tested in plain node with a fake clock
// (tests/interview/internal-avatar-driver.mjs). The caller owns the environment listeners (tab
// visibility, "reduce motion"): it calls pause()/start()/setReducedMotion() as they change.
//
// Self-contained ES module: no network, no storage, no globals beyond the optional defaults below.
import { poseToAttrs, createPoseApplier } from './rig.js'
import { createAvatarAnimator } from './animator.js'

/** ~45 frames per second is plenty for a head-and-shoulders portrait. */
export const MIN_FRAME_MS = 22
/** How long to wait for the voice's own start event before the face estimates from the text. */
export const FALLBACK_SYNC_AFTER_MS = 700

const defaultNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())
const defaultRaf = cb => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(() => cb(defaultNow()), 16))
const defaultCaf = id => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id))

/**
 * @param {object} p
 * @param {() => (object|null)} p.getSvg returns the live <svg> element (looked up again if it was replaced)
 * @param {object} p.look the portrait (INTERNAL_LOOKS[id])
 * @param {number} p.characterId seeds the character's own little habits so every interviewer moves differently
 * @param {number} [p.warmth] 1-5, how expressive the interviewer is
 * @param {() => { speaking?: boolean, listening?: boolean, thinking?: boolean, expression?: string, speechText?: string, controller?: object }} p.getInputs
 *        read afresh every frame, so a new prop never restarts the loop
 * @param {boolean} [p.reducedMotion]
 * @param {(e: Error) => void} [p.onError] called once, after which the loop stops
 */
export function createFaceDriver({
  getSvg, look, characterId = 1, warmth = 3, getInputs, reducedMotion = false,
  now = defaultNow, raf = defaultRaf, caf = defaultCaf, onError,
}) {
  const animator = createAvatarAnimator({ seed: Math.max(1, Math.floor(characterId)) * 7919, warmth, reducedMotion })
  let svgEl = null
  let apply = null
  let rafId = 0
  let last = 0
  let speakingSince = 0
  let running = false
  let dead = false

  // (Re)bind to the drawing currently in the document. Returns false while there is none.
  const bind = () => {
    const el = getSvg()
    if (!el) return false
    if (el !== svgEl || el.isConnected === false) {
      if (el.isConnected === false) return false
      svgEl = el
      apply = createPoseApplier(el)
    }
    return true
  }

  const paint = () => { if (apply) apply(poseToAttrs(look, animator.pose)) }

  const frame = () => {
    rafId = 0
    if (!running || dead) return
    try {
      const t = now()
      if (last && t - last < MIN_FRAME_MS) { rafId = raf(frame); return }
      // A tab that was in the background for a minute must not become one giant animation step.
      const dt = last ? Math.min(0.1, (t - last) / 1000) : 0
      last = t
      if (!bind()) { rafId = raf(frame); return } // the drawing is not there (yet): wait quietly
      const inp = getInputs() || {}
      const ctl = inp.controller

      // The voice normally starts the controller itself; if it never does, estimate from the text.
      if (ctl) {
        if (inp.speaking === true) {
          if (!speakingSince) speakingSince = t
          if (!ctl.active && typeof inp.speechText === 'string' && inp.speechText && t - speakingSince > FALLBACK_SYNC_AFTER_MS) ctl.beginSpeech({ text: inp.speechText, rate: 1, voiceKey: 'estimate' })
        } else {
          speakingSince = 0
          if (ctl.active) ctl.cancel() // speech stopped without an "end" event (cancelled, muted, hidden tab)
        }
      }

      animator.step(dt, {
        speaking: inp.speaking === true, listening: inp.listening === true, thinking: inp.thinking === true,
        expression: typeof inp.expression === 'string' ? inp.expression : undefined,
        mouth: ctl ? ctl.sample(t) : undefined,
      })
      paint()
      rafId = raf(frame)
    } catch (e) {
      running = false; dead = true
      try { onError?.(e) } catch { /* the reporter must never throw back into the loop */ }
    }
  }

  return {
    /** Paint the resting face straight away and begin animating. Safe to call repeatedly. */
    start() {
      if (dead || running) return
      running = true; last = 0
      try {
        if (bind()) { animator.step(0, {}); paint() }
      } catch (e) { running = false; dead = true; try { onError?.(e) } catch { /* ignore */ } return }
      if (!rafId) rafId = raf(frame)
    },
    /** Stop animating (hidden tab). start() resumes. */
    pause() {
      running = false
      if (rafId) { caf(rafId); rafId = 0 }
    },
    setReducedMotion(v) { animator.setReducedMotion(!!v) },
    /** Stop for good. */
    destroy() {
      dead = true; running = false
      if (rafId) { caf(rafId); rafId = 0 }
    },
  }
}
