// Small, dependency-free text helpers shared by the interview engine (answer analysis, question validator,
// continuity engine). Pure functions, no imports: safe to load under plain `node`, in tests and in the browser build.

const STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'was', 'were', 'have', 'has', 'had', 'from', 'but', 'not', 'you', 'your', 'our', 'are', 'they', 'them', 'then', 'than', 'into', 'about', 'what', 'when', 'which', 'would', 'could', 'should', 'there', 'their', 'also', 'just', 'like', 'very', 'been', 'being', 'some', 'more', 'most', 'over', 'such'])

/** Lower-cased words of 3+ characters without filler words ("kafka", "idempotency", "c++", "node.js" survive). */
export function contentTokensOf(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9+#.]+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter((w) => w.length >= 3 && !STOP.has(w))
}

/** Jaccard overlap of two token lists (0..1). Two empty lists overlap by 0. */
export function jaccard(a, b) {
  const A = new Set(a || [])
  const B = new Set(b || [])
  if (!A.size || !B.size) return 0
  let shared = 0
  for (const x of A) if (B.has(x)) shared += 1
  return shared / (A.size + B.size - shared)
}

/** How alike two pieces of text are by their content words (0..1). */
export function similarity(textA, textB) {
  return jaccard(contentTokensOf(textA), contentTokensOf(textB))
}

/** Number of whitespace-separated words. */
export function wordCount(text) {
  const t = String(text || '').trim()
  return t ? t.split(/\s+/).length : 0
}

/** Lower-case, letters and digits only: a key for "is this phrase inside that blob" checks that ignores punctuation. */
export function compactKey(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** Sentences of a spoken-style text (split after . ? ! followed by a space; keeps the punctuation). */
export function sentencesOf(text) {
  const t = String(text || '').trim()
  if (!t) return []
  return t.split(/(?<=[.?!])\s+(?=[A-Z0-9"'(])/).map((s) => s.trim()).filter(Boolean)
}

/**
 * A light stem so "consumers", "consumer" and "consuming" meet, and "rebalances", "rebalanced" and "rebalancing"
 * meet: not linguistics, just enough to tell whether two pieces of text talk about the same thing.
 */
export function stemOf(word) {
  let w = String(word || '').toLowerCase()
  if (w.length <= 3) return w
  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`
  else if (/(?:ss|us|is)$/.test(w)) { /* process, status, analysis: not plurals */ }
  else if (/(?:sses|xes|zes|ches|shes)$/.test(w)) w = w.slice(0, -2)
  else if (w.endsWith('s')) w = w.slice(0, -1)
  if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3)
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2)
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1)
  return w
}

/** Stems of the content words of a text, in order, duplicates kept. */
export function stemsOf(text) {
  return contentTokensOf(text).map(stemOf)
}

/** A stable 32-bit number for a seed (FNV-1a), so a choice that looks random repeats exactly for the same seed. */
export function hashSeed(seed) {
  const s = seed === null || seed === undefined ? '' : String(seed)
  let h = 2166136261
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** A stable index 0..count-1 for a seed. A `salt` makes a second, independent choice from the same seed. */
export function pickIndex(seed, count, salt = '') {
  const n = Math.floor(Number(count))
  if (!Number.isFinite(n) || n <= 1) return 0
  return hashSeed(salt ? `${seed ?? ''}|${salt}` : seed) % n
}
