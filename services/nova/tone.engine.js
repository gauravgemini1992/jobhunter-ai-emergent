// v4.1.0 — Nova Coaching Tone Engine (data-driven, no fake empathy).
// Picks a coaching state from context signals. Never invents emotion; just
// chooses tone guidance the LLM will follow in-prompt.

export const TONES = ['celebration', 'encouragement', 'support', 'confidence', 'growth', 'neutral']

export const toneEngine = {
  pick(ctx = {}, delta = {}) {
    const ats = ctx?.ats?.score
    const health = ctx?.careerHealth?.overall
    if (typeof ats === 'number' && ats >= 90) return 'celebration'
    if (typeof delta?.atsGain === 'number' && delta.atsGain >= 8) return 'celebration'
    if (typeof delta?.readinessGainMonth === 'number' && delta.readinessGainMonth >= 10) return 'growth'
    if (typeof ats === 'number' && ats < 60) return 'support'
    if (typeof ats === 'number' && ats >= 80) return 'confidence'
    if (typeof ats === 'number') return 'encouragement'
    return 'neutral'
  },
  guidance(tone) {
    switch (tone) {
      case 'celebration':   return 'Open with a warm acknowledgement of the milestone. Stay professional — no fake enthusiasm. Then point to the next best move.'
      case 'encouragement': return 'Acknowledge concrete progress in one line. Then propose one clear next action.'
      case 'support':       return 'Lead with calm reassurance and precision. Never patronise. Point to the 1-2 highest-leverage fixes.'
      case 'confidence':    return 'Speak with the assurance of a senior recruiter. Emphasise readiness. Recommend applying / interviewing.'
      case 'growth':        return 'Acknowledge a measurable trend upward. Keep it grounded in the numbers. Recommend the next milestone.'
      default:              return 'Speak professionally and warmly. Ask one clarifying question if needed.'
    }
  },
}
