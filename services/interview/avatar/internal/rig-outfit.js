// In-house interviewer avatar -- NECK, CLOTHES AND JEWELLERY for the nine looks.
//
// buildBody(look, P) returns the nodes of the shoulders group (drawn behind the head).
// buildEarrings(look) returns the nodes that hang from the ears (drawn with the head).
import { h, num } from './svg-kit.js'

const path = (d, attrs) => h('path', { d, ...attrs })
const SHOULDERS = 'M12,200 C14,177 34,163 62,157.5 L84,151.5 Q100,160 116,151.5 L138,157.5 C166,163 186,177 188,200 Z'

function lapels(o, P, wide) {
  // notched lapels: a darker band along each side of the opening, with a lighter edge
  const a = wide ? 82 : 85
  const tip = wide ? 200 : 186
  const left = `M${a},152 L${a - 20},160 L${a - 14},170 L${a - 22},177 L${wide ? 90 : 91},${tip} L100,${tip - 6} Z`
  const right = `M${200 - a},152 L${200 - a + 20},160 L${200 - a + 14},170 L${200 - a + 22},177 L${wide ? 110 : 109},${tip} L100,${tip - 6} Z`
  return [
    path(left, { fill: o.jacketShade }), path(right, { fill: o.jacketShade }),
    path(`M${a},152 L${wide ? 100 : 100},${tip - 6}`, { fill: 'none', stroke: o.jacket, 'stroke-width': 1.1, opacity: 0.7 }),
    path(`M${200 - a},152 L100,${tip - 6}`, { fill: 'none', stroke: o.jacket, 'stroke-width': 1.1, opacity: 0.7 }),
  ]
}

function blazerBlouse(look, P) {
  const o = look.outfit
  return [
    path(SHOULDERS, { fill: `url(#${P}jacket)` }),
    path('M84,151.5 L116,151.5 L100,194 Z', { fill: o.inner }), // the blouse in the V of the jacket
    path('M88.5,148 L88.5,152 Q100,171 111.5,152 L111.5,148 Z', { fill: `url(#${P}neck)` }), // scoop neckline showing the neck
    path('M88.5,152 Q100,171 111.5,152', { fill: 'none', stroke: o.innerShade, 'stroke-width': 1.2, opacity: 0.7 }),
    lapels(o, P, false),
    path('M100,194 L100,200', { fill: 'none', stroke: o.jacketShade, 'stroke-width': 1.2 }),
    path('M30,176 C46,168 60,164 72,162', { fill: 'none', stroke: o.jacket, 'stroke-width': 3, opacity: 0.25, 'stroke-linecap': 'round' }), // shoulder sheen
    path('M170,176 C154,168 140,164 128,162', { fill: 'none', stroke: o.jacket, 'stroke-width': 3, opacity: 0.18, 'stroke-linecap': 'round' }),
  ]
}

function suitOpenCollar(look, P) {
  const o = look.outfit
  return [
    path(SHOULDERS, { fill: `url(#${P}jacket)` }),
    path('M81,151.5 L119,151.5 L100,200 Z', { fill: o.inner }), // shirt
    path('M88,146 L88,150 Q100,166 112,150 L112,146 L100,172 Z', { fill: `url(#${P}neck)` }), // open neck
    path('M82,146 L99,173 L91,182 L74,158 Z', { fill: o.inner, stroke: o.innerShade, 'stroke-width': 1 }), // collar wings
    path('M118,146 L101,173 L109,182 L126,158 Z', { fill: o.inner, stroke: o.innerShade, 'stroke-width': 1 }),
    path('M91,182 L100,200', { fill: 'none', stroke: o.innerShade, 'stroke-width': 1, opacity: 0.8 }),
    path('M109,182 L100,200', { fill: 'none', stroke: o.innerShade, 'stroke-width': 1, opacity: 0.8 }),
    lapels(o, P, true).slice(0, 2), // lapels over the collar wings' outer edge
    path('M30,176 C46,168 60,164 72,162', { fill: 'none', stroke: o.jacket, 'stroke-width': 3, opacity: 0.25, 'stroke-linecap': 'round' }),
  ]
}

function blazerCrew(look, P) {
  const o = look.outfit
  return [
    path(SHOULDERS, { fill: `url(#${P}jacket)` }),
    path('M86.5,151.5 L113.5,151.5 L100,186 Z', { fill: o.inner }),
    path('M87.5,148 L87.5,151.5 Q100,166 112.5,151.5 L112.5,148 Z', { fill: `url(#${P}neck)` }), // round neckline
    path('M87.5,151.5 Q100,166 112.5,151.5', { fill: 'none', stroke: o.innerShade, 'stroke-width': 1.6, opacity: 0.8 }),
    path('M86.5,151.5 L100,186 L93,190 L72,166 L68,158 Z', { fill: o.jacketShade }),
    path('M113.5,151.5 L100,186 L107,190 L128,166 L132,158 Z', { fill: o.jacketShade }),
    path('M100,186 L100,200', { fill: 'none', stroke: o.jacketShade, 'stroke-width': 1.2 }),
    path('M30,176 C46,168 60,164 72,162', { fill: 'none', stroke: o.jacket, 'stroke-width': 3, opacity: 0.25, 'stroke-linecap': 'round' }),
  ]
}

function quarterZip(look, P) {
  const o = look.outfit
  return [
    path('M82,146 L98,160 L90,166 L76,152 Z', { fill: o.inner, stroke: o.innerShade, 'stroke-width': 1 }), // shirt collar peeking out
    path('M118,146 L102,160 L110,166 L124,152 Z', { fill: o.inner, stroke: o.innerShade, 'stroke-width': 1 }),
    path(SHOULDERS.replace('Q100,160 116,151.5', 'Q100,150 116,151.5'), { fill: `url(#${P}jacket)` }),
    path('M83,152 Q100,143 117,152 L119,162 Q100,172 81,162 Z', { fill: o.jacketShade }), // funnel collar
    path('M84,153 Q100,145 116,153', { fill: 'none', stroke: o.jacket, 'stroke-width': 1.2, opacity: 0.6 }),
    path('M100,166.5 L100,200', { fill: 'none', stroke: '#c9ccd1', 'stroke-width': 1.4 }), // zip
    path('M100,166.5 L100,196', { fill: 'none', stroke: o.jacketShade, 'stroke-width': 0.5, 'stroke-dasharray': '1.1 1.1', opacity: 0.9 }),
    h('rect', { x: 98.4, y: 164.5, width: 3.2, height: 6.4, rx: 1, fill: '#d4d7dc', stroke: '#9aa0a8', 'stroke-width': 0.5 }), // zip pull
    path('M30,176 C46,168 60,164 72,162', { fill: 'none', stroke: o.jacket, 'stroke-width': 3, opacity: 0.3, 'stroke-linecap': 'round' }),
    path('M170,176 C154,168 140,164 128,162', { fill: 'none', stroke: o.jacket, 'stroke-width': 3, opacity: 0.22, 'stroke-linecap': 'round' }),
  ]
}

const OUTFITS = { 'blazer-blouse': blazerBlouse, 'suit-open-collar': suitOpenCollar, 'blazer-crew': blazerCrew, 'quarter-zip': quarterZip }

function necklace(look) {
  const n = look.jewelry?.necklace
  if (n === 'thin-gold') {
    return [
      path('M87.5,151.5 Q100,174 112.5,151.5', { fill: 'none', stroke: '#d9b45a', 'stroke-width': 0.95, 'stroke-linecap': 'round' }),
      h('circle', { cx: 100, cy: 168.2, r: 1.9, fill: '#e6c673', stroke: '#b08a2f', 'stroke-width': 0.4 }),
    ]
  }
  if (n === 'statement') {
    const beads = []
    const N = 13
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1)
      const x = 80 + 40 * t
      const y = 149.5 + 27 * Math.sin(Math.PI * t) * 0.92 + (Math.abs(0.5 - t) < 0.08 ? 0.8 : 0)
      const big = i % 2 === 0
      beads.push(h('circle', { cx: num(x), cy: num(y), r: big ? 3.1 : 2.1, fill: big ? '#2c8590' : '#dcb455', stroke: big ? '#1b5f69' : '#b08a2f', 'stroke-width': 0.5 }))
      if (big) beads.push(h('circle', { cx: num(x - 0.9), cy: num(y - 1), r: 0.9, fill: '#fff', opacity: 0.55 }))
    }
    return beads
  }
  return []
}

/** The group behind the head: neck, clothes, necklace. */
export function buildBody(look, P) {
  const nh = Math.round((13 + look.face.chinW * 0.35) * 10) / 10
  const neck = path(`M${100 - nh},112 L${100 - nh},146 Q100,164 ${100 + nh},146 L${100 + nh},112 Z`, { fill: `url(#${P}neck)` })
  const fn = OUTFITS[look.outfit?.style] || blazerBlouse
  return [neck, fn(look, P), necklace(look)]
}

/** Earrings, drawn with the head so they move with it. */
export function buildEarrings(look) {
  const e = look.jewelry?.earrings
  if (!e) return []
  const { w, cheekY } = look.face
  const out = []
  for (const sgn of [-1, 1]) {
    const x = 100 + sgn * (w + 1.2); const y = cheekY + 7.5
    if (e === 'gold-stud') out.push(h('circle', { cx: x, cy: y, r: 1.9, fill: '#e3bf62', stroke: '#b08a2f', 'stroke-width': 0.45 }), h('circle', { cx: x - 0.5, cy: y - 0.55, r: 0.6, fill: '#fff4cf', opacity: 0.9 }))
    if (e === 'pearl') out.push(h('circle', { cx: x, cy: y, r: 2.3, fill: '#f6f2ea', stroke: '#cfc8ba', 'stroke-width': 0.4 }), h('circle', { cx: x - 0.7, cy: y - 0.8, r: 0.8, fill: '#fff', opacity: 0.95 }))
  }
  return out
}

