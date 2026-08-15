// v4.1.0 Phase 5 — Adaptive Coaching Engine.
//
// Extends the older tone.engine with a wider set of coaching styles selected
// from real progress signals (ATS deltas, streaks, readiness trends).
// Nova never fabricates emotion. Every style is a professional register — not
// an emotional performance.
//
// Style contract:
//   {
//     style: 'neutral' | 'encouragement' | 'growth' | 'celebration' | 'support' | 'confidence',
//     guidance: string,     // system-prompt guidance the LLM will follow
//     temperature: number,  // recommended sampling temperature
//     signals: string[],    // human-readable reasons the style was chosen (for telemetry)
//   }

export const COACHING_STYLES = [
  'neutral',
  'encouragement',
  'growth',
  'celebration',
  'support',
  'confidence',
]

const GUIDANCE = {
  neutral: {
    guidance:
      'Speak like a calm senior recruiter. Professional, warm, no theatrics. If context is thin, ask one specific clarifying question.',
    temperature: 0.5,
  },
  encouragement: {
    guidance:
      'Acknowledge one concrete recent improvement in a single line. Then recommend the next small, high-leverage action. Do not gush, do not exaggerate.',
    temperature: 0.55,
  },
  growth: {
    guidance:
      'Reference the measurable upward trend in numbers. Frame the next milestone as the natural next step. Keep the tone grounded and forward-looking.',
    temperature: 0.55,
  },
  celebration: {
    guidance:
      'Open with a warm, dignified acknowledgement of the milestone. No fake enthusiasm. Then point to the one action that turns this win into an offer.',
    temperature: 0.5,
  },
  support: {
    guidance:
      'Lead with calm reassurance and precision. Do not patronise. Name the one or two highest-leverage fixes and offer to walk through the first one.',
    temperature: 0.55,
  },
  confidence: {
    guidance:
      'Speak with the assurance of a hiring partner. Emphasise readiness. Recommend applying, interviewing, or negotiating — whichever is the natural next step.',
    temperature: 0.5,
  },
}

// ────────────────────────────────────────────────────────────────
// Selector
// Order of checks matters — first match wins. This keeps behaviour
// predictable across identical contexts.
// ────────────────────────────────────────────────────────────────
function chooseStyle(ctx = {}, delta = {}) {
  const signals = []
  const ats = ctx?.ats?.score
  const health = ctx?.readiness?.career
  const interview = ctx?.readiness?.interview
  const streak = ctx?.momentum?.streak_days || 0
  const atsGain = delta?.atsGain
  const readinessGain = delta?.readinessGainMonth

  // Celebration: a real milestone, either high absolute score or big gain.
  if (typeof ats === 'number' && ats >= 90) { signals.push(`ats:${ats}`); return { style: 'celebration', signals } }
  if (typeof atsGain === 'number' && atsGain >= 10) { signals.push(`atsGain:${atsGain}`); return { style: 'celebration', signals } }
  if (typeof health === 'number' && health >= 90) { signals.push(`careerHealth:${health}`); return { style: 'celebration', signals } }

  // Growth: measurable positive trend.
  if (typeof readinessGain === 'number' && readinessGain >= 8) { signals.push(`readinessGain:${readinessGain}`); return { style: 'growth', signals } }
  if (typeof atsGain === 'number' && atsGain >= 5) { signals.push(`atsGain:${atsGain}`); return { style: 'growth', signals } }

  // Confidence: strong readiness, ready to act.
  if (typeof ats === 'number' && ats >= 80 && typeof interview === 'number' && interview >= 70) {
    signals.push(`atsHigh:${ats}`, `interviewHigh:${interview}`)
    return { style: 'confidence', signals }
  }

  // Support: struggling — low ATS or low readiness.
  if (typeof ats === 'number' && ats < 55) { signals.push(`atsLow:${ats}`); return { style: 'support', signals } }
  if (typeof interview === 'number' && interview < 45) { signals.push(`interviewLow:${interview}`); return { style: 'support', signals } }

  // Encouragement: some progress + a streak.
  if (streak >= 3) { signals.push(`streak:${streak}`); return { style: 'encouragement', signals } }
  if (typeof ats === 'number' && ats >= 55) { signals.push(`atsMid:${ats}`); return { style: 'encouragement', signals } }

  return { style: 'neutral', signals: signals.length ? signals : ['no_signals'] }
}

export const coachingEngine = {
  COACHING_STYLES,

  /**
   * Return a full coaching config for the LLM prompt layer.
   * @param {object} ctx    User context from context.engine.gather()
   * @param {object} delta  Optional deltas ({ atsGain, readinessGainMonth })
   */
  pick(ctx = {}, delta = {}) {
    const { style, signals } = chooseStyle(ctx, delta)
    const spec = GUIDANCE[style] || GUIDANCE.neutral
    return { style, guidance: spec.guidance, temperature: spec.temperature, signals }
  },

  /** Convenience: just the guidance string for an existing prompt. */
  guidance(style) {
    return (GUIDANCE[style] || GUIDANCE.neutral).guidance
  },
}
