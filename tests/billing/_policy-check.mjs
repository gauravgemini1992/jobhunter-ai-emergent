// The checks behind tests/billing/gating-coverage.test.mjs, as ONE pure function so the same code can be run on the real route.js (it must find
// nothing) and on deliberately broken copies of it (each must be caught). TEST HELPER: reads text, touches nothing.
//
//   const problems = checkRoutePolicy({ source, policy: ROUTE_POLICY, isKnownFeature, plans: SEED_PLANS })
//   // -> [{ check: 'gate-lost', door: 'POST /resume/upload', message: '...' }, ...]   (empty when everything is as the policy says)
import { findDoors } from './_route-doors.mjs'

// Every call that checks a plan, with the feature it names: planGate(userId, 'x'), planGate(userId, 'x', { mode: 'access' }), planGuard(...), softGuard(...),
// featureGate(userId, 'x'). `mode` is what the call asks for: 'use', 'access', or 'before' (the pre-R18 featureGate).
const GATE_CALL = /\b(planGate|planGuard|softGuard|featureGate)\(\s*(\w+),\s*'([a-z_]+)'\s*(?:,\s*\{\s*mode:\s*'(access)'\s*\})?\s*\)/g
export function gateCalls(code) {
  return [...code.matchAll(GATE_CALL)].map((m) => ({ fn: m[1], feature: m[3], mode: m[4] ? 'access' : m[1] === 'featureGate' ? 'before' : 'use', at: m.index, end: m.index + m[0].length }))
}
export const OWN_GUARD = { job_search: /\bjobSearchGuard\(/, studio_steps: /\bstudioStepPlan\(/, interview_start: /\brunInterviewStart\b/ }
const anyGate = (code) => gateCalls(code).length > 0 || Object.values(OWN_GUARD).some((re) => re.test(code)) || /\breserveFeature\(/.test(code)

export const CHECKS = [
  'unknown-form', 'door-without-line', 'line-without-door', 'duplicate-line', 'bad-decision',
  'above-signin', 'below-signin', 'secret-unchecked', 'admin', 'free-door-has-gate',
  'gate-lost', 'gate-undeclared', 'own-guard', 'result-unused', 'use-not-taken', 'use-before-work', 'settle-on-access', 'feature-unknown',
]

export function checkRoutePolicy({ source, policy, isKnownFeature, plans }) {
  const problems = []
  const bad = (check, door, message) => problems.push({ check, door, message })
  const byId = new Map(policy.map(([id, decision]) => [id, decision]))
  const { doors, unknown, lines } = findDoors(source)
  const authLine = lines.findIndex((l) => /const \{ userId \} = await auth\(\)/.test(l)) + 1
  const doorById = new Map()
  for (const d of doors) if (!doorById.has(d.id)) doorById.set(d.id, d)

  for (const u of unknown) bad('unknown-form', null, `line ${u.line}: ${u.text}`)
  if (!authLine) bad('unknown-form', null, 'the sign-in gate (`const { userId } = await auth()`) was not found')

  // ---- one line per door
  const ids = policy.map(([id]) => id)
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) bad('duplicate-line', id, 'appears twice in the policy')
  for (const id of doorById.keys()) if (!byId.has(id)) bad('door-without-line', id, `route.js line ${doorById.get(id).line} has a door with no decision in services/gating/route-policy.js`)
  for (const id of ids) if (!doorById.has(id)) bad('line-without-door', id, 'the policy has a line for a door that is no longer in route.js (renamed or removed)')

  // ---- every decision is well formed
  const KINDS = new Set(['public', 'secret', 'signed_in', 'admin', 'plan_use', 'plan_access', 'plan_before', 'plan_soft', 'own_guard', 'mixed'])
  for (const [id, d] of policy) {
    if (!KINDS.has(d.kind)) { bad('bad-decision', id, `unknown kind ${d.kind}`); continue }
    if (!Array.isArray(d.gates)) { bad('bad-decision', id, 'no gates array'); continue }
    for (const g of d.gates) {
      if (!['use', 'access', 'before', 'own'].includes(g.mode)) bad('bad-decision', id, `gate mode ${g.mode}`)
      if (g.mode === 'own' ? !OWN_GUARD[g.guard] : typeof g.feature !== 'string') bad('bad-decision', id, 'a gate names a feature or a known guard')
    }
    if (d.kind === 'mixed' && !(d.parts && Object.keys(d.parts).length >= 2)) bad('bad-decision', id, 'a mixed door lists its parts')
    if (['public', 'secret', 'signed_in', 'admin'].includes(d.kind) && d.gates.length) bad('bad-decision', id, `${d.kind} cannot have a plan gate`)
    if (['plan_use', 'plan_access', 'plan_before', 'plan_soft', 'own_guard'].includes(d.kind) && !d.gates.length) bad('bad-decision', id, `${d.kind} names no gate`)
  }

  // ---- who may knock: above / below the sign-in gate
  for (const d of doors) {
    const decision = byId.get(d.id)
    if (!decision) continue
    const above = d.line < authLine
    const mayBeAbove = ['public', 'secret'].includes(decision.kind) || d.id === 'POST /nova/coach' // Nova answers visitors too, and checks the plan itself
    if (above && !mayBeAbove) bad('above-signin', d.id, `line ${d.line} is above the sign-in gate but the policy says ${decision.kind}`)
    if (!above && ['public', 'secret'].includes(decision.kind)) bad('below-signin', d.id, `line ${d.line} is below the sign-in gate so it cannot be ${decision.kind}`)
    if (decision.kind === 'secret' && !/CRON_SECRET|webhook/i.test(d.code)) bad('secret-unchecked', d.id, 'the policy says secret but its code does not look at a secret')
  }

  // ---- /admin/
  const guard = doors.find((d) => d.kind === 'prefix' && d.key === '/admin/')
  if (!guard) bad('admin', null, 'the /admin/ guard door is missing')
  else if (!(/canOpenAdmin\(/.test(guard.code) && /Forbidden/.test(guard.code))) bad('admin', guard.id, 'the /admin/ guard no longer asks canOpenAdmin and answers 403')
  for (const d of doors) {
    const decision = byId.get(d.id)
    const inAdmin = d.key.startsWith('/admin/') || d.key.startsWith('^\\/admin\\/')
    if (inAdmin && decision && decision.kind !== 'admin') bad('admin', d.id, `is under /admin/ so it must be admin (the policy says ${decision.kind})`)
    if (inAdmin && guard && d !== guard && d.line < guard.line) bad('admin', d.id, 'sits above the admin guard')
    if (!inAdmin && decision?.kind === 'admin') bad('admin', d.id, 'is not under /admin/ but the policy says admin')
  }

  // ---- doors without a plan tool have no gate; doors with one have exactly it
  for (const d of doors) {
    const decision = byId.get(d.id)
    if (!decision) continue
    if (['public', 'secret', 'signed_in', 'admin'].includes(decision.kind)) {
      if (anyGate(d.code)) bad('free-door-has-gate', d.id, `the policy says ${decision.kind} but its code has a plan gate (declare it in route-policy.js, or remove it)`)
      continue
    }
    const calls = gateCalls(d.code)
    const found = new Set(calls.map((c) => `${c.mode}:${c.feature}`))
    const want = new Set(decision.gates.filter((g) => g.feature).map((g) => `${g.mode}:${g.feature}`))
    for (const g of decision.gates) {
      if (g.mode === 'own') { if (!OWN_GUARD[g.guard].test(d.code)) bad('own-guard', d.id, `the ${g.guard} guard is declared but missing from its code`); continue }
      if (!found.has(`${g.mode}:${g.feature}`)) bad('gate-lost', d.id, `declares ${g.mode}:${g.feature} but its code has no such check (found ${[...found].join(', ') || 'none'})`)
    }
    for (const f of found) if (!want.has(f)) bad('gate-undeclared', d.id, `its code checks ${f}, which the policy line does not declare`)
    for (const [guardName, re] of Object.entries(OWN_GUARD)) {
      const has = re.test(d.code)
      const says = decision.gates.some((g) => g.mode === 'own' && g.guard === guardName)
      if (has !== says) bad('own-guard', d.id, `${guardName} guard in code=${has}, declared=${says}`)
    }
    // A door that only checks access takes nothing.
    if (decision.gates.every((g) => g.mode === 'access' || (g.mode === 'own' && g.guard !== 'interview_start')) && (/\bplanSettle\(/.test(d.code) || /\bconsume\(/.test(d.code))) {
      bad('settle-on-access', d.id, 'only checks access but takes a use')
    }
    // A use is taken once the work is done, by the branch that checked it.
    const taking = calls.filter((c) => c.mode === 'use' || c.mode === 'before')
    taking.forEach((call, i) => {
      const settle = call.mode === 'before' ? new RegExp(`\\bconsume\\(\\s*\\w+,\\s*'${call.feature}'`) : /\bplanSettle\(/
      const rest = d.code.slice(call.end)
      const m = settle.exec(rest)
      if (!m) { bad('use-not-taken', d.id, `the ${call.mode} check on ${call.feature} is never followed by the call that takes the use`); return }
      const next = taking[i + 1]
      if (next && !(call.end + m.index < next.at)) bad('use-not-taken', d.id, `the ${call.feature} check has no settle of its own before the next check (a branch that never takes its use)`)
      const between = rest.slice(0, m.index)
        .replace(/\bawait\s+request\.(json|text|formData|arrayBuffer)\(\)(\.catch\([^)]*\))?/g, '') // reading the request is not the work
        .replace(/\bawait\s+bodyOrEmpty\(\)/g, '')
        .replace(/\bawait\s*$/, '') // the await of the settle call itself
      if (!/\bawait\b/.test(between)) bad('use-before-work', d.id, `the use of ${call.feature} is taken before any work was awaited`)
    })
  }

  // ---- a plan result that is computed must be looked at (a gate with no teeth is worse than none)
  const code = lines.map((l) => (/^\s*\/\//.test(l) ? '' : l)).join('\n') // comment lines show example code; they are not doors
  // The same short name (pg, gate) is declared in many blocks, so "looked at" means looked at BEFORE the name is declared again.
  const lookedAt = (variable, from, usage) => {
    const rest = code.slice(from)
    const use = new RegExp(usage(variable)).exec(rest)
    const again = new RegExp(`(?:const|let)\\s+${variable}\\s*=`).exec(rest.slice(1))
    return !!use && (!again || use.index < again.index + 1)
  }
  for (const m of code.matchAll(/(?:const|let)\s+(\w+)\s*=\s*[^;\n]*?await\s+planGate\(/g)) {
    if (!lookedAt(m[1], m.index, (v) => `\\b${v}\\??\\.denied\\b`)) bad('result-unused', null, `planGate result "${m[1]}" (near char ${m.index}) is never checked for .denied`)
  }
  for (const m of code.matchAll(/(?:const|let)\s+(\w+)\s*=\s*await\s+featureGate\(/g)) {
    if (!lookedAt(m[1], m.index, (v) => `!${v}\\.ok\\b`)) bad('result-unused', null, `featureGate result "${m[1]}" (near char ${m.index}) is never checked for !ok`)
  }

  // ---- features exist
  const features = [...new Set(policy.flatMap(([, d]) => d.gates.map((g) => g.feature).filter(Boolean)))]
  for (const f of features) {
    if (!isKnownFeature(f)) bad('feature-unknown', null, `${f} is not in the feature registry`)
    for (const plan of plans) if (!plan.entitlements[f]) bad('feature-unknown', null, `plan ${plan.code} has no entitlement row for ${f}`)
  }
  return problems
}
