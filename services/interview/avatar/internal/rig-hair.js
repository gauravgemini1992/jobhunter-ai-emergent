// In-house interviewer avatar -- HAIR, HIJAB AND FACIAL HAIR for the nine looks.
//
// Every style returns { back, front }: `back` is drawn behind the shoulders (the mass of long
// hair behind the neck), `front` is drawn on top of the face (fringe, sides, hijab). Both are
// lists of nodes (see svg-kit.js) in the 200x200 portrait. Shapes are authored for the
// default face and then follow the head, so they must not depend on the animation.
import { h, smooth, symmetric, mirrorPt, num } from './svg-kit.js'

const path = (d, attrs) => h('path', { d, ...attrs })
const mirrorAll = pts => pts.map(mirrorPt)

/** A stroke that suggests a few strands/sheen. */
const strand = (d, color, w = 1.2, op = 0.5) => path(d, { fill: 'none', stroke: color, 'stroke-width': w, 'stroke-linecap': 'round', opacity: op })

function curls(look, P) {
  const { color, highlight } = look.hair
  const cap = smooth([[62, 88], [60, 68], [68, 50], [84, 40], [100, 37.5], [116, 40], [132, 50], [140, 68], [138, 88], [133, 76], [127, 66], [115, 60], [100, 58.5], [85, 60], [73, 66], [67, 76]], true)
  const tufts = []
  const sheen = []
  const N = 19
  for (let i = 0; i < N; i++) {
    const a = Math.PI * (1 - i / (N - 1))
    const wob = (i * 37) % 7
    const cx = 100 + Math.cos(a) * (39.5 + (i % 2 ? 1.6 : -1.1))
    const cy = 80 - Math.sin(a) * (37 + (i % 2 ? 1.2 : -0.8))
    const r = 8.2 + wob * 0.3
    tufts.push(h('circle', { cx: num(cx), cy: num(cy), r: num(r), fill: `url(#${P}hair)` }))
    sheen.push(h('circle', { cx: num(cx - r * 0.26), cy: num(cy - r * 0.32), r: num(r * 0.5), fill: highlight, opacity: 0.45 }))
  }
  // a second, inner row of curls just behind the hairline gives the cropped-curl texture
  const inner = []
  for (let i = 0; i < 11; i++) {
    const a = Math.PI * (0.06 + 0.88 * (i / 10))
    const cx = 100 + Math.cos(Math.PI - a) * 30
    const cy = 78 - Math.sin(a) * 27
    inner.push(h('circle', { cx: num(cx), cy: num(cy), r: num(7.4 + ((i * 5) % 3) * 0.4), fill: color, opacity: 0.95 }))
    inner.push(h('circle', { cx: num(cx - 1.6), cy: num(cy - 2), r: 3.2, fill: highlight, opacity: 0.33 }))
  }
  return { back: [], front: [path(cap, { fill: color }), tufts, inner, sheen] }
}

function shortPart(look, P) {
  const { color, highlight, accent } = look.hair
  const cap = smooth([[64, 86], [62, 66], [69, 50], [85, 40], [104, 37.5], [121, 41], [132, 52], [137.5, 68], [136, 86], [132.5, 75], [128, 66.5], [120, 61.5], [108, 58.5], [94, 59], [82, 62], [72.5, 68], [67, 77]], true)
  const front = [
    path(cap, { fill: `url(#${P}hair)` }),
    strand('M86,58 C85,50 88,44 96,40', highlight, 1.4, 0.55), // the parting
    strand('M96,41 C108,38 122,44 130,56', highlight, 2, 0.35),
    strand('M92,45 C104,42 118,47 126,58', highlight, 1.1, 0.3),
  ]
  if (accent) { // light grey threading in at the temples
    front.push(h('ellipse', { cx: 69, cy: 71, rx: 3.4, ry: 10.5, fill: accent, opacity: 0.5 }))
    front.push(h('ellipse', { cx: 131, cy: 71, rx: 3.4, ry: 10.5, fill: accent, opacity: 0.5 }))
    front.push(strand('M69.5,80 C68,72 69,66 72,61', accent, 1.3, 0.7))
    front.push(strand('M130.5,80 C132,72 131,66 128,61', accent, 1.3, 0.7))
    front.push(strand('M73,60 C80,57 89,57 96,58.5', accent, 1.1, 0.4))
    front.push(strand('M127,60 C120,57 111,57 104,58.5', accent, 1.1, 0.4))
  }
  return { back: [], front }
}

function longStraight(look, P) {
  const { color, highlight } = look.hair
  const back = [path(smooth([[60, 80], [54, 108], [52, 138], [55, 166], [70, 176], [100, 180], [130, 176], [145, 166], [148, 138], [146, 108], [140, 80]], true), { fill: color })]
  // right curtain, centre part; the left one is its mirror image
  const outer = [[100, 40], [116, 40.5], [129, 48.5], [137, 62], [140.5, 82], [142.5, 108], [143, 134], [141.5, 156], [137, 167]]
  const inner = [[129.5, 165], [127.5, 150], [128.5, 132], [130.5, 110], [133, 92], [129.5, 76], [122, 63.5], [112, 53.5], [100, 47]]
  const right = smooth([...outer, ...inner], true, 0.9)
  const left = smooth(mirrorAll([...outer, ...inner]), true, 0.9)
  const front = [
    path(right, { fill: `url(#${P}hair)` }), path(left, { fill: `url(#${P}hair)` }),
    strand('M118,46 C130,54 137,72 139,96', highlight, 2.6, 0.28),
    strand('M82,46 C70,54 63,72 61,96', highlight, 2.6, 0.28),
    strand('M135,112 C137,130 137,148 134,162', highlight, 1.6, 0.22),
    strand('M65,112 C63,130 63,148 66,162', highlight, 1.6, 0.22),
  ]
  return { back, front }
}

function receding(look, P) {
  const { color, highlight, accent } = look.hair
  // hair on top and above the ears; the temples are bare (the recession is the M-shaped hairline)
  const cap = smooth([[67, 84], [64.5, 66], [72, 50], [88, 40.5], [106, 38], [122, 42], [132.5, 52], [137, 66], [134, 84], [131, 77], [128, 70], [123, 66], [118, 62], [110, 58.5], [103, 57], [96, 57.5], [88, 59.5], [80, 62.5], [75, 66], [71.5, 71], [69, 77]], true, 0.85)
  return {
    back: [],
    front: [
      path(cap, { fill: `url(#${P}hair)` }),
      path(smooth([[67, 84], [66, 76], [69, 71], [71, 77], [70, 85]], true), { fill: accent, opacity: 0.7 }),
      path(smooth([[134, 84], [135, 76], [131.5, 71], [129.5, 77], [130.5, 85]], true), { fill: accent, opacity: 0.7 }),
      strand('M80,50 C94,43 112,44 126,53', highlight, 1.8, 0.5),
      strand('M76,58 C92,50 112,51 128,60', highlight, 1.2, 0.4),
      strand('M90,44 C100,41 110,41 118,44', accent, 1.4, 0.45),
    ],
  }
}

function longWavy(look, P) {
  const { color, highlight } = look.hair
  const back = [path(smooth([[58, 82], [51, 110], [48, 140], [52, 166], [64, 180], [100, 186], [136, 180], [148, 166], [152, 140], [149, 110], [142, 82]], true), { fill: color })]
  // side part at the viewer's left; the big sweep falls on the right, the short one on the left
  const bigOuter = [[84, 41], [104, 38], [124, 43], [136, 56], [141.5, 76], [144.5, 102], [143, 126], [147.5, 148], [143, 170], [133.5, 181]]
  const bigInner = [[126.5, 176], [129.5, 154], [127, 136], [129, 114], [132.5, 94], [130.5, 78], [123, 65], [112, 57.5], [98, 55.5], [88.5, 52], [82, 46]]
  const smallOuter = [[82, 42], [68, 48], [60, 62], [56.5, 84], [54.5, 108], [57, 130], [52.5, 152], [57, 172], [66.5, 181]]
  const smallInner = [[73.5, 176], [70, 152], [73.5, 132], [71, 112], [68, 94], [70.5, 78], [77, 65], [85, 56], [86, 49]]
  const front = [
    path(smooth([...bigOuter, ...bigInner], true, 0.9), { fill: `url(#${P}hair)` }),
    path(smooth([...smallOuter, ...smallInner], true, 0.9), { fill: `url(#${P}hair)` }),
    strand('M96,44 C116,44 132,56 138,80', highlight, 2.6, 0.3),
    strand('M138,100 C142,118 138,134 143,152', highlight, 1.8, 0.3),
    strand('M62,92 C58,110 61,128 56,148', highlight, 1.8, 0.28),
    strand('M92,50 C104,50 118,56 126,68', highlight, 1.1, 0.4),
  ]
  return { back, front }
}

function fade(look, P) {
  const { color, highlight } = look.hair
  const cap = smooth([[66.5, 84], [65.5, 66], [72, 53], [86, 46], [100, 44], [114, 46], [128, 53], [134.5, 66], [133.5, 84], [130.5, 74], [126, 65.5], [116, 60.5], [100, 59], [84, 60.5], [74, 65.5], [69.5, 74]], true)
  return {
    back: [],
    front: [
      path(cap, { fill: `url(#${P}hair)` }),
      // the fade: hair thins out above the ears
      h('ellipse', { cx: 68.5, cy: 86, rx: 4.2, ry: 11, fill: color, opacity: 0.55 }),
      h('ellipse', { cx: 131.5, cy: 86, rx: 4.2, ry: 11, fill: color, opacity: 0.55 }),
      strand('M78,54 C92,48 108,48 122,54', highlight, 1.6, 0.4),
      strand('M74,62 C90,55 110,55 126,62', highlight, 1, 0.3),
    ],
  }
}

function hijab(look, P) {
  const { color, highlight, accent } = look.hair
  // a soft, darker mass behind the head and shoulders gives the scarf depth
  const back = [path(smooth([[44, 100], [46, 64], [62, 40], [100, 31], [138, 40], [154, 64], [156, 100], [154, 134], [160, 162], [100, 176], [40, 162], [46, 134]], true), { fill: accent })]
  const outerR = [[100, 33], [120, 36], [138, 48], [149, 68], [151, 96], [150, 122], [153, 146], [156, 166], [146, 176]]
  const outer = symmetric([[100, 33], ...outerR.slice(1), [100, 180]])
  const openR = [[100, 55], [116, 58.5], [128.5, 69.5], [134, 86], [132.5, 104], [126, 120], [116.5, 132], [106.5, 138.5], [100, 140.5]]
  const opening = symmetric(openR)
  const body = smooth(outer, true) + smooth(opening, true)
  const rim = smooth(opening, true)
  const front = [
    path(body, { fill: `url(#${P}hair)`, 'fill-rule': 'evenodd' }),
    path(rim, { fill: 'none', stroke: accent, 'stroke-width': 2.4, opacity: 0.55 }), // the folded edge around the face
    strand('M140,66 C148,92 147,122 154,152', highlight, 2.2, 0.32),
    strand('M60,66 C52,92 53,122 46,152', highlight, 2.2, 0.32),
    strand('M126,150 C134,160 137,170 140,182', highlight, 2, 0.26),
    strand('M74,150 C66,160 63,170 60,182', highlight, 2, 0.26),
    strand('M92,142 C98,150 104,150 110,142', accent, 1.6, 0.4), // the fold under the chin
  ]
  return { back, front }
}

function textured(look, P) {
  const { color, highlight } = look.hair
  const top = smooth([[66, 86], [64, 66], [70, 51], [82, 41], [96, 35], [110, 34.5], [123, 40], [132, 50], [137, 66], [136, 86]])
  const fringe = 'L132,72 C130,66 127,63 122,62 C119,66 116,67 112,63 C109,67 105,68 101,63 C97,67 93,67 90,63 C86,67 82,66 79,63 C76,66 72,68 69,72 L67,80 Z'
  return {
    back: [],
    front: [
      path(top + fringe, { fill: `url(#${P}hair)` }),
      strand('M80,46 C92,40 106,39 118,43', highlight, 2, 0.45),
      strand('M86,52 C98,46 112,46 124,52', highlight, 1.4, 0.38),
      strand('M104,38 C108,44 110,50 108,56', highlight, 1.2, 0.35),
      strand('M92,40 C94,46 93,52 90,57', highlight, 1.1, 0.3),
      h('ellipse', { cx: 68.5, cy: 85, rx: 3.6, ry: 9, fill: color, opacity: 0.6 }),
      h('ellipse', { cx: 131.5, cy: 85, rx: 3.6, ry: 9, fill: color, opacity: 0.6 }),
    ],
  }
}

function blowout(look, P) {
  const { color, highlight, accent } = look.hair
  const back = [path(smooth([[58, 78], [52, 106], [51, 136], [56, 160], [70, 170], [100, 174], [130, 170], [144, 160], [149, 136], [148, 106], [142, 78]], true), { fill: color })]
  // side part just left of centre; volume at the crown; ends turn gently inward
  const bigOuter = [[86, 38], [106, 35.5], [126, 41], [138.5, 54], [144.5, 76], [146.5, 104], [146.5, 132], [145, 152], [138.5, 164]]
  const bigInner = [[130.5, 160], [130, 144], [131, 126], [133, 106], [133.5, 90], [129, 77], [121, 66], [109, 58.5], [96, 55], [87, 49]]
  const smallOuter = [[85, 38.5], [70, 46], [61, 62], [57, 86], [54.5, 112], [54.5, 136], [57, 154], [63, 164]]
  const smallInner = [[69.5, 160], [70, 144], [69.5, 126], [68, 106], [67.5, 90], [71.5, 77], [78, 66], [85, 57], [86, 49]]
  const front = [
    path(smooth([...bigOuter, ...bigInner], true, 0.9), { fill: `url(#${P}hair)` }),
    path(smooth([...smallOuter, ...smallInner], true, 0.9), { fill: `url(#${P}hair)` }),
    strand('M100,40 C120,42 136,56 141,84', highlight, 3, 0.4),
    strand('M141,100 C144,122 143,142 139,158', highlight, 2, 0.34),
    strand('M60,98 C57,118 58,138 62,156', highlight, 2, 0.34),
    strand('M126,150 C128,126 131,104 130,86', accent, 1.5, 0.55), // grey blending in near the face
    strand('M74,150 C72,126 70,104 71,86', accent, 1.5, 0.55),
    strand('M96,50 C110,52 122,60 128,72', accent, 1.2, 0.5),
    strand('M134,118 C136,134 135,148 132,158', accent, 1.2, 0.45),
  ]
  return { back, front }
}

const STYLES = { curls, 'short-part': shortPart, 'long-straight': longStraight, receding, 'long-wavy': longWavy, fade, hijab, textured, blowout }

/** @returns {{ back: object[], front: object[] }} */
export function buildHair(look, P) {
  const fn = STYLES[look.hair?.style]
  return fn ? fn(look, P) : { back: [], front: [] }
}

/** Trimmed beard and moustache; `clipId` clips it to the face so the edge stays clean. */
export function buildBeard(look, clipId) {
  const b = look.beard
  if (!b) return []
  const { chinY } = look.face
  // right half from the nose base out to the sideburn (the cheek line), then down the jaw to the chin
  const cheek = [[100, 113], [108, 113.3], [116, 112.2], [122.5, 108.8], [128, 104], [132.8, 99]]
  const jaw = [[134.8, 99], [133, 110], [128.5, 122.5], [120.5, 133], [110, chinY + 2.5], [100, chinY + 4.5]]
  const R = [...cheek, ...jaw]
  const L = R.slice(1, -1).reverse().map(mirrorPt)
  const shape = smooth([...R, ...L], true, 0.85)
  return [
    h('g', { 'clip-path': `url(#${clipId})` },
      path(shape, { fill: b.color, opacity: 0.9 }),
      h('ellipse', { cx: 100, cy: 121, rx: 14.5, ry: 7.6, fill: look.skin.base, opacity: 0.1 }), // the clean-trimmed area around the lips
      path('M126,106 C128,116 124,126 116,132 M74,106 C72,116 76,126 84,132', { fill: 'none', stroke: '#4a3d34', 'stroke-width': 1.2, opacity: 0.4, 'stroke-linecap': 'round' }),
      path('M80,126 C88,134 94,136 100,136 C106,136 112,134 120,126', { fill: 'none', stroke: b.grey, 'stroke-width': 3, opacity: 0.22, 'stroke-linecap': 'round' }),
      h('ellipse', { cx: 100, cy: chinY, rx: 8, ry: 3.6, fill: b.grey, opacity: 0.22 })),
  ]
}
