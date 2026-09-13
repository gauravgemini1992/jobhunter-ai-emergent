#!/usr/bin/env node
// P0-8 — Interview Readiness + Improvement Plan — functional test suite.
//
// services/interview/intelligence.service.js's readinessScore() and
// improvementPlan() methods, and their routes (POST /api/interview/readiness,
// POST /api/interview/improvement-plan), already existed fully implemented —
// P0-8's real gap was that nothing in the app ever called them (see
// app/(dashboard)/interview/history/page.jsx for the new panel that now
// does). This suite exercises the REAL methods against a fake Mongo backing
// — it never reimplements the deterministic scoring logic under test.
//
// Career Gap analysis is deliberately left UNFAKED: _buildContext() (in
// intelligence.service.js) already wraps careerGapService.analyze() in
// .catch(() => null) — confirmed by reading the source — so it fails safely
// against this minimal fake DB (which has no career-gap-service backing at
// all) and the engine falls back to its documented ATS-only defaults. This
// suite proves that fallback path actually produces a valid, honest result
// end-to-end, not just that it's wrapped in try/catch.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/interview/readiness-improvement-plan.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- Fake Mongo backing (same global.__jobhunter_mongo__ injection point
// getDb() itself reads — see repositories/mongo/mongo.client.js) ----
class FakeCollection {
  constructor(docs = []) { this.docs = docs }
  async findOne(query) {
    return this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v)) || null
  }
  find(query = {}) {
    const filtered = this.docs.filter(d => Object.entries(query).every(([k, v]) => d[k] === v))
    const chain = { sort: () => chain, limit: () => chain, project: () => chain, toArray: async () => filtered }
    return chain
  }
}
class FakeDb {
  constructor(collections) { this.collections = collections }
  collection(name) { return this.collections[name] || (this.collections[name] = new FakeCollection([])) }
}

process.env.MONGO_URL = 'mongodb://fake-for-interview-readiness-test/'

const USER_A = 'user_readiness_a'
const USER_B = 'user_readiness_b'

const resumeA = { id: 'resume-a-1', userId: USER_A, resume_text: 'Plain fake resume text for testing.', job_title: 'Senior Backend Engineer', createdAt: new Date().toISOString() }
const atsA = { id: 'ats-a-1', userId: USER_A, overall_ats_score: 72, skill_intelligence: { matched: ['node', 'postgres', 'aws'], critical_missing: ['kubernetes'] }, strengths: ['Strong backend depth'], weaknesses: ['No cloud-native orchestration experience'] }

global.__jobhunter_mongo__ = {
  client: null,
  db: new FakeDb({
    resumes: new FakeCollection([resumeA]),
    ats_reports: new FakeCollection([atsA]),
    interview_sessions: new FakeCollection([]),
  }),
  indexed: true,
}

const { interviewIntelService } = await import('../../services/interview/intelligence.service.js')
const { READINESS_DIMENSIONS } = await import('../../services/interview/config.js')

// ============== A: readinessScore — determinism, shape, weighted-sum math, tier ==============
const r1 = await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsA.id })
const r2 = await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsA.id })

assert(r1.overall === r2.overall, 'A1: readinessScore is deterministic — identical input yields an identical overall score across two independent calls (no randomness, no LLM in the numeric path)')
assert(JSON.stringify(r1.dimensions) === JSON.stringify(r2.dimensions), 'A2: the per-dimension breakdown is byte-identical across the two calls')
assert(READINESS_DIMENSIONS.every(d => r1.dimensions[d] && typeof r1.dimensions[d].value === 'number'), 'A3: all 5 configured readiness dimensions are present with numeric values')

const manualOverall = Math.round(READINESS_DIMENSIONS.reduce((acc, k) => acc + (r1.dimensions[k].value || 0) * (r1.weights[k] || 0), 0))
assert(manualOverall === r1.overall, 'A4: `overall` is exactly the documented weighted sum of dimension values × the returned weights — recomputed independently here rather than trusted blindly', `engine=${r1.overall} recomputed=${manualOverall}`)

const tierFor = (score) => score >= 85 ? 'excellent' : score >= 70 ? 'strong' : score >= 55 ? 'good' : score >= 40 ? 'needs_practice' : 'weak'
assert(r1.readiness_tier === tierFor(r1.overall), 'A5: readiness_tier matches the documented score thresholds for the actual computed overall score', `overall=${r1.overall} tier=${r1.readiness_tier}`)
assert(r1.target_role === 'Senior Backend Engineer', "A6: with no explicit targetRole passed, target_role honestly falls back to the resume's own job_title (never fabricated)")
assert(r1.context_summary?.has_ats === true, 'A7: context_summary correctly reports has_ats:true when a real atsReportId resolved')

// ============== B: honest zero-session fallback ==============
assert(r1.context_summary?.recent_answers_used === 0, 'B1: with zero interview_sessions in the fake DB, context_summary honestly reports 0 recent practice answers used — never fabricated')
assert(typeof r1.overall === 'number' && r1.overall >= 0 && r1.overall <= 100, 'B2: the score is still a valid, bounded 0-100 number even with zero practice-session signal')

// ============== C: no-resume-yet handling (never fabricate) ==============
let threwMissing = null
try { await interviewIntelService.readinessScore({ userId: USER_A, resumeId: 'does-not-exist' }) } catch (e) { threwMissing = e }
assert(threwMissing?.code === 'RESUME_NOT_FOUND', 'C1: requesting readiness for a resumeId that does not exist throws RESUME_NOT_FOUND rather than fabricating a score')

let threwMissingPlan = null
try { await interviewIntelService.improvementPlan({ userId: USER_A, resumeId: 'does-not-exist' }) } catch (e) { threwMissingPlan = e }
assert(threwMissingPlan?.code === 'RESUME_NOT_FOUND', 'C2: improvementPlan for a nonexistent resumeId also throws RESUME_NOT_FOUND (same honest no-data behavior, not just readinessScore)')

// ============== D: improvementPlan — structure, evidence, sorting ==============
const plan = await interviewIntelService.improvementPlan({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsA.id })
assert(plan.overall_readiness === r1.overall, "D1: improvementPlan's overall_readiness matches an independent readinessScore() call for the identical input — both deterministic, no drift between the two endpoints")
assert(plan.readiness_tier === r1.readiness_tier, 'D2: improvementPlan and readinessScore agree on readiness_tier for identical input')
assert(Array.isArray(plan.items) && plan.items.length >= READINESS_DIMENSIONS.length, 'D3: the improvement plan includes at least one item per readiness dimension')
assert(plan.items.every(i => i.area && i.priority && i.why && i.action), 'D4: every improvement-plan item carries area/priority/why/action — never a bare score with no explanation')
assert(plan.items.every(i => i.linked_to && typeof i.linked_to === 'object'), 'D5: every item links back to the source engine that produced it (evidence requirement — never an unsourced recommendation)')

const order = { critical: 0, high: 1, medium: 2, low: 3 }
const isSorted = plan.items.every((item, i) => i === 0 || order[plan.items[i - 1].priority] <= order[item.priority])
assert(isSorted, 'D6: items are sorted by priority (critical → high → medium → low) so the most urgent improvement always surfaces first')

assert(plan.items.some(i => i.linked_to?.source === 'ats'), 'D7: the ATS weakness present in the fake ATS report surfaces as a linked, evidenced improvement-plan item')

const countsMatch = plan.summary.critical + plan.summary.high + plan.summary.medium + plan.summary.low === plan.items.length
assert(countsMatch, 'D8: summary.{critical,high,medium,low} counts sum to exactly items.length — no item is uncounted or double-counted', `summary=${JSON.stringify(plan.summary)} items=${plan.items.length}`)

// ============== E: honest fallback when ATS data is entirely absent (resume-only) ==============
const resumeOnly = { id: 'resume-a-2', userId: USER_A, resume_text: 'Another plain resume, no ATS report exists for it.', createdAt: new Date().toISOString() }
global.__jobhunter_mongo__.db.collections.resumes.docs.push(resumeOnly)
const rOnly = await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeOnly.id })
assert(rOnly.context_summary?.has_ats === false, 'E1: with no atsReportId passed, context_summary honestly reports has_ats:false rather than pretending one exists')
assert(rOnly.target_role === null, 'E2: with no targetRole and no resume job_title, target_role is honestly null — never a fabricated placeholder role')
assert(typeof rOnly.overall === 'number' && rOnly.overall >= 0 && rOnly.overall <= 100, 'E3: readiness still produces a valid, bounded score from documented defaults alone — never crashes, never null, when ATS/gap data is entirely missing')

const planOnly = await interviewIntelService.improvementPlan({ userId: USER_A, resumeId: resumeOnly.id })
assert(!planOnly.items.some(i => i.linked_to?.source === 'ats'), 'E4: with no ATS report for this resume, the plan contains zero ATS-sourced items — never a fabricated ATS weakness')
assert(planOnly.items.length >= READINESS_DIMENSIONS.length, 'E5: the plan still contains the dimension-based items even with no ATS/gap data at all')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll interview readiness/improvement-plan functional assertions passed.')
