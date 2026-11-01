#!/usr/bin/env node
// Standalone smoke test for services/interview/interview.service.js's
// toPublicSessionView() -- Part C's client-privacy boundary (governing
// directive: conversation memory's narrative strengths/weaknesses/
// contradictions must NEVER reach the client mid-session -- see
// competency-coverage.js's own header for why this matters).
//
// interview.service.js as a whole genuinely orchestrates a live Mongo
// repository, the AI provider registry, career-graph/company-intelligence
// lookups, and a dynamic notifications-service import -- exactly the kind
// of live-infra-dependent surface this codebase deliberately does NOT
// plain-node-smoke-test (see e.g. interview-orchestrator.js's own header:
// every module THIS file composes is already independently, comprehensively
// smoke-tested with fake, deterministic AI responses). toPublicSessionView()
// is the one piece of genuinely new logic in this file that is both pure
// (zero I/O, zero AI call) and safety-critical, so it alone is exported and
// tested directly here. The rest of interview.service.js's new wiring
// (startSession()/evaluateAnswer() calling into the orchestrator) is
// exercised end-to-end, through the actual live flow, by priority K's
// simulated interview tests -- not here.
//
// This module IS reachable under plain `node` (unlike a pure zero-`@/`-import
// module) via scripts/lib/at-alias-loader.mjs, the same test-only loader
// hook that already lets smoke-test-recording-service.mjs run
// recording.service.js's real, unmodified code outside Next.js. Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-interview-service.mjs
import { toPublicSessionView } from '../services/interview/interview.service.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// A fully-populated Part C session document, shaped exactly as
// interview.service.js's startSession()/evaluateAnswer() actually persist
// one (see that file for the authoritative field list).
function makeLiveSession(overrides = {}) {
  return {
    id: 'session-1', userId: 'user-1', type: 'behavioral',
    target_role: 'Software Engineer', target_company: 'Acme Corp', job_description: 'Build things.',
    difficulty: 'medium', questions: [], answers: [{ questionId: 'q1', answer: 'I did X.', evaluation: { overall_score: 80 }, answeredAt: '2026-01-01T00:00:00.000Z' }],
    status: 'in_progress', readiness_score: null,
    role_profile: { role: 'Software Engineer', role_family: { label: 'Engineering' } },
    company_brief: { interview_style: 'Panel-based' },
    mode: 'audio', video_presence: null,
    competency_plan: { role_family: 'Engineering', type: 'behavioral', depth_tier: 'senior', competencies: [{ id: 'ownership', label: 'Ownership', description: 'Full sensitive description text', goodEvidence: 'Full sensitive evidence text' }] },
    coverage: {
      items: {
        ownership: { id: 'ownership', label: 'Ownership', status: 'partial', best_evidence_quality: 'adequate', turns: [{ questionId: 'q1', evidence_quality: 'adequate', isFollowUp: false, at: '2026-01-01T00:00:00.000Z' }] },
      },
      order: ['ownership'], createdAt: '2026-01-01T00:00:00.000Z',
    },
    memory: {
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
      claims: [], achievements: [], metrics: [], projects: [], companies: [], responsibilities: [],
      leadership_examples: [],
      strengths: [{ id: 's1', text: 'SECRET-STRENGTH-MARKER', competency: 'ownership' }],
      weaknesses: [{ id: 'w1', text: 'SECRET-WEAKNESS-MARKER', competency: 'ownership' }],
      contradictions: [{ id: 'c1', description: 'SECRET-CONTRADICTION-MARKER' }],
      unanswered_items: [], follow_up_opportunities: [], candidate_questions: [], evidence: [], important_statements: [],
    },
    turn_state: {
      state: 'FOLLOW_UP_DECISION',
      history: [{ state: 'INTRO', enteredAt: '2026-01-01T00:00:00.000Z' }, { state: 'SECRET-HISTORY-MARKER', enteredAt: '2026-01-01T00:00:01.000Z' }],
      updatedAt: '2026-01-01T00:00:01.000Z',
    },
    persona: { character: { displayName: 'Amara O.' }, communicationStyle: 'warm and conversational' },
    interview_number: 3, question_count_target: 5,
    resume_text: 'SECRET-RESUME-TEXT-MARKER',
    current_question: { id: 'q2', question: 'Tell me about a time...', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
    primary_questions_asked_count: 1,
    asked_question_texts: ['Tell me about a time...'],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:01.000Z',
    ...overrides,
  }
}

function section1() {
  console.log('\n-- Section 1: toPublicSessionView() strips server-only / narrative-evaluative state --')
  const session = makeLiveSession()
  const view = toPublicSessionView(session)

  assert(view.memory === undefined, 'raw conversation memory is stripped entirely -- never reaches the client')
  assert(JSON.stringify(view).includes('SECRET-STRENGTH-MARKER') === false, 'a narrative strength buried in memory never appears anywhere in the public view')
  assert(JSON.stringify(view).includes('SECRET-WEAKNESS-MARKER') === false, 'a narrative weakness buried in memory never appears anywhere in the public view')
  assert(JSON.stringify(view).includes('SECRET-CONTRADICTION-MARKER') === false, 'a narrative contradiction buried in memory never appears anywhere in the public view')

  assert(view.competency_plan === undefined, 'the full competency plan (implementation detail) is stripped')
  assert(JSON.stringify(view).includes('Full sensitive description text') === false, 'a competency library description embedded in the plan never leaks via the public view')

  assert(view.resume_text === undefined, 'the cached raw resume text is stripped')
  assert(JSON.stringify(view).includes('SECRET-RESUME-TEXT-MARKER') === false, 'resume text never appears anywhere in the public view')

  assert(JSON.stringify(view).includes('SECRET-HISTORY-MARKER') === false, 'raw turn-state history entries never leak into the public view')
}

function section2() {
  console.log('\n-- Section 2: toPublicSessionView() transforms coverage/turn_state via their purpose-built safe views --')
  const session = makeLiveSession()
  const view = toPublicSessionView(session)

  assert(view.coverage && typeof view.coverage.total === 'number', 'coverage is replaced with an aggregate view (toPublicCoverageView shape)')
  assert(view.coverage.total === 1 && view.coverage.partial === 1, 'the aggregate coverage counts are correct for the fixture (1 competency, partial)')
  assert(view.coverage.items === undefined, 'the coverage view never includes the raw per-competency items map')

  assert(view.turn_state && view.turn_state.state === 'FOLLOW_UP_DECISION', 'turn_state.state is preserved')
  assert(typeof view.turn_state.description === 'string' && view.turn_state.description.length > 0, 'turn_state carries a human-readable description (describeState())')
  assert(view.turn_state.history === undefined, 'the turn_state view never includes the raw history array')
}

function section3() {
  console.log('\n-- Section 3: toPublicSessionView() passes through everything client-safe, unchanged --')
  const session = makeLiveSession()
  const view = toPublicSessionView(session)

  assert(view.id === 'session-1' && view.userId === 'user-1', 'identity fields pass through unchanged')
  assert(view.type === 'behavioral' && view.target_role === 'Software Engineer' && view.target_company === 'Acme Corp', 'session-config fields pass through unchanged')
  assert(view.role_profile?.role === 'Software Engineer', 'role_profile passes through unchanged (already client-safe, non-evaluative)')
  assert(view.company_brief?.interview_style === 'Panel-based', 'company_brief passes through unchanged')
  assert(view.persona?.character?.displayName === 'Amara O.', 'persona passes through unchanged (needed for interviewer presentation)')
  assert(view.current_question?.id === 'q2', 'current_question passes through unchanged (the client must see the question to answer it)')
  assert(Array.isArray(view.answers) && view.answers.length === 1, 'the answers/feedback transcript passes through unchanged')
  assert(view.interview_number === 3 && view.primary_questions_asked_count === 1, 'other additive Part C bookkeeping fields pass through unchanged')
}

function section4() {
  console.log('\n-- Section 4: toPublicSessionView() degrades gracefully for a pre-Part-C legacy session --')
  // A session created before this rebuild has NONE of the Part C fields --
  // this must never throw, and coverage/turn_state must land on an
  // explicit, safe null rather than undefined or a crash.
  const legacy = {
    id: 'legacy-1', userId: 'user-1', type: 'behavioral',
    target_role: 'Software Engineer', target_company: null, job_description: null,
    difficulty: 'medium', questions: [{ id: 'q1', question: 'Tell me about yourself.' }], answers: [],
    status: 'in_progress', readiness_score: null, role_profile: null, company_brief: null,
    mode: 'audio', video_presence: null,
  }
  let view
  try { view = toPublicSessionView(legacy) } catch (e) { assert(false, 'toPublicSessionView() never throws on a legacy session', e?.stack || e) }
  assert(view && view.id === 'legacy-1', 'a legacy session still passes through its own real fields')
  assert(view.coverage === null, 'coverage lands on an explicit null (not undefined, not a crash) when never persisted')
  assert(view.turn_state === null, 'turn_state lands on an explicit null (not undefined, not a crash) when never persisted')
  assert(Array.isArray(view.questions) && view.questions.length === 1, 'the legacy fixed-array questions field is untouched')
}

function section5() {
  console.log('\n-- Section 5: toPublicSessionView() null/undefined input --')
  assert(toPublicSessionView(null) === null, 'null input returns null (used by getSession() when a session does not exist)')
  assert(toPublicSessionView(undefined) === undefined, 'undefined input returns undefined, never throws')
}

function section6() {
  console.log('\n-- Section 6: toPublicSessionView() hides the question engine v2 state --')
  const session = makeLiveSession({
    engine_version: 2,
    engine_seed: 'SECRET-SEED-MARKER',
    dossier: { has_data: true, current_employer: 'SECRET-DOSSIER-EMPLOYER-MARKER', roles: [{ title: 'Engineer', company: 'SECRET-DOSSIER-COMPANY-MARKER' }] },
    depth_calibration: { tier: 'senior', note: 'SECRET-CALIBRATION-NOTE-MARKER' },
    thread: { id: 'q2', competency_id: 'ownership', depth: 1, anchors: ['SECRET-ANCHOR-MARKER'] },
    turn_log: [{ n: 1, action: 'follow_up', reason: 'follow_up_drill_down', issues: 'SECRET-LOG-MARKER' }],
    flow_summary: { turns: 1, follow_ups: 1, topics_closed: 0, breaks: {}, ended_by: null, note: 'SECRET-FLOW-MARKER' },
    follow_ups_used: 2,
    current_question: { id: 'q2', question: 'Thanks. Tell me about a time...', core_question: 'Tell me about a time...', bridge: 'Thanks.', thread_id: 'q2', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
  })
  const view = toPublicSessionView(session)
  const json = JSON.stringify(view)
  for (const marker of ['SECRET-SEED-MARKER', 'SECRET-DOSSIER-EMPLOYER-MARKER', 'SECRET-DOSSIER-COMPANY-MARKER', 'SECRET-CALIBRATION-NOTE-MARKER', 'SECRET-ANCHOR-MARKER', 'SECRET-LOG-MARKER', 'SECRET-FLOW-MARKER']) {
    assert(!json.includes(marker), `${marker} never appears in the public view`)
  }
  assert(view.dossier === undefined && view.depth_calibration === undefined && view.thread === undefined && view.turn_log === undefined && view.flow_summary === undefined && view.engine_seed === undefined, 'the v2 engine fields are removed, not blanked')
  assert(view.engine_version === 2, 'the engine version passes through (harmless, and lets the client know which behaviour to expect)')
  assert(view.current_question?.question === 'Thanks. Tell me about a time...' && view.current_question?.bridge === 'Thanks.', 'the spoken question (lead-in included) reaches the client')
  assert(view.follow_ups_used === 2, 'the follow-up count is a plain number and passes through')
  assert(view.memory === undefined && JSON.stringify(view).includes('SECRET-STRENGTH-MARKER') === false, 'the existing protections still hold on a v2 session')
}

function run() {
  section1()
  section2()
  section3()
  section4()
  section5()
  section6()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll interview-service assertions passed.')
}

run()
