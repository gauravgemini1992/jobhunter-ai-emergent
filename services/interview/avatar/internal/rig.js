// In-house interviewer avatar (zero cost, no vendor) -- THE FACE RIG.
//
// buildAvatarScene(look) draws one interviewer as a 200x200 SVG portrait made of named parts
// (data-part="..."), and poseToAttrs(look, pose) turns an animator pose (./animator.js) into
// the attribute changes that move those parts: head turn and tilt, breathing, blink, eye
// direction, brows, smile, and a mouth that is rebuilt for every frame from the lip-sync
// shape (./lipsync.js). The browser updates only those attributes on every animation frame;
// nothing is re-rendered by React.
//
// Everything here is pure (no DOM) except createPoseApplier(), which is handed an element.
// Self-contained ES modules so the app, the tests and the gallery page share one source.
import { h, smooth, symmetric, num, lerp, clamp, renderNodeToString, walk } from './svg-kit.js'
import { buildHair, buildBeard } from './rig-hair.js'
import { buildBody, buildEarrings } from './rig-outfit.js'

export { renderNodeToString }

/** The face at rest: what is drawn before the first animation frame, and the "poster" pose. */
export const NEUTRAL_POSE = Object.freeze({
  blink: 0, gaze: { x: 0, y: 0 }, head: { yaw: 0, pitch: 0, roll: 0 }, breath: 0,
  brow: { left: 0.04, right: 0.04, furrow: 0 }, lid: { upper: 0, lower: 0 },
  smile: 0.14, cheek: 0, mouth: { open: 0, wide: 0, teeth: 0, press: 0, tuck: 0, tongue: 0 },
})

const EYE_Y = 89
const EYE_DX = 17.5
const MOUTH_Y = 119.5
const NOSE_Y = 106
const HEX = /^#([0-9a-f]{6})$/i

function mix(a, b, t) {
  const A = HEX.exec(a); const B = HEX.exec(b)
  if (!A || !B) return a
  const ch = i => Math.round(lerp(parseInt(A[1].slice(i, i + 2), 16), parseInt(B[1].slice(i, i + 2), 16), t)).toString(16).padStart(2, '0')
  return `#${ch(0)}${ch(2)}${ch(4)}`
}
const stop = (offset, color, opacity = 1) => h('stop', { offset, 'stop-color': color, 'stop-opacity': opacity })

// ---- geometry ----------------------------------------------------------------------------
function facePoints(f) {
  const { w, top, cheekY, jawW, chinW, chinY } = f
  const run = chinY - cheekY
  return symmetric([
    [100, top], [100 + 0.45 * w, top + 1.6], [100 + 0.82 * w, top + 10], [100 + 0.985 * w, top + 25], [100 + w, cheekY],
    [100 + lerp(w, jawW, 0.36) + 0.4, cheekY + 0.38 * run], [100 + lerp(w, jawW, 0.82), cheekY + 0.72 * run],
    [100 + chinW + (jawW - chinW) * 0.25, chinY - 1.6], [100 + chinW * 0.45, chinY + 1.1], [100, chinY + 1.7],
  ])
}

function eyeGeom(look) {
  const e = look.eyes
  const ew = 8.7 * e.size
  const topH = 4.8 * e.size * e.open
  const botH = 3.1 * e.size * (0.6 + 0.4 * e.open)
  const dy = ew * Math.tan((e.tilt * Math.PI) / 180)
  return { ew, topH, botH, oy: -dy, iy: dy * 0.6, mid: (-dy + dy * 0.6) / 2, tcx: 0.18 * ew, bcx: -0.12 * ew }
}

// side: -1 = the viewer's left eye, +1 = the right eye. Local coordinates; origin = eye centre.
function almondD(g, side) {
  const ix = -side * g.ew; const ox = side * g.ew
  return `M${num(ix)},${num(g.iy)}Q${num(-side * g.tcx)},${num(-2 * g.topH + g.mid)} ${num(ox)},${num(g.oy)}Q${num(-side * g.bcx)},${num(2 * g.botH + g.mid)} ${num(ix)},${num(g.iy)}Z`
}
function lidEdgeD(g, side, c, rest) {
  const ix = -side * g.ew; const ox = side * g.ew
  const cy = lerp(-2 * g.topH * rest, 2 * g.botH, c) + g.mid
  const cx = -side * lerp(g.tcx, g.bcx, c)
  return `M${num(ox)},${num(g.oy)}Q${num(cx)},${num(cy)} ${num(ix)},${num(g.iy)}`
}
function lidFillD(g, side, c, rest) {
  const x = g.ew + 4
  return `M${num(-side * x)},${num(g.iy - 14)}L${num(side * x)},${num(g.oy - 14)}L${num(side * x)},${num(g.oy)}L${num(side * g.ew)},${num(g.oy)}${lidEdgeD(g, side, c, rest).replace(/^M[^Q]+/, '')}L${num(-side * x)},${num(g.iy)}Z`
}
function lowerLidFillD(g, side, s) {
  const x = g.ew + 4
  const cy = lerp(2 * g.botH + 6, 2 * g.botH * 0.3, s) + g.mid
  return `M${num(-side * x)},${num(g.iy + 14)}L${num(side * x)},${num(g.oy + 14)}L${num(side * x)},${num(g.oy)}L${num(side * g.ew)},${num(g.oy)}Q${num(side * g.bcx * 0.5)},${num(cy)} ${num(-side * g.ew)},${num(g.iy)}L${num(-side * x)},${num(g.iy)}Z`
}

// The right brow is authored in absolute portrait coordinates; the left one is its mirror image.
function browD(look) {
  const b = look.brows
  const arch = b.arch; const t = b.thick
  const c = [[107.6, 80.4], [114.6, 76.9 - 0.4 * arch], [123, 75.6 - 0.9 * arch], [131.6, 79.8 - b.lift * 1.2]]
  const prof = [1, 1.05, 0.82, 0.3]
  const up = c.map((p, i) => [p[0], p[1] - (prof[i] * t) / 2])
  const lo = c.map((p, i) => [p[0], p[1] + (prof[i] * t) / 2]).reverse()
  return smooth([...up, ...lo], true, 0.85)
}
const BROW_PIVOT = '107.6 80.4'

/** The measurable shape of the mouth for a pose (exported for tests). */
export function mouthMetrics(look, pose) { return mouthGeom(look, sanitizePose(pose)) }

function mouthGeom(look, pose) {
  const m = pose.mouth
  const mw = look.mouth
  const wide = m.wide
  const W = mw.w * (1 + 0.28 * Math.max(0, wide) - 0.36 * Math.max(0, -wide)) * (1 + 0.16 * pose.smile) * (1 - 0.06 * m.press)
  const lift = pose.smile * 4.4 * (1 - 0.5 * m.open)
  const openH = m.open * mw.openMax
  const uy = -openH * 0.16
  const ly = openH * 0.84
  const uT = mw.lipU * (1 - 0.22 * Math.max(0, wide)) * (1 + 0.14 * Math.max(0, -wide)) * (1 - 0.18 * m.press)
  const lT = mw.lipL * (1 - 0.15 * Math.max(0, wide)) * (1 + 0.16 * Math.max(0, -wide)) * (1 - 0.1 * m.press)
  const cU = lift + 2 * uy
  const cL = lift + 2 * ly
  const corner = `${num(-W)},${num(-lift)}`
  const inner = `M${corner}Q0,${num(cU)} ${num(W)},${num(-lift)}Q0,${num(cL)} ${corner}Z`
  const upperTop = smooth([
    [-W, -lift], [-W * 0.55, -lift * 0.35 + uy - uT * 0.78], [-W * 0.26, uy - uT * 1.12], [0, uy - uT * 0.72],
    [W * 0.26, uy - uT * 1.12], [W * 0.55, -lift * 0.35 + uy - uT * 0.78], [W, -lift],
  ], false, 0.9)
  const upper = `${upperTop}Q0,${num(cU)} ${corner}Z`
  const lowerBottom = smooth([
    [-W, -lift], [-W * 0.62, ly + lT * 0.82 - lift * 0.2], [-W * 0.28, ly + lT * 1.28], [0, ly + lT * 1.36],
    [W * 0.28, ly + lT * 1.28], [W * 0.62, ly + lT * 0.82 - lift * 0.2], [W, -lift],
  ], false, 0.9).replace(/^M[^C]+/, '')
  const lower = `M${num(W)},${num(-lift)}Q0,${num(cL)} ${corner}${lowerBottom}Z`
  const line = `M${corner}Q0,${num(lift + (uy + ly))} ${num(W)},${num(-lift)}`
  const teethH = clamp(openH * 0.62, 0, 5.4) * m.teeth
  const lowVis = clamp((m.teeth - 0.55) * 3, 0, 1) * clamp((openH - 3) / 4, 0, 1) * 0.92
  // The tongue is painted over the teeth, so at rest its top edge stays just below the upper teeth
  // (otherwise an "ee" would show a pink mouth with a thin white line). tongue = 1 is the "th" / "nn"
  // tongue: it comes up and forward so the tip overlaps the lower edge of the upper teeth.
  const teethBottom = uy + 0.6 + teethH
  const restTop = Math.max(ly - (2.9 + 0.32 * openH), teethBottom + 0.15)
  const raisedTop = Math.min(restTop, teethBottom - 0.5)
  const tongueRy = lerp(1.7 + 0.22 * openH, 1.9, m.tongue)
  return {
    W, openH, lift, ly, uy,
    inner, upper, lower, line,
    lineOpacity: clamp(1 - m.open * 5, 0, 1) * 0.8 + 0.04,
    teeth: { x: -W * 0.8, y: uy - 0.6, width: W * 1.6, height: teethH + 1.2 },
    teethLow: { x: -W * 0.72, y: ly - clamp(openH * 0.2, 0, 2.8), width: W * 1.44, opacity: lowVis },
    tongue: {
      cx: 0,
      cy: lerp(restTop, raisedTop, m.tongue) + tongueRy,
      rx: lerp(W * 0.52, W * 0.34, m.tongue),
      ry: tongueRy,
    },
  }
}

// ---- pose -> attributes ------------------------------------------------------------------
const fin = (n, d) => (typeof n === 'number' && Number.isFinite(n) ? n : d)

/** Fill gaps from the neutral face and clamp every channel to its documented range, so a
 * malformed pose can never produce NaN in the markup. */
export function sanitizePose(pose) {
  const q = pose && typeof pose === 'object' ? pose : {}
  const N = NEUTRAL_POSE
  const pick = (o, k) => (o && typeof o === 'object' ? o[k] : undefined)
  return {
    blink: clamp(fin(q.blink, N.blink), 0, 1),
    gaze: { x: clamp(fin(pick(q.gaze, 'x'), 0), -1, 1), y: clamp(fin(pick(q.gaze, 'y'), 0), -1, 1) },
    head: { yaw: clamp(fin(pick(q.head, 'yaw'), 0), -1, 1), pitch: clamp(fin(pick(q.head, 'pitch'), 0), -1, 1), roll: clamp(fin(pick(q.head, 'roll'), 0), -12, 12) },
    breath: clamp(fin(q.breath, 0), -1, 1),
    brow: { left: clamp(fin(pick(q.brow, 'left'), N.brow.left), -1, 1), right: clamp(fin(pick(q.brow, 'right'), N.brow.right), -1, 1), furrow: clamp(fin(pick(q.brow, 'furrow'), 0), -1, 1) },
    lid: { upper: clamp(fin(pick(q.lid, 'upper'), 0), -0.3, 1), lower: clamp(fin(pick(q.lid, 'lower'), 0), 0, 1) },
    smile: clamp(fin(q.smile, N.smile), -1, 1),
    cheek: clamp(fin(q.cheek, 0), 0, 1),
    mouth: {
      open: clamp(fin(pick(q.mouth, 'open'), 0), 0, 1), wide: clamp(fin(pick(q.mouth, 'wide'), 0), -1, 1),
      teeth: clamp(fin(pick(q.mouth, 'teeth'), 0), 0, 1), press: clamp(fin(pick(q.mouth, 'press'), 0), 0, 1),
      tuck: clamp(fin(pick(q.mouth, 'tuck'), 0), 0, 1), tongue: clamp(fin(pick(q.mouth, 'tongue'), 0), 0, 1),
    },
  }
}

/** The attribute changes (per data-part) that put the rig into `pose`. */
export function poseToAttrs(look, pose) {
  const p = sanitizePose(pose)
  const g = eyeGeom(look)
  const head = p.head
  const headT = `translate(${num(head.yaw * 1.4)} ${num(head.pitch * 1.8 - p.breath * 0.25)}) rotate(${num(head.roll)} 100 134)`
  const out = {
    head: { transform: headT },
    hairBack: { transform: headT },
    body: { transform: `translate(0 ${num(-p.breath * 0.7)})` },
    features: { transform: `translate(${num(head.yaw * 3.4)} ${num(head.pitch * 2.6)})` },
    cheeks: { opacity: num(0.16 + p.cheek * 0.34 + Math.max(0, p.smile) * 0.12) },
    smileLines: { opacity: num(clamp((look.age - 30) / 40, 0, 0.5) * 0.42 + Math.max(0, p.smile) * 0.08) },
  }
  const u = p.lid.upper
  const rest = clamp(0.86 - 0.55 * u, 0.2, 1)
  const c = clamp(p.blink, 0, 1)
  const squint = clamp(p.lid.lower + 0.3 * Math.max(0, p.smile) + 0.25 * p.cheek, 0, 1)
  for (const [name, side] of [['L', -1], ['R', 1]]) {
    out[`lid${name}`] = { d: lidFillD(g, side, c, rest) }
    out[`lidEdge${name}`] = { d: lidEdgeD(g, side, c, rest) }
    out[`lower${name}`] = { d: lowerLidFillD(g, side, squint) }
    out[`iris${name}`] = { transform: `translate(${num(p.gaze.x * g.ew * 0.34)} ${num(p.gaze.y * g.botH * 0.9 - c * 1.2)})` }
  }
  for (const [name, raise] of [['L', p.brow.left], ['R', p.brow.right]]) {
    const ty = -raise * 3.3 + p.brow.furrow * 1.4 + Math.max(0, u) * 1.2
    out[`brow${name}`] = { transform: `translate(0 ${num(ty)}) rotate(${num(-p.brow.furrow * 8)} ${BROW_PIVOT})` }
  }
  const mg = mouthGeom(look, p)
  out.mouthInner = { d: mg.inner }
  out.mouthClip = { d: mg.inner }
  out.upperLip = { d: mg.upper }
  out.lowerLip = { d: mg.lower }
  out.mouthLine = { d: mg.line, opacity: num(mg.lineOpacity) }
  out.teeth = { x: num(mg.teeth.x), y: num(mg.teeth.y), width: num(mg.teeth.width), height: num(mg.teeth.height) }
  out.teethLow = { x: num(mg.teethLow.x), y: num(mg.teethLow.y), width: num(mg.teethLow.width), opacity: num(mg.teethLow.opacity) }
  out.tongue = { cx: num(mg.tongue.cx), cy: num(mg.tongue.cy), rx: num(mg.tongue.rx), ry: num(mg.tongue.ry) }
  out.lipShine = { cy: num(mg.ly + look.mouth.lipL * 0.85), rx: num(mg.W * 0.3), opacity: num(0.2 * (1 - clamp(p.mouth.press, 0, 1) * 0.4)) }
  return out
}

function mergePose(root, map) {
  walk(root, node => {
    const part = node.attrs && node.attrs['data-part']
    if (part && map[part]) Object.assign(node.attrs, map[part])
  })
}

/** Returns apply(map): sets the changed attributes of the named parts under `svgEl`. */
export function createPoseApplier(svgEl) {
  const parts = new Map()
  const last = new Map()
  for (const el of svgEl.querySelectorAll('[data-part]')) parts.set(el.getAttribute('data-part'), el)
  return function apply(map) {
    for (const part of Object.keys(map)) {
      const el = parts.get(part)
      if (!el) continue
      const attrs = map[part]
      for (const k of Object.keys(attrs)) {
        const key = `${part}|${k}`
        const val = String(attrs[k])
        if (last.get(key) !== val) { el.setAttribute(k, val); last.set(key, val) }
      }
    }
  }
}

// ---- the scene ---------------------------------------------------------------------------
const safeId = s => String(s || 'av').replace(/[^a-zA-Z0-9_-]/g, '') || 'av'

function buildDefs(look, P, faceD, g) {
  const s = look.skin; const b = look.backdrop; const e = look.eyes; const o = look.outfit; const hr = look.hair
  return h('defs',
    h('linearGradient', { id: `${P}bg`, x1: 0, y1: 0, x2: 1, y2: 1 }, stop(0, b.from), stop(1, b.to)),
    h('radialGradient', { id: `${P}glow`, cx: 0.28, cy: 0.2, r: 0.8 }, stop(0, b.glow, 0.5), stop(1, b.glow, 0)),
    h('radialGradient', { id: `${P}vig`, cx: 0.5, cy: 0.46, r: 0.78 }, stop(0.62, '#000000', 0), stop(1, '#000000', 0.2)),
    h('radialGradient', { id: `${P}skin`, cx: 0.42, cy: 0.34, r: 0.82 }, stop(0, s.light), stop(0.58, s.base), stop(1, s.shade)),
    h('linearGradient', { id: `${P}neck`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0, mix(s.shade, '#000000', 0.18)), stop(0.34, s.shade), stop(0.8, s.base)),
    h('linearGradient', { id: `${P}jaw`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0.55, s.shade, 0), stop(1, mix(s.shade, '#000000', 0.2), 0.5)),
    h('linearGradient', { id: `${P}side`, x1: 0, y1: 0, x2: 1, y2: 0 }, stop(0, mix(s.shade, '#000000', 0.08), 0.42), stop(0.2, s.shade, 0), stop(0.8, s.shade, 0), stop(1, mix(s.shade, '#000000', 0.1), 0.46)),
    h('linearGradient', { id: `${P}lidshade`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0, '#000000', 0.34), stop(0.5, '#000000', 0.12), stop(1, '#000000', 0)),
    h('linearGradient', { id: `${P}hairshade`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0, '#1a0d08', 0.26), stop(1, '#1a0d08', 0)),
    h('radialGradient', { id: `${P}blush`, cx: 0.5, cy: 0.5, r: 0.5 }, stop(0, s.blush, 0.9), stop(1, s.blush, 0)),
    h('linearGradient', { id: `${P}hair`, x1: 0.15, y1: 0, x2: 0.85, y2: 1 }, stop(0, hr.highlight), stop(0.5, hr.color), stop(1, hr.color)),
    h('linearGradient', { id: `${P}jacket`, x1: 0.1, y1: 0, x2: 0.9, y2: 1 }, stop(0, o.jacket), stop(1, o.jacketShade)),
    h('linearGradient', { id: `${P}sclera`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0, '#d9d2cb'), stop(0.4, '#f6f2ec'), stop(1, '#fbfaf7')),
    h('radialGradient', { id: `${P}iris`, cx: 0.5, cy: 0.5, r: 0.5 }, stop(0, mix(e.iris, '#ffffff', 0.18)), stop(0.62, e.iris), stop(1, e.irisDark)),
    h('linearGradient', { id: `${P}teeth`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0, '#fbf8f3'), stop(1, '#e4ddd3')),
    h('clipPath', { id: `${P}face` }, h('path', { d: faceD })),
    h('clipPath', { id: `${P}eyeL` }, h('path', { d: almondD(g, -1) })),
    h('clipPath', { id: `${P}eyeR` }, h('path', { d: almondD(g, 1) })),
    h('clipPath', { id: `${P}mouth` }, h('path', { 'data-part': 'mouthClip', d: '' })),
  )
}

function buildEye(look, P, g, side) {
  const name = side < 0 ? 'L' : 'R'
  const e = look.eyes; const cx = 100 + side * EYE_DX
  const irisR = 4.4 * e.size
  const crease = look.eyes.open < 0.9 ? 0.22 : 0.5
  return h('g', { transform: `translate(${cx} ${EYE_Y})` },
    h('g', { 'clip-path': `url(#${P}eye${name})` },
      h('path', { d: almondD(g, side), fill: `url(#${P}sclera)` }),
      h('g', { 'data-part': `iris${name}` },
        h('circle', { r: num(irisR), fill: `url(#${P}iris)` }),
        h('circle', { r: num(irisR), fill: 'none', stroke: e.irisDark, 'stroke-width': 0.55, opacity: 0.8 }),
        h('circle', { r: num(2 * e.size), fill: '#0a0605' }),
        h('circle', { cx: -1.45, cy: -1.6, r: num(1.05 * e.size), fill: '#ffffff', opacity: 0.95 }),
        h('circle', { cx: 1.5, cy: 1.5, r: 0.45, fill: '#ffffff', opacity: 0.5 })),
      h('rect', { x: -g.ew, y: num(-2 * g.topH), width: num(2 * g.ew), height: num(g.topH * 1.6), fill: `url(#${P}lidshade)` }),
      h('path', { 'data-part': `lower${name}`, d: '', fill: look.skin.base }),
      h('path', { 'data-part': `lid${name}`, d: '', fill: look.skin.base })),
    h('path', { 'data-part': `lidEdge${name}`, d: '', fill: 'none', stroke: e.lash, 'stroke-width': num(1.15 + e.liner * 0.75), 'stroke-linecap': 'round' }),
    e.liner > 0.8 ? h('path', { d: `M${num(side * g.ew)},${num(g.oy)}l${num(side * 1.9)},-1.2`, fill: 'none', stroke: e.lash, 'stroke-width': 1, 'stroke-linecap': 'round' }) : null,
    h('path', { d: `M${num(side * g.ew)},${num(g.oy)}Q${num(-side * g.bcx)},${num(2 * g.botH + g.mid)} ${num(-side * g.ew)},${num(g.iy)}`, fill: 'none', stroke: e.lash, 'stroke-width': 0.55, opacity: 0.4 }),
    h('path', { d: `M${num(-side * g.ew * 0.74)},${num(g.iy - g.topH * 1.2)}Q${num(-side * 0.5)},${num(-2 * g.topH * 1.22 + g.mid)} ${num(side * g.ew * 1.04)},${num(g.oy - g.topH * 0.55)}`, fill: 'none', stroke: look.skin.shade, 'stroke-width': 0.75, opacity: crease, 'stroke-linecap': 'round' }),
    h('circle', { cx: num(-side * (g.ew - 0.6)), cy: num(g.iy + 0.3), r: 0.9, fill: '#d9908a', opacity: 0.55 }))
}

function buildNose(look) {
  const n = look.nose; const w = n.w; const by = NOSE_Y + (n.len - 1) * 3
  const s = look.skin
  const line = mix(s.shade, '#3a1f12', 0.35)
  return h('g', null,
    h('path', { d: `M100.8,79 C${num(100 + 3 * w)},88 ${num(100 + 4.4 * w)},96 ${num(100 + 6.8 * w)},${num(by - 3.2)}L${num(100 + 3.4 * w)},${num(by - 1.8)}C${num(100 + 2.2 * w)},96 ${num(100 + 1.2 * w)},88 99.6,82Z`, fill: s.shade, opacity: 0.2 }),
    h('path', { d: `M${num(100 - 5.9 * w)},${num(by - 1.4)}Q${num(100 - 8.4 * w)},${num(by + 1.8)} ${num(100 - 6.2 * w)},${num(by + 3.8)}`, fill: 'none', stroke: line, 'stroke-width': 0.9, opacity: 0.55, 'stroke-linecap': 'round' }),
    h('path', { d: `M${num(100 + 5.9 * w)},${num(by - 1.4)}Q${num(100 + 8.4 * w)},${num(by + 1.8)} ${num(100 + 6.2 * w)},${num(by + 3.8)}`, fill: 'none', stroke: line, 'stroke-width': 0.9, opacity: 0.55, 'stroke-linecap': 'round' }),
    h('path', { d: `M${num(100 - 4.6 * w)},${num(by + 4.5)}Q100,${num(by + 6.4)} ${num(100 + 4.6 * w)},${num(by + 4.5)}`, fill: 'none', stroke: line, 'stroke-width': 0.9, opacity: 0.6, 'stroke-linecap': 'round' }),
    h('ellipse', { cx: num(100 - 3.2 * w), cy: num(by + 3.6), rx: num(1.4 * w), ry: 0.8, fill: '#1a0d08', opacity: 0.3 }),
    h('ellipse', { cx: num(100 + 3.2 * w), cy: num(by + 3.6), rx: num(1.4 * w), ry: 0.8, fill: '#1a0d08', opacity: 0.3 }),
    h('ellipse', { cx: 99.4, cy: num(by - 1.6), rx: num(2.1 * w), ry: 1.5, fill: s.light, opacity: 0.35 }))
}

function buildMouth(look, P) {
  const s = look.skin
  return h('g', { transform: `translate(100 ${MOUTH_Y})` },
    h('ellipse', { cx: 0, cy: look.mouth.lipL * 2.6 + 2, rx: 8.5, ry: 2.6, fill: s.shade, opacity: 0.16 }), // soft shadow under the lower lip
    h('path', { 'data-part': 'mouthInner', d: '', fill: '#3b1517' }),
    h('g', { 'clip-path': `url(#${P}mouth)` },
      h('rect', { 'data-part': 'teeth', x: -9, y: -1, width: 18, height: 2, rx: 1.4, fill: `url(#${P}teeth)` }),
      h('rect', { 'data-part': 'teethLow', x: -8, y: 8, width: 16, height: 3, rx: 1.2, fill: '#efe9e0', opacity: 0 }),
      h('ellipse', { 'data-part': 'tongue', cx: 0, cy: 6, rx: 6, ry: 2, fill: '#c25a63' })),
    h('path', { 'data-part': 'lowerLip', d: '', fill: s.lipLower }),
    h('path', { 'data-part': 'upperLip', d: '', fill: s.lipUpper }),
    h('ellipse', { 'data-part': 'lipShine', cx: 0, cy: 4, rx: 3, ry: 0.75, fill: '#ffffff', opacity: 0.2 }),
    h('path', { 'data-part': 'mouthLine', d: '', fill: 'none', stroke: mix(s.lipUpper, '#000000', 0.45), 'stroke-width': 0.85, 'stroke-linecap': 'round' }))
}

function buildGlasses(look, g) {
  const gl = look.glasses
  if (!gl) return null
  const wire = gl.style === 'rect-wire'
  const sw = wire ? 1.15 : 1.3
  const rx = wire ? 3.4 : 5.6
  const lw = 24; const lh = 19.6
  const lens = side => {
    const cx = 100 + side * EYE_DX
    return h('g', null,
      h('rect', { x: num(cx - lw / 2), y: num(EYE_Y - lh / 2 - 0.4), width: lw, height: lh, rx, fill: gl.lens, opacity: 0.14 }),
      h('path', { d: `M${num(cx - 8)},${num(EYE_Y - 8)}l7,-0.6l-2.4,16.4l-5.8,0.4z`, fill: '#ffffff', opacity: 0.14 }),
      h('rect', { x: num(cx - lw / 2), y: num(EYE_Y - lh / 2 - 0.4), width: lw, height: lh, rx, fill: 'none', stroke: gl.color, 'stroke-width': sw }))
  }
  const inner = EYE_DX - lw / 2
  return h('g', null,
    lens(-1), lens(1),
    h('path', { d: `M${num(100 - inner)},${EYE_Y - 3.4}Q100,${EYE_Y - 7} ${num(100 + inner)},${EYE_Y - 3.4}`, fill: 'none', stroke: gl.color, 'stroke-width': sw }),
    h('path', { d: `M${num(100 - EYE_DX - lw / 2)},${EYE_Y - 4}L${num(100 - look.face.w - 0.5)},${EYE_Y - 2.5}`, fill: 'none', stroke: gl.color, 'stroke-width': sw }),
    h('path', { d: `M${num(100 + EYE_DX + lw / 2)},${EYE_Y - 4}L${num(100 + look.face.w + 0.5)},${EYE_Y - 2.5}`, fill: 'none', stroke: gl.color, 'stroke-width': sw }))
}

function buildAgeLines(look) {
  const s = look.skin; const w = look.nose.w; const by = NOSE_Y + (look.nose.len - 1) * 3
  const col = mix(s.shade, '#3a1f12', 0.3)
  const fold = side => `M${num(100 + side * 8.2 * w)},${num(by + 2)}C${num(100 + side * 12.6)},${num(by + 10)} ${num(100 + side * 13.6)},${num(by + 17)} ${num(100 + side * 11.6)},${num(by + 24)}`
  const crow = side => `M${num(100 + side * (EYE_DX + 10.5))},${EYE_Y - 1}l${num(side * 3.4)},-1.3M${num(100 + side * (EYE_DX + 10.5))},${EYE_Y + 1.6}l${num(side * 3.6)},0.6`
  const under = side => `M${num(100 + side * (EYE_DX - 6.5))},${EYE_Y + 8.6}Q${num(100 + side * EYE_DX)},${EYE_Y + 10.6} ${num(100 + side * (EYE_DX + 6.5))},${EYE_Y + 8.6}`
  return h('g', { 'data-part': 'smileLines', fill: 'none', stroke: col, 'stroke-width': 0.95, 'stroke-linecap': 'round', opacity: 0.2 },
    h('path', { d: fold(-1) }), h('path', { d: fold(1) }), h('path', { d: crow(-1) }), h('path', { d: crow(1) }), h('path', { d: under(-1), 'stroke-width': 0.7 }), h('path', { d: under(1), 'stroke-width': 0.7 }))
}

/**
 * The portrait as a node tree. Pass `pose` to start somewhere other than the neutral face.
 * @param {object} look  one of INTERNAL_LOOKS
 * @param {{ idPrefix?: string, pose?: object }} [opts]  idPrefix keeps gradient/clip ids unique when several portraits share a page
 */
export function buildAvatarScene(look, { idPrefix = 'ncj-av', pose = NEUTRAL_POSE } = {}) {
  const P = `${safeId(idPrefix)}-`
  const g = eyeGeom(look)
  const faceD = smooth(facePoints(look.face), true)
  const hair = buildHair(look, P)
  const f = look.face
  const earY = f.cheekY - 3
  const ear = side => h('g', null,
    h('ellipse', { cx: 100 + side * (f.w + 0.2), cy: earY, rx: 5.2, ry: 8.6, fill: look.skin.shade }),
    h('ellipse', { cx: 100 + side * (f.w + 0.6), cy: earY + 0.4, rx: 2.6, ry: 5.4, fill: look.skin.base, opacity: 0.55 }))
  const root = h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '8 14 184 184', class: 'ncj-avatar-svg', 'data-character': look.id, focusable: 'false', 'aria-hidden': 'true' },
    buildDefs(look, P, faceD, g),
    h('rect', { width: 200, height: 200, fill: `url(#${P}bg)` }),
    h('rect', { width: 200, height: 200, fill: `url(#${P}glow)` }),
    h('circle', { cx: 28, cy: 36, r: 22, fill: look.backdrop.glow, opacity: 0.1 }),
    h('circle', { cx: 168, cy: 52, r: 16, fill: look.backdrop.glow, opacity: 0.08 }),
    h('circle', { cx: 150, cy: 22, r: 9, fill: look.backdrop.glow, opacity: 0.1 }),
    h('g', { 'data-part': 'hairBack' }, hair.back),
    h('g', { 'data-part': 'body' }, buildBody(look, P)),
    h('g', { 'data-part': 'head' },
      ear(-1), ear(1), buildEarrings(look),
      h('path', { d: faceD, fill: `url(#${P}skin)` }),
      h('g', { 'clip-path': `url(#${P}face)` },
        h('rect', { x: 55, y: 38, width: 90, height: 110, fill: `url(#${P}jaw)` }),
        h('rect', { x: 55, y: 38, width: 90, height: 110, fill: `url(#${P}side)` }),
        h('rect', { x: 55, y: 38, width: 90, height: 30, fill: `url(#${P}hairshade)` })),
      h('g', { 'data-part': 'cheeks', opacity: 0.16 },
        h('ellipse', { cx: 78, cy: 106, rx: 10, ry: 6.6, fill: `url(#${P}blush)` }),
        h('ellipse', { cx: 122, cy: 106, rx: 10, ry: 6.6, fill: `url(#${P}blush)` })),
      h('g', { 'data-part': 'features' },
        buildAgeLines(look),
        buildNose(look),
        buildBeard(look, `${P}face`),
        buildMouth(look, P),
        buildEye(look, P, g, -1),
        buildEye(look, P, g, 1),
        h('g', { transform: 'translate(200 0) scale(-1 1)' }, h('path', { 'data-part': 'browL', d: browD(look), fill: look.brows.color })),
        h('path', { 'data-part': 'browR', d: browD(look), fill: look.brows.color }),
        buildGlasses(look, g)),
      hair.front),
    h('rect', { width: 200, height: 200, fill: `url(#${P}vig)`, 'pointer-events': 'none' }))
  mergePose(root, poseToAttrs(look, pose))
  return root
}

/** The portrait as SVG markup. */
export function renderAvatarSvg(look, opts) {
  return renderNodeToString(buildAvatarScene(look, opts))
}
