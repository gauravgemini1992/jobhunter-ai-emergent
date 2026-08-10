'use client'
// Renders any AI-provided value safely into a React text node.
// Prevents "Objects are not valid as a React child" crashes when an LLM
// returns a structured object where a string was expected.
export function renderText(v, fallback = '') {
  if (v == null) return fallback
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map(x => renderText(x)).filter(Boolean).join(', ')
  if (typeof v === 'object') {
    // Common object shapes the LLM might return
    if (typeof v.text === 'string') return v.text
    if (typeof v.label === 'string') return v.label
    if (typeof v.title === 'string') return v.title
    if (typeof v.name === 'string') return v.name
    if (typeof v.value === 'string') return v.value
    if (typeof v.role === 'string') return v.role
    if (typeof v.skill === 'string') return v.skill
    try { return JSON.stringify(v).slice(0, 120) } catch { return fallback }
  }
  return fallback
}

// Coerces an array-of-anything to an array of strings, filtering empties.
export function toStringArray(arr) {
  if (!Array.isArray(arr)) return []
  return arr.map(x => renderText(x)).filter(Boolean)
}
