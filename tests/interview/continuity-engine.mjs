// The continuity engine (services/interview/continuity-engine.js): after every answer it decides, with an
// explicit named reason, whether the conversation CONTINUES on the same topic (a follow-up) or BREAKS (the
// topic is finished and the interview moves on, with a short lead-in that rebuilds continuity). Every break
// point is an entry in BREAK_REASONS, so "where does it move on, and why" is always answerable, logged and tested.
// Pure and deterministic: no model call, no @/ imports.   node --no-warnings tests/interview/continuity-engine.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  START_REASONS, CONTINUE_REASONS, BREAK_REASONS, BRIDGE_KINDS, BRIDGES, THREAD_LIMITS, HR_THREAD_LIMIT,
  MAX_CLARIFICATIONS, MAX_REDIRECTS, WEAK_STREAK_LIMIT, TURN_LOG_CAP,
  threadLimitFor, followUpPoolFor, maxTotalTurnsFor, engineModeFrom,
  createThread, normalizeThread, recordAnswerInThread, recordFollowUpInThread, summarizeThread, anchorWasUsed,
  decideNextStep, planTurn, breakTopic, hookMove, bridgeKindForBreak, pickBridge, composeSpokenQuestion,
  buildTurnLogEntry, appendTurnLog, describeDecision, summarizeFlow, isCompletionReason,
} from '../../services/interview/continuity-engine.js'
import { validateBridge } from '../../services/interview/question-validator.js'
import { DEPTH_TIERS } from '../../services/interview/competency-matrix.js'

const t = createSuite('continuity-engine')

// ---- fixtures -------------------------------------------------------------------------------------------------
const A = (o = {}) => ({
  understanding: 'They described a fix.', evidence_quality: 'adequate', answer_kind: 'substantive', gaps: [], hooks: [],
  should_follow_up: false, follow_up_reason: '', follow_up_move: 'none', follow_up_anchor: null, follow_up_question: null,
  anchor_verified: false, candidate_question_detected: null, ...o,
})
const FU = (move, anchor, text = 'You mentioned the dedupe table: how did you keep it from growing without bound?') => ({
  should_follow_up: true, follow_up_move: move, follow_up_anchor: anchor, follow_up_question: text, anchor_verified: !!anchor,
})
const hook = (anchor, kind = 'decision') => ({ anchor, kind, why: 'worth probing' })
const CTX = { tier: 'senior', type: 'technical', followUpsUsed: 0, primaryTarget: 5, primaryAsked: 2, hasMoreCompetencies: true }
const T0 = () => createThread({ questionId: 'q1', competencyId: 'system_design', competencyLabel: 'System design', question: 'How did you design the settlement service?' })
/** The thread as the engine sees it: the current answer recorded, then the decision made. */
const decide = (analysis, thread = T0(), ctx = {}) => decideNextStep({ analysis, thread: recordAnswerInThread(thread, analysis), ...CTX, ...ctx })
/** A thread that already went through `n` probing follow-ups. */
const deepThread = (n, extra = {}) => {
  let th = T0()
  for (let i = 0; i < n; i += 1) {
    th = recordAnswerInThread(th, A())
    th = recordFollowUpInThread(th, { action: 'follow_up', move: i % 2 ? 'probe_gap' : 'drill_down', anchor: `point number ${i + 1} of the story`, counts_toward_pool: true })
  }
  return { ...th, ...extra }
}

t.section('the vocabulary of reasons')
{
  t.eq(START_REASONS, ['opening_question', 'new_competency'], 'two start reasons')
  t.eq([...CONTINUE_REASONS], ['follow_up_probe_gap', 'follow_up_drill_down', 'follow_up_challenge', 'follow_up_clarify_conflict', 'follow_up_redirect', 'follow_up_clarify_request'], 'six reasons to continue, one per move')
  t.eq([...BREAK_REASONS], ['thread_limit', 'competency_satisfied', 'no_hook', 'candidate_struggling', 'declined_to_answer', 'off_topic_repeat', 'analysis_unavailable', 'follow_up_invalid', 'total_budget', 'question_budget_reached', 'coverage_complete', 'recovered_from_error'], 'twelve named break points')
  t.ok(Object.isFrozen(BREAK_REASONS) && Object.isFrozen(CONTINUE_REASONS) && Object.isFrozen(START_REASONS), 'the lists cannot be changed at run time')
  t.ok(isCompletionReason('question_budget_reached') && isCompletionReason('coverage_complete'), 'two reasons end the whole interview')
  t.ok(!isCompletionReason('thread_limit') && !isCompletionReason('declined_to_answer') && !isCompletionReason('nonsense'), 'the others only end a topic')
  t.eq([...BRIDGE_KINDS], ['transition', 'declined', 'struggling', 'refocus'], 'four kinds of lead-in')
  t.eq(MAX_CLARIFICATIONS, 2, 'a candidate may ask what we meant twice per topic')
  t.eq(MAX_REDIRECTS, 1, 'a candidate is steered back once per topic')
  t.eq(WEAK_STREAK_LIMIT, 2, 'two thin answers in a row end a topic')
}

t.section('how many follow-ups a topic gets, by level')
{
  t.eq({ ...THREAD_LIMITS }, { entry: 1, junior: 1, mid: 2, senior: 2, lead: 3, manager: 3, director: 3, vp_executive: 3 }, 'the table')
  t.ok(DEPTH_TIERS.every((d) => Number.isInteger(THREAD_LIMITS[d.tier])), 'every depth tier of the competency matrix has a limit')
  for (const [tier, n] of Object.entries(THREAD_LIMITS)) t.eq(threadLimitFor({ tier, type: 'technical' }), n, `${tier} technical -> ${n}`)
  for (const type of ['behavioral', 'scenario']) t.eq(threadLimitFor({ tier: 'director', type }), 3, `director ${type} keeps its full depth`)
  t.eq(HR_THREAD_LIMIT, 1, 'an HR round never digs more than once')
  t.eq(threadLimitFor({ tier: 'director', type: 'hr' }), 1, 'director HR -> 1')
  t.eq(threadLimitFor({ tier: 'entry', type: 'hr' }), 1, 'entry HR -> 1')
  t.eq(threadLimitFor({ tier: 'nonsense', type: 'technical' }), 2, 'an unknown tier counts as mid')
  t.eq(threadLimitFor({}), 2, 'nothing known counts as mid')
  t.eq(threadLimitFor({ tier: 7, type: 'technical' }), 3, 'a numeric rank works (7 = executive)')
  t.eq(threadLimitFor({ tier: 0, type: 'technical' }), 1, 'rank 0 = entry')
  t.eq(threadLimitFor({ tier: 'Senior ', type: 'technical' }), 2, 'case and spaces do not matter')
  t.eq(threadLimitFor({ tier: 'vp executive', type: 'technical' }), 3, '"vp executive" with a space')
}

t.section('the follow-up pool for a whole interview')
{
  t.eq(followUpPoolFor(5), 4, '5 planned questions -> 4 follow-ups')
  t.eq(followUpPoolFor(3), 2, '3 -> 2')
  t.eq(followUpPoolFor(10), 8, '10 -> 8')
  t.eq(followUpPoolFor(1), 2, 'never fewer than 2')
  t.eq(followUpPoolFor(0), 2, 'zero planned still gets the minimum')
  t.eq(followUpPoolFor(undefined), 2, 'unknown gets the minimum')
  t.eq(followUpPoolFor('7'), 6, 'a numeric string is read')
  t.eq(maxTotalTurnsFor(5), 9, 'a 5-question interview is at most 9 turns')
  t.eq(maxTotalTurnsFor(3), 5, '3 -> 5')
  t.eq(maxTotalTurnsFor(10), 18, '10 -> 18')
}

t.section('which engine runs')
{
  t.eq(engineModeFrom({}), 'v2', 'default is the new engine')
  t.eq(engineModeFrom({ INTERVIEW_QUESTION_ENGINE: 'classic' }), 'classic', 'the kill switch')
  t.eq(engineModeFrom({ INTERVIEW_QUESTION_ENGINE: '  CLASSIC ' }), 'classic', 'case and spaces do not matter')
  t.eq(engineModeFrom({ INTERVIEW_QUESTION_ENGINE: 'v2' }), 'v2', 'v2 spelled out')
  t.eq(engineModeFrom({ INTERVIEW_QUESTION_ENGINE: 'banana' }), 'v2', 'an unknown value does not switch it off')
  t.eq(engineModeFrom(null), 'v2', 'no environment at all')
  t.eq(engineModeFrom(undefined), 'v2', 'undefined environment')
}

t.section('a topic (thread) and what it remembers')
{
  const th = T0()
  t.eq(th.id, 'q1', 'it is named after the first question of the topic')
  t.eq([th.competency_id, th.competency_label, th.depth, th.clarifications, th.redirects, th.weak_streak, th.turns], ['system_design', 'System design', 0, 0, 0, 0, 0], 'it starts empty')
  t.eq([th.moves, th.anchors], [[], []], 'no moves or anchors yet')
  t.ok(th.question.length > 0, 'it keeps the question text')
  t.eq(createThread({ question: 'x'.repeat(900) }).question.length, 300, 'a long question is trimmed to 300 characters')
  t.eq(createThread().id, null, 'an empty call still gives a usable thread')

  const a1 = recordAnswerInThread(th, A({ evidence_quality: 'weak' }))
  t.eq([a1.turns, a1.weak_streak, a1.last_evidence], [1, 1, 'weak'], 'a weak answer starts a streak')
  const a2 = recordAnswerInThread(a1, A({ evidence_quality: 'absent' }))
  t.eq(a2.weak_streak, 2, '"absent" counts as thin too')
  const a3 = recordAnswerInThread(a2, A({ evidence_quality: 'adequate' }))
  t.eq([a3.weak_streak, a3.turns], [0, 3], 'a good answer resets the streak')
  t.eq(recordAnswerInThread(th, A({ evidence_quality: 'adequate', answer_kind: 'vague' })).weak_streak, 1, 'a vague answer is thin even when rated adequate')
  t.eq(recordAnswerInThread(th, A({ evidence_quality: 'strong', answer_kind: 'partial' })).weak_streak, 0, 'a partial answer with strong evidence is not thin')
  t.eq(recordAnswerInThread(th, A({ evidence_quality: 'off_topic', answer_kind: 'off_topic' })).weak_streak, 1, 'off-topic is thin')
  t.eq(th.turns, 0, 'recording never changes the thread it was given (immutable)')

  const f = recordFollowUpInThread(th, { action: 'follow_up', move: 'drill_down', anchor: 'the dedupe table', counts_toward_pool: true })
  t.eq([f.depth, f.moves, f.anchors.length], [1, ['drill_down'], 1], 'a probing follow-up deepens the topic')
  const c = recordFollowUpInThread(th, { action: 'follow_up', move: 'clarify_request', anchor: null, counts_toward_pool: false })
  t.eq([c.depth, c.clarifications], [0, 1], 'a clarification does not deepen it')
  const r = recordFollowUpInThread(th, { action: 'follow_up', move: 'redirect', anchor: null, counts_toward_pool: false })
  t.eq([r.depth, r.redirects], [0, 1], 'neither does a redirect')
  t.eq(recordFollowUpInThread(th, { action: 'next_question', reason: 'thread_limit' }), th, 'a break leaves the thread as it was')

  const round = normalizeThread(JSON.parse(JSON.stringify(f)))
  t.eq(round, f, 'a thread survives being stored and read back')
  t.eq(normalizeThread(null).depth, 0, 'null normalises to an empty thread')
  t.eq(normalizeThread({ depth: 'lots', moves: 'x', anchors: [3, 'a'] }).depth, 0, 'garbage numbers become 0')
  t.eq(normalizeThread({ moves: 'x', anchors: [3, 'a'] }).anchors, ['a'], 'only text anchors are kept')
  t.eq(normalizeThread({ anchors: Array.from({ length: 40 }, (_, i) => `anchor ${i}`) }).anchors.length, 12, 'at most 12 anchors are kept')
}

t.section('anchors already used are not probed twice')
{
  const th = recordFollowUpInThread(T0(), { action: 'follow_up', move: 'drill_down', anchor: 'the dedupe table in Postgres', counts_toward_pool: true })
  t.ok(anchorWasUsed(th, 'the dedupe table in Postgres'), 'the same phrase')
  t.ok(anchorWasUsed(th, 'The Dedupe Table, in postgres!'), 'case and punctuation do not matter')
  t.ok(anchorWasUsed(th, 'dedupe table'), 'a shorter version of it')
  t.ok(anchorWasUsed(th, 'the dedupe tables'), 'a plural of it')
  t.ok(!anchorWasUsed(th, 'the retry path in the downstream service'), 'a different point is fine')
  t.ok(!anchorWasUsed(th, ''), 'an empty anchor is never "used"')
  t.ok(!anchorWasUsed(th, null), 'null is never "used"')
  t.ok(!anchorWasUsed(T0(), 'the dedupe table'), 'nothing is used on a fresh thread')
}

t.section('a thread described for the writer')
{
  t.eq(summarizeThread(T0()), '', 'nothing to say on a fresh thread')
  const th = recordFollowUpInThread(recordFollowUpInThread(T0(), { action: 'follow_up', move: 'drill_down', anchor: 'the dedupe table', counts_toward_pool: true }), { action: 'follow_up', move: 'probe_gap', anchor: 'the retry path', counts_toward_pool: true })
  const s = summarizeThread(th)
  t.ok(s.includes('drill_down') && s.includes('probe_gap'), 'it lists the moves already made')
  t.ok(s.includes('the dedupe table') && s.includes('the retry path'), 'and the points already probed')
  t.ok(s.split('\n').length <= 4, 'in a few lines')
  t.ok(s.length <= 500, 'and within 500 characters')
  t.eq(summarizeThread(null), '', 'null is safe')
}

t.section('moves a follow-up can make, and which hook leads to which')
{
  t.eq(hookMove('claim'), 'drill_down', 'claim')
  t.eq(hookMove('metric'), 'drill_down', 'metric')
  t.eq(hookMove('result'), 'drill_down', 'result')
  t.eq(hookMove('decision'), 'challenge', 'decision')
  t.eq(hookMove('tool'), 'challenge', 'tool')
  t.eq(hookMove('tradeoff'), 'challenge', 'tradeoff')
  t.eq(hookMove('conflict'), 'clarify_conflict', 'conflict')
  t.eq(hookMove('gap'), 'probe_gap', 'gap')
  t.eq(hookMove('nonsense'), 'drill_down', 'anything else digs deeper')
  t.eq(hookMove(undefined), 'drill_down', 'undefined too')
}

t.section('continue: a good answer with a good follow-up')
{
  for (const [move, reason] of [['drill_down', 'follow_up_drill_down'], ['probe_gap', 'follow_up_probe_gap'], ['challenge', 'follow_up_challenge'], ['clarify_conflict', 'follow_up_clarify_conflict']]) {
    const d = decide(A({ ...FU(move, 'the dedupe table') }))
    t.eq([d.action, d.reason, d.move, d.source, d.needs_text, d.counts_toward_pool], ['follow_up', reason, move, 'analysis', false, true], `${move} -> ${reason}`)
    t.ok(CONTINUE_REASONS.includes(d.reason), `${reason} is a named reason`)
  }
  const d = decide(A({ ...FU('drill_down', 'the dedupe table') }))
  t.eq(d.anchor, 'the dedupe table', 'the anchor travels with the decision')
  t.eq([d.limit, d.pool_left], [2, 4], 'and so do the limits it was judged against')
  t.eq(d.bridge_kind ?? null, null, 'a follow-up needs no lead-in')
  t.eq(decide(A({ ...FU('drill_down', null) })).action, 'follow_up', 'a follow-up without a verified anchor is still allowed (the question checker judges the text)')
  t.eq(decide(A({ should_follow_up: true, follow_up_move: 'none', follow_up_question: 'How did the dedupe table hold up under load?', evidence_quality: 'weak' })).move, 'probe_gap', 'no usable move: weak evidence -> probe the gap')
  t.eq(decide(A({ should_follow_up: true, follow_up_move: 'none', follow_up_question: 'How did the dedupe table hold up under load?', evidence_quality: 'strong' })).move, 'challenge', 'no usable move: strong evidence -> challenge')
  t.eq(decide(A({ should_follow_up: true, follow_up_move: 'none', follow_up_question: 'How did the dedupe table hold up under load?' })).move, 'drill_down', 'no usable move: otherwise drill down')
  t.eq(decide(A({ ...FU('redirect', 'the dedupe table') })).move, 'drill_down', 'a redirect proposed for a real answer is turned into a probing move')
  t.eq(decide(A({ ...FU('clarify_request', 'the dedupe table'), evidence_quality: 'weak' })).move, 'probe_gap', 'so is a clarify_request proposed for a real answer')
}

t.section('break: the follow-up limit for the level')
{
  const fu = A({ ...FU('drill_down', 'a brand new point') })
  const cases = [['entry', 0, 'follow_up'], ['entry', 1, 'next_question'], ['junior', 1, 'next_question'], ['mid', 1, 'follow_up'], ['mid', 2, 'next_question'], ['senior', 1, 'follow_up'], ['senior', 2, 'next_question'], ['lead', 2, 'follow_up'], ['lead', 3, 'next_question'], ['director', 2, 'follow_up'], ['director', 3, 'next_question'], ['vp_executive', 3, 'next_question']]
  for (const [tier, depth, want] of cases) {
    const d = decide(fu, deepThread(depth), { tier })
    t.eq(d.action, want, `${tier} at ${depth} follow-up(s) -> ${want}`)
    if (want === 'next_question') t.eq([d.reason, d.bridge_kind], ['thread_limit', 'transition'], `${tier}: the break is "thread_limit" with a neutral lead-in`)
  }
  t.eq(decide(fu, deepThread(1), { tier: 'director', type: 'hr' }).reason, 'thread_limit', 'an HR round stops after one')
  t.eq(decide(fu, deepThread(0), { tier: 'director', type: 'hr' }).action, 'follow_up', 'but gets that one')
  t.eq(decide(fu, deepThread(2), { tier: 'nonsense' }).reason, 'thread_limit', 'unknown tier: mid limit')
}

t.section('break: the follow-up pool for the whole interview is spent')
{
  const fu = A({ ...FU('drill_down', 'a brand new point') })
  t.eq(decide(fu, T0(), { followUpsUsed: 3 }).action, 'follow_up', '3 of 4 used: one left')
  const d = decide(fu, T0(), { followUpsUsed: 4 })
  t.eq([d.action, d.reason, d.bridge_kind], ['next_question', 'total_budget', 'transition'], '4 of 4 used -> total_budget')
  t.eq(decide(fu, T0(), { followUpsUsed: 9, primaryTarget: 5 }).reason, 'total_budget', 'more than the pool is still total_budget')
  t.eq(decide(fu, T0(), { followUpsUsed: 2, primaryTarget: 3 }).reason, 'total_budget', 'a 3-question interview has 2 follow-ups')
  t.eq(d.pool_left, 0, 'pool_left is reported')
  t.eq(decide(fu, deepThread(2), { followUpsUsed: 4 }).reason, 'thread_limit', 'the topic limit is checked before the pool')
}

t.section('break: the answer could not be analysed')
{
  const failed = { ...A(), analysis_meta: { method: 'failed', latency_ms: 20 } }
  const d = decide(failed)
  t.eq([d.action, d.reason, d.thread_break_reason, d.bridge_kind], ['next_question', 'analysis_unavailable', 'analysis_unavailable', 'transition'], 'a failed analysis ends the topic with its own reason and an ordinary lead-in')
  t.eq(bridgeKindForBreak('analysis_unavailable'), 'transition', 'the lead-in kind for it')
  const deep = decide({ ...failed, ...FU('drill_down', 'the dedupe table'), hooks: [hook('the dedupe table')] }, T0(), { tier: 'lead' })
  t.eq(deep.reason, 'analysis_unavailable', 'even a follow-up the failed analysis seems to offer is not trusted')
  for (const method of ['ai', 'ai_salvaged', 'skipped_blank', 'skipped_budget']) {
    t.ok(decide({ ...A(), analysis_meta: { method } }).reason !== 'analysis_unavailable', `an analysis that is ${method} is not a failure`)
  }
  t.ok(decide(A()).reason !== 'analysis_unavailable', 'an analysis with no meta is not a failure')
  const last = decide(failed, T0(), { primaryAsked: 5 })
  t.eq([last.action, last.reason, last.thread_break_reason], ['complete', 'question_budget_reached', 'analysis_unavailable'], 'on the last topic the interview ends, remembering why the topic stopped')
  t.eq(describeDecision({ action: 'next_question', reason: 'analysis_unavailable' }).includes('analysed'), true, 'and it is described in plain words')
}

t.section('break: the candidate declines to answer')
{
  const fu = FU('probe_gap', 'something they said')
  for (const o of [{}, fu, { evidence_quality: 'absent' }, { evidence_quality: 'strong' }]) {
    const d = decide(A({ answer_kind: 'declined', ...o }))
    t.eq([d.action, d.reason, d.bridge_kind], ['next_question', 'declined_to_answer', 'declined'], 'declined -> move on kindly, never press')
  }
  t.eq(decide(A({ answer_kind: 'declined' }), T0(), { followUpsUsed: 0, tier: 'director' }).reason, 'declined_to_answer', 'even a senior candidate is not pressed')
}

t.section('continue: the candidate asks what we meant (a clarification)')
{
  const base = A({ answer_kind: 'clarification_request', evidence_quality: 'absent', ...FU('clarify_request', null, 'Let me put it another way: what was the hardest part of keeping the ledger consistent?') })
  const d = decide(base)
  t.eq([d.action, d.reason, d.move, d.counts_toward_pool], ['follow_up', 'follow_up_clarify_request', 'clarify_request', false], 'we restate it')
  t.eq(decide(base, deepThread(2), { tier: 'senior' }).action, 'follow_up', 'even when the topic limit is reached')
  t.eq(decide(base, T0(), { followUpsUsed: 4 }).action, 'follow_up', 'and when the pool is spent')
  const once = recordFollowUpInThread(T0(), { action: 'follow_up', move: 'clarify_request', anchor: null, counts_toward_pool: false })
  t.eq(decide(base, once).action, 'follow_up', 'a second request is answered too')
  const twice = recordFollowUpInThread(once, { action: 'follow_up', move: 'clarify_request', anchor: null, counts_toward_pool: false })
  const d3 = decide(base, twice)
  t.eq([d3.action, d3.reason, d3.bridge_kind], ['next_question', 'candidate_struggling', 'struggling'], 'a third request ends the topic gently')
  t.eq(decide(A({ answer_kind: 'clarification_request', evidence_quality: 'absent' })).action, 'follow_up', 'with no text from the model the engine still continues (the caller writes the restatement)')
  t.eq(decide(A({ answer_kind: 'clarification_request', evidence_quality: 'absent' })).needs_text, true, '... and says the text is still needed')
}

t.section('continue once, then break: the candidate goes off topic')
{
  const off = A({ answer_kind: 'off_topic', evidence_quality: 'off_topic', ...FU('redirect', null, 'I want to bring us back to the settlement service: how did you keep the ledger consistent during the outage?') })
  const d = decide(off)
  t.eq([d.action, d.reason, d.move, d.counts_toward_pool], ['follow_up', 'follow_up_redirect', 'redirect', false], 'the first time we steer back')
  const once = recordFollowUpInThread(T0(), { action: 'follow_up', move: 'redirect', anchor: null, counts_toward_pool: false })
  const d2 = decide(off, once)
  t.eq([d2.action, d2.reason, d2.bridge_kind], ['next_question', 'off_topic_repeat', 'refocus'], 'the second time we move on')
  t.eq(decide(A({ answer_kind: 'candidate_question', evidence_quality: 'weak', ...FU('redirect', null, 'Happy to cover that at the end; for now, how did you keep the ledger consistent?') })).reason, 'follow_up_redirect', 'a question back to us is steered once')
  t.eq(decide(A({ answer_kind: 'candidate_question', evidence_quality: 'weak' }), once).reason, 'off_topic_repeat', 'and then we move on')
  t.eq(decide(A({ evidence_quality: 'off_topic' })).reason, 'follow_up_redirect', 'off-topic evidence alone also counts')
  t.eq(decide(off, deepThread(2)).action, 'follow_up', 'a redirect is not blocked by the topic limit')
}

t.section('break: the candidate is struggling')
{
  const weak = A({ evidence_quality: 'weak', answer_kind: 'partial', ...FU('probe_gap', 'something thin') })
  t.eq(decide(weak).action, 'follow_up', 'one thin answer: we ask once more')
  const afterOne = recordAnswerInThread(T0(), A({ evidence_quality: 'weak' }))
  const d = decide(weak, afterOne)
  t.eq([d.action, d.reason, d.bridge_kind], ['next_question', 'candidate_struggling', 'struggling'], 'two thin answers in a row -> move on gently')
  const recovered = recordAnswerInThread(recordAnswerInThread(T0(), A({ evidence_quality: 'weak' })), A({ evidence_quality: 'adequate' }))
  t.eq(decide(weak, recovered).action, 'follow_up', 'a good answer in between clears the streak (this one is thin again: streak of 1)')
  t.eq(decide(A({ evidence_quality: 'absent', ...FU('probe_gap', 'x') }), afterOne).reason, 'candidate_struggling', '"absent" counts')
  t.eq(decide(A({ answer_kind: 'vague', ...FU('probe_gap', 'x') }), afterOne).reason, 'candidate_struggling', '"vague" counts')
  t.eq(decide(weak, afterOne, { tier: 'lead' }).reason, 'candidate_struggling', 'level does not change this')
}

t.section('break: the competency has been shown')
{
  const strong = (extra = {}) => A({ evidence_quality: 'strong', ...extra })
  const deep1 = deepThread(1)
  const d = decide(strong({ ...FU('challenge', 'a brand new point') }), deep1)
  t.eq([d.action, d.reason, d.bridge_kind], ['next_question', 'competency_satisfied', 'transition'], 'strong evidence after a follow-up -> done with this topic')
  t.eq(decide(strong({ ...FU('challenge', 'a brand new point') }), T0()).action, 'follow_up', 'strong evidence on the first answer still gets one probing question')
  t.eq(decide(strong({ ...FU('clarify_conflict', 'the earlier number'), hooks: [hook('the earlier number', 'conflict')] }), deep1).action, 'follow_up', 'unless there is a conflict to settle')
  t.eq(decide(strong({ ...FU('drill_down', 'x'), hooks: [hook('x', 'decision')] }), deep1).reason, 'competency_satisfied', 'other hooks do not keep a satisfied topic open')
  t.eq(decide(A({ evidence_quality: 'adequate', ...FU('drill_down', 'a brand new point') }), deep1).action, 'follow_up', 'adequate evidence keeps probing (within the limit)')
}

t.section('break: nothing concrete to build on')
{
  const d = decide(A({ evidence_quality: 'weak' }))
  t.eq([d.action, d.reason, d.bridge_kind], ['next_question', 'no_hook', 'transition'], 'a thin answer with no hook and no follow-up -> no_hook')
  t.eq(decide(A({ evidence_quality: 'adequate' }), T0(), { tier: 'mid' }).reason, 'competency_satisfied', 'an adequate answer the model did not want to probe -> satisfied')
  t.eq(decide(A({ evidence_quality: 'strong' }), T0(), { tier: 'mid' }).reason, 'competency_satisfied', 'a strong one -> satisfied')
  t.eq(decide(A({ should_follow_up: true, follow_up_question: null, evidence_quality: 'weak' })).reason, 'no_hook', 'should_follow_up without text is the same as no follow-up')
  t.eq(decide(null).reason, 'no_hook', 'no analysis at all -> no_hook, never a crash')
  t.eq(decide(undefined).action, 'next_question', 'undefined analysis -> move on')
}

t.section('a point is never probed twice')
{
  const used = recordFollowUpInThread(T0(), { action: 'follow_up', move: 'drill_down', anchor: 'the dedupe table in Postgres', counts_toward_pool: true })
  const same = A({ ...FU('drill_down', 'the dedupe table') })
  const d = decide(same, used)
  t.eq([d.action, d.reason], ['next_question', 'no_hook'], 'the model asks about the same point again and there is nothing else -> no_hook')
  const other = A({ ...FU('drill_down', 'the dedupe table'), hooks: [hook('the dedupe table', 'decision'), hook('the retry path in the downstream service', 'gap')] })
  const d2 = decide(other, used)
  t.eq([d2.action, d2.source, d2.needs_text, d2.move], ['follow_up', 'hook', true, 'probe_gap'], 'but another unused hook is taken instead (its text still has to be written)')
  t.eq(d2.hook.anchor, 'the retry path in the downstream service', 'and the hook comes with the decision')
  t.eq(d2.anchor, 'the retry path in the downstream service', 'as its anchor')
}

t.section('proactive probing: a senior candidate is not let off after one answer')
{
  const hooked = (kind = 'decision', extra = {}) => A({ evidence_quality: 'adequate', hooks: [hook('we chose a dedupe table over a cache', kind)], anchor_verified: true, ...extra })
  const d = decide(hooked())
  t.eq([d.action, d.reason, d.source, d.needs_text, d.move, d.counts_toward_pool], ['follow_up', 'follow_up_challenge', 'hook', true, 'challenge', true], 'senior, first answer, a verified hook, no follow-up from the model -> we probe the hook')
  t.eq(d.hook.anchor, 'we chose a dedupe table over a cache', 'the hook comes with it')
  t.eq(decide(hooked('gap')).move, 'probe_gap', 'the move follows the hook kind')
  t.eq(decide(hooked('metric')).move, 'drill_down', 'a metric is drilled into')
  t.eq(decide(hooked('conflict')).move, 'clarify_conflict', 'a conflict is clarified')
  t.eq(decide(hooked(), T0(), { proactiveProbe: false }).reason, 'competency_satisfied', 'the switch turns it off')
  for (const tier of ['entry', 'junior', 'mid']) t.eq(decide(hooked(), T0(), { tier }).action, 'next_question', `${tier}: not asked for unprompted`)
  for (const tier of ['senior', 'lead', 'manager', 'director', 'vp_executive']) t.eq(decide(hooked(), T0(), { tier }).action, 'follow_up', `${tier}: asked for unprompted`)
  t.eq(decide(hooked(), deepThread(1)).action, 'next_question', 'only on the first answer of a topic')
  t.eq(decide(hooked(), T0(), { type: 'hr' }).action, 'next_question', 'never in an HR round')
  t.eq(decide(hooked('decision', { answer_kind: 'partial' })).action, 'next_question', 'only for a real (substantive) answer')
  t.eq(decide(hooked('decision', { evidence_quality: 'weak' })).action, 'next_question', 'and only when the evidence was adequate or strong')
  t.eq(decide(hooked('decision', { evidence_quality: 'strong' })).action, 'follow_up', 'strong evidence is probed too')
  t.eq(decide(A({ evidence_quality: 'adequate', hooks: [] })).reason, 'competency_satisfied', 'no hook, no probe')
  t.eq(decide(hooked(), T0(), { followUpsUsed: 4 }).reason, 'total_budget', 'the pool still applies')
}

t.section('after a break: the next question, or the end')
{
  const fu = A({ ...FU('drill_down', 'a brand new point') })
  const limit = deepThread(2)
  const mid = decide(fu, limit, { primaryAsked: 3 })
  t.eq([mid.action, mid.reason], ['next_question', 'thread_limit'], 'questions left and competencies left -> next question')
  const last = decide(fu, limit, { primaryAsked: 5 })
  t.eq([last.action, last.reason, last.thread_break_reason], ['complete', 'question_budget_reached', 'thread_limit'], 'the question budget is spent -> the interview ends, and we still know why the topic ended')
  const over = decide(fu, limit, { primaryAsked: 7 })
  t.eq(over.reason, 'question_budget_reached', 'past the budget is the same')
  const nothing = decide(fu, limit, { primaryAsked: 3, hasMoreCompetencies: false })
  t.eq([nothing.action, nothing.reason, nothing.thread_break_reason], ['complete', 'coverage_complete', 'thread_limit'], 'nothing left to cover -> the interview ends')
  const both = decide(fu, limit, { primaryAsked: 5, hasMoreCompetencies: false })
  t.eq(both.reason, 'question_budget_reached', 'both: the budget is named first')
  t.eq(decide(fu, T0(), { primaryAsked: 5, primaryTarget: 5 }).action, 'follow_up', 'the last question still gets its follow-ups')
  t.eq(decide(A({ answer_kind: 'declined' }), T0(), { primaryAsked: 5 }).thread_break_reason, 'declined_to_answer', 'declining the last question: the interview ends, the reason is kept')
  t.eq(decide(A({ answer_kind: 'declined' }), T0(), { primaryAsked: 5 }).bridge_kind ?? null, null, 'and there is no lead-in to a question that will not come')
  t.eq(decide(fu, limit, { primaryAsked: 3, primaryTarget: undefined }).action, 'next_question', 'an unknown budget does not end the interview')
}

t.section('never throws, always a usable decision')
{
  for (const bad of [null, undefined, {}, 4, 'x', [], { analysis: 4, thread: 'x' }]) {
    let d
    try { d = decideNextStep(bad) } catch (e) { d = { threw: String(e) } }
    t.ok(!d.threw, `decideNextStep(${JSON.stringify(bad)}) does not throw`)
    t.ok(['follow_up', 'next_question', 'complete'].includes(d.action), 'and returns a known action')
    t.ok(typeof d.reason === 'string' && d.reason.length > 0, 'with a reason')
  }
  const d = decideNextStep({ analysis: A({ ...FU('drill_down', 'x') }), thread: 'garbage', tier: 'senior', type: 'technical' })
  t.ok(['follow_up', 'next_question'].includes(d.action), 'a garbage thread is treated as an empty one')
  t.ok(BREAK_REASONS.includes(decide(A()).reason) || CONTINUE_REASONS.includes(decide(A()).reason), 'the reason is always from the published lists')
}

t.section('planTurn: one call that records the answer, decides and records the decision')
{
  let th = T0()
  const turn1 = planTurn({ analysis: A({ ...FU('drill_down', 'the dedupe table') }), thread: th, ...CTX })
  t.eq([turn1.decision.action, turn1.thread.turns, turn1.thread.depth, turn1.thread.moves], ['follow_up', 1, 1, ['drill_down']], 'first answer: a follow-up, and the thread has moved on')
  const turn2 = planTurn({ analysis: A({ ...FU('probe_gap', 'the retry path') }), thread: turn1.thread, ...CTX, followUpsUsed: 1 })
  t.eq([turn2.decision.action, turn2.thread.depth, turn2.thread.moves], ['follow_up', 2, ['drill_down', 'probe_gap']], 'second answer: another follow-up (senior allows two)')
  const turn3 = planTurn({ analysis: A({ ...FU('challenge', 'the shared key format') }), thread: turn2.thread, ...CTX, followUpsUsed: 2 })
  t.eq([turn3.decision.action, turn3.decision.reason], ['next_question', 'thread_limit'], 'third answer: the topic ends at the limit')
  t.eq(turn3.thread.depth, 2, 'and the thread is left alone')
  const same = planTurn({ analysis: A(), thread: th, ...CTX })
  t.eq(th.turns, 0, 'planTurn never changes the thread it was given')
  t.eq(same.thread.turns, 1, 'it returns a new one')
  t.eq(planTurn(null).decision.action, 'next_question', 'planTurn(null) is safe')
}

t.section('lead-ins that rebuild continuity')
{
  t.eq(bridgeKindForBreak('declined_to_answer'), 'declined', 'declined')
  t.eq(bridgeKindForBreak('candidate_struggling'), 'struggling', 'struggling')
  t.eq(bridgeKindForBreak('off_topic_repeat'), 'refocus', 'off topic')
  for (const r of ['thread_limit', 'competency_satisfied', 'no_hook', 'follow_up_invalid', 'total_budget', 'recovered_from_error']) t.eq(bridgeKindForBreak(r), 'transition', `${r} -> a neutral transition`)
  for (const r of ['question_budget_reached', 'coverage_complete']) t.eq(bridgeKindForBreak(r), null, `${r}: the interview is over, so no lead-in`)
  t.eq(bridgeKindForBreak('nonsense'), 'transition', 'unknown reasons get a neutral one')

  for (const kind of BRIDGE_KINDS) {
    const pool = BRIDGES[kind]
    t.ok(Array.isArray(pool) && pool.length >= 3, `${kind}: at least three wordings so it does not repeat`)
    t.eq(new Set(pool.map((b) => b.id)).size, pool.length, `${kind}: unique ids`)
    for (const b of pool) {
      const words = b.text.trim().split(/\s+/).length
      t.ok(words <= 25, `${b.id}: ${words} words (at most 25)`)
      t.ok(!b.text.includes('?'), `${b.id}: a statement, not a question`)
      t.ok(/[.!]$/.test(b.text), `${b.id}: ends with a full stop`)
      const v = validateBridge({ text: b.text, answerText: 'We added idempotency keys at the ledger write.', previousQuestion: 'How did you fix the duplicates?' })
      t.ok(v.ok, `${b.id}: the question checker accepts it`, JSON.stringify(v.issues))
      t.ok(!/\b(great|excellent|perfect|wonderful|fantastic|brilliant|amazing|awesome|impressive|correct|wrong|well done|good job)\b/i.test(b.text), `${b.id}: never praises or judges`)
    }
  }
  const a = pickBridge({ kind: 'transition', seed: 'session-1:3' })
  t.eq(pickBridge({ kind: 'transition', seed: 'session-1:3' }), a, 'the same seed gives the same lead-in')
  const seen = new Set(Array.from({ length: 40 }, (_, i) => pickBridge({ kind: 'transition', seed: `s:${i}` }).id))
  t.ok(seen.size >= 3, 'different seeds spread across the wordings')
  for (const kind of BRIDGE_KINDS) {
    for (let i = 0; i < 12; i += 1) {
      const first = pickBridge({ kind, seed: `x:${i}` })
      const next = pickBridge({ kind, seed: `x:${i}`, avoidId: first.id })
      t.ok(next.id !== first.id, `${kind}: avoiding "${first.id}" gives a different wording`)
    }
  }
  for (const kind of BRIDGE_KINDS) {
    const pool = BRIDGES[kind]
    const used = []
    for (let i = 0; i < pool.length; i += 1) {
      const pick = pickBridge({ kind, seed: `walk:${kind}:${i}`, avoidId: used[used.length - 1], avoidIds: used })
      t.ok(!used.includes(pick.id), `${kind}: wording ${i + 1} of ${pool.length} has not been used before`)
      used.push(pick.id)
    }
    t.eq(new Set(used).size, pool.length, `${kind}: a whole interview of breaks can use every wording once before any repeats`)
    const again = pickBridge({ kind, seed: 'again', avoidId: used[used.length - 1], avoidIds: used })
    t.ok(pool.some((b) => b.id === again.id) && again.id !== used[used.length - 1], `${kind}: when every wording has been used it starts over, but never with the last one`)
  }
  t.eq(pickBridge({ kind: 'declined', seed: 'z', avoidIds: 'not a list' }), pickBridge({ kind: 'declined', seed: 'z' }), 'a malformed avoid list is ignored')
  t.eq(pickBridge({ kind: 'transition', seed: 's:1', avoidIds: [] }), pickBridge({ kind: 'transition', seed: 's:1' }), 'an empty avoid list changes nothing')
  t.eq(pickBridge({ kind: 'nonsense', seed: 'a' }), null, 'an unknown kind gives nothing')
  t.eq(pickBridge({ kind: null }), null, 'no kind gives nothing')
  t.ok(pickBridge({ kind: 'declined' }).text.length > 0, 'no seed still works')

  t.eq(composeSpokenQuestion({ bridge: 'Thanks, that is clear.', core: 'How did you size the consumer group?' }), 'Thanks, that is clear. How did you size the consumer group?', 'the lead-in and the question become one spoken turn')
  t.eq(composeSpokenQuestion({ bridge: 'Understood,', core: 'How did you size the consumer group?' }), 'Understood. How did you size the consumer group?', 'a lead-in without a full stop gets one')
  t.eq(composeSpokenQuestion({ bridge: '  Okay.  ', core: '  How did you size it?  ' }), 'Okay. How did you size it?', 'spaces are tidied')
  t.eq(composeSpokenQuestion({ bridge: '', core: 'How did you size it?' }), 'How did you size it?', 'no lead-in: the bare question')
  t.eq(composeSpokenQuestion({ bridge: null, core: 'How did you size it?' }), 'How did you size it?', 'null lead-in: the bare question')
  t.eq(composeSpokenQuestion({ bridge: 'Okay.', core: '' }), '', 'no question: nothing is spoken')
  t.eq(composeSpokenQuestion(null), '', 'null is safe')
}

t.section('the record of each turn')
{
  const decision = decide(A({ ...FU('drill_down', 'the dedupe table') }))
  const entry = buildTurnLogEntry({ n: 3, questionId: 'q9', competencyId: 'system_design', kind: 'follow_up', answerKind: 'substantive', evidence: 'adequate', decision, method: 'ai', bridgeId: null, issues: 'repetitive_opening:warn' })
  t.eq(entry.n, 3, 'turn number')
  t.eq([entry.question_id, entry.competency_id, entry.kind, entry.answer_kind, entry.evidence], ['q9', 'system_design', 'follow_up', 'substantive', 'adequate'], 'what was answered')
  t.eq([entry.action, entry.reason, entry.move], ['follow_up', 'follow_up_drill_down', 'drill_down'], 'what was decided and why')
  t.eq([entry.method, entry.issues], ['ai', 'repetitive_opening:warn'], 'how the question was made and what the checker said')
  t.ok(typeof entry.at === 'string' && !Number.isNaN(Date.parse(entry.at)), 'when')
  const text = JSON.stringify(entry)
  t.ok(!text.includes('dedupe') && !text.includes('You mentioned'), 'the record holds no answer text and no question text')
  const brk = buildTurnLogEntry({ n: 4, decision: decide(A({ answer_kind: 'declined' })), bridgeId: 'declined_1' })
  t.eq([brk.action, brk.reason, brk.bridge], ['next_question', 'declined_to_answer', 'declined_1'], 'a break records its reason and the lead-in used')
  const done = buildTurnLogEntry({ n: 5, decision: decide(A(), deepThread(2), { primaryAsked: 5 }) })
  t.ok(done.action === 'complete' && done.thread_break, 'a completion records why the last topic ended too')
  t.eq(buildTurnLogEntry({}).n, 0, 'an empty call gives a usable record')
  t.ok(!('analysis' in entry) && !('ms' in entry), 'how the answer was understood and how long the turn took are recorded only when given')
  const timed = buildTurnLogEntry({ n: 6, decision, analysisMethod: 'ai_salvaged', ms: 1234.6 })
  t.eq([timed.analysis, timed.ms], ['ai_salvaged', 1235], 'how the answer was understood, and the time the turn took in whole milliseconds')
  t.ok(!('analysis' in buildTurnLogEntry({ n: 1, decision, analysisMethod: '' })) && !('ms' in buildTurnLogEntry({ n: 1, decision, ms: -5 })) && !('ms' in buildTurnLogEntry({ n: 1, decision, ms: 'fast' })), 'an empty method or a nonsense time is left out')

  let log = []
  for (let i = 1; i <= TURN_LOG_CAP + 25; i += 1) log = appendTurnLog(log, { n: i })
  t.eq(log.length, TURN_LOG_CAP, `the record is capped at ${TURN_LOG_CAP}`)
  t.eq([log[0].n, log[log.length - 1].n], [26, TURN_LOG_CAP + 25], 'the oldest are dropped')
  t.eq(appendTurnLog(null, { n: 1 }).length, 1, 'a missing log starts a new one')
  t.eq(appendTurnLog([{ n: 1 }], null).length, 1, 'a missing entry changes nothing')

  const flow = summarizeFlow([
    { n: 1, kind: 'primary', action: 'follow_up', reason: 'follow_up_drill_down' },
    { n: 2, kind: 'follow_up', action: 'follow_up', reason: 'follow_up_probe_gap' },
    { n: 3, kind: 'follow_up', action: 'next_question', reason: 'thread_limit' },
    { n: 4, kind: 'primary', action: 'next_question', reason: 'declined_to_answer' },
    { n: 5, kind: 'primary', action: 'complete', reason: 'question_budget_reached', thread_break: 'competency_satisfied' },
  ])
  t.eq(flow.turns, 5, 'turns')
  t.eq(flow.follow_ups, 2, 'follow-ups asked')
  t.eq(flow.topics_closed, 3, 'topics closed (a completion closes the last one)')
  t.eq(flow.breaks, { thread_limit: 1, declined_to_answer: 1, competency_satisfied: 1 }, 'where the topics ended, by reason')
  t.eq(flow.ended_by, 'question_budget_reached', 'and what ended the interview')
  const withOpening = summarizeFlow([{ n: 0, action: 'start', reason: 'opening_question' }, { n: 1, action: 'follow_up', reason: 'follow_up_drill_down' }, { n: 2, action: 'complete', reason: 'coverage_complete', thread_break: 'competency_satisfied' }])
  t.eq(withOpening.turns, 2, 'the opening entry is not a turn: nothing had been answered yet')
  t.eq(summarizeFlow([{ n: 0, action: 'start', reason: 'opening_question' }]), { turns: 0, follow_ups: 0, topics_closed: 0, breaks: {}, ended_by: null }, 'a log with only the opening is an empty flow')
  t.eq(summarizeFlow([]), { turns: 0, follow_ups: 0, topics_closed: 0, breaks: {}, ended_by: null }, 'an empty record')
  t.eq(summarizeFlow(null).turns, 0, 'null is safe')

  t.ok(describeDecision(decision).length > 10, 'a continue decision is described')
  for (const r of [...BREAK_REASONS, ...CONTINUE_REASONS]) {
    const text = describeDecision({ action: CONTINUE_REASONS.includes(r) ? 'follow_up' : 'next_question', reason: r })
    t.ok(typeof text === 'string' && text.length > 10 && !text.includes('undefined'), `${r} has a plain-language description`)
  }
  t.ok(describeDecision(null).length > 0, 'null is described too')
}

t.section('breakTopic: the caller ends the topic itself (a follow-up could not be written, or something failed)')
{
  const base = { ...CTX, thread: deepThread(1) }
  for (const reason of ['follow_up_invalid', 'recovered_from_error']) {
    const d = breakTopic(base, reason)
    t.eq([d.action, d.reason, d.thread_break_reason], ['next_question', reason, reason], `${reason}: the topic ends and the interview moves on`)
    t.eq(d.bridge_kind, 'transition', `${reason}: with an ordinary lead-in`)
    t.eq([d.move, d.anchor, d.source, d.needs_text, d.counts_toward_pool], [null, null, null, false, false], `${reason}: nothing is asked about this topic any more`)
    t.eq([d.limit, d.pool_left], [2, 4], `${reason}: the limits are reported as for any decision`)
  }
  const full = breakTopic({ ...base, primaryAsked: 5 }, 'follow_up_invalid')
  t.eq([full.action, full.reason, full.thread_break_reason, full.bridge_kind], ['complete', 'question_budget_reached', 'follow_up_invalid', null], 'when the planned questions are used up the interview ends, remembering where the topic stopped')
  const covered = breakTopic({ ...base, hasMoreCompetencies: false }, 'recovered_from_error')
  t.eq([covered.action, covered.reason, covered.thread_break_reason], ['complete', 'coverage_complete', 'recovered_from_error'], 'with nothing left to cover the interview ends')
  t.eq(breakTopic(base, 'made_up_reason').reason, 'recovered_from_error', 'an unknown reason is treated as a recovered error, never passed through')
  t.eq(breakTopic(base).reason, 'recovered_from_error', 'a missing reason too')
  t.eq(breakTopic(null, 'follow_up_invalid').action, 'next_question', 'null input is safe')
  for (const r of BREAK_REASONS) {
    const d = breakTopic(base, r)
    t.ok(BREAK_REASONS.includes(d.reason) && (d.action === 'next_question' ? d.thread_break_reason === r : true), `${r}: gives a valid decision`)
  }
  // identical to what decideNextStep reports when it breaks for the same reason
  const viaDecide = decide(A({ answer_kind: 'declined', evidence_quality: 'absent' }), T0(), {})
  const viaBreak = breakTopic({ ...CTX, thread: recordAnswerInThread(T0(), A({ answer_kind: 'declined', evidence_quality: 'absent' })) }, 'declined_to_answer')
  t.eq(viaBreak, viaDecide, 'the same shape and values decideNextStep gives when it breaks for that reason')
  t.eq(describeDecision(breakTopic(base, 'follow_up_invalid')).length > 10, true, 'and the break is described in plain language')
}

t.finish()
