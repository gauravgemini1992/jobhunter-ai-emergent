// In-house interviewer avatar (zero cost, no vendor) -- THE NINE LOOKS.
//
// A "look" is the complete set of drawing parameters for one interviewer: skin, eyes, hair,
// facial hair, glasses, clothes, jewellery and face proportions. rig.js turns a look into an
// animated SVG portrait. Every look follows the written brief for that character in
// services/interview/interviewer-persona.js (age, hair, accessories, attire) -- the test
// tests/interview/internal-avatar-looks.mjs reads those briefs and fails if a look drifts
// away from them.
//
// These are original illustrations. They do not depict real people, and the roster's descent
// notes only inform realistic skin tones and features; nothing about a character's voice,
// manner or questions depends on them.
//
// Data only. No imports, no DOM -- shared verbatim by the app, the tests and the gallery.

// Face proportions: w = half width at the cheekbones, jawW = half width at the jaw angle,
// chinW = half width of the chin, top / cheekY / chinY = key heights in the 200x200 portrait.
const FACE = (o = {}) => ({ w: 35, top: 44, cheekY: 87, jawW: 27, chinW: 11, chinY: 137, ...o })

export const INTERNAL_LOOKS = Object.freeze({
  // 1 -- Amara O.: Black woman, 30-35, short natural curls, gold stud earrings, charcoal blazer over cream blouse.
  1: {
    id: 1, age: 33,
    backdrop: { from: '#7fb8b4', to: '#3f7f86', glow: '#e6fffb' },
    skin: { base: '#8b5b3d', light: '#a46f4c', shade: '#6a4330', blush: '#c1654f', lipUpper: '#6b382e', lipLower: '#7d4538' },
    face: FACE({ w: 34, jawW: 26, chinW: 11.5 }),
    eyes: { iris: '#5a3825', irisDark: '#2c1a11', size: 1.06, open: 1, tilt: 0, lash: '#1e1411', liner: 0.9 },
    brows: { color: '#241712', thick: 2.9, arch: 1, lift: 0 },
    nose: { w: 1.12, len: 1 },
    mouth: { w: 11, lipU: 3.0, lipL: 3.9, openMax: 13 },
    hair: { style: 'curls', color: '#251713', highlight: '#463028', accent: null },
    beard: null, glasses: null,
    outfit: { style: 'blazer-blouse', jacket: '#3a3e46', jacketShade: '#2a2d34', inner: '#f2e7d3', innerShade: '#d8caae' },
    jewelry: { earrings: 'gold-stud', necklace: null },
  },
  // 2 -- Rajiv M.: South Asian man, 43-48, short black hair grey at the temples, trimmed beard, wire-frame glasses, navy suit.
  2: {
    id: 2, age: 46,
    backdrop: { from: '#9a5565', to: '#552636', glow: '#ffe3ea' },
    skin: { base: '#b87d55', light: '#cd9268', shade: '#936043', blush: '#c0705a', lipUpper: '#8a4e42', lipLower: '#9a5a4b' },
    face: FACE({ w: 36, jawW: 30, chinW: 15, cheekY: 88 }),
    eyes: { iris: '#3f2b1d', irisDark: '#1d120b', size: 1, open: 0.96, tilt: 0, lash: '#1a1310', liner: 0.5 },
    brows: { color: '#1c1511', thick: 3.4, arch: 0.8, lift: 0 },
    nose: { w: 1.12, len: 1.06 },
    mouth: { w: 11.5, lipU: 2.4, lipL: 3.3, openMax: 12.5 },
    hair: { style: 'short-part', color: '#17120f', highlight: '#2d2622', accent: '#bdbcb8' },
    beard: { style: 'trim', color: '#1d1713', grey: '#6a655f' },
    glasses: { style: 'rect-wire', color: '#6f747b', lens: '#e6f1fa' },
    outfit: { style: 'suit-open-collar', jacket: '#223256', jacketShade: '#17223c', inner: '#f5f5f2', innerShade: '#d6d6d0' },
    jewelry: { earrings: null, necklace: null },
  },
  // 3 -- Yuki T.: East Asian woman, 27-31, shoulder-length straight black hair, centre part, minimal jewellery, slate-grey blazer.
  3: {
    id: 3, age: 29,
    backdrop: { from: '#bccaf0', to: '#7a8ccb', glow: '#f4f7ff' },
    skin: { base: '#f2d3b6', light: '#fae2ca', shade: '#d6ae8c', blush: '#ea9a90', lipUpper: '#c27a80', lipLower: '#cc858a' },
    face: FACE({ w: 34, jawW: 25, chinW: 9.5, cheekY: 86 }),
    eyes: { iris: '#3a2820', irisDark: '#1b110d', size: 1, open: 0.8, tilt: 3.5, lash: '#17110f', liner: 1 },
    brows: { color: '#1a1412', thick: 2.6, arch: 0.55, lift: 0.5 },
    nose: { w: 0.82, len: 0.92 },
    mouth: { w: 9.6, lipU: 2.6, lipL: 3.3, openMax: 12 },
    hair: { style: 'long-straight', color: '#15110f', highlight: '#36312f', accent: null },
    beard: null, glasses: null,
    outfit: { style: 'blazer-blouse', jacket: '#5b636e', jacketShade: '#454c56', inner: '#eeeae3', innerShade: '#d3cec4' },
    jewelry: { earrings: null, necklace: null },
  },
  // 4 -- Peter H.: White man, 50-55, short greying hair receding at the temples, clean-shaven, smile lines, charcoal suit, no tie.
  4: {
    id: 4, age: 53,
    backdrop: { from: '#7fa884', to: '#3a5f40', glow: '#eaffe8' },
    skin: { base: '#efc4a3', light: '#f8d6b9', shade: '#cf9c7b', blush: '#e29b89', lipUpper: '#c4806f', lipLower: '#cd8b7a' },
    face: FACE({ w: 37, jawW: 31, chinW: 15.5, cheekY: 88, chinY: 138 }),
    eyes: { iris: '#5c7f99', irisDark: '#2b4256', size: 0.98, open: 0.92, tilt: -1, lash: '#3b332e', liner: 0.2 },
    brows: { color: '#756d66', thick: 3.3, arch: 0.7, lift: 0 },
    nose: { w: 1.14, len: 1.12 },
    mouth: { w: 11, lipU: 2.2, lipL: 3, openMax: 12.5 },
    hair: { style: 'receding', color: '#8d8985', highlight: '#c6c4c1', accent: '#5f5853' },
    beard: null, glasses: null,
    outfit: { style: 'suit-open-collar', jacket: '#3c4048', jacketShade: '#2a2d33', inner: '#d3deee', innerShade: '#b5c3d8' },
    jewelry: { earrings: null, necklace: null },
  },
  // 5 -- Camila R.: Latina woman, 33-37, long dark wavy hair with a side part, thin gold necklace, blazer over a plain blouse.
  5: {
    id: 5, age: 35,
    backdrop: { from: '#7a828f', to: '#363c47', glow: '#eef2f8' },
    skin: { base: '#d09b73', light: '#e3b088', shade: '#aa7853', blush: '#d47c68', lipUpper: '#a5524e', lipLower: '#b65f5a' },
    face: FACE({ w: 34, jawW: 26, chinW: 10.5, cheekY: 87 }),
    eyes: { iris: '#6b4a2f', irisDark: '#33210f', size: 1.08, open: 1, tilt: 0.5, lash: '#1d1310', liner: 1 },
    brows: { color: '#2b1a12', thick: 3.1, arch: 1.1, lift: 0 },
    nose: { w: 1, len: 1 },
    mouth: { w: 11, lipU: 3.0, lipL: 3.8, openMax: 13 },
    hair: { style: 'long-wavy', color: '#2b1a13', highlight: '#4d3125', accent: null },
    beard: null, glasses: null,
    outfit: { style: 'blazer-blouse', jacket: '#8c4d3e', jacketShade: '#693629', inner: '#f5f1ea', innerShade: '#d9d2c5' },
    jewelry: { earrings: null, necklace: 'thin-gold' },
  },
  // 6 -- Jamal B.: Black man, 27-30, short fade, clean-shaven, no accessories, unstructured blazer over a crew-neck top.
  6: {
    id: 6, age: 28,
    backdrop: { from: '#e8d68a', to: '#b49a3d', glow: '#fffbe0' },
    skin: { base: '#6c4529', light: '#87593a', shade: '#512f1d', blush: '#9d5844', lipUpper: '#4e2b21', lipLower: '#5e372b' },
    face: FACE({ w: 36, jawW: 30, chinW: 14, cheekY: 88 }),
    eyes: { iris: '#32231a', irisDark: '#140c08', size: 1.04, open: 1, tilt: 0, lash: '#100b09', liner: 0.4 },
    brows: { color: '#130e0b', thick: 3.3, arch: 0.7, lift: 0 },
    nose: { w: 1.24, len: 1 },
    mouth: { w: 12, lipU: 3.0, lipL: 4, openMax: 13.5 },
    hair: { style: 'fade', color: '#100c0a', highlight: '#2c2420', accent: null },
    beard: null, glasses: null,
    outfit: { style: 'blazer-crew', jacket: '#7b5d3f', jacketShade: '#5f4730', inner: '#ece7dc', innerShade: '#cfc8b8' },
    jewelry: { earrings: null, necklace: null },
  },
  // 7 -- Leila H.: Middle Eastern / South Asian woman, 40-45, dark grey hijab, minimal make-up, no glasses, tailored blazer.
  7: {
    id: 7, age: 42,
    backdrop: { from: '#cfe5d6', to: '#8fb9a0', glow: '#f2fff7' },
    skin: { base: '#d6a47f', light: '#e6b992', shade: '#b4845f', blush: '#cf806f', lipUpper: '#ae6860', lipLower: '#ba746b' },
    face: FACE({ w: 34, jawW: 26, chinW: 10.5, cheekY: 88 }),
    eyes: { iris: '#6f5333', irisDark: '#33240f', size: 1.04, open: 0.98, tilt: 0.5, lash: '#1f1612', liner: 0.5 },
    brows: { color: '#2a1d16', thick: 3, arch: 0.9, lift: 0 },
    nose: { w: 1, len: 1.02 },
    mouth: { w: 10.5, lipU: 2.7, lipL: 3.5, openMax: 12.5 },
    hair: { style: 'hijab', color: '#40444b', highlight: '#5c616a', accent: '#2f3238' },
    beard: null, glasses: null,
    outfit: { style: 'blazer-blouse', jacket: '#2f4b54', jacketShade: '#213840', inner: '#eee9e0', innerShade: '#d3ccc0' },
    jewelry: { earrings: null, necklace: null },
  },
  // 8 -- Daniel K.: East Asian man, 33-37, short modern textured cut, thin black-frame glasses, quarter-zip over a collared shirt.
  8: {
    id: 8, age: 35,
    backdrop: { from: '#cf7d54', to: '#8e4020', glow: '#ffe9dc' },
    skin: { base: '#e2b98a', light: '#efcba0', shade: '#bf9468', blush: '#dc8f7a', lipUpper: '#b86f63', lipLower: '#c37a6e' },
    face: FACE({ w: 35, jawW: 28, chinW: 12.5, cheekY: 87 }),
    eyes: { iris: '#3b2a22', irisDark: '#1b110d', size: 1, open: 0.84, tilt: 3, lash: '#15100e', liner: 0.4 },
    brows: { color: '#17110f', thick: 3, arch: 0.6, lift: 0.3 },
    nose: { w: 0.9, len: 0.95 },
    mouth: { w: 10.5, lipU: 2.5, lipL: 3.3, openMax: 12.5 },
    hair: { style: 'textured', color: '#15100e', highlight: '#342d2a', accent: null },
    beard: null, glasses: { style: 'thin-black', color: '#1a1a1c', lens: '#e5eef5' },
    outfit: { style: 'quarter-zip', jacket: '#4f5d4a', jacketShade: '#3b4738', inner: '#e8edf3', innerShade: '#c6cfda' },
    jewelry: { earrings: null, necklace: null },
  },
  // 9 -- Susan W.: White woman, 48-53, shoulder-length blonde blending to grey blown out straight, pearl studs, structured blazer, statement necklace.
  9: {
    id: 9, age: 51,
    backdrop: { from: '#a9c1d6', to: '#6a89a8', glow: '#f3f9ff' },
    skin: { base: '#f7d9cb', light: '#fde8dd', shade: '#dcb3a0', blush: '#ec9f9a', lipUpper: '#c67876', lipLower: '#d08583' },
    face: FACE({ w: 35, jawW: 26, chinW: 10.5, cheekY: 87 }),
    eyes: { iris: '#5c8aa6', irisDark: '#2b4a60', size: 1, open: 0.94, tilt: -0.5, lash: '#4a3b2f', liner: 0.5 },
    brows: { color: '#a38a64', thick: 2.6, arch: 1, lift: 0 },
    nose: { w: 0.94, len: 1 },
    mouth: { w: 10.5, lipU: 2.4, lipL: 3.1, openMax: 12 },
    hair: { style: 'blowout', color: '#d8b977', highlight: '#efdcab', accent: '#cdc9c1' },
    beard: null, glasses: null,
    outfit: { style: 'blazer-blouse', jacket: '#5c4170', jacketShade: '#44304f', inner: '#f3ece2', innerShade: '#d8cdbd' },
    jewelry: { earrings: 'pearl', necklace: 'statement' },
  },
})

export const INTERNAL_LOOK_IDS = Object.freeze(Object.keys(INTERNAL_LOOKS).map(Number))

/** The look for interviewer 1-9, or null (only the exact integer ids of the roster). */
export function getInternalLook(id) {
  return Number.isInteger(id) && INTERNAL_LOOKS[id] ? INTERNAL_LOOKS[id] : null
}
