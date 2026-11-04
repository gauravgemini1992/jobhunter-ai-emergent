// Every door of the API has a decision in services/gating/route-policy.js, and the code behind the door does what the decision says.
// The handler (app/api/[[...path]]/route.js) is read as TEXT: no server, no database, no network.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-coverage.test.mjs
//
// The checks themselves live in tests/billing/_policy-check.mjs (one pure function). This file runs them twice:
//   1. on the REAL route.js: they must find nothing;
//   2. on deliberately broken copies of it (a gate lost, a gate ignored, a use taken before the work, a door nobody decided about, ...):
//      each break must be caught by the check that is meant to catch it. A check that nothing can fail is worth nothing, so this is
//      the part that keeps the first half honest.
//
// What fails here, and why it matters:
//   * a route added without a line in the policy      -> nobody decided who may use it (this is how four tools went ungated for months)
//   * a gate removed from a door that the policy says is gated, or a gate nobody declared
//   * a plan result that is computed and never looked at (a gate with no teeth)
//   * a use taken BEFORE the work (a failed AI call must not cost anybody a use), or never taken at all
//   * a feature named in the policy that the registry or a plan of the catalog does not know
import fs from 'node:fs'
import { suite } from './_helpers.mjs'
import { findDoors, ROUTE_FILE } from './_route-doors.mjs'
import { checkRoutePolicy, gateCalls, CHECKS } from './_policy-check.mjs'

const t = suite('gating-coverage')
const policyModule = await import('@/services/gating/route-policy')
const { ROUTE_POLICY, POLICY_BY_ID, gatedFeatures, policyCounts, open, signed, secret } = policyModule
const { isKnownFeature } = await import('@/services/entitlements/feature.registry')
const { SEED_PLANS } = await import('@/services/entitlements/plan.catalog')

const source = fs.readFileSync(ROUTE_FILE, 'utf8')
const run = (over = {}) => checkRoutePolicy({ source, policy: ROUTE_POLICY, isKnownFeature, plans: SEED_PLANS, ...over })
const problems = run()
const only = (...checks) => problems.filter((p) => checks.includes(p.check))
const show = (list) => list.map((p) => `${p.door || '-'}: ${p.message}`).join('\n         ')
const { doors, lines } = findDoors(source)

await t.test('the extractor understands every way route.js matches a request (a fourth way would hide doors from this test)', () => {
  t.eq(only('unknown-form').map((p) => p.message), [], 'unrecognised use of `route`')
  t.ok(doors.length > 200, `found ${doors.length} doors`)
  t.ok(doors.every((d) => ['literal', 'pattern', 'prefix'].includes(d.kind)), 'only the three known kinds of door')
})

await t.test('every door has exactly one line in the policy, and every line in the policy has a door', () => {
  const found = only('door-without-line', 'line-without-door', 'duplicate-line')
  t.ok(found.length === 0, `\n         ${show(found)}`)
  t.eq(ROUTE_POLICY.length, new Set(doors.map((d) => d.id)).size, 'one line per distinct door')
})

await t.test('every decision is well formed', () => {
  const found = only('bad-decision')
  t.ok(found.length === 0, `\n         ${show(found)}`)
})

await t.test('only the doors above the sign-in gate are open to a signed-out visitor, and each of them is decided on purpose', () => {
  const found = only('above-signin', 'below-signin')
  t.ok(found.length === 0, `\n         ${show(found)}`)
})

await t.test('a secret door checks its secret', () => {
  const found = only('secret-unchecked')
  t.ok(found.length === 0, `\n         ${show(found)}`)
  t.ok(ROUTE_POLICY.filter(([, d]) => d.kind === 'secret').length >= 4, 'the secret doors were counted')
})

await t.test('everything under /admin/ is admin, sits below the admin guard, and the guard checks the admin list', () => {
  const found = only('admin')
  t.ok(found.length === 0, `\n         ${show(found)}`)
})

await t.test('a door with no plan tool (public, secret, signed in, admin) has no plan gate in its code', () => {
  const found = only('free-door-has-gate')
  t.ok(found.length === 0, `\n         ${show(found)}`)
})

await t.test('a gated door has exactly the gates its line declares: none lost, none undeclared, and its own guard where it says so', () => {
  const found = only('gate-lost', 'gate-undeclared', 'own-guard')
  t.ok(found.length === 0, `\n         ${show(found)}`)
  const gated = doors.filter((d) => POLICY_BY_ID.get(d.id)?.gates.length)
  t.ok(gated.length >= 60, `${gated.length} gated doors checked`)
})

await t.test('a plan result is always looked at: every planGate() is followed by its .denied, every featureGate() by its .ok', () => {
  const found = only('result-unused')
  t.ok(found.length === 0, `\n         ${show(found)}`)
  const code = lines.map((l) => (/^\s*\/\//.test(l) ? '' : l)).join('\n')
  const n = [...code.matchAll(/(?:const|let)\s+\w+\s*=\s*[^;\n]*?await\s+(?:planGate|featureGate)\(/g)].length
  t.ok(n >= 50, `${n} gate results checked`)
})

await t.test('a use is taken AFTER the work, never before it, and by every branch that has a gate', () => {
  const found = only('use-not-taken', 'use-before-work')
  t.ok(found.length === 0, `\n         ${show(found)}`)
  let uses = 0
  for (const d of doors) if (POLICY_BY_ID.get(d.id)?.gates.length) uses += gateCalls(d.code).filter((c) => c.mode === 'use' || c.mode === 'before').length
  t.ok(uses >= 45, `${uses} uses checked`)
})

await t.test('an access check takes nothing: no planSettle() on a door that only has access gates', () => {
  const found = only('settle-on-access')
  t.ok(found.length === 0, `\n         ${show(found)}`)
})

await t.test('every feature the policy names is a known feature and is present on every plan of the catalog', () => {
  const found = only('feature-unknown')
  t.ok(found.length === 0, `\n         ${show(found)}`)
  t.ok(gatedFeatures().length >= 10, `${gatedFeatures().length} features`)
})

await t.test('the real handler has no problems at all (the sum of the checks above)', () => {
  t.ok(problems.length === 0, `\n         ${show(problems)}`)
})

// ---------------------------------------------------------------------------------------------------------------------------------------
// The checks have teeth: each break below is made in memory, on a copy of the real source (or of the policy), and must be caught.
// ---------------------------------------------------------------------------------------------------------------------------------------
const swap = (from, to) => {
  const at = source.indexOf(from)
  t.ok(at >= 0, `the text to break was not found in route.js (it moved?): ${from.slice(0, 80)}`)
  return source.slice(0, at) + to + source.slice(at + from.length)
}
const SOURCE_BREAKS = [
  {
    name: 'a new door nobody decided about',
    caught: 'door-without-line',
    source: () => swap("    if (route === '/me/is-admin' && method === 'GET') {", "    if (route === '/brand/new' && method === 'GET') { return cors(NextResponse.json({ ok: true })) }\n    if (route === '/me/is-admin' && method === 'GET') {"),
  },
  {
    name: 'a fourth way of matching a route',
    caught: 'unknown-form',
    source: () => swap("    if (route === '/me/is-admin' && method === 'GET') {", "    if (route.endsWith('/sneaky')) { return cors(NextResponse.json({ ok: true })) }\n    if (route === '/me/is-admin' && method === 'GET') {"),
  },
  {
    name: 'the resume check loses its plan gate',
    caught: 'gate-lost',
    door: 'POST /resume/upload',
    source: () => swap("const pg = await planGate(userId, 'resume_analysis'); if (pg.denied) return pg.denied", 'const pg = { g: null }'),
  },
  {
    name: 'a gate is computed and its answer is ignored',
    caught: 'result-unused',
    source: () => swap("const pg = await planGate(userId, 'resume_analysis'); if (pg.denied) return pg.denied", "const pg = await planGate(userId, 'resume_analysis')"),
  },
  {
    name: 'the use is taken before the work',
    caught: 'use-before-work',
    source: () => swap(
      "const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied; const b = await request.json(); try { const out = await careerIntelligenceService.computeScore",
      "const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied; await planSettle(pg.g, userId, 'ats_analysis', {}); const b = await request.json(); try { const out = await careerIntelligenceService.computeScore",
    ),
  },
  {
    name: 'a free door grows a plan gate nobody declared',
    caught: 'free-door-has-gate',
    door: 'GET /resume/list',
    source: () => swap("    if (route === '/resume/list' && method === 'GET') return cors(", "    if (route === '/resume/list' && method === 'GET') { const px = await planGate(userId, 'job_search'); if (px.denied) return px.denied }\n    if (route === '/resume/list' && method === 'GET') return cors("),
  },
  {
    name: 'a gate checks the wrong tool',
    caught: ['gate-lost', 'gate-undeclared'],
    source: () => swap(
      "const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied; const b = await request.json(); try { const out = await careerRoadmapService.generate",
      "const pg = await planGate(userId, 'linkedin_analysis'); if (pg.denied) return pg.denied; const b = await request.json(); try { const out = await careerRoadmapService.generate",
    ),
  },
  {
    name: 'a gate is checked and the use is never taken',
    caught: 'use-not-taken',
    source: () => swap("      await planSettle(pg.g, userId, 'cover_letter_generation', { kind: 'intelligence_cover_letter', resumeId: b.resumeId })\n", ''),
  },
  {
    name: 'one branch of a door never takes its use',
    caught: 'use-not-taken',
    source: () => swap("        await planSettle(pg.g, userId, 'resume_rewrite', { kind: 'optimize', resumeId: id })\n", ''),
  },
  {
    name: 'the job tracker loses its access check',
    caught: 'gate-lost',
    source: () => swap("      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied\n", ''),
  },
  {
    name: 'an access-only door starts taking a use',
    caught: 'settle-on-access',
    source: () => swap(
      "      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied\n",
      "      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied\n      await planSettle(pg.g, userId, 'job_tracker', {})\n",
    ),
  },
  {
    name: 'job search loses its own guard',
    caught: 'own-guard',
    door: 'GET /jobs/search',
    source: () => swap('await jobSearchGuard(userId,', 'await jobSearchGuardGone(userId,'),
  },
  {
    name: 'the admin guard stops asking the admin list',
    caught: 'admin',
    source: () => swap("      const allowed = await canOpenAdmin({ userId, user })\n      if (!allowed) return cors(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))\n", ''),
  },
]

for (const brk of SOURCE_BREAKS) {
  await t.test(`teeth: ${brk.name} -> caught`, () => {
    const broken = brk.source()
    t.ok(broken !== source, 'the break was not applied')
    const found = run({ source: broken })
    const wanted = [].concat(brk.caught)
    for (const check of wanted) {
      const hits = found.filter((p) => p.check === check && (!brk.door || p.door === brk.door))
      t.ok(hits.length > 0, `expected a "${check}" problem${brk.door ? ` on ${brk.door}` : ''}, got: ${found.map((p) => p.check).join(', ') || 'nothing'}`)
    }
  })
}

// Breaks in the policy table itself (or in what the catalog knows).
const firstOf = (kind, extra = () => true) => ROUTE_POLICY.findIndex(([id, d]) => d.kind === kind && extra(id, doors.find((x) => x.id === id)))
const policyWith = (index, decision) => ROUTE_POLICY.map((row, i) => (i === index ? [row[0], decision] : row))
const POLICY_BREAKS = [
  {
    name: 'a line for a route that was renamed or removed',
    caught: 'line-without-door',
    run: () => run({ policy: [...ROUTE_POLICY, ['GET /no/such/door', open()]] }),
  },
  {
    name: 'a door listed twice',
    caught: 'duplicate-line',
    run: () => run({ policy: [...ROUTE_POLICY, ROUTE_POLICY[0]] }),
  },
  {
    name: 'a decision of a kind that does not exist',
    caught: 'bad-decision',
    run: () => run({ policy: policyWith(0, { kind: 'whatever', gates: [] }) }),
  },
  {
    name: 'a plan door that names no gate',
    caught: 'bad-decision',
    run: () => run({ policy: policyWith(firstOf('plan_use'), { kind: 'plan_use', gates: [] }) }),
  },
  {
    name: 'a door above the sign-in gate declared as signed-in only',
    caught: 'above-signin',
    run: () => run({ policy: policyWith(firstOf('public', (id, d) => d && d.code && !id.includes('/nova/')), signed()) }),
  },
  {
    name: 'a door below the sign-in gate declared as open to everybody',
    caught: 'below-signin',
    run: () => run({ policy: policyWith(firstOf('signed_in'), open()) }),
  },
  {
    name: 'a door declared secret whose code never looks at a secret',
    caught: 'secret-unchecked',
    run: () => run({ policy: policyWith(firstOf('public', (id, d) => d && !/CRON_SECRET|webhook/i.test(d.code)), secret('claimed')) }),
  },
  {
    name: 'a feature the registry does not know',
    caught: 'feature-unknown',
    run: () => run({ isKnownFeature: (f) => f !== 'job_search' }),
  },
  {
    name: 'a plan of the catalog with no row for a gated tool',
    caught: 'feature-unknown',
    run: () => run({ plans: SEED_PLANS.map((p, i) => (i === 0 ? { ...p, entitlements: Object.fromEntries(Object.entries(p.entitlements).filter(([k]) => k !== 'job_tracker')) } : p)) }),
  },
]

for (const brk of POLICY_BREAKS) {
  await t.test(`teeth: ${brk.name} -> caught`, () => {
    const found = brk.run()
    t.ok(found.some((p) => p.check === brk.caught), `expected a "${brk.caught}" problem, got: ${found.map((p) => p.check).join(', ') || 'nothing'}`)
  })
}

await t.test('every kind of problem the checks can report is caught by at least one of the breaks above', () => {
  const covered = new Set([...SOURCE_BREAKS.flatMap((b) => [].concat(b.caught)), ...POLICY_BREAKS.map((b) => b.caught)])
  const uncovered = CHECKS.filter((c) => !covered.has(c))
  t.eq(uncovered, [], 'checks that no break proves')
})

await t.test('the count of doors by kind adds up (printed for the release report)', () => {
  const counts = policyCounts()
  console.log('       doors by kind:', JSON.stringify(counts), 'total', ROUTE_POLICY.length)
  t.eq(Object.values(counts).reduce((a, b) => a + b, 0), ROUTE_POLICY.length)
  t.eq(ROUTE_POLICY.length, new Set(doors.map((d) => d.id)).size)
})

await t.done({ dropDb: false })
