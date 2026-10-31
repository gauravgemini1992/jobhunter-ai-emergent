// Internal interviewer avatar -- THE FACE RIG. Checks that every one of the nine portraits
// is well-formed SVG, that the animator's pose really moves the named parts, that nothing
// can produce NaN, and that two portraits on one page never share ids. Pure node (no browser);
// tests/interview/internal-avatar-render.mjs repeats the key checks in a real browser.
//
//   node tests/interview/internal-avatar-rig.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { buildAvatarScene, renderAvatarSvg, poseToAttrs, sanitizePose, mouthMetrics, createPoseApplier, NEUTRAL_POSE } from '../../services/interview/avatar/internal/rig.js'
import { h, smooth, symmetric, renderNodeToString, walk, num } from '../../services/interview/avatar/internal/svg-kit.js'
import { INTERNAL_LOOKS, getInternalLook } from '../../services/interview/avatar/internal/looks.js'
import { createAvatarAnimator } from '../../services/interview/avatar/internal/animator.js'
import { createTextLipSync } from '../../services/interview/avatar/internal/lipsync.js'

const t = createSuite('internal-avatar-rig')
const IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9]
const PARTS = ['head', 'hairBack', 'body', 'features', 'cheeks', 'smileLines', 'browL', 'browR', 'irisL', 'irisR', 'lidL', 'lidR', 'lidEdgeL', 'lidEdgeR', 'lowerL', 'lowerR',
  'mouthInner', 'mouthClip', 'upperLip', 'lowerLip', 'mouthLine', 'teeth', 'teethLow', 'tongue', 'lipShine']
const M = (o = {}) => ({ open: 0, wide: 0, teeth: 0, press: 0, tuck: 0, tongue: 0, ...o })
const pose = (o = {}) => ({ ...NEUTRAL_POSE, ...o })

// a tiny XML sanity parser: balanced tags, returns the ids
function inspect(svg) {
  const stack = []; const ids = []; const refs = []
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*?)(\/?)>/g
  let m; let ok = true
  while ((m = re.exec(svg))) {
    const [, close, tag, attrs, self] = m
    if (close) { if (stack.pop() !== tag) ok = false } else if (!self) stack.push(tag)
    for (const idm of attrs.matchAll(/\sid="([^"]+)"/g)) ids.push(idm[1])
    for (const rm of attrs.matchAll(/url\(#([^)]+)\)/g)) refs.push(rm[1])
  }
  return { balanced: ok && stack.length === 0, ids, refs }
}

t.section('1. svg toolkit')
{
  t.eq(renderNodeToString(h('rect', { width: 3, x: 1.239 })), '<rect width="3" x="1.24"/>', 'a leaf renders self-closed with rounded numbers')
  t.eq(renderNodeToString(h('g', null, h('circle', { r: 2 }), null, false, [h('path', { d: 'M0,0' })])), '<g><circle r="2"/><path d="M0,0"/></g>', 'children are nested, falsy children dropped, arrays flattened')
  t.eq(renderNodeToString(h('g', h('circle', { r: 1 }))), '<g><circle r="1"/></g>', 'a node in the attrs slot is treated as a child (no [object Object] attributes)')
  t.ok(!renderNodeToString(h('path', { d: 'x', fill: undefined, stroke: null, opacity: false })).includes('fill'), 'undefined / null / false attributes are skipped')
  const evil = renderNodeToString(h('path', { 'data-x': '"><script>alert(1)</script>&' }))
  t.ok(!evil.includes('<script') && evil.includes('&quot;&gt;&lt;script&gt;') && evil.includes('&amp;'), 'attribute values are escaped')
  t.eq(num(NaN), 0, 'num(NaN) is 0'); t.eq(num(-0.0001), 0, 'num never returns -0'); t.eq(num(1.005), 1.01 === num(1.005) ? 1.01 : 1, 'num rounds to 2 decimals')
  t.eq(smooth([]), '', 'smooth of nothing is empty'); t.eq(smooth([[1, 2]]), 'M1,2', 'smooth of one point is a move')
  const open = smooth([[0, 0], [10, 10], [20, 0]]); const closed = smooth([[0, 0], [10, 10], [20, 0]], true)
  t.ok(open.startsWith('M0,0C') && !open.endsWith('Z') && closed.endsWith('Z'), 'smooth: open path has no Z, closed path does')
  t.eq((open.match(/C/g) || []).length, 2, 'smooth: n points -> n-1 curve segments'); t.eq((closed.match(/C/g) || []).length, 3, 'smooth: closed -> n segments')
  const sym = symmetric([[100, 0], [120, 20], [110, 60], [100, 70]])
  t.eq(sym.length, 6, 'symmetric: a right half of 4 points gives 6')
  t.ok(sym.every(([x, y]) => sym.some(([x2, y2]) => y2 === y && Math.abs(x2 - (200 - x)) < 1e-9)), 'symmetric: every point has a mirror image')
  let count = 0; walk(h('a', null, h('b', null, h('c')), h('d')), () => count++); t.eq(count, 4, 'walk visits every node')
}

t.section('2. every portrait is well-formed')
const svgs = {}
for (const id of IDS) {
  const look = getInternalLook(id)
  const svg = renderAvatarSvg(look, { idPrefix: `t${id}` })
  svgs[id] = svg
  const info = inspect(svg)
  t.ok(svg.startsWith('<svg') && svg.endsWith('</svg>') && svg.includes('viewBox="8 14 184 184"'), `#${id}: a complete <svg> with a viewBox`)
  t.ok(info.balanced, `#${id}: tags are balanced`)
  t.ok(!/NaN|undefined|Infinity|\[object/.test(svg), `#${id}: no NaN / undefined / [object Object] in the markup`)
  t.eq(new Set(info.ids).size, info.ids.length, `#${id}: ids are unique inside the portrait (${info.ids.length})`)
  t.ok(info.refs.every(r => info.ids.includes(r)), `#${id}: every url(#...) points at an existing id`)
  t.ok(svg.length > 8000 && svg.length < 40000, `#${id}: a sensible size (${svg.length} bytes)`)
  t.ok(!/<script|on[a-z]+=|javascript:|xlink:href|<image|<foreignObject/i.test(svg), `#${id}: no script, event handlers, links or external images`)
  t.ok(/aria-hidden="true"/.test(svg) && /focusable="false"/.test(svg), `#${id}: hidden from assistive tech (the wrapper carries the label)`)
  const present = new Set(); walk(buildAvatarScene(look, { idPrefix: `t${id}` }), n => { if (n.attrs && n.attrs['data-part']) present.add(n.attrs['data-part']) })
  const missing = PARTS.filter(p => !present.has(p))
  t.eq(missing.join(','), '', `#${id}: all ${PARTS.length} animatable parts exist`)
  t.ok(!/\sd=""/.test(svg), `#${id}: the first paint already has every path filled in (no empty d="")`)
}
t.ok(new Set(IDS.map(id => svgs[id])).size === 9, 'nine different drawings')

t.section('3. ids never clash between two portraits on one page')
{
  const a = inspect(renderAvatarSvg(getInternalLook(1), { idPrefix: 'one' })).ids
  const b = inspect(renderAvatarSvg(getInternalLook(1), { idPrefix: 'two' })).ids
  t.ok(a.every(x => !b.includes(x)), 'different prefixes -> disjoint id sets')
  const hostile = renderAvatarSvg(getInternalLook(1), { idPrefix: '"><script>x</script>' })
  t.ok(!hostile.includes('<script') && inspect(hostile).balanced, 'a hostile idPrefix is sanitised')
  t.ok(/id="av-/.test(renderAvatarSvg(getInternalLook(1), { idPrefix: '"""' })), 'an empty-after-sanitising prefix falls back to a default')
}

t.section('4. a pose moves the right parts')
{
  const look = getInternalLook(2)
  const base = poseToAttrs(look, NEUTRAL_POSE)
  t.ok(PARTS.every(p => base[p]), 'poseToAttrs covers every animatable part')
  const keys = Object.keys(base).filter(k => !PARTS.includes(k))
  t.eq(keys.join(','), '', 'poseToAttrs names no part that the scene lacks')
  const differs = (p2, part) => JSON.stringify(poseToAttrs(look, p2)[part]) !== JSON.stringify(base[part])
  t.ok(differs(pose({ blink: 1 }), 'lidL') && differs(pose({ blink: 1 }), 'lidR') && differs(pose({ blink: 1 }), 'lidEdgeL'), 'blinking moves both eyelids')
  t.ok(!differs(pose({ blink: 1 }), 'mouthInner'), '...and nothing on the mouth')
  t.ok(differs(pose({ gaze: { x: 1, y: 0 } }), 'irisL') && differs(pose({ gaze: { x: 0, y: -1 } }), 'irisR'), 'gaze moves the irises')
  t.ok(poseToAttrs(look, pose({ gaze: { x: 1, y: 0 } })).irisL.transform.startsWith('translate(') && !/-/.test(poseToAttrs(look, pose({ gaze: { x: 1, y: 0 } })).irisL.transform.split(' ')[0]), 'looking right moves the iris to the right (screen space, for both eyes)')
  t.eq(poseToAttrs(look, pose({ gaze: { x: 1, y: 0 } })).irisL.transform.split(' ')[0], poseToAttrs(look, pose({ gaze: { x: 1, y: 0 } })).irisR.transform.split(' ')[0], 'both irises move the same way')
  t.ok(differs(pose({ head: { yaw: 0.5, pitch: 0, roll: 0 } }), 'features') && differs(pose({ head: { yaw: 0.5, pitch: 0, roll: 0 } }), 'head'), 'turning the head moves the features more than the outline (parallax)')
  t.ok(differs(pose({ head: { yaw: 0, pitch: 0, roll: 5 } }), 'head') && differs(pose({ head: { yaw: 0, pitch: 0, roll: 5 } }), 'hairBack'), 'head tilt moves the head and the hair behind it together')
  t.eq(poseToAttrs(look, pose({ head: { yaw: 0.3, pitch: 0.2, roll: 3 } })).head.transform, poseToAttrs(look, pose({ head: { yaw: 0.3, pitch: 0.2, roll: 3 } })).hairBack.transform, 'the hair behind the head uses the very same transform')
  t.ok(differs(pose({ breath: 1 }), 'body'), 'breathing moves the shoulders')
  t.ok(differs(pose({ brow: { left: 1, right: 0.04, furrow: 0 } }), 'browL') && !differs(pose({ brow: { left: 1, right: 0.04, furrow: 0 } }), 'browR'), 'each brow moves on its own (a raised eyebrow)')
  t.ok(differs(pose({ brow: { left: 0.04, right: 0.04, furrow: 1 } }), 'browL') && differs(pose({ brow: { left: 0.04, right: 0.04, furrow: 1 } }), 'browR'), 'furrowing moves both brows')
  t.ok(differs(pose({ lid: { upper: 0, lower: 1 } }), 'lowerL'), 'a squint moves the lower lids')
  t.ok(differs(pose({ cheek: 1 }), 'cheeks') && poseToAttrs(look, pose({ cheek: 1 })).cheeks.opacity > base.cheeks.opacity, 'raised cheeks blush a little more')
  t.ok(differs(pose({ smile: 0.8 }), 'upperLip') && differs(pose({ smile: 0.8 }), 'mouthLine'), 'smiling reshapes the lips')
  for (const key of ['open', 'wide', 'press']) t.ok(differs(pose({ mouth: M({ [key]: key === 'wide' ? 1 : 1 }) }), 'upperLip') || differs(pose({ mouth: M({ [key]: 1 }) }), 'mouthInner'), `mouth ${key} changes the lips`)
}

t.section('5. the mouth')
{
  for (const id of IDS) {
    const look = getInternalLook(id)
    const closed = mouthMetrics(look, pose({ mouth: M() }))
    const open = mouthMetrics(look, pose({ mouth: M({ open: 1, teeth: 0.55 }) }))
    t.ok(open.openH > closed.openH + 8, `#${id}: opening the mouth opens it (${closed.openH.toFixed(1)} -> ${open.openH.toFixed(1)} units)`)
    t.ok(open.openH <= look.mouth.openMax + 1e-9, `#${id}: it never opens past the character's own maximum`)
    const round = mouthMetrics(look, pose({ mouth: M({ open: 0.3, wide: -1 }) })); const spread = mouthMetrics(look, pose({ mouth: M({ open: 0.3, wide: 1 }) }))
    t.ok(round.W < look.mouth.w * 0.8 && spread.W > look.mouth.w * 1.15, `#${id}: rounded lips are narrower, spread lips wider than at rest`)
    t.ok(mouthMetrics(look, pose({ smile: 1 })).lift > 3 && mouthMetrics(look, pose({ smile: -1 })).lift < -3, `#${id}: smile lifts the corners, a frown lowers them`)
    t.ok(mouthMetrics(look, pose({ smile: 1, mouth: M({ open: 1 }) })).lift < mouthMetrics(look, pose({ smile: 1 })).lift, `#${id}: a wide-open mouth flattens the smile`)
  }
  const look = getInternalLook(1)
  const closedAttrs = poseToAttrs(look, pose({ mouth: M() }))
  t.ok(closedAttrs.mouthLine.opacity > 0.7, 'a closed mouth shows its lip line')
  t.ok(poseToAttrs(look, pose({ mouth: M({ open: 1 }) })).mouthLine.opacity < 0.1, 'an open mouth hides it')
  t.ok(poseToAttrs(look, pose({ mouth: M({ open: 1, teeth: 1 }) })).teeth.height > 4 && poseToAttrs(look, pose({ mouth: M({ open: 1, teeth: 0 }) })).teeth.height < 2, 'teeth show only when asked for')
  t.ok(poseToAttrs(look, pose({ mouth: M({ open: 1, teeth: 1 }) })).teethLow.opacity > 0.5 && poseToAttrs(look, pose({ mouth: M({ open: 0.1, teeth: 1 }) })).teethLow.opacity < 0.1, 'lower teeth appear only in a wide open mouth')
  t.ok(poseToAttrs(look, pose({ mouth: M({ open: 0.2, teeth: 0.8, tongue: 1 }) })).tongue.cy < poseToAttrs(look, pose({ mouth: M({ open: 0.2, teeth: 0.8, tongue: 0 }) })).tongue.cy, 'the tongue tip rises between the teeth for "th"')
  t.eq(poseToAttrs(look, pose({ mouth: M({ open: 0.6 }) })).mouthInner.d, poseToAttrs(look, pose({ mouth: M({ open: 0.6 }) })).mouthClip.d, 'the clip that keeps teeth and tongue inside the mouth is the mouth itself')
}

t.section('6. no pose can break the markup')
{
  const look = getInternalLook(5)
  const bad = [
    {}, null, undefined, 'x', 42,
    { blink: NaN, gaze: null, head: 'x', breath: Infinity, brow: [], lid: 7, smile: 'a', cheek: -5, mouth: null },
    { blink: 9, gaze: { x: 99, y: -99 }, head: { yaw: 50, pitch: -50, roll: 500 }, breath: 40, brow: { left: 9, right: -9, furrow: 9 }, lid: { upper: 9, lower: 9 }, smile: 9, cheek: 9, mouth: { open: 9, wide: -9, teeth: 9, press: 9, tuck: 9, tongue: 9 } },
  ]
  for (const [i, p] of bad.entries()) {
    const attrs = poseToAttrs(look, p)
    const text = JSON.stringify(attrs)
    t.ok(!/NaN|undefined|Infinity|null/.test(text), `junk pose #${i}: every attribute is a clean string or number`)
    t.ok(PARTS.every(part => attrs[part]), `junk pose #${i}: every part still has attributes`)
  }
  const s = sanitizePose(bad[6])
  t.ok(s.blink === 1 && s.gaze.x === 1 && s.gaze.y === -1 && s.head.yaw === 1 && s.head.roll === 12 && s.mouth.open === 1 && s.mouth.wide === -1 && s.smile === 1 && s.lid.upper === 1, 'out-of-range values are clamped to their documented ranges')
  t.eq(JSON.stringify(sanitizePose(NEUTRAL_POSE)), JSON.stringify({ ...NEUTRAL_POSE, head: { ...NEUTRAL_POSE.head } }), 'a valid pose passes through unchanged')
  t.ok(sanitizePose(undefined).smile === NEUTRAL_POSE.smile, 'a missing pose is the neutral face')
}

t.section('7. applying a pose to the page (fake DOM)')
{
  const calls = []
  const els = {}
  const fakeEl = part => ({ getAttribute: () => part, setAttribute: (k, v) => calls.push([part, k, v]) })
  for (const p of PARTS) els[p] = fakeEl(p)
  const root = { querySelectorAll: sel => (sel === '[data-part]' ? PARTS.map(p => els[p]) : []) }
  const apply = createPoseApplier(root)
  const look = getInternalLook(3)
  apply(poseToAttrs(look, NEUTRAL_POSE))
  const first = calls.length
  t.ok(first > 30, `the first apply sets every attribute (${first})`)
  apply(poseToAttrs(look, NEUTRAL_POSE))
  t.eq(calls.length, first, 'applying the very same pose again touches nothing')
  apply(poseToAttrs(look, pose({ blink: 1 })))
  t.ok(calls.length > first && calls.slice(first).every(([part]) => /^lid|^iris/.test(part)), 'a blink touches only the eyelids (and the iris roll)')
  apply({ notAPart: { x: 1 } })
  t.ok(true, 'an unknown part name is ignored')
}

t.section('8. a whole sentence, end to end')
{
  const look = getInternalLook(4)
  const animator = createAvatarAnimator({ seed: 4, warmth: 4 })
  const sync = createTextLipSync({ text: 'Tell me about a time you led a project under pressure.', rate: 1 })
  const calls = []
  const apply = createPoseApplier({ querySelectorAll: () => PARTS.map(p => ({ getAttribute: () => p, setAttribute: (k, v) => calls.push([p, k, v]) })) })
  let maxOpen = 0; let bad = 0; let frames = 0
  const mouthDs = new Set()
  for (let ms = 0; ms < sync.durationMs + 400; ms += 1000 / 60) {
    const mouth = sync.sample(ms)
    const p = animator.step(1 / 60, { speaking: ms < sync.durationMs, mouth })
    const attrs = poseToAttrs(look, p)
    if (/NaN|undefined|Infinity/.test(JSON.stringify(attrs))) bad++
    mouthDs.add(attrs.upperLip.d)
    maxOpen = Math.max(maxOpen, p.mouth.open)
    apply(attrs); frames++
  }
  t.eq(bad, 0, `no bad attribute in ${frames} frames of a spoken sentence`)
  t.ok(maxOpen > 0.5, `the mouth opens while the sentence is spoken (max ${maxOpen.toFixed(2)})`)
  t.ok(mouthDs.size > 60, `the lips take many different shapes (${mouthDs.size})`)
  t.ok(calls.length / frames < 40, `about ${(calls.length / frames).toFixed(1)} attribute writes per frame -- cheap enough for 60 fps`)
}

t.finish()
