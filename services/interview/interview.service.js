// Interview Intelligence — personalized mock interview mode.
// Integrates with the user's Career Graph: Resume + ATS + Target Job + Target Company.
// Supports Technical / Behavioral / HR / Scenario question types.
// STAR framework evaluation for behavioral answers.
//
// Part C (Sept 2026) — REWIRED onto the live turn-orchestration pipeline
// (interview-orchestrator.js). startSession() no longer pre-generates a
// fixed batch of `questionCount` questions from one freeform prompt: it
// resolves a competency plan (competency-matrix.js), an interviewer persona
// (interviewer-persona.js), and fresh conversation memory
// (conversation-memory.js), then asks the orchestrator for the FIRST
// question, one competency at a time. evaluateAnswer() is now the live
// per-turn endpoint: it scores the just-submitted answer (STAR framework,
// unchanged in spirit) AND advances the conversation engine (analyze ->
// memory -> coverage -> follow-up decision -> next question) via
// processAnswerTurn() — two genuinely separate engines, run in parallel,
// never merged into one AI call (governing directive Section 16: "keep
// scoring and conversation engines separate"). A session created before
// this rebuild (no `current_question` persisted) has none of this live
// state and is still served by the original fixed-array logic, unchanged,
// so no in-flight legacy session breaks on deploy. See
// interview-orchestrator.js's own header for the full pipeline this
// composes.
//
// Question engine v2 (Oct 2026): new sessions run on the continuity engine
// (turn-engine.js) -- questions written for the candidate's own background and
// level, follow-ups built on what they actually said, and every topic change
// with a named break reason (continuity-engine.js, docs/interview-engine.md).
// A session records `engine_version: 2` when it starts that way and keeps
// using it for its whole life; sessions without the field (and every session
// while INTERVIEW_QUESTION_ENGINE=classic) run on the classic engine exactly
// as before.
//
// A VIDEO session also gets a personal greeting for its first question (and a goodbye at the end), written by
// services/interview/opening.js and spoken only by the on-screen avatar. The greeting is kept next to the first
// question as `current_question.opening`; the question text itself never contains it, so scoring, repeat detection
// and every model prompt see the question alone. The candidate's first name is kept on the session
// (`candidate_first_name`, never sent to the browser) for the goodbye, and goes nowhere except into that spoken text.
import { v4 as uuidv4 } from 'uuid'
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { careerIntelligenceService } from '@/services/intelligence/career-intelligence.service'
import { companiesService } from '@/services/companies/companies.service'
import { resolveRoleProfile } from '@/services/interview/role-profile'
import { normalizeInterviewMode, buildLivePresenceRecord } from '@/services/interview/video-session-model'
import { selectNextQuestionIndex } from '@/services/interview/adaptive-engine'
import { resolveCompetencyPlan } from '@/services/interview/competency-matrix'
import { generateInterviewerPersona } from '@/services/interview/interviewer-persona'
import { createConversationMemory } from '@/services/interview/conversation-memory'
import { toPublicCoverageView } from '@/services/interview/competency-coverage'
import { describeState } from '@/services/interview/interview-state-machine'
import { startInterviewTurns, processAnswerTurn } from '@/services/interview/interview-orchestrator'
import { buildCandidateDossier, calibrateDepth } from '@/services/interview/candidate-dossier'
import { engineModeFrom, summarizeFlow } from '@/services/interview/continuity-engine'
import { log } from '@/lib/logger'
import { getAvatarProvider, toPublicAvatarView } from '@/services/interview/avatar/index.js'
import { avatarSpeechDelivery, speechInstructions } from '@/services/interview/avatar/speech-style.js'
import { resolveCharacterAsset } from '@/services/interview/avatar/character-assets.js'
import { firstNameFrom, composeOpening, composeClosing, composeAck, ACK_KINDS, spokenWithOpening } from '@/services/interview/opening'
import { splitSpeech } from '@/services/interview/avatar/speech-parts.js'

export const QUESTION_TYPES = ['technical', 'behavioral', 'hr', 'scenario']

// interview.service.js's own `difficulty` param ('easy'|'medium'|'hard' —
// the live product's actual vocabulary, per the 'medium' default below,
// which is not a member of the OTHER scale mentioned next) does not share a
// vocabulary with interviewer-persona.js's DIFFICULTY_LEVELS
// ('beginner'|'intermediate'|'advanced', mirrored by hand from config.js —
// see that file's header for why it keeps its own literal copy rather than
// importing config.js directly). Left unmapped, generateInterviewerPersona()
// would silently degrade any unrecognized value to 'intermediate' — this
// explicit mapping preserves the caller's actual intent instead.
const DIFFICULTY_TO_PERSONA_LEVEL = { easy: 'beginner', medium: 'intermediate', hard: 'advanced' }

// Client-safe view of a session document. Strips server-only orchestration
// state that must never reach the client mid-session — most importantly
// conversation-memory's narrative strengths/weaknesses/contradictions (see
// competency-coverage.js's own header for why that boundary matters), plus
// the full competency plan (an implementation detail; the client only ever
// needs the coverage AGGREGATE, via toPublicCoverageView below) and the raw
// resume text (a server-side orchestration input, never needed back).
// coverage and turn_state are replaced with their existing purpose-built
// "safe to show the client" transforms rather than simply deleted, since
// the client does need a progress signal. A pre-Part-C legacy session (none
// of these fields ever persisted) passes through unchanged — every access
// here is optional-safe. Exported (only) so
// scripts/smoke-test-interview-service.mjs can verify the privacy boundary
// directly and deterministically -- the rest of this file genuinely needs a
// live Mongo/AI provider/career-graph and is intentionally not
// unit-tested, matching this codebase's established discipline (see e.g.
// interview-orchestrator.js's own header) of testing the pure logic
// directly and relying on live/simulated end-to-end flow testing (priority
// K) for the AI/DB-orchestrating surface.
export function toPublicSessionView(session) {
  if (!session) return session
  // v2 engine state is server-only too: the résumé dossier, the topic being followed up, the per-turn decision log and
  // the depth calibration are implementation details (and the dossier is résumé content), never needed by the client.
  // So is the candidate's first name (kept for the interviewer's goodbye): the browser never needs it back.
  const { memory, competency_plan, resume_text, dossier, thread, turn_log, depth_calibration, flow_summary, engine_seed, candidate_first_name, ...rest } = session
  const characterId = session.persona?.character?.id
  return {
    ...rest,
    coverage: session.coverage ? toPublicCoverageView(session.coverage) : null,
    turn_state: session.turn_state ? { state: session.turn_state.state, description: describeState(session.turn_state.state) } : null,
    // Part C avatar layer, additive: whether THIS session's already-assigned
    // character (persona.character.id, resolved once at creation by
    // interviewer-persona.js's deterministic rotation, never re-rolled) has
    // a usable avatar right now, and which kind: 'internal' (the free,
    // in-house animated portrait the browser draws itself — the default),
    // 'simli' (paid, opt-in only) or 'null' (switched off). `available:
    // false` is reported honestly (requirement 12) — the client uses this to
    // decide whether to offer the avatar presentation at all, never to fake
    // one. Never carries a face id or any credential.
    avatar: toPublicAvatarView(characterId),
  }
}

/** The candidate's first name from whatever the profile or the résumé analysis holds, or '' when none is safe to say. */
function candidateFirstNameFrom(profile, analysis) {
  for (const raw of [profile?.full_name, profile?.name, analysis?.full_name, analysis?.name]) {
    const first = firstNameFrom(raw)
    if (first) return first
  }
  return ''
}

export class InterviewIntelligenceService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /**
   * Start a mock interview session — personalized to the user's Career Graph.
   * Resolves a competency plan + interviewer persona + fresh conversation
   * memory, then asks the turn orchestrator for the FIRST question (one
   * competency at a time — see interview-orchestrator.js). Returns a
   * client-safe view of the created session, with that first question as
   * `current_question`.
   */
  async startSession({ userId, type = 'behavioral', targetRole, targetCompany, jobDescription, questionCount = 5, difficulty = 'medium', mode }) {
    if (!QUESTION_TYPES.includes(type)) throw new Error(`Invalid interview type: ${type}`)
    const graph = await careerIntelligenceService.getCareerGraph(userId)
    if (!graph.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })

    const analysis = graph.latest_resume.analysis || {}
    const cp = graph.career_profile || {}
    const role = targetRole || graph.latest_resume.job_title || cp.target_role || 'the target role'
    const resumeText = graph.latest_resume.resume_text || ''

    // Phase 7 — Universal Role Intelligence: resolve seniority/industry/role
    // family dynamically from whatever role/JD/resume signal is available,
    // rather than relying on the raw freeform strings interpolated below.
    // Works for any title, including ones never seen before (see
    // services/interview/role-profile.js). cp.seniority/cp.industries (when
    // the user has stated them explicitly elsewhere in the product) are
    // honored as explicit hints and win over inference.
    const roleProfile = resolveRoleProfile({
      role,
      company: targetCompany,
      jobDescription,
      resumeText,
      seniorityHint: cp.seniority || null,
      industryHint: Array.isArray(cp.industries) ? cp.industries[0] : (cp.industries || null),
    })
    // Company Intelligence (services/companies/companies.service.js) already
    // exists but, per the Phase 7 audit, was wired into zero interview
    // paths. Reused here best-effort: a failure (unknown company, AI
    // unavailable) degrades to no company brief rather than blocking
    // question generation, matching this codebase's established pattern for
    // optional-enrichment calls (e.g. semantic.service.js in gap-intelligence).
    let companyBrief = null
    if (targetCompany) {
      try { companyBrief = await companiesService.summarize({ userId, name: targetCompany }) } catch { /* best-effort */ }
    }
    const resolvedCompanyBrief = companyBrief && !companyBrief._error ? companyBrief : null

    // Part C — competency-driven live interview (governing directive,
    // priorities E-I): resolve WHICH competencies this session probes
    // (competency-matrix.js — `count` caps the plan to `questionCount`
    // competencies, which doubles as this session's primary-question budget
    // below; see interview-orchestrator.js's header for why a fixed
    // competency-list size and a primary-question ceiling are two views of
    // the same intent), which of the 9 rotating interviewer
    // characters/persona this candidate gets this time
    // (interviewer-persona.js — computed once here and persisted, NEVER
    // re-rolled), and stand up fresh conversation memory + a coverage
    // tracker + turn state + the FIRST question via the turn orchestrator,
    // instead of pre-generating a fixed batch of questions from one
    // freeform prompt.
    const competencyPlan = resolveCompetencyPlan({ roleProfile, type, count: questionCount })

    const priorInterviewCount = await repos.interview.count(userId, { kind: { $ne: 'mock' } })
    const interviewNumber = priorInterviewCount + 1
    const persona = generateInterviewerPersona({
      interviewNumber,
      roleProfile,
      interviewType: type,
      interviewRound: type,
      difficulty: DIFFICULTY_TO_PERSONA_LEVEL[difficulty] || 'intermediate',
    })

    const memory = createConversationMemory()
    // Question engine v2: the candidate's own background and level shape every question. The dossier (read from the
    // career profile and résumé) and the depth calibration are built once here and kept with the session.
    const useV2 = engineModeFrom(process.env) === 'v2'
    let dossier = null
    let calibration = null
    const engineSeed = uuidv4().slice(0, 8)
    if (useV2) {
      dossier = buildCandidateDossier({ careerProfile: graph.career_profile, resumeText, targetRole: role, roleFamilyLabel: roleProfile.role_family?.label })
      calibration = calibrateDepth({ roleTier: competencyPlan.depth_tier, dossier, type })
    }
    // A video interview starts the way a real one does: the interviewer says hello, by first name, says who they are and
    // what the conversation is for. It is written by code from facts the session already holds (opening.js), not by a
    // model, and the candidate's name goes only into that spoken text, never into anything a model reads.
    const videoSession = normalizeInterviewMode(mode) === 'video'
    const candidateFirstName = videoSession ? candidateFirstNameFrom(cp, analysis) : ''
    const opening = videoSession
      ? composeOpening({ interviewerName: persona?.character?.displayName, candidateName: candidateFirstName, role: role === 'the target role' ? '' : role, company: targetCompany, type, warmth: persona?.warmth, seed: engineSeed })
      : null
    const started = await startInterviewTurns({
      competencyPlan, roleProfile, persona, jobDescription, resumeText, companyBrief: resolvedCompanyBrief, userId,
      ...(useV2 ? { engine: 'v2', dossier, calibration, seed: engineSeed, newId: uuidv4 } : {}),
    })
    const { turnState, coverage, question } = started
    // The generator never assigns an id of its own (see
    // question-generation.service.js's baseQuestionShape()) — this is the
    // one stable identifier the client round-trips back via evaluateAnswer's
    // questionId, so it is assigned here, once, at the moment a question is
    // persisted as the session's current_question. (The v2 engine assigns it
    // itself, because its topic and log entries refer to it.)
    const currentQuestion = { ...question, id: question.id || uuidv4(), ...(opening ? { opening } : {}) }

    // Persist session
    const session = await repos.interview.create({
      userId,
      type,
      target_role: role,
      target_company: targetCompany || null,
      job_description: jobDescription || null,
      difficulty,
      // Legacy batch-question fields, kept present-but-empty: the live turn
      // loop drives entirely off current_question + coverage + turn_state
      // now (see this file's header). Never populated for a new session.
      questions: [],
      answers: [],
      status: 'in_progress',
      readiness_score: null,
      // Phase 7, additive: the resolved dynamic profile this session's
      // questions were generated from, kept for transparency and so later
      // phases (adaptive difficulty, audio/video) don't have to re-resolve it.
      role_profile: roleProfile,
      company_brief: resolvedCompanyBrief,
      // Phase 9, additive: which presentation mode this session was run in
      // (text / audio / video). Question generation and evaluation below are
      // IDENTICAL regardless of mode -- this is a label for analytics and
      // for the client to know whether to offer the video presence layer on
      // resume, never a branch in the AI prompts above. Older sessions have
      // no `mode` field at all; normalizeInterviewMode() treats that the
      // same as 'audio' (this page's long-standing default) everywhere it's
      // read back.
      mode: normalizeInterviewMode(mode),
      // Populated later via recordVideoPresence() once the browser has
      // actually resolved camera/mic permission -- never guessed at session
      // creation time, and never blocking question generation on it.
      video_presence: null,
      // Part C, additive: the live turn-orchestration state. `resume_text`
      // is cached here (rather than re-fetched from the career graph on
      // every turn) so evaluateAnswer() can pass it straight into
      // selectNextCompetency()'s JD/resume relevance scoring without an
      // extra getCareerGraph() round-trip on every answer.
      competency_plan: competencyPlan,
      coverage,
      memory,
      turn_state: turnState,
      persona,
      interview_number: interviewNumber,
      question_count_target: questionCount,
      resume_text: resumeText,
      current_question: currentQuestion,
      ...(videoSession ? { candidate_first_name: candidateFirstName || null } : {}),
      primary_questions_asked_count: 1,
      // The core question, without the spoken lead-in: repeats are judged on what is asked.
      asked_question_texts: currentQuestion.core_question || currentQuestion.question ? [currentQuestion.core_question || currentQuestion.question] : [],
      // Engine v2 state (absent on a classic session, which is how later turns know which engine to use).
      ...(useV2 ? {
        engine_version: 2, engine_seed: engineSeed, dossier, depth_calibration: calibration,
        thread: started.thread, turn_log: started.turnLog, follow_ups_used: started.followUpsUsed,
      } : {}),
    })
    // The first line of the interview's flow log (see docs/interview-engine.md): which engine, at what depth, and how the opening question was made.
    if (useV2) log.info('[interview/flow] start', { interview: session.id, engine: 'v2', depth_tier: calibration?.tier, depth_basis: calibration?.basis, method: currentQuestion.generation_meta?.method, competency: currentQuestion.competency_id, ...(opening ? { opening: opening.id } : {}) })
    // The greeting and the first question are made while the candidate is still on the welcome screen, so the interviewer
    // can start speaking the moment the picture is up. (Only for a video interview whose photoreal interviewer can be shown.)
    // The plain "mm-hm, thank you" for the first answer is made with them: it is one short line, kept for hours and shared by
    // every interview in that voice (speech-cache.js), so it costs next to nothing and is ready the instant the first answer ends.
    this.warmAvatarSpeech(session, userId, { kinds: ['question', 'ack'] })
    try {
      const { notificationsService } = await import('@/services/notifications/notifications.service')
      await notificationsService.push({
        userId, type: 'interview_reminder',
        title: 'Interview practice session ready',
        body: `Your ${type} interview with ${persona?.character?.displayName || 'your interviewer'} is ready. Start when you're ready.`,
        url: `/interview/${session.id}`,
        dedupeKey: `interview:start:${session.id}`,
      })
    } catch {}
    return toPublicSessionView(session)
  }

  /**
   * Submit an answer to the CURRENT question and advance the interview.
   * Runs two genuinely separate engines in parallel (directive Section 16 —
   * "keep scoring and conversation engines separate", never merged into one
   * AI call): (1) STAR/technical-framework scoring of THIS answer, for the
   * candidate's own feedback and the eventual readiness report — unchanged
   * in spirit from before this rebuild, minus a `follow_up_question` field
   * that used to live in this schema. That decision now belongs solely to
   * the conversation engine below; a second, independently-generated
   * suggestion here could only ever silently disagree with it, and it was
   * never wired to anything even when this field existed. (2)
   * processAnswerTurn() (interview-orchestrator.js) — analyzes the answer,
   * updates conversation memory + competency coverage, and decides the next
   * question (a follow-up, the next competency, or session completion).
   *
   * A session created before this rebuild (no `current_question` persisted)
   * has none of the live turn-orchestration state this needs, and is served
   * by the original fixed-array logic instead, unchanged, so no in-flight
   * legacy session breaks on deploy.
   */
  async evaluateAnswer({ userId, sessionId, questionId, answer }) {
    const session = await repos.interview.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    if (!answer || !answer.trim()) throw new Error('Answer required')

    const isLive = !!session.current_question
    const q = isLive ? session.current_question : (session.questions || []).find(x => x.id === questionId)
    if (!q) throw new Error('Question not found')
    if (isLive && q.id !== questionId) throw new Error('Question not found')

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Interview Evaluator. Score a candidate's answer against the ${q.answer_framework || 'STAR'} framework. Be honest but constructive. Output STRICT JSON.`
    const user = `INTERVIEW TYPE: ${session.type}
TARGET ROLE: ${session.target_role}
${session.target_company ? `TARGET COMPANY: ${session.target_company}` : ''}
QUESTION: ${q.core_question || q.question}
WHAT WAS BEING EVALUATED: ${q.what_theyre_evaluating}
GREEN FLAGS EXPECTED: ${(q.green_flags || []).join('; ')}
RED FLAGS TO AVOID: ${(q.red_flags || []).join('; ')}

CANDIDATE ANSWER:
"""${(answer || '').slice(0, 4000)}"""
${session.role_profile ? `\nCANDIDATE SENIORITY CONTEXT (Phase 10 — calibrate strictness to this; a ${session.role_profile.seniority?.label || 'candidate'}-level answer should not be scored against a bar they have not had the career runway to meet, and a senior/executive answer should NOT get full credit for merely competent basics):\nSeniority: ${session.role_profile.seniority?.label || 'unknown'}\nRole family: ${session.role_profile.role_family?.label || 'unknown'}` : ''}

Return JSON:
{
  "overall_score": 0-100,
  "verdict": "excellent|strong|needs_improvement|weak",
  "star_breakdown": {
    "situation": {"score": 0-100, "comment": string},
    "task":      {"score": 0-100, "comment": string},
    "action":    {"score": 0-100, "comment": string},
    "result":    {"score": 0-100, "comment": string}
  },
  "dimensions": {
    "clarity":        {"score": 0-100, "comment": string},
    "specificity":    {"score": 0-100, "comment": string},
    "impact":         {"score": 0-100, "comment": string},
    "relevance":      {"score": 0-100, "comment": string},
    "communication":  {"score": 0-100, "comment": string}
  },
  "strengths": [strings],
  "improvements": [strings],
  "improved_answer_outline": "3-6 bullet outline of an upgraded answer"
}`

    if (!isLive) {
      // Pre-Part-C legacy session — identical to this method's original
      // behavior, unchanged.
      const evalRes = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3, userId, operation: 'interview_evaluation' })
      const answers = [...(session.answers || []).filter(a => a.questionId !== questionId), { questionId, answer, evaluation: evalRes, answeredAt: new Date().toISOString() }]
      await repos.interview.update(sessionId, userId, { answers })
      const askedIndices = session.questions.map((_, i) => i).filter((i) => answers.some((a) => a.questionId === session.questions[i].id))
      const recentScores = answers.map((a) => a.evaluation?.overall_score).filter((v) => typeof v === 'number')
      const recommended_next_index = selectNextQuestionIndex({ questions: session.questions, askedIndices, recentScores })
      return { ...evalRes, recommended_next_index }
    }

    // Which engine runs this turn: v2 only for a session that started on it, and only while the kill switch
    // (INTERVIEW_QUESTION_ENGINE=classic) is off. A v2 question carries a spoken lead-in the classic engine does not
    // expect, so when the switch has been flipped mid-interview the classic engine is given the core question.
    const useV2 = session.engine_version === 2 && engineModeFrom(process.env) === 'v2'
    const turnQuestion = useV2 ? session.current_question : { ...session.current_question, question: session.current_question.core_question || session.current_question.question }

    // Two genuinely separate engines, run concurrently rather than serially
    // to keep live-interview latency down -- neither depends on the other's
    // output (Section 16).
    //
    // Each engine's own running time goes into the flow log (eval_ms, turn_ms): the wait between the end of an answer
    // and the next question is the slowest part of a video interview, and these two numbers say which engine it is.
    const engineStart = Date.now()
    const timed = (promise) => promise.then((value) => ({ value, ms: Date.now() - engineStart }))
    const [evalTimed, turnTimed] = await Promise.all([
      timed(p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3, userId, operation: 'interview_evaluation' })),
      timed(processAnswerTurn({
        answer,
        currentQuestion: turnQuestion,
        roleProfile: session.role_profile,
        persona: session.persona,
        jobDescription: session.job_description,
        resumeText: session.resume_text,
        memory: session.memory,
        coverage: session.coverage,
        turnState: session.turn_state,
        competencyPlan: session.competency_plan,
        priorQuestionTexts: session.asked_question_texts,
        companyBrief: session.company_brief,
        maxPrimaryQuestions: session.question_count_target,
        askedPrimaryCount: session.primary_questions_asked_count,
        userId,
        ...(useV2 ? {
          engine: 'v2', dossier: session.dossier, calibration: session.depth_calibration, thread: session.thread, turnLog: session.turn_log,
          followUpsUsed: session.follow_ups_used, seed: session.engine_seed, newId: uuidv4,
        } : {}),
      })),
    ])
    const evalRes = evalTimed.value
    const turn = turnTimed.value

    const answers = [...(session.answers || []).filter(a => a.questionId !== questionId), { questionId, answer, evaluation: evalRes, answeredAt: new Date().toISOString() }]
    // Same id-assignment rationale as startSession() above -- the
    // orchestrator's question shape never carries its own id.
    const nextQuestion = turn.next_question ? { ...turn.next_question, id: turn.next_question.id || uuidv4() } : null
    const isNewPrimary = !!nextQuestion && turn.source === 'next_competency'
    const askedText = nextQuestion ? (nextQuestion.core_question || nextQuestion.question) : ''

    const patch = {
      answers,
      memory: turn.memory,
      coverage: turn.coverage,
      turn_state: turn.turnState,
      current_question: nextQuestion,
      asked_question_texts: askedText ? [...(session.asked_question_texts || []), askedText] : (session.asked_question_texts || []),
      primary_questions_asked_count: isNewPrimary ? (session.primary_questions_asked_count || 0) + 1 : session.primary_questions_asked_count,
    }
    // Engine v2 state: the topic being followed up, the record of where and why each turn went on or broke, and how
    // many follow-ups the interview has used. Only keys the engine returned are written (a classic turn returns none).
    if (turn.thread) patch.thread = turn.thread
    if (Array.isArray(turn.turn_log)) patch.turn_log = turn.turn_log
    if (Number.isFinite(turn.follow_ups_used)) patch.follow_ups_used = turn.follow_ups_used
    if (turn.is_complete && Array.isArray(turn.turn_log)) patch.flow_summary = summarizeFlow(turn.turn_log)
    // A video interview starts making the interviewer's next spoken lines now, while the answer is still being stored and
    // sent back, so they are ready (or nearly) when the page asks for them. An extra: it cannot fail the turn.
    this.warmAvatarSpeech({ ...session, ...patch }, userId)
    const storeStart = Date.now()
    await repos.interview.update(sessionId, userId, patch)
    // The numbers behind "how long until the next question": the two engines run side by side, so the turn takes as long as the
    // slower one (`slower`), plus storing it. No answer or question text. (Its pair is `[turn-latency] page`, from the browser.)
    log.info('[turn-latency] server', { interview: sessionId, eval_ms: evalTimed.ms, turn_ms: turnTimed.ms, store_ms: Date.now() - storeStart, total_ms: Date.now() - engineStart, slower: evalTimed.ms >= turnTimed.ms ? 'scoring' : 'next_question', attempts: turn.next_question?.generation_meta?.attempts ?? undefined })

    // One line per turn: where the conversation went and WHY (the break point, or the kind of follow-up). No answer or
    // question text, only the decision.
    // (The id goes under `interview`, not `session`: the logger blanks any field called "session" as a possible login
    // token, which would make the lines of one interview impossible to tie together.)
    if (turn.entry) log.info('[interview/flow] turn', { interview: sessionId, ...turn.entry, interview_complete: !!turn.is_complete, follow_ups_used: turn.follow_ups_used, eval_ms: evalTimed.ms, turn_ms: turnTimed.ms })

    // Deliberately flat (mirrors this method's original {...evalRes,
    // recommended_next_index} shape) rather than re-sending the whole
    // session on every answer -- the client already has the session from
    // startSession()/getSession() and only needs this turn's delta.
    // `is_complete: true` is the client's signal to call
    // POST /interview/:id/complete next (completeSession(), unchanged by
    // this rebuild) -- this method deliberately never touches `status`
    // itself, exactly matching its pre-rebuild behavior.
    return {
      ...evalRes,
      is_complete: turn.is_complete,
      next_question: nextQuestion,
      coverage: turn.coverage ? toPublicCoverageView(turn.coverage) : null,
      turn_state: turn.turnState ? { state: turn.turnState.state, description: describeState(turn.turnState.state) } : null,
    }
  }

  /**
   * Complete a session — compute Interview Readiness Score and generate a coaching report.
   */
  async completeSession({ userId, sessionId }) {
    const session = await repos.interview.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    const answered = session.answers || []
    if (answered.length === 0) throw new Error('Answer at least one question first')
    const avg = Math.round(answered.reduce((s, a) => s + (a.evaluation?.overall_score || 0), 0) / answered.length)

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Interview Coach. Summarize the candidate's mock interview session into an Interview Readiness Score with actionable coaching. Output STRICT JSON.`
    const user = `SESSION SUMMARY:
Type: ${session.type}
Target: ${session.target_role}${session.target_company ? ` @ ${session.target_company}` : ''}
Questions answered: ${answered.length}/${(session.questions || []).length}
Average score: ${avg}
Per-answer verdicts: ${answered.map(a => a.evaluation?.verdict).join(', ')}
Common strengths: ${answered.flatMap(a => a.evaluation?.strengths || []).slice(0, 8).join('; ')}
Common gaps: ${answered.flatMap(a => a.evaluation?.improvements || []).slice(0, 8).join('; ')}

Return JSON:
{
  "readiness_score": 0-100,
  "readiness_tier": "excellent|strong|good|needs_practice|weak",
  "verdict": "1-2 sentence honest verdict",
  "dimensions": {
    "communication":       {"score": 0-100, "comment": "1-sentence"},
    "vocabulary":          {"score": 0-100, "comment": "1-sentence"},
    "response_structure":  {"score": 0-100, "comment": "1-sentence"},
    "star":                {"score": 0-100, "comment": "1-sentence"},
    "leadership":          {"score": 0-100, "comment": "1-sentence"},
    "business_impact":     {"score": 0-100, "comment": "1-sentence"},
    "confidence":          {"score": 0-100, "comment": "1-sentence"}
  },
  "estimated_practice_minutes": integer,
  "top_strengths": [strings],
  "top_gaps": [strings],
  "coaching_plan": [
    {"area": string, "why": string, "action": string, "resource_hint": string}
  ],
  "next_session_recommendation": {
    "type": "technical|behavioral|hr|scenario",
    "focus_areas": [strings],
    "difficulty": "easy|medium|hard"
  },
  "confidence_booster": "1-sentence encouraging closer"
}`
    const report = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4, userId, operation: 'interview_readiness' })
    const flow = !session.flow_summary && Array.isArray(session.turn_log) ? summarizeFlow(session.turn_log) : null
    await repos.interview.update(sessionId, userId, { status: 'complete', readiness_score: report.readiness_score, report, ...(flow ? { flow_summary: flow } : {}) })
    try { await repos.activity.create({ userId, type: 'interview_completed', title: `Mock interview complete: ${session.type}`, detail: `Readiness ${report.readiness_score}%`, ref: sessionId }) } catch {}
    return { session_id: sessionId, ...report }
  }

  // Round 25 — interview-engine consolidation finding: this canonical engine
  // and services/interview/intelligence.service.js (System 2's /interview/
  // mock/* live loop, plus its dashboard/prepare/question-bank surface —
  // none of which has any client consumer today, verified by a repo-wide
  // search) already write to the SAME physical collection (interview_sessions
  // — see intelligence.service.js's own header comment and its `_col()`
  // helper), pre-dating this consolidation. System 2 tags its documents
  // `kind: 'mock'`; this canonical engine's own documents never set that
  // field. Without this filter, any session ever created through System 2
  // would surface here and in /interview/history with the wrong shape
  // (category/current_question/cursor instead of type/questions/answers),
  // rendering as a broken row. Excluding kind:'mock' costs nothing for users
  // who never touched System 2 and fixes real mis-rendering risk for anyone
  // who did — no data is deleted or migrated, it's purely a read-side filter.
  //
  // Part C: both listSessions() and getSession() now pass their result(s)
  // through toPublicSessionView() -- see that function's own header for why
  // (conversation memory must never reach the client, even on a re-fetch of
  // an existing session).
  async listSessions(userId) { return (await repos.interview.findByUser(userId, { limit: 20, filter: { kind: { $ne: 'mock' } } })).map(toPublicSessionView) }
  async getSession(id, userId) { return toPublicSessionView(await repos.interview.findById(id, userId)) }

  /**
   * Phase 9 — record that the browser actually resolved camera/microphone
   * permission for a video-mode session, AFTER the fact (never guessed at
   * session-start time, never blocking question generation on it).
   *
   * This persists ONLY a small consent/capability record (see
   * buildLivePresenceRecord) on the existing session document -- no video
   * frame, byte, or stream ever reaches this method or this server. It is
   * the single write path for the "consent" half of the future-proofed
   * VideoInterviewSession shape described in video-session-model.js; the
   * rest of that shape (recording metadata, storage reference, retention
   * policy) has no write path anywhere in this codebase yet, by design.
   */
  async recordVideoPresence({ userId, sessionId, cameraGranted, microphoneGranted }) {
    const session = await repos.interview.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    const video_presence = buildLivePresenceRecord({ cameraGranted, microphoneGranted })
    await repos.interview.update(sessionId, userId, { video_presence })
    return video_presence
  }

  /**
   * Part C — REAL-TIME AI INTERVIEWER AVATAR, requirement 5/9: mint a
   * short-lived, browser-safe realtime avatar session for THIS session's
   * already-assigned character. The character comes from the session's own
   * persisted persona.character.id (resolved once, at creation, by
   * interviewer-persona.js's deterministic rotation) — there is no
   * characterId parameter here to accept from the client, deliberately:
   * the avatar can never be pointed at a different identity than the one
   * this candidate was already assigned.
   */
  async createAvatarSession({ userId, sessionId }) {
    const session = await repos.interview.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    // The picture stream is billed by the minute: only a video interview that is still running may start one (a typed or voice
    // interview, or one that has ended, would only spend minutes on nobody). Checked before anything is asked of the provider.
    this._assertAvatarAllowed(session)
    const characterId = session.persona?.character?.id
    if (!characterId) throw Object.assign(new Error('This session has no assigned interviewer character.'), { code: 'avatar-no-character' })

    const provider = getAvatarProvider()
    if (!provider.isConfigured()) throw Object.assign(new Error('The AI interviewer avatar is not configured yet.'), { code: 'avatar-unavailable' })

    const asset = resolveCharacterAsset(characterId, provider.providerName)
    if (!asset.available) throw Object.assign(new Error('This interviewer\'s avatar identity is not available yet.'), { code: 'avatar-unavailable', reason: asset.reason })

    return provider.createRealtimeSession({ faceId: asset.faceId, characterId, sessionAggregator: `interview:${sessionId}` })
  }

  /**
   * Part C — REAL-TIME AI INTERVIEWER AVATAR, requirement 5: turn the
   * conversation engine's already-decided interviewer text into audio for
   * the realtime avatar. Reads current_question straight off the session
   * record — there is no `text` parameter here either, for the same reason as
   * createAvatarSession() above: nothing the client sends can make the avatar
   * say anything other than what processAnswerTurn() (or startInterviewTurns()
   * for the opening question) already decided, plus the two fixed lines the
   * server itself writes (opening.js).
   *
   * Three switches, all closed sets the route cleans before they get here:
   *   kind 'question' (default)  the current question. The first question of a video interview is preceded by the
   *                              interviewer's greeting; `repeat: true` (the candidate asked to hear it again)
   *                              says the question alone.
   *   kind 'closing'             the goodbye, only once the interview has ended (answers given, no question left).
   *   kind 'ack'                 the quick "mm-hm, thank you" said the moment an answer ends. `ackKind` ('default' | 'long' |
   *                              'unsure') picks the bank by the SHAPE of the answer (lib/interview/ack-kind.js); the line
   *                              is fixed text, so its sound is kept for hours and shared by every interview in that voice.
   */
  async prepareAvatarSpeech({ userId, sessionId, repeat = false, kind = 'question', part, qid, ackKind }) {
    const session = await repos.interview.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    this._assertSpeechAllowed(session, kind)

    const plan = this._spokenPlan(session, { kind, repeat, ackKind })
    // The page says which question it is speaking (an id the server made, never words). If the interview has moved on
    // since, the page's request is out of date, and speaking the new question over the old one would be worse than silence.
    if (kind === 'question' && typeof qid === 'string' && qid && session.current_question?.id !== qid) {
      throw Object.assign(new Error('The interview has already moved on to another question.'), { code: 'avatar-stale' })
    }

    const provider = getAvatarProvider()
    if (!provider.isConfigured()) throw Object.assign(new Error('The AI interviewer avatar is not configured yet.'), { code: 'avatar-unavailable' })

    const started = Date.now()
    // (a fixed line -- the acknowledgement -- is the same words in the same voice for everyone: the speech memory keeps it for hours)
    const common = { userId, voice: plan.delivery.voice, instructions: plan.delivery.instructions, ...(kind === 'ack' ? { lasting: true } : {}) }
    // No `part`: the whole line in one piece (an older page that does not know about parts).
    if (part === undefined || part === null) return provider.prepareSpeechAudio({ text: plan.text, ...common })

    // The line is cut into a few short parts so the first words can start sooner; the page fetches them in order and
    // plays them one after the other (hooks/useInterviewAvatar.js). The cut depends only on the words, so every part
    // request of one line agrees about where the parts are.
    const pieces = splitSpeech(plan.text)
    if (!Number.isInteger(part) || part < 0 || part >= pieces.length) {
      throw Object.assign(new Error('That part of the interviewer\'s line does not exist.'), { code: 'avatar-no-part' })
    }
    const audio = await provider.prepareSpeechAudio({ text: pieces[part], ...common })
    // One line per request: how long it took to have the speech ready (a line made ahead of time answers in a few
    // milliseconds), so the effect of making speech ahead can be read straight off the log. No words, only sizes.
    log.info('[avatar] speech', { interview: sessionId, kind, part, parts: pieces.length, prep_ms: Date.now() - started, audio_ms: audio.durationMs })
    return { ...audio, kind, part, parts: pieces.length }
  }

  /**
   * Is this a video interview that is still running? The one question both paid things ask first: the picture stream (createAvatarSession)
   * and the interviewer's speech (_assertSpeechAllowed). `closing` lets the goodbye through for an interview just marked complete.
   */
  _assertAvatarAllowed(session, { closing = false } = {}) {
    if (session.mode !== 'video') throw Object.assign(new Error('Only a video interview has a live interviewer.'), { code: 'avatar-not-video' })
    const status = session.status
    const ended = status === 'complete' || status === 'completed' || status === 'abandoned'
    if (ended && !(closing && status !== 'abandoned')) throw Object.assign(new Error('This interview has already ended.'), { code: 'avatar-not-running' })
  }

  /**
   * Only a video interview that is still running, and whose interviewer can be shown, has anything to say aloud. Anything else that
   * asks for speech (a text or voice interview, an interview that has ended, one whose picture service is switched off or out of
   * minutes) would only spend text-to-speech on nobody. The goodbye is the one exception to "still running": it is asked for a moment
   * before the report is stored, so it may arrive just after the interview was marked complete.
   */
  _assertSpeechAllowed(session, kind) {
    this._assertAvatarAllowed(session, { closing: kind === 'closing' })
    const view = toPublicAvatarView(session.persona?.character?.id)
    if (view && view.available === false) throw Object.assign(new Error('The live interviewer is not available for this interview.'), { code: 'avatar-unavailable', reason: view.reason })
  }

  /**
   * What the interviewer says for one request, and in which voice: the words (from the session and from the server's own
   * wording pools -- never from anything the browser sent) and the delivery that fits the moment. Presentation only: it
   * changes how already-decided words are said, never what is said or how anything is scored. Throws a coded error when
   * there is nothing to say of this kind right now.
   *
   * @param {object} session the stored session
   * @param {{ kind?: 'question'|'closing'|'ack', repeat?: boolean, ackKind?: 'default'|'long'|'unsure' }} [request]
   * @returns {{ text: string, delivery: { voice: string, instructions: string } }}
   */
  _spokenPlan(session, { kind = 'question', repeat = false, ackKind = 'default' } = {}) {
    const characterId = session.persona?.character?.id
    const warmth = session.persona?.warmth
    const seed = session.engine_seed || session.id
    const answered = Array.isArray(session.answers) ? session.answers.length : 0

    if (kind === 'closing') {
      if (answered < 1 || session.current_question) throw Object.assign(new Error('The interview has not finished, so there is no goodbye to say yet.'), { code: 'avatar-no-closing' })
      const text = composeClosing({ interviewerName: session.persona?.character?.displayName, candidateName: session.candidate_first_name, seed }).text
      return { text, delivery: speechInstructions({ characterId, moment: 'closing', warmth }) }
    }
    if (kind === 'ack') {
      // The quick "mm-hm, thank you" after an answer. A fixed line written by the server (opening.js); it says nothing about
      // the answer. The turn number only picks which line, and `ackKind` (a closed word, never text) which bank.
      const line = composeAck({ seed, turn: answered, kind: ACK_KINDS.includes(ackKind) ? ackKind : 'default' })
      return { text: line.text, delivery: speechInstructions({ characterId, moment: 'ack', warmth }) }
    }
    // ("give me just a moment" is gone: a page that was open before this change and still asks for it gets a refusal, never the
    // question read out of turn. Any other unknown word is cleaned to the question by the route, as before.)
    if (kind === 'bridge') throw Object.assign(new Error('The interviewer has no line of that kind.'), { code: 'avatar-no-kind' })
    const current = session.current_question
    const text = repeat === true ? (typeof current?.question === 'string' ? current.question.trim() : '') : spokenWithOpening(current)
    if (!text) throw Object.assign(new Error('This session has no current question to speak.'), { code: 'avatar-no-question' })
    // The interviewer's own voice and the delivery that fits this moment (welcoming at the start, warm after a strong
    // answer, gentle after a weak one).
    return { text, delivery: avatarSpeechDelivery(session) }
  }

  /**
   * Starts making the interviewer's next spoken lines in the background, so they are ready (or nearly) by the time the
   * page asks for them: the question that is now current (all of its parts) and the plain acknowledgement the candidate will
   * hear after answering it, or the goodbye when the interview has just ended. (The longer and the kinder acknowledgement are
   * made when the page sees the answer is going that way, and are kept for hours once made.) Only for a video interview whose
   * photoreal interviewer can actually be shown (otherwise nobody would hear it and the speech would be paid for in
   * vain). Never throws and never waits: it is an extra, and a line it did not make in time is made when the page asks.
   *
   * @param {object} session the session as it is (or is about to be) stored
   * @param {string} userId
   * @param {{ kinds?: Array<'question'|'ack'|'closing'> }} [options] limits which lines are made ahead
   */
  warmAvatarSpeech(session, userId, { kinds: only } = {}) {
    try {
      if (!session || session.mode !== 'video') return
      const characterId = session.persona?.character?.id
      if (!characterId) return
      const view = toPublicAvatarView(characterId)
      if (!view?.available || view.provider !== 'simli') return
      const provider = getAvatarProvider()
      if (!provider.isConfigured()) return
      const answered = Array.isArray(session.answers) ? session.answers.length : 0
      // (the answer being given is not stored until its evaluation is done, so while it is being evaluated the stored count is
      // still the one used here, and the acknowledgement the page asks for is this very line)
      const kinds = (session.current_question ? ['question', 'ack'] : (answered >= 1 ? ['closing'] : []))
        .filter((kind) => !Array.isArray(only) || only.includes(kind))
      for (const kind of kinds) {
        let plan
        try { plan = this._spokenPlan(session, { kind }) } catch { continue }
        // The very same cut the page's part requests get (prepareAvatarSpeech): a line made ahead is only useful when it is
        // the same words in the same voice and delivery that are asked for later. (The short acknowledgement is one part.)
        for (const text of splitSpeech(plan.text)) provider.warmSpeechAudio({ text, userId, voice: plan.delivery.voice, instructions: plan.delivery.instructions, ...(kind === 'ack' ? { lasting: true } : {}) })
      }
    } catch (e) {
      log.warn('[avatar] could not start preparing speech ahead', { message: String(e?.message || e).slice(0, 200) })
    }
  }
}

export const interviewIntelligenceService = new InterviewIntelligenceService()
