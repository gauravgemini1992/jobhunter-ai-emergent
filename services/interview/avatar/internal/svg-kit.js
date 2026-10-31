// In-house interviewer avatar -- tiny SVG toolkit shared by the drawing modules.
//
// The portraits are described as plain node trees ({ tag, attrs, children }) and turned into
// markup by renderNodeToString(). Describing them as data (instead of writing strings or
// using React) keeps the drawing code testable in plain node, lets the animator address
// parts by name, and lets the gallery page run the very same code with no build step.
//
// Self-contained ES module: no imports, no DOM.

/** Round to 2 decimals, never "-0", always finite. */
export const num = n => {
  const x = Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
  return Object.is(x, -0) ? 0 : x
}

/** h('path', { d: '...' }, child, [children]...) -> node. Falsy children are dropped. */
export function h(tag, attrs, ...kids) {
  // forgiving: h('g', child, child) -- a node (or a list) in the attrs slot is a child, not attributes
  if (attrs && (Array.isArray(attrs) || (typeof attrs === 'object' && typeof attrs.tag === 'string' && 'children' in attrs))) { kids.unshift(attrs); attrs = null }
  return { tag, attrs: attrs || {}, children: kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false) }
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = v => String(v).replace(/[&<>"']/g, c => ESC[c])

/** Node tree -> SVG/HTML markup. Attribute values are escaped; `undefined`/`null`/`false` attributes are skipped. */
export function renderNodeToString(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return esc(node)
  const attrs = Object.entries(node.attrs || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => ` ${k}="${esc(v === true ? '' : typeof v === 'number' ? num(v) : v)}"`)
    .join('')
  const kids = (node.children || []).map(renderNodeToString).join('')
  return kids ? `<${node.tag}${attrs}>${kids}</${node.tag}>` : `<${node.tag}${attrs}/>`
}

/** Depth-first visit of every node. */
export function walk(node, fn) {
  if (!node || typeof node !== 'object') return
  fn(node)
  for (const c of node.children || []) walk(c, fn)
}

/** A smooth curve through points (Catmull-Rom converted to cubic Beziers).
 * @param {Array<[number, number]>} pts
 * @param {boolean} closed close the loop (adds Z)
 * @param {number} k tension: 1 = classic Catmull-Rom, <1 = tighter corners, 0 = straight lines */
export function smooth(pts, closed = false, k = 1) {
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `M${num(pts[0][0])},${num(pts[0][1])}`
  const P = i => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))])
  let d = `M${num(pts[0][0])},${num(pts[0][1])}`
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const p0 = P(i - 1); const p1 = P(i); const p2 = P(i + 1); const p3 = P(i + 2)
    d += `C${num(p1[0] + ((p2[0] - p0[0]) * k) / 6)},${num(p1[1] + ((p2[1] - p0[1]) * k) / 6)} ${num(p2[0] - ((p3[0] - p1[0]) * k) / 6)},${num(p2[1] - ((p3[1] - p1[1]) * k) / 6)} ${num(p2[0])},${num(p2[1])}`
  }
  return closed ? `${d}Z` : d
}

/** A straight-edged polygon path. */
export function poly(pts) {
  return pts.length ? `M${pts.map(p => `${num(p[0])},${num(p[1])}`).join('L')}Z` : ''
}

/** Mirror a point across the portrait's vertical centre line (x = 100). */
export const mirrorPt = ([x, y]) => [200 - x, y]

/** A symmetric closed outline from its RIGHT half, listed from the top centre point to the
 * bottom centre point (both on x = 100). */
export function symmetric(rightHalf) {
  const left = rightHalf.slice(1, -1).reverse().map(mirrorPt)
  return rightHalf.concat(left)
}

export const lerp = (a, b, t) => a + (b - a) * t
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
