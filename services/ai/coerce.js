// AI-response coercer.
// The LLM occasionally returns objects where the schema calls for strings
// (e.g. { text: "..." } instead of "..."). Coerce every AI response through
// this helper before it reaches the client, so the UI can trust its shape.
//
// Usage: coerceShape(rawAi, SHAPE_DAILY_BRIEF)
function coerceString(v, fallback = '') {
  if (v == null) return fallback
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map(x => coerceString(x)).filter(Boolean).join(', ')
  if (typeof v === 'object') {
    for (const k of ['text', 'label', 'title', 'name', 'value', 'role', 'skill', 'reason', 'description']) {
      if (typeof v[k] === 'string') return v[k]
    }
    try { return JSON.stringify(v).slice(0, 200) } catch { return fallback }
  }
  return fallback
}

function coerceNumber(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const n = parseFloat(v.replace(/[^0-9.\-]/g, ''))
    if (Number.isFinite(n)) return n
  }
  if (v && typeof v === 'object') {
    for (const k of ['value', 'score', 'amount']) if (typeof v[k] === 'number') return v[k]
  }
  return fallback
}

function coerceArray(v) {
  if (Array.isArray(v)) return v
  if (v == null) return []
  return [v]
}

// Recursively coerce a value against a shape spec.
// Shape spec supports:
//   'string'         -> coerceString(v)
//   'number'         -> coerceNumber(v)
//   'boolean'        -> !!v
//   ['string']       -> array of strings
//   { <schema> }     -> object with recursive coercion
//   ['object', { <schema> }] -> array of typed objects
export function coerce(v, spec) {
  if (spec === 'string') return coerceString(v)
  if (spec === 'number') return coerceNumber(v)
  if (spec === 'boolean') return !!v
  if (Array.isArray(spec)) {
    const arr = coerceArray(v)
    if (spec.length === 1) return arr.map(x => coerce(x, spec[0]))
    if (spec.length === 2 && spec[0] === 'object') return arr.map(x => coerce(x, spec[1]))
    return arr
  }
  if (spec && typeof spec === 'object') {
    const out = {}
    const src = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}
    for (const [k, s] of Object.entries(spec)) out[k] = coerce(src[k], s)
    return out
  }
  return v
}

// Predefined shapes for the AI features that cross the wire to the client.
export const SHAPE_DAILY_BRIEF = {
  greeting: 'string',
  headline: 'string',
  today_signals: ['object', { emoji: 'string', text: 'string' }],
  recommended_actions: ['object', { title: 'string', reason: 'string', cta_href: 'string', priority: 'string', estimated_effort: 'string' }],
  focus_of_the_day: 'string',
  career_intelligence_score: 'number',
  score_verdict: 'string',
}

export const SHAPE_COPILOT = {
  greeting: 'string',
  insight: 'string',
  weekly_focus: 'string',
  recommendations: ['object', { title: 'string', reason: 'string', expected_impact: 'string', priority: 'string' }],
}

export const SHAPE_CAREER_SCORE = {
  tag_line: 'string',
  one_line_verdict: 'string',
  biggest_lever: 'string',
  overall_score: 'number',
  sub_scores: {
    resume_quality:       { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    ats_readiness:        { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    skill_market_fit:     { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    experience_depth:     { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    application_momentum: { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    interview_readiness:  { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    network_signal:       { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
    consistency:          { value: 'number', reasoning: 'string', top_factors: ['string'], confidence: 'number' },
  },
}
