// Interview Intelligence — personalized mock interview mode.
// Integrates with the user's Career Graph: Resume + ATS + Target Job + Target Company.
// Supports Technical / Behavioral / HR / Scenario question types.
// STAR framework evaluation for behavioral answers.
import { aiService, AIService } from '@/services/ai/ai.service'
import { AI_OPERATIONS } from '@/services/ai/task-routing'
import { repos } from '@/repositories'
import { careerIntelligenceService } from '@/services/intelligence/career-intelligence.service'
import { companiesService } from '@/services/companies/companies.service'
import { resolveRoleProfile, describeRoleProfile } from '@/services/interview/role-profile'
import { normalizeInterviewMode, buildLivePresenceRecord } from '@/services/interview/video-session-model'
import { selectNextQuestionIndex } from '@/services/interview/adaptive-engine'

export const QUESTION_TYPES = ['technical', 'behavioral', 'hr', 'scenario']

export class InterviewIntelligenceService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /**
   * Start a mock interview session — personalized to the user's Career Graph.
   * Returns the first N questions targeted at their role/experience.
   */
  async startSession({ userId, type = 'behavioral', targetRole, targetCompany, jobDescription, questionCount = 5, difficulty = 'medium', mode }) {
    if (!QUESTION_TYPES.includes(type)) throw new Error(`Invalid interview type: ${type}`)
    const graph = await careerIntelligenceService.getCareerGraph(userId)
    if (!graph.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })

    const analysis = graph.latest_resume.analysis || {}
    const cp = graph.career_profile || {}
    const role = targetRole || graph.latest_resume.job_title || cp.target_role || 'the target role'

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
      resumeText: graph.latest_resume.resume_text || '',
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

    const { provider: p, model } = this.ai.providerFor(AI_OPERATIONS.INTERVIEW_BLUEPRINT)
    const system = `You are JobHunter AI's Interview Intelligence Engine. Generate PERSONALIZED interview questions for a specific candidate based on their real resume, target role, and target company. Output STRICT JSON. Never generic. Always tailor to their skills, experience level, and industry.`
    const user = `CANDIDATE CONTEXT:
Target Role: ${role}
${targetCompany ? `Target Company: ${targetCompany}` : ''}
Seniority: ${cp.seniority || analysis.experience_level || 'mid'}
Years: ${cp.years_experience || analysis.years_of_experience || '?'}
Key Skills: ${(analysis.skills || analysis.top_skills || []).slice(0, 15).join(', ')}
Top Strengths: ${(analysis.top_strengths || []).slice(0, 3).join('; ')}
Industries: ${(cp.industries || []).join(', ') || 'general'}
${jobDescription ? `\nJob Description (excerpt): ${jobDescription.slice(0, 1500)}` : ''}

RESOLVED ROLE PROFILE (dynamically classified — use this to calibrate difficulty, vocabulary, and question mix; do not contradict it):
${describeRoleProfile(roleProfile)}
${companyBrief && !companyBrief._error ? `\nCOMPANY CONTEXT (${companyBrief._disclaimer || 'best-effort, verify before relying on it'}):\nInterview style: ${companyBrief.interview_style || 'unknown'}\nCulture pillars: ${(companyBrief.culture_pillars || []).join(', ') || 'unknown'}\nWhat they likely value: ${(companyBrief.strengths_for_candidate || []).join(', ') || 'unknown'}` : ''}

TASK: Generate ${questionCount} ${type} interview questions at ${difficulty} difficulty for this specific candidate applying for ${role}${targetCompany ? ` at ${targetCompany}` : ''}.

Question type semantics:
- technical: role-specific hands-on questions (code, systems, tools, domain concepts)
- behavioral: past-experience questions requiring STAR-format answers
- hr: culture-fit, motivation, compensation, notice period
- scenario: hypothetical situation-based problem-solving

Return JSON:
{
  "session_meta": {
    "type": "${type}",
    "target_role": "${role}",
    "target_company": ${targetCompany ? `"${targetCompany}"` : null},
    "difficulty": "${difficulty}"
  },
  "questions": [
    {
      "id": "q1",
      "question": "the actual interview question",
      "why_asked": "why an interviewer would ask THIS candidate this question",
      "what_theyre_evaluating": "the skill/trait being assessed",
      "answer_framework": "STAR|CARL|technical_walkthrough|first_principles",
      "hints": ["2-3 hints for a good answer"],
      "green_flags": ["things a strong answer would include"],
      "red_flags": ["things to avoid"],
      "sample_strong_answer_outline": "3-5 bullet outline (not a script)",
      "difficulty": "easy|medium|hard",
      "expected_duration_sec": 60-300
    }
  ]
}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.55, model, userId, operation: AI_OPERATIONS.INTERVIEW_BLUEPRINT })

    // Persist session
    const session = await repos.interview.create({
      userId,
      type,
      target_role: role,
      target_company: targetCompany || null,
      job_description: jobDescription || null,
      difficulty,
      questions: raw.questions,
      answers: [],
      status: 'in_progress',
      readiness_score: null,
      // Phase 7, additive: the resolved dynamic profile this session's
      // questions were generated from, kept for transparency and so later
      // phases (adaptive difficulty, audio/video) don't have to re-resolve it.
      role_profile: roleProfile,
      company_brief: companyBrief && !companyBrief._error ? companyBrief : null,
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
    })
    try {
      const { notificationsService } = await import('@/services/notifications/notifications.service')
      await notificationsService.push({
        userId, type: 'interview_reminder',
        title: 'Interview practice session ready',
        body: `${(raw.questions || []).length} tailored ${type} questions for ${role}. Start when you're ready.`,
        url: `/interview/${session.id}`,
        dedupeKey: `interview:start:${session.id}`,
      })
    } catch {}
    return { ...session, meta: raw.session_meta }
  }

  /**
   * Evaluate a single answer against STAR / technical framework criteria.
   * Returns a per-question score + feedback.
   */
  async evaluateAnswer({ userId, sessionId, questionId, answer }) {
    const session = await repos.interview.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    const q = (session.questions || []).find(x => x.id === questionId)
    if (!q) throw new Error('Question not found')
    if (!answer || !answer.trim()) throw new Error('Answer required')

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Interview Evaluator. Score a candidate's answer against the ${q.answer_framework || 'STAR'} framework. Be honest but constructive. Output STRICT JSON.`
    const user = `INTERVIEW TYPE: ${session.type}
TARGET ROLE: ${session.target_role}
${session.target_company ? `TARGET COMPANY: ${session.target_company}` : ''}
QUESTION: ${q.question}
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
  "improved_answer_outline": "3-6 bullet outline of an upgraded answer",
  "follow_up_question": "a follow-up an interviewer might ask"
}`
    const evalRes = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3, userId, operation: 'interview_evaluation' })
    const answers = [...(session.answers || []).filter(a => a.questionId !== questionId), { questionId, answer, evaluation: evalRes, answeredAt: new Date().toISOString() }]
    await repos.interview.update(sessionId, userId, { answers })

    // Phase 10 — Adaptive Interviewing: recommend which of the remaining,
    // already-generated questions to ask next based on the candidate's
    // recent scores, instead of always the next array index. Additive field
    // -- the client falls back to its own original-order logic if this is
    // ever absent, so no existing consumer of this endpoint breaks.
    const askedIndices = session.questions.map((_, i) => i).filter((i) => answers.some((a) => a.questionId === session.questions[i].id))
    const recentScores = answers.map((a) => a.evaluation?.overall_score).filter((v) => typeof v === 'number')
    const recommended_next_index = selectNextQuestionIndex({ questions: session.questions, askedIndices, recentScores })

    return { ...evalRes, recommended_next_index }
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
    await repos.interview.update(sessionId, userId, { status: 'complete', readiness_score: report.readiness_score, report })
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
  async listSessions(userId) { return repos.interview.findByUser(userId, { limit: 20, filter: { kind: { $ne: 'mock' } } }) }
  async getSession(id, userId) { return repos.interview.findById(id, userId) }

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
}

export const interviewIntelligenceService = new InterviewIntelligenceService()
