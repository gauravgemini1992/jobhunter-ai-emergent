// v3.1.6 \u2014 Interview Intelligence Platform (BACKEND ONLY).
//
// This service is the ORCHESTRATOR. It composes:
//   \u2022 ATS Engine (services/ats)                          \u2014 for skill/keyword gaps
//   \u2022 Career Intelligence (services/career)              \u2014 for gap analysis + roadmap
//   \u2022 Resume Rewrite Engine (services/resume)            \u2014 linked back in the plan
//   \u2022 Configuration Service (services/config)            \u2014 all weights & categories
//   \u2022 Entitlement Engine (services/entitlements)         \u2014 upstream, at the route layer
//   \u2022 Deterministic rubric engine (./rubrics)            \u2014 all numeric scoring
//   \u2022 Question Bank (./question-bank)                    \u2014 seeded structured questions
//
// Rules:
//   1. LLM is used ONLY for narrative synthesis: question phrasing, coaching
//      tips, improved answers, company research. NEVER for numeric scores.
//   2. Every numeric score is deterministic (rubrics.js) so results are
//      reproducible and cache-friendly.
//   3. Recommendations always link back to a source (ats/career/rewrite/roadmap)
//      so improvement plans are grounded in real platform intelligence.
//   4. All persistence hits the `interview_sessions` collection with UUID ids.
import { aiService } from '@/services/ai/ai.service'
import { AI_OPERATIONS } from '@/services/ai/task-routing'
import { repos } from '@/repositories'
import { getDb } from '@/repositories/mongo/mongo.client'
import { careerGapService } from '@/services/career/career.service'
import { ENGINE_VERSION } from '@/services/ats/engine/version'
import { companiesService } from '@/services/companies/companies.service'
import { v4 as uuidv4 } from 'uuid'
import { interviewConfig, READINESS_DIMENSIONS } from './config'
import { bankQuery, bankCatalog } from './question-bank'
import { evaluateAnswerRubric } from './rubrics'
import { resolveRoleProfile, describeRoleProfile } from './role-profile'
import { calibrateRubricWeights } from './adaptive-engine'

export const INTERVIEW_ENGINE_VERSION = 'v3.1.6'

// ---- Small helpers ----
async function _col() { return (await getDb()).collection('interview_sessions') }

async function _loadResume(userId, resumeId) {
  const r = await repos.resume.findById(resumeId, userId)
  if (!r) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
  return r
}
async function _optionalAts(userId, id) { try { return id ? await repos.ats.findById(id, userId) : null } catch { return null } }

// LLM narrative helper \u2014 STRICT JSON, tolerant of failure.
// `operation`/`userId` are optional (Phase 7 addition, additive): when
// omitted, behavior is byte-for-byte unchanged from before (plain
// aiService.provider(), no cost-tracking tag) -- this keeps every existing
// evaluation/coaching call site (saveAnswer, evaluateAnswer's coaching call,
// companyResearch) untouched, since evaluation scoring is Phase 10's scope,
// not this phase's. Only the question-generation call sites (prepare,
// mockStart) opt in by passing operation: AI_OPERATIONS.INTERVIEW_BLUEPRINT.
async function _llmJSON(system, user, { timeoutMs = 30000, temperature = 0.35, operation = null, userId = null } = {}) {
  try {
    const { provider: p, model } = operation ? aiService.providerFor(operation) : { provider: aiService.provider(), model: undefined }
    const started = Date.now()
    const out = await Promise.race([
      p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature, model, userId, operation: operation || undefined }),
      new Promise((_, rj) => setTimeout(() => rj(new Error('llm_timeout')), timeoutMs)),
    ])
    return { ...out, _ai_ms: Date.now() - started, _ai_provider: p.name }
  } catch (e) { return { _error: e.message } }
}

async function _buildContext({ userId, resumeId, atsReportId, targetRole, targetJd }) {
  const resume = await _loadResume(userId, resumeId)
  const ats = await _optionalAts(userId, atsReportId)
  // No AI enrichment: the interview tools read only the matched / missing / critical skills and the readiness percentage (all deterministic).
  const gap = await careerGapService.analyze({ userId, resumeId, targetRole, targetJd, atsReportId, enrich: false }).catch(() => null)
  return {
    resume, ats, gap,
    resume_text: (resume.resume_text || '').slice(0, 4500),
    target_role: targetRole || resume.job_title || null,
    jd_excerpt: (targetJd || '').slice(0, 1500),
    ats_summary: ats ? {
      score: ats.overall_ats_score,
      matched: (ats.skill_intelligence?.matched || []).slice(0, 10),
      missing: (ats.skill_intelligence?.critical_missing || []).slice(0, 8),
      strengths: (ats.strengths || []).slice(0, 5),
      weaknesses: (ats.weaknesses || []).slice(0, 5),
    } : null,
    gap_summary: gap ? { readiness_pct: gap.readiness_pct, critical: (gap.critical_skills || []).slice(0, 8), missing: (gap.missing_skills || []).slice(0, 10), matched: (gap.matched_skills || []).slice(0, 10) } : null,
  }
}

async function _priority(score) {
  const t = await interviewConfig.priorityThresholds()
  if (score < t.critical) return 'critical'
  if (score < t.high) return 'high'
  if (score < t.medium) return 'medium'
  return 'low'
}

// -------------------------------------------------------------------------
// Interview Intelligence Service (v3.1.6)
// -------------------------------------------------------------------------
export const interviewIntelService = {

  // ------------ PART 1: Interview Preparation Bundle ------------
  async prepare({ userId, resumeId, targetRole = null, targetJd = null, targetCompany = null, atsReportId = null, difficulty = 'intermediate', num_per_category = 3, categories = null }) {
    const cfgDiffs = await interviewConfig.difficulties()
    if (!cfgDiffs.includes(difficulty)) { const e = new Error('bad difficulty'); e.code = 'BAD_DIFFICULTY'; throw e }
    const cfgCats = await interviewConfig.categories()
    const useCats = Array.isArray(categories) && categories.length ? categories.filter(c => cfgCats.includes(c)) : cfgCats

    const ctx = await _buildContext({ userId, resumeId, atsReportId, targetRole, targetJd })
    // Phase 7 — Universal Role Intelligence: this engine had ZERO reuse of
    // Phase 5's seniority/industry classifiers and no company handling at
    // all (per the Phase 7 audit). Resolved here, additively, without
    // touching _buildContext (readinessScore/improvementPlan/
    // applicationProgress also call it and are out of scope for this phase).
    const roleProfile = resolveRoleProfile({ role: ctx.target_role, company: targetCompany, jobDescription: targetJd, resumeText: ctx.resume_text })
    const companyBrief = targetCompany ? await companiesService.summarize({ userId, name: targetCompany }).catch(() => null) : null

    const out = await _llmJSON(
      "You are an expert interviewer. Generate interview questions PERSONALISED to the candidate's resume, ATS gaps and career gaps. Each question MUST include reason_asked, related_skill, difficulty, expected_competency, expected_topics, followups. Never fabricate employer-internal info. Return STRICT JSON.",
      `TARGET ROLE: ${ctx.target_role}\n${targetCompany ? `TARGET COMPANY: ${targetCompany}\n` : ''}DIFFICULTY: ${difficulty}\nCATEGORIES: ${useCats.join(', ')}\nRESOLVED ROLE PROFILE (dynamically classified from role/JD/resume — use to calibrate difficulty, vocabulary and question mix; do not contradict it):\n${describeRoleProfile(roleProfile)}\n${companyBrief && !companyBrief._error ? `COMPANY CONTEXT (best-effort, verify before relying on it): interview style: ${companyBrief.interview_style || 'unknown'}; culture pillars: ${(companyBrief.culture_pillars || []).join(', ') || 'unknown'}\n` : ''}CONTEXT: ${JSON.stringify({ resume_text: ctx.resume_text.slice(0, 2500), ats_summary: ctx.ats_summary, gap_summary: ctx.gap_summary, jd_excerpt: ctx.jd_excerpt }).slice(0, 5500)}\n\nReturn JSON: { "questions": { ${useCats.map(c => `"${c}": [{ "q": string, "reason_asked": string, "related_skill": string, "difficulty": "beginner|intermediate|advanced", "expected_competency": string, "expected_topics": [strings], "followups": [strings] }]`).join(', ')} }, "focus_areas": [strings] }`,
      { timeoutMs: 35000, operation: AI_OPERATIONS.INTERVIEW_BLUEPRINT, userId },
    )

    const bank = bankQuery({ limit: 200, difficulty })
    const bankByCat = {}
    for (const it of bank.items) { (bankByCat[it.category] = bankByCat[it.category] || []).push({ q: it.q, reason_asked: `Curated for ${it.category} at ${it.difficulty} level.`, related_skill: it.related_skill, difficulty: it.difficulty, expected_competency: it.competency, expected_topics: it.expected_topics, followups: [], source: 'bank' }) }

    const questions = {}
    for (const c of useCats) {
      const ai = Array.isArray(out.questions?.[c]) ? out.questions[c].map(x => ({ ...x, source: 'ai' })) : []
      const merged = [...ai, ...(bankByCat[c] || [])].slice(0, num_per_category)
      questions[c] = merged
    }

    const prepHoursMap = await interviewConfig.prepHours()
    const total = Object.values(questions).reduce((s, arr) => s + arr.length, 0)

    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      ats_engine_version: ENGINE_VERSION,
      target_role: ctx.target_role,
      target_company: targetCompany,
      difficulty,
      categories: useCats,
      questions,
      total_questions: total,
      focus_areas: out.focus_areas || (ctx.gap_summary?.critical || []).slice(0, 5),
      suggested_prep_hours: prepHoursMap[difficulty] || 8,
      context_summary: { has_ats: !!ctx.ats_summary, has_gap: !!ctx.gap_summary, has_jd: !!ctx.jd_excerpt, has_company: !!companyBrief },
      role_profile: roleProfile,
      llm_used: !out._error,
      ai_ms: out._ai_ms || null,
      generated_at: new Date().toISOString(),
    }
  },

  // ------------ PART 2: Mock Interview Engine \u2014 lifecycle ------------
  async mockStart({ userId, resumeId, category = 'technical', targetRole = null, targetJd = null, targetCompany = null, atsReportId = null, difficulty = 'intermediate', num_questions = 5 }) {
    const cfgCats = await interviewConfig.categories()
    if (!cfgCats.includes(category)) { const e = new Error('bad category'); e.code = 'BAD_CATEGORY'; throw e }
    const cfgDiffs = await interviewConfig.difficulties()
    if (!cfgDiffs.includes(difficulty)) { const e = new Error('bad difficulty'); e.code = 'BAD_DIFFICULTY'; throw e }

    const ctx = await _buildContext({ userId, resumeId, atsReportId, targetRole, targetJd })
    // Phase 7, same reasoning as prepare() above.
    const roleProfile = resolveRoleProfile({ role: ctx.target_role, company: targetCompany, jobDescription: targetJd, resumeText: ctx.resume_text })
    const companyBrief = targetCompany ? await companiesService.summarize({ userId, name: targetCompany }).catch(() => null) : null

    const out = await _llmJSON(
      "You are an experienced interviewer. Generate a structured mock interview grounded in the candidate context. Return STRICT JSON.",
      `CATEGORY: ${category}\n${targetCompany ? `TARGET COMPANY: ${targetCompany}\n` : ''}DIFFICULTY: ${difficulty}\nQUESTIONS: ${num_questions}\nRESOLVED ROLE PROFILE (dynamically classified \u2014 use to calibrate difficulty, vocabulary and question mix; do not contradict it):\n${describeRoleProfile(roleProfile)}\n${companyBrief && !companyBrief._error ? `COMPANY CONTEXT (best-effort, verify before relying on it): interview style: ${companyBrief.interview_style || 'unknown'}; culture pillars: ${(companyBrief.culture_pillars || []).join(', ') || 'unknown'}\n` : ''}CONTEXT: ${JSON.stringify({ resume_text: ctx.resume_text.slice(0, 2500), ats_summary: ctx.ats_summary, gap_summary: ctx.gap_summary, jd_excerpt: ctx.jd_excerpt }).slice(0, 5000)}\n\nReturn JSON: { "questions": [{ "q": string, "reason_asked": string, "related_skill": string, "expected_competency": string, "expected_topics": [strings], "followups": [strings], "sample_answer_outline": string, "expected_duration_sec": number }] }`,
      { timeoutMs: 30000, operation: AI_OPERATIONS.INTERVIEW_BLUEPRINT, userId },
    )

    let qs = Array.isArray(out.questions) ? out.questions : []
    if (!qs.length) {
      const bank = bankQuery({ category, difficulty, limit: num_questions })
      qs = bank.items.map(it => ({ q: it.q, reason_asked: `Seed question from bank (${it.category}/${it.difficulty}).`, related_skill: it.related_skill, expected_competency: it.competency, expected_topics: it.expected_topics, followups: [], sample_answer_outline: null, expected_duration_sec: 180 }))
    }
    qs = qs.slice(0, num_questions).map((q, i) => ({ id: `q_${i + 1}_${uuidv4().slice(0, 8)}`, difficulty, ...q }))

    const now = new Date().toISOString()
    const doc = {
      id: uuidv4(), userId, resumeId, kind: 'mock',
      category, difficulty, target_role: ctx.target_role, target_company: targetCompany, target_jd: !!ctx.jd_excerpt,
      ats_report_id: atsReportId || null,
      // Phase 7, additive: kept for transparency and so later phases
      // (adaptive difficulty, audio/video) don't have to re-resolve it.
      role_profile: roleProfile,
      company_brief: companyBrief && !companyBrief._error ? companyBrief : null,
      questions: qs, answers: [], skipped: [], events: [{ type: 'created', at: now }, { type: 'started', at: now }],
      state: 'in_progress',
      cursor: 0,
      time_spent_ms: 0,
      started_at: now, updated_at: now,
      engine_version: INTERVIEW_ENGINE_VERSION,
    }
    try { await (await _col()).insertOne(doc) } catch {}
    return { session_id: doc.id, state: doc.state, category, difficulty, target_role: ctx.target_role, target_company: targetCompany, role_profile: roleProfile, total_questions: qs.length, current_question: qs[0] || null, llm_used: !out._error }
  },

  async _mustLoad(sessionId, userId) {
    const c = await _col()
    const s = await c.findOne({ id: sessionId, userId })
    if (!s) { const e = new Error('Session not found'); e.code = 'SESSION_NOT_FOUND'; throw e }
    return s
  },
  async _appendEvent(sessionId, userId, event, patch = {}) {
    const c = await _col()
    await c.updateOne({ id: sessionId, userId }, { $push: { events: { ...event, at: new Date().toISOString() } }, $set: { updated_at: new Date().toISOString(), ...patch } })
  },

  async nextQuestion({ userId, session_id }) {
    const s = await this._mustLoad(session_id, userId)
    if (!['in_progress', 'paused'].includes(s.state)) { const e = new Error('Session not active'); e.code = 'BAD_STATE'; throw e }
    const idx = Math.min((s.cursor || 0), (s.questions?.length || 0))
    if (idx >= (s.questions?.length || 0)) return { session_id, done: true, question: null, cursor: idx }
    return { session_id, done: false, question: s.questions[idx], cursor: idx, total_questions: s.questions.length, state: s.state }
  },

  async saveAnswer({ userId, session_id, question_id = null, answer, time_spent_ms = 0 }) {
    if (!answer?.trim()) { const e = new Error('answer required'); e.code = 'ANSWER_REQUIRED'; throw e }
    const s = await this._mustLoad(session_id, userId)
    if (s.state === 'completed' || s.state === 'abandoned') { const e = new Error('Session already closed'); e.code = 'CLOSED'; throw e }
    const q = question_id ? (s.questions || []).find(x => x.id === question_id) : s.questions[s.cursor || 0]
    if (!q) { const e = new Error('Question not found'); e.code = 'QUESTION_NOT_FOUND'; throw e }

    // Phase 10 \u2014 Adaptive Evaluation: calibrate the deterministic rubric's
    // weights to the seniority Phase 7 already resolved for this session
    // (role_profile, persisted on mockStart/prepare, previously computed
    // and then never read again). Senior (level 3, or no role_profile at
    // all -- older sessions) is a deliberate no-op, so this changes nothing
    // for the level the base weights were already tuned for.
    const baseWeights = await interviewConfig.rubricWeights()
    const weights = calibrateRubricWeights(baseWeights, s.role_profile?.seniority?.level)
    const rubric = evaluateAnswerRubric({ answer, expectedTopics: q.expected_topics || [], weights })

    const coaching = await _llmJSON(
      "You write concise interview coaching for a candidate answer. Return STRICT JSON. NEVER assign numeric scores \u2014 those are computed separately.",
      `QUESTION: ${q.q}\nEXPECTED_TOPICS: ${(q.expected_topics || []).join(', ')}\nANSWER: ${(answer || '').slice(0, 3500)}\n\nReturn JSON: { "strengths": [strings], "weaknesses": [strings], "improved_answer": string, "improvement_tips": [strings], "followup_question": string }`,
      { timeoutMs: 20000, temperature: 0.35 },
    )

    const evaluation = { ...rubric, coaching: coaching._error ? null : coaching, llm_used: !coaching._error, ai_ms: coaching._ai_ms || null }
    const now = new Date().toISOString()
    const c = await _col()
    const nextCursor = Math.min((s.cursor || 0) + 1, s.questions.length)
    await c.updateOne({ id: session_id, userId }, {
      $push: { answers: { question_id: q.id, question: q.q, related_skill: q.related_skill, expected_topics: q.expected_topics || [], answer, evaluation, time_spent_ms, answered_at: now } },
      $set: { cursor: nextCursor, updated_at: now },
      $inc: { time_spent_ms },
    })
    await this._appendEvent(session_id, userId, { type: 'answer_saved', question_id: q.id })
    return { session_id, evaluation, next_cursor: nextCursor, done: nextCursor >= s.questions.length }
  },

  async skipQuestion({ userId, session_id, question_id = null, reason = null }) {
    const s = await this._mustLoad(session_id, userId)
    if (s.state === 'completed') { const e = new Error('Session already completed'); e.code = 'CLOSED'; throw e }
    const q = question_id ? (s.questions || []).find(x => x.id === question_id) : s.questions[s.cursor || 0]
    if (!q) { const e = new Error('Question not found'); e.code = 'QUESTION_NOT_FOUND'; throw e }
    const c = await _col()
    const nextCursor = Math.min((s.cursor || 0) + 1, s.questions.length)
    await c.updateOne({ id: session_id, userId }, {
      $push: { skipped: { question_id: q.id, reason: reason || null, at: new Date().toISOString() } },
      $set: { cursor: nextCursor, updated_at: new Date().toISOString() },
    })
    await this._appendEvent(session_id, userId, { type: 'skip', question_id: q.id })
    return { session_id, skipped_question_id: q.id, next_cursor: nextCursor, done: nextCursor >= s.questions.length }
  },

  async pauseSession({ userId, session_id }) {
    const s = await this._mustLoad(session_id, userId)
    if (s.state !== 'in_progress') { const e = new Error('Session not in progress'); e.code = 'BAD_STATE'; throw e }
    await this._appendEvent(session_id, userId, { type: 'paused' }, { state: 'paused', paused_at: new Date().toISOString() })
    return { session_id, state: 'paused' }
  },

  async resumeSession({ userId, session_id }) {
    const s = await this._mustLoad(session_id, userId)
    if (s.state !== 'paused') { const e = new Error('Session not paused'); e.code = 'BAD_STATE'; throw e }
    await this._appendEvent(session_id, userId, { type: 'resumed' }, { state: 'in_progress', resumed_at: new Date().toISOString() })
    return { session_id, state: 'in_progress' }
  },

  async finishSession({ userId, session_id }) {
    const s = await this._mustLoad(session_id, userId)
    if (s.state === 'completed') return { session_id, state: 'completed', already: true }
    const answers = s.answers || []
    const overallAvg = answers.length ? Math.round(answers.reduce((a, b) => a + (b?.evaluation?.overall_score || 0), 0) / answers.length) : null
    const completionPct = s.questions?.length ? Math.round((answers.length / s.questions.length) * 100) : 0
    const now = new Date().toISOString()
    await this._appendEvent(session_id, userId, { type: 'completed' }, {
      state: 'completed', completed_at: now,
      summary: { total_questions: s.questions?.length || 0, answered: answers.length, skipped: (s.skipped || []).length, avg_score: overallAvg, completion_pct: completionPct },
    })
    try { await repos.activity.create({ userId, type: 'interview_completed', title: `Mock interview complete: ${s.category}`, detail: `Avg score ${overallAvg ?? 'n/a'} \u2022 ${completionPct}% completion`, ref: session_id }) } catch {}
    return { session_id, state: 'completed', summary: { total_questions: s.questions?.length || 0, answered: answers.length, skipped: (s.skipped || []).length, avg_score: overallAvg, completion_pct: completionPct } }
  },

  async reviewSession({ userId, session_id }) {
    const s = await this._mustLoad(session_id, userId)
    const answers = s.answers || []
    const byCriterion = {}
    for (const a of answers) {
      const sc = a?.evaluation?.scores || {}
      for (const [k, v] of Object.entries(sc)) {
        (byCriterion[k] = byCriterion[k] || []).push(v?.value || 0)
      }
    }
    const criterionAverages = Object.fromEntries(Object.entries(byCriterion).map(([k, arr]) => [k, Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)]))
    const overallAvg = answers.length ? Math.round(answers.reduce((a, b) => a + (b?.evaluation?.overall_score || 0), 0) / answers.length) : null
    return {
      session_id, state: s.state,
      category: s.category, difficulty: s.difficulty, target_role: s.target_role,
      total_questions: s.questions?.length || 0,
      answered: answers.length,
      skipped: (s.skipped || []).length,
      completion_pct: s.questions?.length ? Math.round((answers.length / s.questions.length) * 100) : 0,
      time_spent_ms: s.time_spent_ms || 0,
      overall_avg_score: overallAvg,
      criterion_averages: criterionAverages,
      questions: (s.questions || []).map(q => ({ id: q.id, q: q.q, related_skill: q.related_skill, expected_topics: q.expected_topics || [] })),
      answers: answers.map(a => ({ question_id: a.question_id, question: a.question, answer: a.answer, evaluation: a.evaluation, answered_at: a.answered_at, time_spent_ms: a.time_spent_ms || 0 })),
      skipped_details: s.skipped || [],
      events: s.events || [],
      engine_version: INTERVIEW_ENGINE_VERSION,
    }
  },

  // ------------ PART 3: Standalone Answer Evaluation ------------
  async evaluateAnswer({ userId, resumeId = null, question, answer, category = 'behavioral', expected_topics = [], session_id = null, atsReportId = null }) {
    if (!answer?.trim()) { const e = new Error('answer required'); e.code = 'ANSWER_REQUIRED'; throw e }
    if (!question?.trim()) { const e = new Error('question required'); e.code = 'QUESTION_REQUIRED'; throw e }

    const weights = await interviewConfig.rubricWeights()
    const rubric = evaluateAnswerRubric({ answer, expectedTopics: expected_topics, weights })

    const coaching = await _llmJSON(
      "You provide narrative coaching for a candidate answer. Return STRICT JSON. NEVER assign numeric scores \u2014 those are computed separately.",
      `CATEGORY: ${category}\nQUESTION: ${question}\nEXPECTED_TOPICS: ${expected_topics.join(', ')}\nANSWER: ${(answer || '').slice(0, 3500)}\n\nReturn JSON: { "strengths": [strings], "weaknesses": [strings], "improved_answer": string, "improvement_tips": [strings], "followup_question": string }`,
      { timeoutMs: 20000, temperature: 0.35 },
    )

    const evaluation = { ...rubric, coaching: coaching._error ? null : coaching, llm_used: !coaching._error, ai_ms: coaching._ai_ms || null }

    if (session_id) {
      try {
        await (await _col()).updateOne({ id: session_id, userId }, {
          $push: { answers: { question_id: null, question, answer, evaluation, answered_at: new Date().toISOString() } },
          $set: { updated_at: new Date().toISOString() },
        })
      } catch {}
    }
    return { engine_version: INTERVIEW_ENGINE_VERSION, category, session_id, ...evaluation }
  },

  // ------------ PART 4: Interview Readiness ------------
  async readinessScore({ userId, resumeId, targetRole = null, targetJd = null, atsReportId = null }) {
    const ctx = await _buildContext({ userId, resumeId, atsReportId, targetRole, targetJd })
    const weights = await interviewConfig.readinessWeights()

    const answersAgg = await this._recentCriterionAverages(userId, 5)

    const atsScore = ctx.ats_summary?.score ?? 60
    const skillReadiness = ctx.gap_summary?.readiness_pct ?? 55
    const matched = ctx.gap_summary?.matched || []
    const leaderMatched = matched.filter(s => /lead|mentor|manage|drive|coach|own/i.test(s)).length
    const commSignal = answersAgg?.communication ?? Math.round(atsScore * 0.6 + 30)
    const techSignal = answersAgg?.technical_accuracy ?? Math.round(skillReadiness * 0.7 + atsScore * 0.3)
    const behavioralSignal = answersAgg?.star_method ?? Math.round(atsScore * 0.4 + 40)
    const leadershipSignal = answersAgg?.leadership ?? Math.min(100, 40 + leaderMatched * 15)
    const domainSignal = Math.min(100, Math.round(((ctx.ats_summary?.matched || []).length) * 6 + skillReadiness * 0.4 + 20))

    const dimensions = {
      technical:     { value: techSignal,       evidence: { ats_score: atsScore, skill_readiness: skillReadiness, recent_rubric: answersAgg?.technical_accuracy ?? null }, reason: 'Composite of ATS keyword+skill match and recent technical-accuracy rubric scores.', suggested_improvement: 'Practice 3\u20135 technical scenarios from the priority skill gaps.',  estimated_improvement: Math.min(20, Math.max(4, 90 - techSignal)) },
      behavioral:    { value: behavioralSignal, evidence: { star_method: answersAgg?.star_method ?? null, ats_score: atsScore },                                       reason: 'Driven by STAR-method detection across recent mock answers.',                       suggested_improvement: 'Rehearse 3 STAR stories covering ownership, conflict, and impact.',            estimated_improvement: Math.min(18, Math.max(3, 88 - behavioralSignal)) },
      leadership:    { value: leadershipSignal, evidence: { leadership_markers_in_gap: leaderMatched, recent_rubric: answersAgg?.leadership ?? null },                  reason: 'Combination of leadership signals in matched skills and rubric leadership score.', suggested_improvement: 'Prepare two stories demonstrating scope, sponsorship and outcomes.',           estimated_improvement: Math.min(18, Math.max(3, 88 - leadershipSignal)) },
      communication: { value: commSignal,       evidence: { recent_rubric: answersAgg?.communication ?? null, ats_score: atsScore },                                     reason: 'Rolling average of the communication rubric across recent mock answers.',        suggested_improvement: 'Tighten answers to 120\u2013250 words and reduce filler phrases.',                  estimated_improvement: Math.min(15, Math.max(3, 90 - commSignal)) },
      domain:        { value: domainSignal,     evidence: { matched_domain_skills: (ctx.ats_summary?.matched || []).slice(0, 8), skill_readiness: skillReadiness },       reason: 'Coverage of domain-specific skills present in matched skills and JD.',        suggested_improvement: 'Deep-dive one flagship domain project into a 5-minute story.',               estimated_improvement: Math.min(18, Math.max(3, 90 - domainSignal)) },
    }

    const overall = Math.round(READINESS_DIMENSIONS.reduce((acc, k) => acc + (dimensions[k].value || 0) * (weights[k] || 0), 0))

    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      ats_engine_version: ENGINE_VERSION,
      target_role: ctx.target_role,
      overall,
      readiness_tier: overall >= 85 ? 'excellent' : overall >= 70 ? 'strong' : overall >= 55 ? 'good' : overall >= 40 ? 'needs_practice' : 'weak',
      dimensions,
      weights,
      context_summary: { has_ats: !!ctx.ats_summary, has_gap: !!ctx.gap_summary, recent_answers_used: answersAgg?._sample_size || 0 },
      generated_at: new Date().toISOString(),
    }
  },
  async _recentCriterionAverages(userId, sessionsToScan = 5) {
    try {
      const c = await _col()
      const rows = await c.find({ userId }).sort({ updated_at: -1 }).limit(sessionsToScan).project({ answers: 1 }).toArray()
      const buckets = {}
      let sample = 0
      for (const r of rows) for (const a of (r.answers || [])) {
        sample++
        for (const [k, v] of Object.entries(a?.evaluation?.scores || {})) (buckets[k] = buckets[k] || []).push(v?.value || 0)
      }
      if (!sample) return null
      const avg = Object.fromEntries(Object.entries(buckets).map(([k, arr]) => [k, Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)]))
      avg._sample_size = sample
      return avg
    } catch { return null }
  },

  // ------------ PART 5: Company Preparation ------------
  async companyResearch({ userId, companyName, targetRole = null, publicNotes = null }) {
    if (!companyName?.trim()) { const e = new Error('companyName required'); e.code = 'COMPANY_REQUIRED'; throw e }
    const out = await _llmJSON(
      "You provide company preparation guidance using ONLY publicly known information. Never fabricate internal team names, salary bands, confidential roadmaps. Include a disclaimer. Return STRICT JSON.",
      `COMPANY: ${companyName}\nTARGET ROLE: ${targetRole || 'not specified'}\nUSER NOTES: ${publicNotes || 'none'}\n\nReturn JSON: { "overview": string, "public_context": [strings], "role_expectations": [strings], "preparation_areas": [strings], "likely_interview_topics": [strings], "suggested_questions_to_ask": [strings], "disclaimer": string, "confidence": "high|medium|low" }`,
      { timeoutMs: 25000, temperature: 0.3 },
    )
    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      company: companyName, target_role: targetRole,
      overview: out.overview || null,
      public_context: out.public_context || [],
      role_expectations: out.role_expectations || [],
      preparation_areas: out.preparation_areas || [],
      likely_interview_topics: out.likely_interview_topics || [],
      suggested_questions_to_ask: out.suggested_questions_to_ask || [],
      disclaimer: out.disclaimer || 'Publicly known information only. Not sourced from proprietary employer data.',
      confidence: out.confidence || 'medium',
      llm_used: !out._error,
      ai_ms: out._ai_ms || null,
    }
  },

  // ------------ PART 6: Interview Improvement Plan ------------
  async improvementPlan({ userId, resumeId, targetRole = null, targetJd = null, atsReportId = null }) {
    const readiness = await this.readinessScore({ userId, resumeId, targetRole, targetJd, atsReportId })
    const ctx = await _buildContext({ userId, resumeId, atsReportId, targetRole, targetJd })

    let latestRoadmap = null
    try { if (repos.roadmap?.findLatestByUser) latestRoadmap = await repos.roadmap.findLatestByUser(userId).catch(() => null) } catch {}

    const recent = await this._recentCriterionAverages(userId, 5)
    const items = []

    for (const [dim, obj] of Object.entries(readiness.dimensions)) {
      const p = await _priority(obj.value)
      items.push({
        area: `Improve ${dim} readiness`,
        priority: p,
        current_score: obj.value,
        estimated_gain: obj.estimated_improvement,
        why: obj.reason,
        action: obj.suggested_improvement,
        linked_to: { source: 'readiness', dimension: dim, ats_score: ctx.ats_summary?.score ?? null, career_gap_readiness: ctx.gap_summary?.readiness_pct ?? null },
      })
    }

    for (const skill of (ctx.gap_summary?.critical || []).slice(0, 5)) {
      items.push({
        area: `Close skill gap: ${skill}`,
        priority: 'critical',
        current_score: null,
        estimated_gain: 8,
        why: `Skill "${skill}" is flagged critical by Career Gap analysis and appears in the target JD.`,
        action: `Rehearse two STAR stories that highlight ${skill}. Use /api/resume/rewrite/section to strengthen bullets that mention ${skill}.`,
        linked_to: { source: 'career_gap', skill, rewrite_endpoint: '/api/resume/rewrite/section', roadmap_id: latestRoadmap?.id || null },
      })
    }

    for (const w of (ctx.ats_summary?.weaknesses || []).slice(0, 4)) {
      items.push({
        area: `Address ATS weakness: ${typeof w === 'string' ? w : (w.label || w.name || 'weakness')}`,
        priority: 'high',
        current_score: ctx.ats_summary?.score ?? null,
        estimated_gain: 6,
        why: 'Recruiter-mode ATS engine flagged this as a hiring-manager concern.',
        action: 'Prepare a two-minute answer that neutralises this concern with concrete evidence.',
        linked_to: { source: 'ats', ats_endpoint: '/api/ats/analyze' },
      })
    }

    if (recent) {
      for (const [k, v] of Object.entries(recent)) {
        if (k.startsWith('_')) continue
        if ((v || 0) < 60) {
          const p = await _priority(v)
          items.push({
            area: `Strengthen ${k.replace(/_/g, ' ')} in answers`,
            priority: p,
            current_score: v,
            estimated_gain: Math.min(20, 90 - v),
            why: `Rolling rubric average across recent mock sessions is ${v}.`,
            action: `Redo 2 mock questions and target the specific weakness in "${k}". Use POST /api/interview/evaluate for standalone practice.`,
            linked_to: { source: 'rubric', criterion: k },
          })
        }
      }
    }

    const order = { critical: 0, high: 1, medium: 2, low: 3 }
    items.sort((a, b) => (order[a.priority] - order[b.priority]) || ((b.estimated_gain || 0) - (a.estimated_gain || 0)))

    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      target_role: ctx.target_role,
      overall_readiness: readiness.overall,
      readiness_tier: readiness.readiness_tier,
      items,
      summary: {
        critical: items.filter(i => i.priority === 'critical').length,
        high: items.filter(i => i.priority === 'high').length,
        medium: items.filter(i => i.priority === 'medium').length,
        low: items.filter(i => i.priority === 'low').length,
      },
      linked_engines: { ats: '/api/ats/analyze', career_gap: '/api/career/gap', roadmap: latestRoadmap?.id ? `/api/roadmap/${latestRoadmap.id}` : '/api/roadmap/latest', rewrite: '/api/resume/rewrite/section' },
      generated_at: new Date().toISOString(),
    }
  },

  // ------------ PART 7: Question Bank ------------
  async questionBank({ category = null, difficulty = null, limit = 20, related_skill = null } = {}) {
    const cats = await interviewConfig.categories()
    const diffs = await interviewConfig.difficulties()
    const cat = category && cats.includes(category) ? category : null
    const diff = difficulty && diffs.includes(difficulty) ? difficulty : null
    const q = bankQuery({ category: cat, difficulty: diff, limit, related_skill })
    return { engine_version: INTERVIEW_ENGINE_VERSION, ...q, filters: { category: cat, difficulty: diff, related_skill } }
  },

  async questionBankCatalog() {
    return { engine_version: INTERVIEW_ENGINE_VERSION, ...bankCatalog() }
  },

  // ------------ PART 8: Session Analytics ------------
  async sessionHistory(userId, { limit = 20 } = {}) {
    try {
      const c = await _col()
      const rows = await c.find({ userId }).sort({ updated_at: -1 }).limit(limit).project({ _id: 0, id: 1, category: 1, difficulty: 1, target_role: 1, state: 1, started_at: 1, updated_at: 1, completed_at: 1, questions: 1, answers: 1, skipped: 1, time_spent_ms: 1 }).toArray()
      return {
        engine_version: INTERVIEW_ENGINE_VERSION,
        total: rows.length,
        items: rows.map(r => ({
          id: r.id, category: r.category, difficulty: r.difficulty, target_role: r.target_role,
          state: r.state, started_at: r.started_at, updated_at: r.updated_at, completed_at: r.completed_at || null,
          total_questions: r.questions?.length || 0,
          answered: (r.answers || []).length,
          skipped: (r.skipped || []).length,
          completion_pct: r.questions?.length ? Math.round(((r.answers || []).length / r.questions.length) * 100) : 0,
          avg_score: (r.answers || []).length ? Math.round((r.answers || []).reduce((a, b) => a + (b?.evaluation?.overall_score || 0), 0) / (r.answers || []).length) : null,
          time_spent_ms: r.time_spent_ms || 0,
        })),
      }
    } catch { return { engine_version: INTERVIEW_ENGINE_VERSION, total: 0, items: [] } }
  },

  async analytics(userId, { window = 10 } = {}) {
    const { items } = await this.sessionHistory(userId, { limit: window })
    const byCategory = {}
    for (const s of items) {
      const arr = byCategory[s.category] = byCategory[s.category] || { count: 0, avg_score_sum: 0, avg_score_n: 0, completion_sum: 0 }
      arr.count++
      if (s.avg_score != null) { arr.avg_score_sum += s.avg_score; arr.avg_score_n++ }
      arr.completion_sum += s.completion_pct || 0
    }
    const trend = [...items].sort((a, b) => new Date(a.started_at) - new Date(b.started_at)).map(s => ({ id: s.id, category: s.category, started_at: s.started_at, avg_score: s.avg_score, completion_pct: s.completion_pct }))
    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      window_size: window,
      total_sessions: items.length,
      total_time_spent_ms: items.reduce((s, r) => s + (r.time_spent_ms || 0), 0),
      by_category: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, { count: v.count, avg_score: v.avg_score_n ? Math.round(v.avg_score_sum / v.avg_score_n) : null, avg_completion_pct: v.count ? Math.round(v.completion_sum / v.count) : 0 }])),
      trend,
      improvement_trend_signal: trend.length >= 2 ? Math.round((trend[trend.length - 1]?.avg_score || 0) - (trend[0]?.avg_score || 0)) : null,
    }
  },

  // ------------ Aggregate views ------------
  async applicationProgress({ userId, resumeId, targetRole, atsReportId = null }) {
    const ctx = await _buildContext({ userId, resumeId, atsReportId, targetRole })
    let sessions = []
    try {
      const c = await _col()
      sessions = await c.find({ userId, target_role: targetRole }).sort({ updated_at: -1 }).limit(10).project({ _id: 0, id: 1, category: 1, difficulty: 1, updated_at: 1, answers: 1, state: 1 }).toArray()
    } catch {}
    const answered = sessions.reduce((s, r) => s + (r.answers?.length || 0), 0)
    const evals = sessions.flatMap(s => (s.answers || []).map(a => a?.evaluation?.overall_score).filter(Number.isFinite))
    const avgScore = evals.length ? Math.round(evals.reduce((a, b) => a + b, 0) / evals.length) : null
    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      target_role: targetRole, resume_id: resumeId,
      ats_score: ctx.ats_summary?.score ?? null,
      gap_readiness_pct: ctx.gap_summary?.readiness_pct ?? null,
      total_mock_sessions: sessions.length,
      total_answers_evaluated: answered,
      average_answer_score: avgScore,
      sessions: sessions.map(s => ({ id: s.id, category: s.category, difficulty: s.difficulty, state: s.state, updated_at: s.updated_at, answers_count: s.answers?.length || 0 })),
    }
  },

  async dashboard(userId) {
    const { items } = await this.sessionHistory(userId, { limit: 10 })
    const byCat = {}
    for (const s of items) { (byCat[s.category] = byCat[s.category] || []).push(s.avg_score) }
    const trend = Object.entries(byCat).map(([cat, arr]) => {
      const vs = arr.filter(Number.isFinite)
      return { category: cat, avg_score: vs.length ? Math.round(vs.reduce((a, b) => a + b, 0) / vs.length) : null, sessions: arr.length }
    })
    return {
      engine_version: INTERVIEW_ENGINE_VERSION,
      as_of: new Date().toISOString(),
      recent_sessions: items.slice(0, 8),
      improvement_trends: trend,
      total_sessions: items.length,
    }
  },

  // ------------ PART 10 config surface ------------
  async config() { return interviewConfig.snapshot() },
}
