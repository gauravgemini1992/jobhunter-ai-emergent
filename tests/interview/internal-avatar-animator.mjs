// Internal interviewer avatar -- the face ANIMATOR. It turns "what is the interviewer doing
// right now" (speaking / listening / thinking, an expression, a mouth shape) into a smooth,
// lifelike pose on every animation frame: blinks, eye movement, head sway, breathing,
// brows, smile. Pure maths, no DOM, so it is tested here in plain node.
//
//   node tests/interview/internal-avatar-animator.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { createAvatarAnimator, createRng, EXPRESSION_TABLE, resolveExpression } from '../../services/interview/avatar/internal/animator.js'
import { INTERVIEWER_EXPRESSIONS } from '../../services/interview/interviewer-persona.js'

const t = createSuite('internal-avatar-animator')
const CLOSED = { open: 0, wide: 0, teeth: 0, press: 0, tuck: 0, tongue: 0, stress: 0 }
const idle = (extra = {}) => ({ speaking: false, listening: false, thinking: false, expression: undefined, mouth: CLOSED, ...extra })

function run(anim, seconds, fps, input, onFrame) {
  const dt = 1 / fps
  let last = null
  const n = Math.round(seconds * fps)
  for (let i = 1; i <= n; i++) {
    const inp = typeof input === 'function' ? input(i * dt) : input
    last = anim.step(dt, inp)
    if (onFrame) onFrame(last, i * dt)
  }
  return last
}
const flat = p => [p.blink, p.gaze.x, p.gaze.y, p.head.yaw, p.head.pitch, p.head.roll, p.breath, p.brow.left, p.brow.right, p.brow.furrow, p.lid.upper, p.lid.lower, p.smile, p.cheek, p.mouth.open, p.mouth.wide, p.mouth.teeth, p.mouth.press, p.mouth.tuck, p.mouth.tongue]

t.section('1. random numbers')
{
  const a = createRng(42); const b = createRng(42); const c = createRng(43)
  const sa = Array.from({ length: 8 }, () => a()); const sb = Array.from({ length: 8 }, () => b()); const sc = Array.from({ length: 8 }, () => c())
  t.eq(JSON.stringify(sa), JSON.stringify(sb), 'the same seed gives the same sequence')
  t.ok(JSON.stringify(sa) !== JSON.stringify(sc), 'a different seed gives a different sequence')
  t.ok(sa.every(x => x >= 0 && x < 1), 'values are in [0, 1)')
  t.ok(Number.isFinite(createRng(NaN)()) && Number.isFinite(createRng(undefined)()), 'a junk seed still works')
}

t.section('2. the expression table')
{
  t.eq(Object.keys(EXPRESSION_TABLE).sort().join(','), [...INTERVIEWER_EXPRESSIONS].sort().join(','), 'there is an entry for every one of the 12 interviewer expressions, and no others')
  for (const [name, e] of Object.entries(EXPRESSION_TABLE)) {
    t.ok(['browRaise', 'furrow', 'lidUpper', 'lidLower', 'smile', 'cheek', 'roll', 'pitch'].every(k => Number.isFinite(e[k])), `${name}: every channel is a number`)
    t.ok(Math.abs(e.browRaise) <= 1 && Math.abs(e.furrow) <= 1 && Math.abs(e.smile) <= 1 && e.lidUpper >= -0.3 && e.lidUpper <= 1 && e.lidLower >= 0 && e.lidLower <= 1 && e.cheek >= 0 && e.cheek <= 1, `${name}: channels are in range`)
  }
  t.eq(resolveExpression({ speaking: true }), 'SPEAKING', 'speaking with no expression -> SPEAKING')
  t.eq(resolveExpression({ thinking: true }), 'THINKING', 'thinking -> THINKING')
  t.eq(resolveExpression({ listening: true }), 'NEUTRAL_LISTENING', 'listening -> NEUTRAL_LISTENING')
  t.eq(resolveExpression({}), 'NEUTRAL_LISTENING', 'nothing -> NEUTRAL_LISTENING')
  t.eq(resolveExpression({ speaking: true, expression: 'SUPPORTIVE' }), 'SUPPORTIVE', 'an explicit expression shapes the upper face even while speaking')
  t.eq(resolveExpression({ expression: 'NOT_A_THING', listening: true }), 'NEUTRAL_LISTENING', 'an unknown expression is ignored')
  t.eq(resolveExpression(null), 'NEUTRAL_LISTENING', 'null input is safe')
}

t.section('3. determinism')
{
  const a = createAvatarAnimator({ seed: 7 }); const b = createAvatarAnimator({ seed: 7 }); const c = createAvatarAnimator({ seed: 8 })
  const pa = run(a, 20, 60, idle({ listening: true })); const pb = run(b, 20, 60, idle({ listening: true })); const pc = run(c, 20, 60, idle({ listening: true }))
  t.eq(JSON.stringify(flat(pa)), JSON.stringify(flat(pb)), 'same seed + same inputs -> identical pose')
  t.ok(JSON.stringify(flat(pa)) !== JSON.stringify(flat(pc)), 'a different seed behaves differently (two interviewers do not move in lockstep)')
  a.reset(); const r = run(a, 20, 60, idle({ listening: true }))
  t.eq(JSON.stringify(flat(r)), JSON.stringify(flat(pb)), 'reset() starts the same sequence again')
}

t.section('4. ranges stay sane under any input')
{
  const exprs = [undefined, ...INTERVIEWER_EXPRESSIONS]
  const a = createAvatarAnimator({ seed: 3 })
  let worst = { blink: 0, gx: 0, gy: 0, yaw: 0, pitch: 0, roll: 0, breath: 0, mouthOpen: 0, bad: 0 }
  let k = 0
  run(a, 90, 60, tt => {
    const e = exprs[Math.floor(tt / 2.5) % exprs.length]
    const speaking = Math.floor(tt / 7) % 2 === 0
    const open = speaking ? 0.5 + 0.5 * Math.sin(tt * 20) : 0
    return { speaking, listening: !speaking, thinking: Math.floor(tt / 11) % 3 === 0, expression: e, mouth: { open: Math.max(0, open), wide: Math.sin(tt * 7), teeth: 0.5, press: 0, tuck: 0, tongue: 0, stress: 1 } }
  }, p => {
    k++
    for (const x of flat(p)) if (!Number.isFinite(x)) worst.bad++
    worst.blink = Math.max(worst.blink, p.blink); worst.gx = Math.max(worst.gx, Math.abs(p.gaze.x)); worst.gy = Math.max(worst.gy, Math.abs(p.gaze.y))
    worst.yaw = Math.max(worst.yaw, Math.abs(p.head.yaw)); worst.pitch = Math.max(worst.pitch, Math.abs(p.head.pitch)); worst.roll = Math.max(worst.roll, Math.abs(p.head.roll))
    worst.breath = Math.max(worst.breath, Math.abs(p.breath)); worst.mouthOpen = Math.max(worst.mouthOpen, p.mouth.open)
  })
  t.eq(worst.bad, 0, `no NaN or Infinity in ${k} frames`)
  t.ok(worst.blink <= 1.0001, 'blink never exceeds 1')
  t.ok(worst.gx <= 1 && worst.gy <= 1, 'gaze stays inside [-1, 1]')
  t.ok(worst.yaw <= 0.6 && worst.pitch <= 0.6, `head yaw/pitch stay small (yaw ${worst.yaw.toFixed(2)}, pitch ${worst.pitch.toFixed(2)})`)
  t.ok(worst.roll <= 8, `head roll stays under 8 degrees (${worst.roll.toFixed(2)})`)
  t.ok(worst.breath <= 1.0001, 'breath stays in [-1, 1]')
  t.ok(worst.mouthOpen <= 1.0001, 'the mouth never opens past 1')
}

t.section('5. blinking')
{
  const a = createAvatarAnimator({ seed: 11 })
  let blinks = 0; let was = false; let max = 0; let aboveHalf = 0; let longest = 0; let run0 = 0
  run(a, 180, 120, idle({ listening: true }), p => {
    max = Math.max(max, p.blink)
    const closed = p.blink > 0.5
    if (closed) { run0++; aboveHalf++ } else { if (run0) longest = Math.max(longest, run0); run0 = 0 }
    if (closed && !was) blinks++
    was = closed
  })
  t.ok(blinks >= 35 && blinks <= 90, `a person blinks every ~2-5 s (${blinks} blinks in 180 s)`)
  t.ok(max >= 0.98, 'a blink fully closes the eyes')
  t.ok(longest / 120 >= 0.04 && longest / 120 <= 0.3, `a blink lasts a fraction of a second (${(longest / 120 * 1000).toFixed(0)} ms above half-closed)`)
  t.ok(aboveHalf / (180 * 120) < 0.08, 'the eyes are open almost all of the time')
  const r = createAvatarAnimator({ seed: 11, reducedMotion: true })
  let rb = 0; let rwas = false
  run(r, 60, 60, idle({ listening: true }), p => { const c = p.blink > 0.5; if (c && !rwas) rb++; rwas = c })
  t.ok(rb <= 10, `reduced motion blinks far less often (${rb} in 60 s)`)
}

t.section('6. frame-rate independence (60 Hz and 144 Hz screens look the same)')
{
  const input = tt => idle({ listening: tt < 12, speaking: tt >= 12, expression: tt > 8 && tt < 14 ? 'CURIOUS' : undefined, mouth: tt >= 12 ? { ...CLOSED, open: 0.6, wide: 0.2, teeth: 0.5 } : CLOSED })
  const snaps = (fps) => {
    const a = createAvatarAnimator({ seed: 5 }); const out = []
    const dt = 1 / fps; let tt = 0
    const marks = [3, 6, 9, 12.5, 15, 18]
    let mi = 0
    while (mi < marks.length) { tt += dt; const p = a.step(dt, input(tt)); if (tt >= marks[mi] - 1e-9) { out.push(p); mi++ } }
    return out
  }
  const lo = snaps(30); const mid = snaps(60); const hi = snaps(144)
  let worst = 0
  for (let i = 0; i < lo.length; i++) for (const other of [mid, hi]) {
    const fa = flat(lo[i]); const fb = flat(other[i])
    for (let k = 0; k < fa.length; k++) worst = Math.max(worst, Math.abs(fa[k] - fb[k]))
  }
  t.ok(worst < 0.05, `poses agree across 30 / 60 / 144 fps (worst difference ${worst.toFixed(4)})`)
}

t.section('7. expressions are visible and ease in')
{
  const settle = (expression, input = {}) => run(createAvatarAnimator({ seed: 2 }), 4, 60, idle({ listening: true, expression, ...input }))
  const neutral = settle('NEUTRAL_LISTENING')
  t.ok(settle('IMPRESSED').brow.left > neutral.brow.left + 0.3, 'IMPRESSED raises the brows')
  t.ok(settle('IMPRESSED').smile > neutral.smile, '...and smiles more')
  t.ok(settle('SERIOUS').brow.furrow > neutral.brow.furrow + 0.2, 'SERIOUS furrows the brow')
  t.ok(settle('ENGAGED').smile > neutral.smile + 0.1, 'ENGAGED warms the smile')
  t.ok(settle('CONCERNED').smile < neutral.smile, 'CONCERNED smiles less')
  t.ok(settle('CONCERNED').brow.furrow < neutral.brow.furrow, 'CONCERNED draws the inner brows up (negative furrow)')
  const sk = settle('SKEPTICAL'); t.ok(Math.abs(sk.brow.left - sk.brow.right) > 0.3, 'SKEPTICAL raises one brow more than the other')
  const th = run(createAvatarAnimator({ seed: 2 }), 5, 60, idle({ thinking: true }))
  t.ok(th.gaze.y < -0.15, `THINKING looks up and away (gaze y ${th.gaze.y.toFixed(2)})`)
  t.ok(Math.abs(settle('CURIOUS').head.roll) > Math.abs(neutral.head.roll), 'CURIOUS tilts the head')

  const a = createAvatarAnimator({ seed: 2 })
  run(a, 3, 60, idle({ listening: true }))
  const before = a.pose.brow.left
  const first = a.step(1 / 60, idle({ listening: true, expression: 'IMPRESSED' }))
  t.ok(first.brow.left - before < 0.2, 'an expression change does not snap in one frame')
  const later = run(a, 1.5, 60, idle({ listening: true, expression: 'IMPRESSED' }))
  t.ok(later.brow.left > before + 0.4, 'but is fully there after about a second')
  const w1 = run(createAvatarAnimator({ seed: 2, warmth: 1 }), 4, 60, idle({ listening: true, expression: 'ENGAGED' }))
  const w5 = run(createAvatarAnimator({ seed: 2, warmth: 5 }), 4, 60, idle({ listening: true, expression: 'ENGAGED' }))
  t.ok(w5.smile > w1.smile + 0.1, 'a warmer interviewer smiles more (warmth 5 vs 1)')
}

t.section('8. the mouth follows the speech')
{
  const a = createAvatarAnimator({ seed: 4 })
  run(a, 1, 60, idle({ speaking: true }))
  const open = run(a, 0.15, 60, idle({ speaking: true, mouth: { ...CLOSED, open: 1, wide: 0.5, teeth: 1, stress: 1 } }))
  t.ok(open.mouth.open > 0.85, `the mouth opens within ~150 ms (${open.mouth.open.toFixed(2)})`)
  t.ok(open.mouth.wide > 0.3 && open.mouth.teeth > 0.7, '...with the requested width and teeth')
  const shut = run(a, 0.25, 60, idle({ speaking: true, mouth: CLOSED }))
  t.ok(shut.mouth.open < 0.1, 'and closes again within ~250 ms')
  const pressed = run(a, 0.3, 60, idle({ speaking: true, mouth: { ...CLOSED, press: 1 } }))
  t.ok(pressed.mouth.press > 0.8, 'lips can be pressed (m, b, p)')
  const none = run(createAvatarAnimator({ seed: 4 }), 2, 60, { speaking: false })
  t.ok(none.mouth.open === 0 || none.mouth.open < 0.01, 'a missing mouth input means a closed mouth')
  const wild = run(createAvatarAnimator({ seed: 4 }), 1, 60, idle({ mouth: { open: 9, wide: -9, teeth: 9, press: 9, tuck: 9, tongue: 9 } }))
  t.ok(wild.mouth.open <= 1 && wild.mouth.wide >= -1 && wild.mouth.teeth <= 1 && wild.mouth.press <= 1 && wild.mouth.tuck <= 1 && wild.mouth.tongue <= 1, 'out-of-range mouth values are clamped')
}

t.section('9. it looks alive, and calm')
{
  const a = createAvatarAnimator({ seed: 9 })
  const yaws = []; const gx = []; const breath = []
  run(a, 60, 60, idle({ listening: true }), p => { yaws.push(p.head.yaw); gx.push(p.gaze.x); breath.push(p.breath) })
  const sd = xs => { const m = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) }
  t.ok(sd(yaws) > 0.01, `the head drifts a little even when idle (sd ${sd(yaws).toFixed(3)})`)
  t.ok(sd(yaws) < 0.2, 'but only a little')
  t.ok(sd(breath) > 0.2, 'the shoulders rise and fall with breathing')
  t.ok(sd(gx) > 0.005, 'the eyes make small movements')
  const eyeContact = gx.filter(x => Math.abs(x) < 0.2).length / gx.length
  t.ok(eyeContact > 0.7, `the interviewer mostly looks at you (${(eyeContact * 100).toFixed(0)}% of the time)`)
}

t.section('10. reduced motion')
{
  const a = createAvatarAnimator({ seed: 9, reducedMotion: true })
  const yaws = []; const gx = []; const br = []
  run(a, 30, 60, idle({ listening: true, expression: 'NEUTRAL_LISTENING' }), p => { yaws.push(p.head.yaw); gx.push(p.gaze.x); br.push(p.breath) })
  t.ok(Math.max(...yaws.map(Math.abs)) < 1e-6, 'no head sway')
  t.ok(Math.max(...gx.map(Math.abs)) < 1e-6, 'no wandering gaze')
  t.ok(Math.max(...br.map(Math.abs)) < 1e-6, 'no breathing motion')
  const sp = run(a, 0.3, 60, idle({ speaking: true, mouth: { ...CLOSED, open: 0.8, teeth: 0.5 } }))
  t.ok(sp.mouth.open > 0.6, 'the mouth still follows the speech (that is content, not decoration)')
  a.setReducedMotion(false)
  const yaws2 = []; run(a, 30, 60, idle({ listening: true }), p => yaws2.push(p.head.yaw))
  t.ok(Math.max(...yaws2.map(Math.abs)) > 1e-3, 'turning reduced motion off brings the sway back')
}

t.section('11. robustness')
{
  const a = createAvatarAnimator({ seed: 6 })
  run(a, 2, 60, idle({ listening: true }))
  const jump = a.step(10, idle({ listening: true }))
  t.ok(flat(jump).every(Number.isFinite), 'a 10 s gap (tab was in the background) is handled')
  t.ok(flat(a.step(0, idle())).every(Number.isFinite), 'dt = 0 is fine')
  t.ok(flat(a.step(-1, idle())).every(Number.isFinite), 'a negative dt is treated as 0')
  t.ok(flat(a.step(NaN, idle())).every(Number.isFinite), 'NaN dt is treated as 0')
  t.ok(flat(a.step(1 / 60)).every(Number.isFinite), 'a missing input object is fine')
  t.ok(flat(a.step(1 / 60, null)).every(Number.isFinite), 'a null input is fine')
  t.ok(flat(createAvatarAnimator().step(1 / 60, idle())).every(Number.isFinite), 'no options at all is fine')
  t.ok(typeof a.pose.expression === 'string' && INTERVIEWER_EXPRESSIONS.includes(a.pose.expression), 'the pose says which expression it is showing')
}

t.finish()
