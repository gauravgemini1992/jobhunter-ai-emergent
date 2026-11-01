// The continuity engine: the part of the interview that decides, after every answer, whether the conversation
// CONTINUES on the same topic (a follow-up) or BREAKS (the topic is finished, the interview moves on and a short
// lead-in rebuilds continuity). Every decision carries a named reason, so "where does it move on, and why" is
// always answerable, logged and tested -- there is no implicit "the model felt like it".
//
//   topic (a "thread") = one first question plus the follow-ups asked on it
//   continue reasons   = CONTINUE_REASONS  (one per kind of follow-up)
//   break reasons      = BREAK_REASONS     (the break points: why the topic ended, or the interview ended)
//
// Break points, in the order they are checked:
//   analysis_unavailable   the answer could not be analysed (the model was down): nothing is known about it, so
//                          nothing can be built on it -- move on rather than guess
//   declined_to_answer     the candidate chose not to answer: move on kindly, never press
//   (clarification)        the candidate asked what we meant: restate it (up to twice), then candidate_struggling
//   off_topic_repeat       steered back once already and still off topic
//   candidate_struggling   two thin answers in a row (or three requests to clarify): stop grinding
//   thread_limit           the follow-up limit for this level was reached (see THREAD_LIMITS)
//   total_budget           the interview's pool of follow-ups is spent
//   competency_satisfied   strong evidence after a follow-up, or an adequate answer the model did not want to probe
//   no_hook                nothing concrete in the answer left to build a question on
//   follow_up_invalid      (decided by the caller) the follow-up failed the question checker twice and no grounded
//                          one could be built
//   recovered_from_error   (decided by the caller) something unexpected failed and the interview carried on anyway
//   question_budget_reached / coverage_complete   the interview itself is over
//
// A senior candidate is not let off after one answer: when the model offers no follow-up but the answer contains a
// verified hook (a decision, a number, a trade-off ...), the engine asks for it ("proactive probing", senior and up).
//
// Pure and deterministic: no model call, no @/ imports; loads under plain `node`. Tests:
// tests/interview/continuity-engine.mjs
import { DEPTH_TIERS } from './competency-matrix.js'
import { tierRankOf } from './question-validator.js'
import { contentTokensOf, stemOf, compactKey, hashSeed } from './text-utils.js'

export const START_REASONS = Object.freeze(['opening_question', 'new_competency'])
export const CONTINUE_REASONS = Object.freeze([
  'follow_up_probe_gap', 'follow_up_drill_down', 'follow_up_challenge', 'follow_up_clarify_conflict', 'follow_up_redirect', 'follow_up_clarify_request',
])
export const BREAK_REASONS = Object.freeze([
  'thread_limit', 'competency_satisfied', 'no_hook', 'candidate_struggling', 'declined_to_answer', 'off_topic_repeat',
  'analysis_unavailable', 'follow_up_invalid', 'total_budget', 'question_budget_reached', 'coverage_complete', 'recovered_from_error',
])
const COMPLETION_REASONS = new Set(['question_budget_reached', 'coverage_complete'])
/** True for the two reasons that end the whole interview (the others only end a topic). */
export const isCompletionReason = (reason) => COMPLETION_REASONS.has(reason)

export const BRIDGE_KINDS = Object.freeze(['transition', 'declined', 'struggling', 'refocus'])

/** How many probing follow-ups one topic may get, by depth tier. */
export const THREAD_LIMITS = Object.freeze({ entry: 1, junior: 1, mid: 2, senior: 2, lead: 3, manager: 3, director: 3, vp_executive: 3 })
export const HR_THREAD_LIMIT = 1
export const MAX_CLARIFICATIONS = 2
export const MAX_REDIRECTS = 1
export const WEAK_STREAK_LIMIT = 2
export const TURN_LOG_CAP = 80
/** Proactive probing starts at this depth rank (3 = senior). */
const PROACTIVE_MIN_RANK = 3
const PROBING_MOVES = Object.freeze(['drill_down', 'probe_gap', 'challenge', 'clarify_conflict'])
const THIN_EVIDENCE = new Set(['weak', 'absent', 'off_topic'])
const THIN_KINDS = new Set(['vague', 'off_topic', 'declined'])
const MAX_ANCHORS_KEPT = 12

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const toInt = (v) => {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
  return Number.isFinite(n) ? Math.round(n) : null
}
const text = (v) => (typeof v === 'string' ? v.trim() : '')

// ---------------------------------------------------------------------------------------------------------------
// Limits and the engine switch
// ---------------------------------------------------------------------------------------------------------------

/** The follow-up limit for one topic. An HR round never digs more than once; an unknown level counts as mid. */
export function threadLimitFor({ tier, type } = {}) {
  if (type === 'hr') return HR_THREAD_LIMIT
  const rank = tierRankOf(tier)
  return THREAD_LIMITS[DEPTH_TIERS[rank]?.tier] ?? THREAD_LIMITS.mid
}

/** Follow-ups the whole interview may spend: 80% of the planned questions, never fewer than 2. */
export function followUpPoolFor(primaryTarget) {
  const n = toInt(primaryTarget)
  return Math.max(2, Math.round(Math.max(0, n ?? 0) * 0.8))
}

/** The most turns an interview can run: the planned questions plus the follow-up pool. */
export function maxTotalTurnsFor(primaryTarget) {
  return Math.max(0, toInt(primaryTarget) ?? 0) + followUpPoolFor(primaryTarget)
}

/** 'classic' only when INTERVIEW_QUESTION_ENGINE says so (the kill switch); anything else is the new engine. */
export function engineModeFrom(env) {
  const v = isObj(env) ? text(env.INTERVIEW_QUESTION_ENGINE).toLowerCase() : ''
  return v === 'classic' ? 'classic' : 'v2'
}

// ---------------------------------------------------------------------------------------------------------------
// A topic (thread) and what it remembers
// ---------------------------------------------------------------------------------------------------------------

function makeThread(f) {
  return {
    id: f.id ?? null,
    competency_id: f.competency_id ?? null,
    competency_label: f.competency_label ?? null,
    question: typeof f.question === 'string' ? f.question.slice(0, 300) : '',
    depth: f.depth || 0,
    clarifications: f.clarifications || 0,
    redirects: f.redirects || 0,
    weak_streak: f.weak_streak || 0,
    turns: f.turns || 0,
    moves: Array.isArray(f.moves) ? f.moves : [],
    anchors: Array.isArray(f.anchors) ? f.anchors : [],
    last_evidence: f.last_evidence ?? null,
  }
}

/** A new topic, opened by `question`. */
export function createThread({ questionId, competencyId, competencyLabel, question } = {}) {
  return makeThread({ id: questionId ?? null, competency_id: competencyId ?? null, competency_label: competencyLabel ?? null, question })
}

const count = (v) => Math.max(0, toInt(v) ?? 0)

/** A thread read back from storage (or anything else): always a complete, safe thread. */
export function normalizeThread(raw) {
  const r = isObj(raw) ? raw : {}
  return makeThread({
    id: typeof r.id === 'string' || typeof r.id === 'number' ? r.id : null,
    competency_id: typeof r.competency_id === 'string' ? r.competency_id : null,
    competency_label: typeof r.competency_label === 'string' ? r.competency_label : null,
    question: r.question,
    depth: count(r.depth),
    clarifications: count(r.clarifications),
    redirects: count(r.redirects),
    weak_streak: count(r.weak_streak),
    turns: count(r.turns),
    moves: (Array.isArray(r.moves) ? r.moves : []).filter((m) => typeof m === 'string').slice(-24),
    anchors: (Array.isArray(r.anchors) ? r.anchors : []).filter((a) => typeof a === 'string' && a.trim()).slice(-MAX_ANCHORS_KEPT),
    last_evidence: typeof r.last_evidence === 'string' ? r.last_evidence : null,
  })
}

const isThin = (a) => THIN_EVIDENCE.has(a.evidence_quality) || THIN_KINDS.has(a.answer_kind)

/**
 * The thread after the candidate's answer: one more turn, and the run of thin answers extended or cleared. A request
 * to clarify says nothing about the candidate's knowledge, so it leaves the run alone.
 */
export function recordAnswerInThread(thread, analysis) {
  const th = normalizeThread(thread)
  const a = isObj(analysis) ? analysis : {}
  if (a.answer_kind === 'clarification_request') return makeThread({ ...th, turns: th.turns + 1 })
  return makeThread({
    ...th,
    turns: th.turns + 1,
    weak_streak: isThin(a) ? th.weak_streak + 1 : 0,
    last_evidence: typeof a.evidence_quality === 'string' ? a.evidence_quality : th.last_evidence,
  })
}

/** The thread after a decision: a follow-up deepens, clarifies or redirects it; a break leaves it as it was. */
export function recordFollowUpInThread(thread, decision) {
  const th = normalizeThread(thread)
  if (!isObj(decision) || decision.action !== 'follow_up') return th
  const move = typeof decision.move === 'string' ? decision.move : 'drill_down'
  const anchor = text(decision.anchor)
  const next = { ...th, moves: [...th.moves, move].slice(-24), anchors: anchor ? [...th.anchors, anchor].slice(-MAX_ANCHORS_KEPT) : th.anchors }
  if (move === 'clarify_request') next.clarifications = th.clarifications + 1
  else if (move === 'redirect') next.redirects = th.redirects + 1
  else next.depth = th.depth + 1
  return makeThread(next)
}

const stemsOfAnchor = (s) => [...new Set(contentTokensOf(s).map(stemOf))]

/** Has this point (or a close variant of it) already been probed on this topic? */
export function anchorWasUsed(thread, anchor) {
  const mine = stemsOfAnchor(text(anchor))
  if (!mine.length) return false
  const th = normalizeThread(thread)
  const key = compactKey(anchor)
  return th.anchors.some((used) => {
    if (compactKey(used) === key) return true
    const theirs = stemsOfAnchor(used)
    if (!theirs.length) return false
    const smaller = Math.min(mine.length, theirs.length)
    const shared = mine.filter((s) => theirs.includes(s)).length
    return shared / smaller >= 0.6
  })
}

/** The topic so far, for the writer's prompt, so it does not repeat a move or a point. '' when nothing was asked. */
export function summarizeThread(thread) {
  const th = normalizeThread(thread)
  if (!th.moves.length) return ''
  const lines = ['Follow-ups already asked on this topic (do not repeat a move or a point):', `Moves so far: ${th.moves.slice(-6).join(', ')}`]
  const points = th.anchors.slice(-4).map((a) => `"${a.slice(0, 60)}"`).join('; ')
  if (points) lines.push(`Points already probed: ${points}`)
  const out = lines.join('\n')
  return out.length <= 500 ? out : `${out.slice(0, 499)}…`
}

// ---------------------------------------------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------------------------------------------

/** The kind of follow-up a hook of this kind calls for. */
export function hookMove(kind) {
  switch (kind) {
    case 'decision': case 'tool': case 'tradeoff': return 'challenge'
    case 'conflict': return 'clarify_conflict'
    case 'gap': return 'probe_gap'
    default: return 'drill_down' // claim, metric, result and anything unknown
  }
}

/** Which kind of lead-in a break calls for; null when the interview is over (no question follows). */
export function bridgeKindForBreak(reason) {
  if (isCompletionReason(reason)) return null
  if (reason === 'declined_to_answer') return 'declined'
  if (reason === 'candidate_struggling') return 'struggling'
  if (reason === 'off_topic_repeat') return 'refocus'
  return 'transition'
}

/** What every decision needs to know, worked out once from the caller's input. */
function contextOf(o) {
  const type = typeof o.type === 'string' ? o.type : null
  const limit = threadLimitFor({ tier: o.tier, type })
  const target = toInt(o.primaryTarget)
  const poolLeft = Math.max(0, followUpPoolFor(target) - count(o.followUpsUsed))
  return {
    type, limit, target, poolLeft,
    asked: count(o.primaryAsked),
    more: o.hasMoreCompetencies !== false,
    shell: { move: null, anchor: null, source: null, needs_text: false, hook: null, counts_toward_pool: false, bridge_kind: null, thread_break_reason: null, limit, pool_left: poolLeft },
  }
}

/** The topic ends for `reason`: the next question, or the end of the interview when none is due. */
function stopWith(ctx, reason) {
  const { shell, target, asked, more } = ctx
  if (target !== null && asked >= target) return { ...shell, action: 'complete', reason: 'question_budget_reached', thread_break_reason: reason }
  if (!more) return { ...shell, action: 'complete', reason: 'coverage_complete', thread_break_reason: reason }
  return { ...shell, action: 'next_question', reason, thread_break_reason: reason, bridge_kind: bridgeKindForBreak(reason) }
}

/**
 * End the topic now, for a reason only the caller can know: a follow-up was decided but could not be written well
 * enough (`follow_up_invalid`), or something failed unexpectedly (`recovered_from_error`). Takes the same input as
 * decideNextStep and gives the same shape back, so the rest of the turn does not care who ended the topic. An
 * unknown reason counts as a recovered error.
 */
export function breakTopic(input, reason) {
  const o = isObj(input) ? input : {}
  return stopWith(contextOf(o), BREAK_REASONS.includes(reason) ? reason : 'recovered_from_error')
}

/**
 * Decide what happens after an answer.
 *
 * @param {object} input
 * @param {object} input.analysis   the answer analysis (answer_kind, evidence_quality, hooks, follow_up_*)
 * @param {object} input.thread     the topic INCLUDING this answer (see recordAnswerInThread)
 * @param {string|number} input.tier   depth tier of the candidate for this interview
 * @param {string} input.type          technical | behavioral | hr | scenario
 * @param {number} input.followUpsUsed probing follow-ups spent so far in the whole interview
 * @param {number} input.primaryTarget first questions planned for the interview
 * @param {number} input.primaryAsked  first questions asked so far, including this topic's
 * @param {boolean} input.hasMoreCompetencies  whether another competency is still worth asking about
 * @param {boolean} [input.proactiveProbe=true]
 * @returns {{action: 'follow_up'|'next_question'|'complete', reason: string, thread_break_reason: string|null,
 *   move: string|null, anchor: string|null, source: 'analysis'|'hook'|null, needs_text: boolean, hook: object|null,
 *   counts_toward_pool: boolean, bridge_kind: string|null, limit: number, pool_left: number}}
 */
export function decideNextStep(input) {
  const o = isObj(input) ? input : {}
  const analysis = isObj(o.analysis) ? o.analysis : {}
  const thread = normalizeThread(o.thread)
  const ctx = contextOf(o)
  const { type, limit, poolLeft, shell } = ctx
  const rank = tierRankOf(o.tier)
  const kind = typeof analysis.answer_kind === 'string' ? analysis.answer_kind : 'substantive'
  const quality = typeof analysis.evidence_quality === 'string' ? analysis.evidence_quality : null
  const hooks = (Array.isArray(analysis.hooks) ? analysis.hooks : []).filter((h) => isObj(h) && text(h.anchor))
  const followUpText = text(analysis.follow_up_question)
  const modelAskedForOne = analysis.should_follow_up === true && !!followUpText

  const stop = (reason) => stopWith(ctx, reason)
  const ask = (move, extra) => ({ ...shell, action: 'follow_up', reason: `follow_up_${move}`, move, ...extra })
  const repair = (move) => ask(move, { source: 'analysis', needs_text: !followUpText, anchor: null })

  // 0. The answer could not be analysed: the analysis then says "adequate, nothing to follow up", which is a guess, not
  //    a finding. Say what really happened and move on.
  if (isObj(analysis.analysis_meta) && analysis.analysis_meta.method === 'failed') return stop('analysis_unavailable')
  // 1. The candidate chose not to answer: never press.
  if (kind === 'declined') return stop('declined_to_answer')
  // 2. The candidate asked what we meant: say it another way, twice at most.
  if (kind === 'clarification_request') return thread.clarifications >= MAX_CLARIFICATIONS ? stop('candidate_struggling') : repair('clarify_request')
  // 3. Off topic (or a question put back to us): steer back once.
  if (kind === 'off_topic' || kind === 'candidate_question' || quality === 'off_topic') return thread.redirects >= MAX_REDIRECTS ? stop('off_topic_repeat') : repair('redirect')
  // 4. Two thin answers in a row: stop grinding.
  if (thread.weak_streak >= WEAK_STREAK_LIMIT) return stop('candidate_struggling')
  // 5. The limits on probing.
  if (thread.depth >= limit) return stop('thread_limit')
  if (poolLeft <= 0) return stop('total_budget')
  // 6. Strong evidence after a follow-up closes the topic, unless there is a conflict to settle.
  const hasConflict = hooks.some((h) => h.kind === 'conflict') || analysis.follow_up_move === 'clarify_conflict'
  if (quality === 'strong' && thread.depth >= 1 && !hasConflict) return stop('competency_satisfied')

  // 7. What to ask: the model's follow-up, else another hook of the answer.
  let move = analysis.follow_up_move
  if (!PROBING_MOVES.includes(move)) {
    move = (quality === 'weak' || quality === 'absent' || kind === 'partial' || kind === 'vague') ? 'probe_gap' : (quality === 'strong' ? 'challenge' : 'drill_down')
  }
  if (modelAskedForOne && !anchorWasUsed(thread, analysis.follow_up_anchor)) {
    return ask(move, { source: 'analysis', anchor: text(analysis.follow_up_anchor) || null, needs_text: false, counts_toward_pool: true })
  }
  const unused = hooks.find((h) => !anchorWasUsed(thread, h.anchor))
  const proactive = o.proactiveProbe !== false && thread.depth === 0 && rank >= PROACTIVE_MIN_RANK && type !== 'hr' && kind === 'substantive' && (quality === 'adequate' || quality === 'strong')
  if (unused && (modelAskedForOne || proactive)) {
    return ask(hookMove(unused.kind), { source: 'hook', anchor: text(unused.anchor), hook: unused, needs_text: true, counts_toward_pool: true })
  }
  if (modelAskedForOne) return stop('no_hook')
  return stop((quality === 'adequate' || quality === 'strong') && kind === 'substantive' ? 'competency_satisfied' : 'no_hook')
}

/** Records the answer, decides, and records the decision: one call for the caller. Returns {decision, thread}. */
export function planTurn(input) {
  const o = isObj(input) ? input : {}
  const answered = recordAnswerInThread(o.thread, o.analysis)
  const decision = decideNextStep({ ...o, thread: answered })
  return { decision, thread: recordFollowUpInThread(answered, decision) }
}

// ---------------------------------------------------------------------------------------------------------------
// Lead-ins that rebuild continuity when a topic ends
// ---------------------------------------------------------------------------------------------------------------

/** Short, neutral lead-ins used when no better one is available. They never praise, judge or ask. */
export const BRIDGES = Object.freeze({
  transition: Object.freeze([
    { id: 'transition_1', text: 'Thanks, that gives me a clear picture of that. Let\'s move to a different area.' },
    { id: 'transition_2', text: 'Understood, I have what I need on that one. Let\'s turn to something else.' },
    { id: 'transition_3', text: 'Okay, that is helpful context. I\'d like to look at another part of your work now.' },
    { id: 'transition_4', text: 'Got it. Let me shift to a different topic.' },
    { id: 'transition_5', text: 'Thank you, that covers it. Let\'s look at something different.' },
    { id: 'transition_6', text: 'Alright, noted. Now I\'d like to explore another area with you.' },
  ]),
  declined: Object.freeze([
    { id: 'declined_1', text: 'That is completely fine, we can skip that one. Let\'s try a different area.' },
    { id: 'declined_2', text: 'No problem at all. Let\'s move on to something else.' },
    { id: 'declined_3', text: 'That\'s okay, thanks for being upfront. Let\'s look at a different topic.' },
  ]),
  struggling: Object.freeze([
    { id: 'struggling_1', text: 'Let\'s come at this from a different direction.' },
    { id: 'struggling_2', text: 'Let\'s step away from that one and try another angle.' },
    { id: 'struggling_3', text: 'I\'ll leave that there. Let\'s look at a different part of your experience.' },
  ]),
  refocus: Object.freeze([
    { id: 'refocus_1', text: 'Let me move us along to another area.' },
    { id: 'refocus_2', text: 'I want to make good use of our time, so let\'s go to a different topic.' },
    { id: 'refocus_3', text: 'Let\'s put that to one side and turn to another topic.' },
  ]),
})

/**
 * A deterministic lead-in of this kind for this seed. Never the one in `avoidId` (the previous turn's), and, while
 * the pool has an unused wording left, none of `avoidIds` (every lead-in already used in this interview) either, so
 * the candidate does not hear the same sentence twice. null for an unknown kind.
 */
export function pickBridge({ kind, seed, avoidId, avoidIds } = {}) {
  const pool = BRIDGES[kind]
  if (!pool) return null
  const start = hashSeed(seed) % pool.length
  const firstNotIn = (avoid) => {
    for (let k = 0; k < pool.length; k += 1) {
      const candidate = pool[(start + k) % pool.length]
      if (!avoid.has(candidate.id)) return candidate
    }
    return null
  }
  const used = new Set([avoidId, ...(Array.isArray(avoidIds) ? avoidIds : [])].filter((x) => typeof x === 'string' && x))
  const chosen = firstNotIn(used) || firstNotIn(new Set(typeof avoidId === 'string' && avoidId ? [avoidId] : [])) || pool[start]
  return { id: chosen.id, text: chosen.text }
}

/** The lead-in and the question as one spoken turn. No question, nothing to say. */
export function composeSpokenQuestion(parts) {
  const p = isObj(parts) ? parts : {}
  const core = text(p.core)
  if (!core) return ''
  let bridge = text(p.bridge).replace(/[\s,;:]+$/, '')
  if (!bridge) return core
  if (!/[.!?]$/.test(bridge)) bridge += '.'
  return `${bridge} ${core}`
}

// ---------------------------------------------------------------------------------------------------------------
// The record of each turn (what was decided and why; never any answer or question text)
// ---------------------------------------------------------------------------------------------------------------

/**
 * One compact, text-free record of a turn, for storage and logs. `analysisMethod` (how the answer was understood:
 * ai, ai_salvaged, failed ...) and `ms` (how long the turn took) are recorded only when given.
 */
export function buildTurnLogEntry(parts) {
  const p = isObj(parts) ? parts : {}
  const d = isObj(p.decision) ? p.decision : {}
  const entry = {
    n: toInt(p.n) ?? 0,
    question_id: p.questionId ?? null,
    competency_id: p.competencyId ?? null,
    kind: p.kind ?? null,
    answer_kind: p.answerKind ?? null,
    evidence: p.evidence ?? null,
    action: d.action ?? null,
    reason: d.reason ?? null,
    move: d.move ?? null,
    method: p.method ?? null,
    bridge: p.bridgeId ?? null,
    issues: typeof p.issues === 'string' && p.issues ? p.issues : null,
    at: new Date().toISOString(),
  }
  if (typeof p.analysisMethod === 'string' && p.analysisMethod) entry.analysis = p.analysisMethod
  if (typeof p.ms === 'number' && Number.isFinite(p.ms) && p.ms >= 0) entry.ms = Math.round(p.ms)
  if (d.action === 'complete') entry.thread_break = d.thread_break_reason ?? null
  return entry
}

/** The log with one more entry, keeping the newest TURN_LOG_CAP. */
export function appendTurnLog(log, entry, cap = TURN_LOG_CAP) {
  const base = Array.isArray(log) ? log : []
  if (!isObj(entry)) return base.slice(-cap)
  return [...base, entry].slice(-cap)
}

/**
 * How the interview went, from its log: turns, follow-ups, where topics ended and what ended the interview. The
 * opening entry (action 'start') is not a turn: nothing had been answered yet.
 */
export function summarizeFlow(log) {
  const entries = (Array.isArray(log) ? log : []).filter(isObj).filter((e) => e.action !== 'start')
  const breaks = {}
  let followUps = 0
  let closed = 0
  let endedBy = null
  for (const e of entries) {
    if (e.action === 'follow_up') followUps += 1
    if (e.action === 'next_question' || e.action === 'complete') {
      closed += 1
      const why = e.action === 'complete' ? e.thread_break : e.reason
      if (why) breaks[why] = (breaks[why] || 0) + 1
    }
    if (e.action === 'complete') endedBy = e.reason ?? null
  }
  return { turns: entries.length, follow_ups: followUps, topics_closed: closed, breaks, ended_by: endedBy }
}

const DESCRIPTIONS = {
  follow_up_probe_gap: 'Asked about something the answer left out.',
  follow_up_drill_down: 'Went one level deeper on something the candidate said.',
  follow_up_challenge: 'Tested a choice or claim with a realistic constraint.',
  follow_up_clarify_conflict: 'Asked the candidate to reconcile two things they said.',
  follow_up_redirect: 'Brought the candidate back to the question.',
  follow_up_clarify_request: 'Said the question another way because the candidate asked.',
  thread_limit: 'Moved on: the follow-up limit for this level was reached.',
  competency_satisfied: 'Moved on: the topic has been covered well enough.',
  no_hook: 'Moved on: there was nothing concrete left to build a question on.',
  candidate_struggling: 'Moved on gently: the topic was not working for the candidate.',
  declined_to_answer: 'Moved on: the candidate chose not to answer.',
  off_topic_repeat: 'Moved on: the answer stayed off topic after one nudge.',
  analysis_unavailable: 'Moved on: the answer could not be analysed this time, so nothing could be built on it.',
  follow_up_invalid: 'Moved on: no good follow-up could be written for this answer.',
  total_budget: 'Moved on: the interview\'s follow-up allowance was used up.',
  question_budget_reached: 'The interview is complete: all planned questions were asked.',
  coverage_complete: 'The interview is complete: every competency has been covered.',
  recovered_from_error: 'Moved on: something unexpected failed and the interview carried on.',
}

/** A plain-language sentence for a decision, for logs and support. */
export function describeDecision(decision) {
  const d = isObj(decision) ? decision : {}
  return DESCRIPTIONS[d.reason] || 'No decision recorded.'
}
