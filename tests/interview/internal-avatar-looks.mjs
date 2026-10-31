// Internal interviewer avatar -- THE NINE LOOKS must match the written brief of each
// interviewer in services/interview/interviewer-persona.js (age, hair, accessories, attire)
// and must be a believable, varied set of people. This test reads the briefs and checks the
// drawing parameters against them, so a look can never silently drift from its character.
//
//   node tests/interview/internal-avatar-looks.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { INTERNAL_LOOKS, INTERNAL_LOOK_IDS, getInternalLook } from '../../services/interview/avatar/internal/looks.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'

const t = createSuite('internal-avatar-looks')

const HEX = /^#[0-9a-f]{6}$/i
function rgb(hex) { return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) }
function hsl(hex) {
  const [r, g, b] = rgb(hex).map(v => v / 255)
  const max = Math.max(r, g, b); const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let hue
  if (max === r) hue = ((g - b) / d) % 6
  else if (max === g) hue = (b - r) / d + 2
  else hue = (r - g) / d + 4
  return { h: ((hue * 60) + 360) % 360, s, l }
}
const dist = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]))
const mid = (a, b) => '#' + rgb(a).map((v, i) => Math.round((v + rgb(b)[i]) / 2).toString(16).padStart(2, '0')).join('')
const colorsOf = o => Object.values(o || {}).filter(v => typeof v === 'string' && v.startsWith('#'))

t.section('1. every interviewer has a look')
t.eq(INTERNAL_LOOK_IDS.join(','), '1,2,3,4,5,6,7,8,9', 'looks exist for interviewers 1-9')
t.eq(INTERNAL_LOOK_IDS.length, INTERVIEWER_CHARACTERS.length, 'as many looks as there are interviewers in the roster')
for (const c of INTERVIEWER_CHARACTERS) t.ok(getInternalLook(c.id) === INTERNAL_LOOKS[c.id] && getInternalLook(c.id).id === c.id, `${c.displayName}: look ${c.id} is found and carries its own id`)
// the face animates each interviewer with their own warmth (personality.baseWarmth, 1-5); if that field were
// renamed the animation would silently fall back to a default, so pin it
for (const c of INTERVIEWER_CHARACTERS) t.ok(Number.isInteger(c.personality?.baseWarmth) && c.personality.baseWarmth >= 1 && c.personality.baseWarmth <= 5, `${c.displayName}: has a baseWarmth of 1-5 for the face to use`)
t.ok(new Set(INTERVIEWER_CHARACTERS.map(c => c.personality.baseWarmth)).size >= 3, 'and the nine are not all equally warm')
t.eq(getInternalLook(0), null, 'id 0 -> null')
t.eq(getInternalLook(10), null, 'id 10 -> null')
t.eq(getInternalLook('3'), null, 'a string id -> null')
t.eq(getInternalLook(null), null, 'null -> null')
t.eq(getInternalLook(2.5), null, 'a fractional id -> null')
t.ok(Object.isFrozen(INTERNAL_LOOKS), 'the table of looks is frozen')

t.section('2. valid drawing parameters')
for (const c of INTERVIEWER_CHARACTERS) {
  const l = getInternalLook(c.id)
  const name = c.displayName
  const all = [
    ...colorsOf(l.backdrop), ...colorsOf(l.skin), ...colorsOf(l.eyes), ...colorsOf(l.brows), ...colorsOf(l.hair),
    ...colorsOf(l.beard), ...colorsOf(l.glasses), ...colorsOf(l.outfit),
  ]
  t.ok(all.length >= 18 && all.every(x => HEX.test(x)), `${name}: all ${all.length} colours are 6-digit hex`)
  const f = l.face
  t.ok(f.w >= 30 && f.w <= 40 && f.jawW >= 20 && f.jawW <= f.w + 0.001 && f.chinW >= 7 && f.chinW <= 18 && f.top < f.cheekY && f.cheekY < f.chinY, `${name}: face proportions are plausible`)
  t.ok(l.eyes.size >= 0.9 && l.eyes.size <= 1.15 && l.eyes.open >= 0.7 && l.eyes.open <= 1.05, `${name}: eye size and opening are natural`)
  t.ok(l.mouth.w >= 9 && l.mouth.w <= 13 && l.mouth.lipU > 1.8 && l.mouth.lipL > l.mouth.lipU && l.mouth.openMax >= 11 && l.mouth.openMax <= 15, `${name}: mouth proportions are natural (lower lip fuller than the upper)`)
  t.ok(l.nose.w >= 0.75 && l.nose.w <= 1.3 && l.nose.len >= 0.9 && l.nose.len <= 1.2, `${name}: nose is in range`)
  t.ok(Number.isInteger(l.age) && l.age >= 20 && l.age <= 70, `${name}: age is a sensible integer`)
}

t.section('3. each look follows the character brief')
const HAIR_STYLE = [
  [/hijab/i, 'hijab'], [/natural curls/i, 'curls'], [/receding/i, 'receding'], [/fade/i, 'fade'], [/textured/i, 'textured'],
  [/blown out straight/i, 'blowout'], [/wavy/i, 'long-wavy'], [/straight.*center part|center part/i, 'long-straight'], [/short black hair/i, 'short-part'],
]
const OUTFIT = [[/quarter-zip/i, 'quarter-zip'], [/crew-neck/i, 'blazer-crew'], [/open-collar|no tie/i, 'suit-open-collar'], [/blazer/i, 'blazer-blouse']]
for (const c of INTERVIEWER_CHARACTERS) {
  const v = c.visual; const l = getInternalLook(c.id); const n = c.displayName
  const text = `${v.hair}; ${v.distinguishing}; ${v.attire}`
  const hairStyle = HAIR_STYLE.find(([re]) => re.test(text))?.[1]
  t.eq(l.hair.style, hairStyle, `${n}: hair style "${l.hair.style}" matches "${v.hair}"`)
  t.eq(l.outfit.style, OUTFIT.find(([re]) => re.test(text))?.[1], `${n}: outfit "${l.outfit.style}" matches "${v.attire}"`)
  const wantsGlasses = /glasses/i.test(v.distinguishing) && !/no glasses/i.test(v.distinguishing)
  t.eq(!!l.glasses, wantsGlasses, `${n}: glasses ${wantsGlasses ? 'present' : 'absent'}`)
  if (/wire-frame/i.test(v.distinguishing)) t.eq(l.glasses?.style, 'rect-wire', `${n}: rectangular wire-frame glasses`)
  if (/black-frame/i.test(v.distinguishing)) t.eq(l.glasses?.style, 'thin-black', `${n}: thin black-frame glasses`)
  t.eq(!!l.beard, /beard/i.test(v.hair) && !/clean-shaven/i.test(v.hair), `${n}: beard ${l.beard ? 'present' : 'absent'} as briefed`)
  t.eq(l.jewelry.earrings, /gold stud/i.test(v.distinguishing) ? 'gold-stud' : /pearl stud/i.test(v.distinguishing) ? 'pearl' : null, `${n}: earrings as briefed`)
  t.eq(l.jewelry.necklace, /thin gold necklace/i.test(v.distinguishing) ? 'thin-gold' : /statement necklace/i.test(`${v.attire}`) ? 'statement' : null, `${n}: necklace as briefed`)
  const [lo, hi] = v.ageRange.split('-').map(Number)
  t.ok(l.age >= lo && l.age <= hi, `${n}: age ${l.age} is inside the briefed ${v.ageRange}`)
  if (/grey at the temples/i.test(v.hair)) t.ok(!!l.hair.accent && hsl(l.hair.color).l < 0.15, `${n}: black hair with a grey accent`)
  if (/greying/i.test(v.hair)) t.ok(hsl(l.hair.color).s < 0.1 && hsl(l.hair.color).l > 0.4, `${n}: the hair colour itself is grey`)
}

t.section('4. colours named in the briefs')
const J = id => getInternalLook(id).outfit
{
  const charcoal = hex => hsl(hex).l < 0.3 && hsl(hex).s < 0.2
  t.ok(charcoal(J(1).jacket), 'Amara: a charcoal blazer')
  t.ok(hsl(J(1).inner).l > 0.85, 'Amara: a cream blouse (light)')
  t.ok(hsl(J(1).inner).h >= 30 && hsl(J(1).inner).h <= 60, 'Amara: ...and warm, not white')
  t.ok(hsl(J(2).jacket).h >= 205 && hsl(J(2).jacket).h <= 245 && hsl(J(2).jacket).l < 0.3, 'Rajiv: a navy suit')
  t.ok(hsl(J(2).inner).l > 0.9, 'Rajiv: a white shirt')
  t.ok(hsl(J(3).jacket).s < 0.2 && hsl(J(3).jacket).l > 0.3 && hsl(J(3).jacket).l < 0.55, 'Yuki: a slate-grey blazer')
  t.ok(charcoal(J(4).jacket), 'Peter: a charcoal suit')
  const hairL = id => hsl(getInternalLook(id).hair.color).l
  t.ok(hairL(1) < 0.2 && hsl(getInternalLook(1).hair.color).h >= 5 && hsl(getInternalLook(1).hair.color).h <= 40, 'Amara: dark brown hair')
  for (const id of [2, 3, 6, 8]) t.ok(hairL(id) < 0.12, `${getInternalLook(id).id}: black hair`)
  t.ok(hairL(5) < 0.2, 'Camila: dark hair')
  t.ok(hsl(getInternalLook(9).hair.color).h >= 35 && hsl(getInternalLook(9).hair.color).h <= 55 && hairL(9) > 0.5, 'Susan: blonde hair')
  t.ok(!!getInternalLook(9).hair.accent && hsl(getInternalLook(9).hair.accent).s < 0.12, 'Susan: ...blending to grey')
  const hj = getInternalLook(7).hair.color
  t.ok(hsl(hj).l < 0.35 && hsl(hj).s < 0.15, 'Leila: a dark grey hijab')
  const iris = id => hsl(getInternalLook(id).eyes.iris)
  t.ok(iris(1).h >= 10 && iris(1).h <= 40 && iris(1).l < 0.35, 'Amara: warm brown eyes')
  t.ok(hsl(J(6).jacket).l > 0.2 && hsl(J(6).inner).l > 0.85, 'Jamal: a lighter unstructured blazer over a light crew-neck top')
}

t.section('5. a varied, believable set of people')
{
  const lights = INTERVIEWER_CHARACTERS.map(c => hsl(getInternalLook(c.id).skin.base).l)
  t.ok(Math.max(...lights) - Math.min(...lights) > 0.4, `skin tones span a real range (lightness ${Math.min(...lights).toFixed(2)} to ${Math.max(...lights).toFixed(2)})`)
  const skins = INTERVIEWER_CHARACTERS.map(c => getInternalLook(c.id).skin.base)
  let minGap = Infinity
  for (let i = 0; i < skins.length; i++) for (let j = i + 1; j < skins.length; j++) minGap = Math.min(minGap, dist(skins[i], skins[j]))
  t.ok(minGap >= 14, `no two skin tones are identical (closest pair differs by ${minGap.toFixed(0)})`)
  for (const key of ['jacket']) t.eq(new Set(INTERVIEWER_CHARACTERS.map(c => getInternalLook(c.id).outfit[key])).size, 9, `every interviewer wears a different ${key} colour`)
  t.eq(new Set(INTERVIEWER_CHARACTERS.map(c => getInternalLook(c.id).backdrop.from)).size, 9, 'every interviewer has their own background')
  t.ok(new Set(INTERVIEWER_CHARACTERS.map(c => getInternalLook(c.id).hair.style)).size === 9, 'nine different hairstyles')
  const women = INTERVIEWER_CHARACTERS.filter(c => c.visual.genderPresentation === 'woman'); const men = INTERVIEWER_CHARACTERS.filter(c => c.visual.genderPresentation === 'man')
  t.ok(women.length === 5 && men.length === 4, 'five women and four men, as in the roster')
  const ages = INTERVIEWER_CHARACTERS.map(c => getInternalLook(c.id).age)
  t.ok(Math.max(...ages) - Math.min(...ages) >= 20, `a spread of ages (${Math.min(...ages)}-${Math.max(...ages)})`)
  // the person must stand out from the wall behind them
  for (const c of INTERVIEWER_CHARACTERS) {
    const l = getInternalLook(c.id)
    const wall = mid(l.backdrop.from, l.backdrop.to)
    t.ok(dist(wall, l.skin.base) > 45, `${c.displayName}: the face stands out from the background`)
    t.ok(dist(wall, l.hair.color) > 45, `${c.displayName}: the hair stands out from the background`)
  }
}

t.section('6. nothing in a look depends on identity')
for (const c of INTERVIEWER_CHARACTERS) {
  const json = JSON.stringify(getInternalLook(c.id))
  t.ok(!/descent|ethnic|race|religio/i.test(json), `${c.displayName}: the look carries no ethnicity/religion labels (only drawing parameters)`)
}

t.finish()
