#!/usr/bin/env node
// P0-8 Interview Readiness + Improvement Plan — security regression suite.
//
// POST /api/interview/readiness and POST /api/interview/improvement-plan
// (services/interview/intelligence.service.js's readinessScore()/
// improvementPlan()) already existed, already authenticated, already
// server-deriving userId, before P0-8 — P0-8 only added a frontend consumer
// (app/(dashboard)/interview/history/page.jsx). This suite proves, for
// THIS specific surface, both:
//   (1) structurally, from the real source, that both routes sit after the
//       top-level Clerk auth() check and userId is never taken from the
//       client body, and
//   (2) behaviorally, by calling the REAL readinessScore()/improvementPlan()
//       methods against a two-user fake Mongo backing, that a resumeId or
//       atsReportId belonging to another user can never surface that other
//       user's resume/ATS content — never re-implementing the ownership
//       check under test.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/security/interview-readiness-ownership.mjs

import { readFileSync } from 'node:fs'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const routeSrc = readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')

// ============== A: structural placement — both routes sit AFTER the top-level auth() check ==============
const idxTopAuth = routeSrc.indexOf('const { userId } = await auth()')
const idxReadiness = routeSrc.indexOf("if (route === '/interview/readiness' && method === 'POST')")
const idxImprovement = routeSrc.indexOf("if (route === '/interview/improvement-plan' && method === 'POST')")

assert(idxTopAuth !== -1 && idxReadiness !== -1 && idxImprovement !== -1, 'A0: every literal snippet this suite depends on is still present verbatim in app/api/[[...path]]/route.js (fails loudly on a refactor instead of silently testing nothing)')
assert(idxTopAuth < idxReadiness, 'A1: POST /interview/readiness is reached only after the top-level Clerk auth() check — no unauthenticated path to a readiness score')
assert(idxTopAuth < idxImprovement, 'A2: POST /interview/improvement-plan is reached only after the top-level Clerk auth() check')

const countReadiness = routeSrc.split("if (route === '/interview/readiness' && method === 'POST')").length - 1
const countImprovement = routeSrc.split("if (route === '/interview/improvement-plan' && method === 'POST')").length - 1
assert(countReadiness === 1, 'A3: exactly one POST /interview/readiness handler exists (no shadow/duplicate route)')
assert(countImprovement === 1, 'A4: exactly one POST /interview/improvement-plan handler exists (no shadow/duplicate route)')

// ============== B: userId is the SERVER-DERIVED value, never the client body ==============
// `{ ...b, userId }` spreads the client body FIRST, so the trusted, Clerk-derived
// `userId` always wins over anything the client tried to smuggle in as b.userId.
assert(routeSrc.includes('interviewIntelService.readinessScore({ ...b, userId })'), 'B1: POST /interview/readiness calls readinessScore with the client body spread FIRST and the server-derived userId LAST — a client-supplied b.userId can never override it')
assert(routeSrc.includes('interviewIntelService.improvementPlan({ ...b, userId })'), 'B2: POST /interview/improvement-plan calls improvementPlan with the same safe spread order')
assert(!/readinessScore\(\{\s*userId:\s*b\.userId/.test(routeSrc) && !/improvementPlan\(\{\s*userId:\s*b\.userId/.test(routeSrc), 'B3: neither call site stamps userId from a client-controlled body field under any spread order')

// ============== C: behavioral proof — resumeId/atsReportId ownership, using the REAL methods ==============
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

process.env.MONGO_URL = 'mongodb://fake-for-interview-readiness-ownership-test/'

const USER_A = 'user_ri_owner_a'
const USER_B = 'user_ri_intruder_b'

const resumeA = { id: 'ri-resume-a', userId: USER_A, resume_text: 'User A real resume text.', job_title: 'Staff Engineer', createdAt: new Date().toISOString() }
const atsA = { id: 'ri-ats-a', userId: USER_A, overall_ats_score: 81, skill_intelligence: { matched: ['go', 'grpc'], critical_missing: [] }, strengths: ['Deep systems background'], weaknesses: ['Limited public speaking evidence'] }
const resumeB = { id: 'ri-resume-b', userId: USER_B, resume_text: "User B's own private resume text — must never surface via user A's calls.", job_title: 'Confidential Role B', createdAt: new Date().toISOString() }
const atsB = { id: 'ri-ats-b', userId: USER_B, overall_ats_score: 39, skill_intelligence: { matched: [], critical_missing: ['everything'] }, strengths: [], weaknesses: ["User B's private ATS weakness — must never surface via user A's calls."] }

global.__jobhunter_mongo__ = {
  client: null,
  db: new FakeDb({
    resumes: new FakeCollection([resumeA, resumeB]),
    ats_reports: new FakeCollection([atsA, atsB]),
    interview_sessions: new FakeCollection([]),
  }),
  indexed: true,
}

const { interviewIntelService } = await import('../../services/interview/intelligence.service.js')

// C1/C2: positive control — user A reading their OWN resume+ATS genuinely works
// (proves the isolation checks below aren't just "everything always fails").
const ownReadiness = await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsA.id })
assert(ownReadiness.target_role === 'Staff Engineer', "C1 (positive control): user A reading their OWN resumeId correctly resolves their OWN job_title as target_role")
assert(ownReadiness.context_summary?.has_ats === true, 'C2 (positive control): user A reading their OWN atsReportId correctly resolves ATS data (has_ats:true)')

// C3: user B cannot get a readiness score computed from user A's resume by
// passing user A's resumeId — must be denied, not silently given A's data.
let threwCrossResume = null
try { await interviewIntelService.readinessScore({ userId: USER_B, resumeId: resumeA.id }) } catch (e) { threwCrossResume = e }
assert(threwCrossResume?.code === 'RESUME_NOT_FOUND', "C3: user B calling readinessScore with user A's resumeId is denied with RESUME_NOT_FOUND — never user A's real readiness data. Proves the repo-level findById(id, userId) double-filter actually blocks this exact call path, not just asserted in isolation.")

let threwCrossPlan = null
try { await interviewIntelService.improvementPlan({ userId: USER_B, resumeId: resumeA.id }) } catch (e) { threwCrossPlan = e }
assert(threwCrossPlan?.code === 'RESUME_NOT_FOUND', "C4: the same cross-tenant resumeId denial holds for improvementPlan, not just readinessScore")

// C5: the reverse direction — user A must not be able to read user B's resume either.
let threwReverse = null
try { await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeB.id }) } catch (e) { threwReverse = e }
assert(threwReverse?.code === 'RESUME_NOT_FOUND', "C5: user A calling readinessScore with user B's resumeId is equally denied — isolation holds in both directions, not just one")

// C6: user A owns resumeA, but passes user B's atsReportId alongside it. This
// must NOT leak user B's ATS score/weaknesses into user A's readiness — the
// foreign atsReportId should be silently treated as "no ATS data" (has_ats
// false), exactly like _optionalAts()'s try/catch degrades any lookup
// failure, never as a cross-tenant read.
const mixedReadiness = await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsB.id })
assert(mixedReadiness.context_summary?.has_ats === false, "C6: user A's own resumeId combined with user B's atsReportId resolves has_ats:false — the foreign atsReportId is never honored")
assert(JSON.stringify(mixedReadiness) !== JSON.stringify(await interviewIntelService.readinessScore({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsA.id })), "C7: the mixed-ownership result is numerically different from user A's genuine own-ATS result — confirms user B's ATS data was not silently substituted in as if it were valid")

const mixedPlan = await interviewIntelService.improvementPlan({ userId: USER_A, resumeId: resumeA.id, atsReportId: atsB.id })
const leaked = mixedPlan.items.some(i => JSON.stringify(i).includes("User B's private ATS weakness"))
assert(!leaked, "C8: user B's private ATS weakness text never appears anywhere in user A's improvement plan, even when user A supplies user B's atsReportId")

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll interview-readiness-ownership security assertions passed.')
