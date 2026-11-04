// v4.0.0 — AI Career Intelligence Studio orchestrator.
//
// This service is *pure* orchestration. It does NOT contain:
//   - resume parsing
//   - ATS scoring calculations
//   - rewrite / diff logic
//   - cover-letter generation logic
//   - LinkedIn analyzer logic
//   - career-roadmap logic
// All of those live in the frozen v3.x services and are simply invoked here.
// The Studio only:
//   1. Persists a per-resume session with 16 scene states.
//   2. Runs light adaptive AI micro-prompts (interview questions, achievement
//      discovery, missing-section drafts) which are structured JSON calls
//      through the existing aiService, mirroring how every other v3.x
//      intelligence service already does it.
//   3. Assembles the final export bundle by calling the ONE unified export
//      engine in services/pdf.

import { v4 as uuid } from 'uuid'
import { StudioSessionMongoRepository } from '@/repositories/mongo/studio.mongo.repo.js'
import { repos } from '@/repositories'
import { atsService } from '@/services/ats/ats.service'
import { careerIntelligenceService } from '@/services/intelligence/career-intelligence.service'
import { coverLetterService } from '@/services/intelligence/cover-letter.service'
import { careerRoadmapService } from '@/services/intelligence/career-roadmap.service'
import { linkedinService } from '@/services/career/linkedin.service'
import { aiService } from '@/services/ai/ai.service'

const studioRepo = new StudioSessionMongoRepository()

// ---------- Step catalogue ----------
export const STUDIO_STEPS = [
  { key: 'scan',        n: 1,  title: 'Career Intelligence Scan',       narrator: 'Reading your whole career graph — not just the resume.' },
  { key: 'interview',   n: 2,  title: 'Dynamic AI Career Interview',    narrator: 'A senior recruiter is going to ask you a few sharp questions.' },
  { key: 'skills',      n: 3,  title: 'Missing Skills Intelligence',    narrator: 'Which of these do you actually have? Never inventing anything.' },
  { key: 'achievements',n: 4,  title: 'Achievement Discovery',          narrator: 'Turning quiet wins into recruiter-quality bullets.' },
  { key: 'experience',  n: 5,  title: 'Experience Deep Dive',           narrator: 'Company by company — the story behind the roles.' },
  { key: 'sections',    n: 6,  title: 'Missing Sections',               narrator: 'Sections that hurt your ATS score today.' },
  { key: 'timeline',    n: 7,  title: 'Career Timeline Validation',     narrator: 'Every date, every promotion, verified.' },
  { key: 'jd',          n: 8,  title: 'Job-Specific Optimization',      narrator: 'Optional: paste a JD, get a tailored resume variant.' },
  { key: 'recruiter',   n: 9,  title: 'Recruiter Intelligence',         narrator: 'How a hiring manager will read this resume.' },
  { key: 'health',      n: 10, title: 'Live Career Health',             narrator: 'Real-time scores that update as you accept improvements.' },
  { key: 'linkedin',    n: 11, title: 'LinkedIn Optimization',          narrator: 'Ready-to-paste headline, About, keywords.' },
  { key: 'cover',       n: 12, title: 'Cover Letter Studio',            narrator: 'Six voices — professional, executive, startup, corporate, technical, hiring-manager.' },
  { key: 'learning',    n: 13, title: 'Learning Intelligence',          narrator: 'For real gaps, we build a plan — never faked skills.' },
  { key: 'confidence',  n: 14, title: 'Confidence Engine',              narrator: 'Every claim is labelled Verified, Derived, Suggested or Estimated.' },
  { key: 'versions',    n: 15, title: 'Resume Version Studio',          narrator: 'Preview, diff, accept, restore — reusing the existing version engine.' },
  { key: 'deliverables',n: 16, title: 'Final Deliverables',             narrator: 'One click. Everything exported.' },
]

function emptyStepState() { return { status: 'pending', data: null, ranAt: null } }

function emptySession({ userId, resumeId }) {
  const steps = {}
  for (const s of STUDIO_STEPS) steps[s.key] = emptyStepState()
  return {
    userId,
    resumeId,
    currentStep: 'scan',
    atsReportId: null,
    steps,
    interview: { role: null, turns: [], plan: null },
    accepted_improvements: [],
    confidence_ledger: [], // { source: 'ats'|'interview'|..., claim, label, confidence, ts }
    exports: null,
  }
}

export class StudioService {
  /** Create-or-resume the Studio session for a resume. */
  async openSession(userId, resumeId) {
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
    const existing = await studioRepo.findByResume(userId, resumeId)
    if (existing) return { session: existing, resume }
    // If the user just uploaded a new resume, archive any older active session
    await studioRepo.archivePrevious(userId, resumeId)
    const seed = emptySession({ userId, resumeId })
    const created = await studioRepo.create(seed)
    return { session: created, resume }
  }

  async get(userId, sessionId) { return studioRepo.findById(sessionId, userId) }

  async list(userId) { return studioRepo.listByUser(userId) }

  async patch(userId, sessionId, patch) { return studioRepo.update(sessionId, userId, patch) }

  /**
   * Advance a step. Delegates to the step's runner, then persists.
   *
   * `policy(session)` (optional, services/gating/studio-policy.js: studioStepPlan) is asked once the session is loaded and the earlier steps
   * are known to be complete. It answers { skip } (every tool the step is made of is out of reach: store that locked marker instead of running
   * the step), or { allow, settle } (run the step leaving out the tools `allow` marks false, then call settle(result) once the result is saved so
   * the uses are taken only for work that happened). Without a policy the step runs exactly as before.
   */
  async runStep(userId, sessionId, stepKey, payload = {}, { policy = null } = {}) {
    const session = await this.get(userId, sessionId)
    if (!session) { const e = new Error('Session not found'); e.code = 'NOT_FOUND'; throw e }
    const step = STUDIO_STEPS.find(s => s.key === stepKey)
    if (!step) { const e = new Error('Unknown step'); e.code = 'UNKNOWN_STEP'; throw e }
    const runner = STEP_RUNNERS[stepKey]
    if (!runner) { const e = new Error('Step not implemented'); e.code = 'NOT_IMPL'; throw e }

    // v4.1 Post-Beta Fix — Server-side sequential gating.
    // Prevent URL / API bypass. A scene can only run if EVERY prior scene has
    // status:'complete'. Client-side gating alone is not enough.
    const idx = STUDIO_STEPS.findIndex(s => s.key === stepKey)
    if (idx > 0) {
      const priorSteps = STUDIO_STEPS.slice(0, idx)
      const missing = priorSteps.find((p) => (session.steps?.[p.key]?.status !== 'complete'))
      if (missing) {
        const e = new Error(`Complete "${missing.title}" first — it unlocks this stage.`)
        e.code = 'SCENE_LOCKED'
        e.locked = { requires: missing.key, requiresTitle: missing.title }
        throw e
      }
    }

    const decided = policy ? await policy(session) : null
    if (decided && decided.ok === false) { const e = new Error(decided.decision?.message || 'This is not part of your plan.'); e.code = 'PLAN_BLOCKED'; e.decision = decided.decision; throw e }
    const result = decided?.skip ? { data: decided.skip } : await runner({ userId, session, payload, allow: decided?.allow })

    const patch = {
      steps: {
        ...(session.steps || {}),
        [stepKey]: { status: 'complete', data: result?.data ?? null, ranAt: new Date().toISOString() },
      },
      currentStep: result?.nextStep || nextStepKey(stepKey),
    }
    if (result?.sessionPatch) Object.assign(patch, result.sessionPatch)
    const updated = await studioRepo.update(sessionId, userId, patch)
    // The result is saved: now take the uses (never for a locked step, and only for what the runner says it really did).
    if (decided?.settle && !decided.skip) { try { await decided.settle(result) } catch (e) { console.warn('[studio/settle]', stepKey, e?.message || e) } }
    return updated
  }

  /** Record an accepted improvement (updates live Career Health projections). */
  async acceptImprovement(userId, sessionId, improvement) {
    const session = await this.get(userId, sessionId)
    if (!session) throw new Error('Session not found')
    const next = [...(session.accepted_improvements || []), { ...improvement, id: uuid(), acceptedAt: new Date().toISOString() }]
    return studioRepo.update(sessionId, userId, { accepted_improvements: next })
  }

  /** Record a Confidence Engine ledger entry. */
  async logConfidence(userId, sessionId, entry) {
    const session = await this.get(userId, sessionId)
    if (!session) throw new Error('Session not found')
    const next = [...(session.confidence_ledger || []), { ...entry, ts: new Date().toISOString() }]
    return studioRepo.update(sessionId, userId, { confidence_ledger: next })
  }

  /**
   * Phase 11 — closes the Studio ↔ Master Resume gap (the "Job-Specific
   * Optimization" scene previously only produced a JD-scored ATS report and
   * never materialized an actual job-specific resume). This method performs
   * the last two steps of the desired flow:
   *   ... Preview / Accept / Edit / Reject (already exists, on /ats) → Job-specific Resume → ATS Re-score
   *
   * It creates NO new AI content of its own: it takes a resume_versions row
   * the user has ALREADY reviewed and explicitly accepted or edited via the
   * existing /ats Preview/Accept/Edit/Reject flow (services/resume/versions.service.js),
   * and persists its already-approved text as a real, independent variant via
   * the existing Phase 6 variantService — never fabricating anything, never
   * touching the master resume.
   */
  async finalizeJobSpecificVariant(userId, sessionId, versionId) {
    const session = await this.get(userId, sessionId)
    if (!session) { const e = new Error('Session not found'); e.code = 'NOT_FOUND'; throw e }

    // Resume Intelligence directive, STEP F — this method's original
    // validate -> createVariant -> re-score sequence now lives in
    // variantService.finalizeVersionAsResume(), extracted so the plain /ats
    // Job-Specific Optimization workspace (no Studio session) can reach the
    // exact same behavior without duplicating it. This call reproduces this
    // method's original external behavior exactly — same error codes/
    // messages, same provenance shape, same re-score-only-if-JD-present rule.
    const { variantService } = await import('@/services/resume/variant.service')
    const { variant, rescore } = await variantService.finalizeVersionAsResume({
      userId,
      resumeId: session.resumeId,
      versionId,
      jobDescription: session.jobDescription || null,
      jobTitle: session.targetRole || null,
      note: 'Created from Studio → Job-Specific Optimization (Phase 11)',
    })

    await studioRepo.update(sessionId, userId, {
      jobSpecificVariant: { resumeId: variant.id, atsReportId: rescore?.id || null, versionId, createdAt: new Date().toISOString() },
    })

    return { variant, rescore }
  }

  /** Build the export bundle spec (client renders each PDF via existing endpoints). */
  async exportBundle(userId, sessionId) {
    const session = await this.get(userId, sessionId)
    if (!session) throw new Error('Session not found')
    const resume = await repos.resume.findById(session.resumeId, userId)
    const atsReport = session.atsReportId ? await repos.ats.findById(session.atsReportId, userId) : null
    const items = [
      { key: 'ats',      title: 'ATS Report PDF',              format: 'pdf',  href: atsReport ? `/api/ats/${atsReport.id}/pdf` : null },
      { key: 'career',   title: 'Career Intelligence Report',  format: 'pdf',  href: `/api/studio/session/${sessionId}/export/career.pdf` },
      { key: 'cover',    title: 'Cover Letter PDF',            format: 'pdf',  href: `/api/studio/session/${sessionId}/export/cover.pdf` },
      { key: 'resume',   title: 'Resume PDF',                  format: 'pdf',  href: `/api/studio/session/${sessionId}/export/resume.pdf` },
      { key: 'docx',     title: 'Resume DOCX',                 format: 'docx', href: '/api/resume/export/docx', method: 'POST', body: { resume_text: resume?.resume_text || '' } },
      // A scene the plan does not include stores a locked marker instead of a result: it is not something to download.
      { key: 'linkedin', title: 'LinkedIn Snippets',           format: 'text', data: realResult(session.steps?.linkedin?.data) },
      { key: 'learning', title: 'Learning Plan',               format: 'text', data: realResult(session.steps?.learning?.data) },
      { key: 'roadmap',  title: 'Career Roadmap',              format: 'text', data: session.steps?.recruiter?.data?.roadmap || null },
    ].filter(x => x.href || x.data)
    const patch = { exports: { items, generatedAt: new Date().toISOString() } }
    await studioRepo.update(sessionId, userId, patch)
    return { items, session_id: sessionId }
  }
}

// The stored result of a scene, or null when the plan locked the scene (services/gating/studio-policy.js: lockedMarker).
export function realResult(data) {
  return data && typeof data === 'object' && data.locked !== true ? data : null
}

function nextStepKey(current) {
  const i = STUDIO_STEPS.findIndex(s => s.key === current)
  return STUDIO_STEPS[i + 1]?.key || current
}

// -------------------------------------------------------------------------
// Step runners — every runner returns `{ data, sessionPatch? , nextStep? }`.
// Each one reuses an existing v3.x service; only the interview-adaptive and
// achievement-discovery scenes use aiService directly with STRICT JSON output.
// -------------------------------------------------------------------------

async function runScan({ userId, session, payload }) {
  // Ensure we have (or create) an ATS report; then compute Career Intelligence.
  let atsReportId = session.atsReportId
  let atsReport = atsReportId ? await repos.ats.findById(atsReportId, userId) : null
  let createdReport = false
  if (!atsReport) {
    createdReport = true
    const resume = await repos.resume.findById(session.resumeId, userId)
    atsReport = await atsService.analyze({ userId, resumeId: session.resumeId, jobDescription: payload?.jobDescription || resume?.job_title || '' })
    atsReportId = atsReport.id
  }
  let ci = null
  try {
    ci = await careerIntelligenceService.computeScore({ userId, targetRole: payload?.targetRole || atsReport?.metadata?.job_title, jobDescription: payload?.jobDescription })
  } catch (e) { ci = { error: e.message, overall_score: atsReport?.overall_ats_score || 0 } }
  const scan = {
    ats: {
      overall: atsReport.overall_ats_score,
      scores: atsReport.detailed_scores || atsReport.scores || {},
      recruiter_summary: atsReport?.recruiter_insights?.recruiter_summary || atsReport?.recruiter_perspective,
    },
    career_intelligence: ci,
  }
  // Each scan run makes AI calls (the ATS report when there is none yet, and always the career-intelligence score): one ATS-type use, unless the
  // run produced nothing (a score that failed on a report that already existed).
  return { data: scan, sessionPatch: { atsReportId }, used: (createdReport || !ci?.error) ? ['ats_analysis'] : [] }
}

async function runInterview({ userId, session, payload }) {
  // Adaptive interview question generator. The client will POST multiple times
  // as the user answers; we return a NEXT batch each time until `done` = true.
  const resume = await repos.resume.findById(session.resumeId, userId)
  const role = payload?.role || session.interview?.role || resume?.job_title || 'candidate'
  const jd = payload?.jobDescription || session.jobDescription || resume?.job_description || ''
  const priorTurns = payload?.turns || session.interview?.turns || []
  const turnNumber = priorTurns.length + 1

  // Deterministic fallback questions per turn — ensures the interview ALWAYS
  // has something to answer, even if the LLM is slow / unavailable / returns
  // malformed JSON. Roles are matched by keyword.
  const roleLc = (role || '').toLowerCase()
  const familyKey = (
    /(software|engineer|developer|swe|sde|backend|frontend|full[- ]?stack|architect|devops|sre)/i.test(roleLc) ? 'engineering' :
    /(product manager|pm\b|product\b)/i.test(roleLc) ? 'product' :
    /(customer success|cs manager|csm|account manager)/i.test(roleLc) ? 'cs' :
    /(sales|ae\b|account executive|bdr|sdr|revenue)/i.test(roleLc) ? 'sales' :
    /(hr|people|talent|recruit)/i.test(roleLc) ? 'hr' :
    /(data|analytics|ml|ai\b|scientist)/i.test(roleLc) ? 'data' :
    /(design|ux|ui\b)/i.test(roleLc) ? 'design' :
    /(marketing|growth|brand)/i.test(roleLc) ? 'marketing' :
    'general'
  )
  const FALLBACK_BANK = {
    engineering: [
      { q: 'Describe the largest system you designed. What was the scale (RPS, data volume, users) and what tradeoffs did you own?', kind: 'scope',       why_asking: 'Establishes real production scope, not just titles.' },
      { q: 'Walk me through an incident you led or resolved. What was the root cause and how did you prevent recurrence?', kind: 'technical',   why_asking: 'Signals ownership and engineering maturity to recruiters.' },
      { q: 'What is the most impactful engineering improvement you shipped this year — and how did you measure it?', kind: 'achievement', why_asking: 'Turns work into a quantified bullet the ATS can read.' },
    ],
    product: [
      { q: 'Which product bet did you own that changed a KPI most? What was the metric and delta?', kind: 'achievement', why_asking: 'Products are judged by KPI outcomes, not features.' },
      { q: 'How did you decide what NOT to build in the last quarter?', kind: 'business',    why_asking: 'Prioritisation signals seniority.' },
      { q: 'Walk me through a discovery-to-launch cycle you led end-to-end.', kind: 'scope',       why_asking: 'Captures cross-functional ownership.' },
    ],
    cs: [
      { q: 'What is the largest expansion or renewal you personally drove, and what was the ARR movement?', kind: 'achievement', why_asking: 'CS is measured in retention and expansion dollars.' },
      { q: 'Describe an escalation you owned — what was the risk, and what did you save?', kind: 'behavioral',  why_asking: 'Shows stakeholder management under pressure.' },
      { q: 'How do you decide which accounts get executive engagement each quarter?', kind: 'business',    why_asking: 'Signals portfolio thinking.' },
    ],
    sales: [
      { q: 'What was your most recent quota attainment (%) and pipeline coverage ratio?', kind: 'achievement', why_asking: 'Concrete numbers are the first thing recruiters scan for.' },
      { q: 'Walk me through the largest deal you closed — deal size, cycle, key stakeholders?', kind: 'scope',       why_asking: 'Establishes deal complexity.' },
      { q: 'How do you build pipeline in a quarter where inbound is flat?', kind: 'business',    why_asking: 'Signals outbound and prospecting muscle.' },
    ],
    hr: [
      { q: 'What is the hardest hiring bar you helped raise — role, geo, and outcome?', kind: 'achievement', why_asking: 'Talent quality signals are portable across companies.' },
      { q: 'Which L&D or performance program did you launch, and what did the data show?', kind: 'business',    why_asking: 'People programs need outcome evidence.' },
      { q: 'Describe a policy or culture intervention you led during a period of change.', kind: 'behavioral',  why_asking: 'Captures change-management scope.' },
    ],
    data: [
      { q: 'Which model / pipeline / analysis you shipped moved a business metric — and by how much?', kind: 'achievement', why_asking: 'Data work must connect to $ or KPI.' },
      { q: 'How do you decide when a heuristic is enough vs. building an ML model?', kind: 'technical',   why_asking: 'Signals engineering pragmatism.' },
      { q: 'Walk me through the largest dataset you owned end-to-end.', kind: 'scope',       why_asking: 'Captures technical scope.' },
    ],
    design: [
      { q: 'Which design shipped this year had the clearest business impact? Show me the metric.', kind: 'achievement', why_asking: 'Portfolios need numbers.' },
      { q: 'How do you decide when to design a new system vs. extend an existing one?', kind: 'business',    why_asking: 'Systems thinking.' },
      { q: 'Walk me through a research-to-launch loop you led.', kind: 'scope',       why_asking: 'End-to-end ownership signals seniority.' },
    ],
    marketing: [
      { q: 'Which campaign or growth loop drove the most pipeline or revenue? What was the number?', kind: 'achievement', why_asking: 'Growth is judged on outcomes.' },
      { q: 'How do you decide budget allocation across channels each quarter?', kind: 'business',    why_asking: 'Signals CFO-grade thinking.' },
      { q: 'Describe an experiment that failed and what you learned.', kind: 'behavioral',  why_asking: 'Growth teams need honest reflection.' },
    ],
    general: [
      { q: 'What is the most important thing you shipped in the last 12 months, and how did you measure it?', kind: 'achievement', why_asking: 'Anchors the resume in outcomes.' },
      { q: 'Describe the largest team or budget you have influenced (directly or indirectly).', kind: 'scope',       why_asking: 'Captures true scope of influence.' },
      { q: 'What is a challenge you owned that you would call a career-defining moment?', kind: 'behavioral',  why_asking: 'Reveals depth beyond the resume text.' },
    ],
  }
  const bank = FALLBACK_BANK[familyKey] || FALLBACK_BANK.general
  const fallbackQuestions = bank.map((q, idx) => ({ id: `${familyKey}_t${turnNumber}_${idx}`, ...q }))

  // Ask the LLM for adaptive questions but never let a failure block the user.
  let llmOut = null
  try {
    const p = aiService.provider()
    const system = `You are a Senior Recruiter + Hiring Manager conducting a deep, ADAPTIVE career interview. Ask EXACTLY 3 focused questions per turn tailored to the candidate's ROLE and the JOB DESCRIPTION. Never generic. STRICT JSON only.`
    const userMsg = `ROLE: ${role}\nJOB_DESCRIPTION:\n${(jd || '').slice(0, 2000)}\nRESUME_SNIPPET:\n${(resume?.resume_text || '').slice(0, 2500)}\nPRIOR_TURNS:\n${JSON.stringify(priorTurns).slice(0, 3500)}\nTURN_NUMBER: ${turnNumber}\n\nReturn JSON: {\n  "role": string,\n  "turn": ${turnNumber},\n  "questions": [{"id": string, "q": string, "kind": "achievement|scope|leadership|technical|business|behavioral", "why_asking": string}],\n  "done": boolean,\n  "next_hint": string\n}`
    llmOut = await Promise.race([
      p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: userMsg }], temperature: 0.5, userId, operation: 'studio_interview' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('interview_llm_timeout')), 45000)),
    ])
  } catch (e) {
    console.warn('[studio/interview] LLM fallback engaged:', e?.message || e)
  }

  const questions = (Array.isArray(llmOut?.questions) && llmOut.questions.length >= 2)
    ? llmOut.questions.map((q, idx) => ({ id: q.id || `t${turnNumber}_${idx}`, q: q.q, kind: q.kind || 'behavioral', why_asking: q.why_asking || '' }))
    : fallbackQuestions
  const done = !!llmOut?.done || turnNumber >= 3
  const nextHint = llmOut?.next_hint || (done ? 'Interview complete — bullets ready to generate.' : 'Answer these to unlock the next turn.')

  const turn = { role, questions, answers: payload?.answers || {}, askedAt: new Date().toISOString(), turn: turnNumber }
  const nextTurns = [...priorTurns, turn]
  return {
    data: { role, turn: turnNumber, questions, done, next_hint: nextHint, source: llmOut ? 'ai' : 'fallback' },
    sessionPatch: {
      interview: { ...(session.interview || {}), role, turns: nextTurns, plan: nextHint, complete: done },
      jobDescription: jd || session.jobDescription || null,
      targetRole: role,
    },
    nextStep: done ? 'skills' : 'interview',
    used: llmOut ? ['interview_preparation'] : [],
  }
}

async function runSkills({ userId, session, payload }) {
  const atsReport = session.atsReportId ? await repos.ats.findById(session.atsReportId, userId) : null
  const missing = atsReport?.skill_intelligence?.missing_skills || atsReport?.missing_skills || atsReport?.missing_keywords || []
  const emerging = atsReport?.skill_intelligence?.emerging || []
  const transferable = atsReport?.skill_intelligence?.transferable || []
  return { data: { missing, emerging, transferable, ...(payload?.decisions ? { decisions: payload.decisions } : {}) } }
}

async function runAchievements({ userId, session, payload }) {
  const resume = await repos.resume.findById(session.resumeId, userId)
  const p = aiService.provider()
  const system = `You are a resume writer who transforms plain answers into RECRUITER-QUALITY bullets. Never fabricate numbers. If a metric is not in the answer, keep it qualitative. STRICT JSON.`
  const user = `RESUME_CONTEXT:\n${(resume?.resume_text || '').slice(0, 2500)}\nANSWERS:\n${JSON.stringify(payload?.answers || {}).slice(0, 4000)}\n\nReturn JSON: {\n  "bullets": [{"category": "revenue|cost|quality|leadership|delivery|innovation|scale|customer", "before": string|null, "after": string, "confidence": "verified|derived|suggested"}]\n}`
  const out = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.35, userId, operation: 'studio_achievements' })
  return { data: out, used: ['resume_rewrite'] }
}

async function runExperience({ userId, session, payload }) {
  // Client sends one company at a time.
  const state = session.steps?.experience?.data || { companies: [] }
  const update = payload?.company ? { companies: [...state.companies.filter(c => c.name !== payload.company.name), payload.company] } : state
  return { data: update, nextStep: payload?.done ? 'sections' : 'experience' }
}

async function runSections({ userId, session, payload }) {
  const resume = await repos.resume.findById(session.resumeId, userId)
  const KNOWN = ['summary','projects','achievements','leadership','volunteer','open_source','research','awards','languages','public_speaking','patents','community','certifications','interests']
  const text = (resume?.resume_text || '').toLowerCase()
  const missing = KNOWN.filter(k => !text.includes(k.replace(/_/g, ' ')) && !text.includes(k))
  return { data: { missing_sections: missing, provided: payload?.provided || null } }
}

async function runTimeline({ userId, session, payload }) {
  const resume = await repos.resume.findById(session.resumeId, userId)
  const roles = (resume?.analysis?.experience || resume?.analysis?.work_experience || []).map(r => ({
    company: r.company || r.employer,
    role: r.title || r.role,
    start: r.start || r.startDate,
    end: r.end || r.endDate || 'present',
    detail: r.detail || (Array.isArray(r.highlights) ? r.highlights.join('; ') : null),
  }))
  return { data: { roles, corrections: payload?.corrections || null } }
}

async function runJd({ userId, session, payload, allow }) {
  if (!payload?.jobDescription) return { data: { skipped: true } }
  const used = []
  const canAts = allow?.ats_analysis !== false
  const canGap = allow?.skill_gap_analysis !== false
  // Reuse existing ATS engine against the JD for a JD-specific report (when the plan includes ATS Analysis).
  const jdReport = canAts ? await atsService.analyze({ userId, resumeId: session.resumeId, jobDescription: payload.jobDescription }) : null
  if (jdReport) used.push('ats_analysis')
  // Phase 11 — the other half of "Job Intelligence": the same 6-tier evidence
  // classification wired into /ats's Gap Intelligence tab, reused here rather
  // than re-implemented, so this scene and /ats never compute gaps two
  // different ways for the same resume+JD pair.
  let gaps = null
  if (canGap) {
    try {
      const { gapIntelligenceService } = await import('@/services/resume/gap-intelligence.service')
      gaps = await gapIntelligenceService.analyze({ userId, resumeId: session.resumeId, jobDescription: payload.jobDescription })
      used.push('skill_gap_analysis')
    } catch (e) {
      gaps = { error: e.message } // never block the scene on the gap step failing
    }
  }
  // A part the plan does not include is named, not silently empty, so the page can say what is locked.
  const locked_parts = [!canAts && 'ats_analysis', !canGap && 'skill_gap_analysis'].filter(Boolean)
  return {
    data: { jd_report_id: jdReport?.id || null, score: jdReport?.overall_ats_score ?? null, kw_match: jdReport?.keyword_intelligence || null, gaps, ...(locked_parts.length ? { locked_parts } : {}) },
    sessionPatch: { jobDescription: payload.jobDescription, targetRole: session.targetRole || null },
    used,
  }
}

async function runRecruiter({ userId, session, payload, allow }) {
  const atsReport = session.atsReportId ? await repos.ats.findById(session.atsReportId, userId) : null
  // The recruiter's reading of the report is free; the roadmap is a Career Coach tool and is left out when the plan does not include it.
  const canRoadmap = allow?.career_coach !== false
  let roadmap = null
  if (canRoadmap) { try { roadmap = await careerRoadmapService.build({ userId }) } catch {} }
  const out = {
    summary: atsReport?.recruiter_insights?.recruiter_summary || atsReport?.recruiter_perspective,
    strengths: atsReport?.recruiter_insights?.top_strengths || atsReport?.strengths || [],
    concerns: atsReport?.recruiter_insights?.top_risks || atsReport?.weaknesses || [],
    hiring_confidence: atsReport?.recruiter_insights?.hiring_confidence,
    score: atsReport?.detailed_scores?.recruiter_readiness || 0,
    roadmap,
    ...(canRoadmap ? {} : { roadmap_locked: true }),
  }
  return { data: out, used: roadmap ? ['career_coach'] : [] }
}

async function runHealth({ userId, session, payload }) {
  // Live projection = ATS score + accepted improvements deltas.
  const atsReport = session.atsReportId ? await repos.ats.findById(session.atsReportId, userId) : null
  const accepted = session.accepted_improvements || []
  const gain = accepted.reduce((a, i) => a + (Number(i.gain) || 0), 0)
  const overall = Math.min(100, (atsReport?.overall_ats_score || 0) + gain)
  return { data: { overall, gain, scores: atsReport?.detailed_scores || {} } }
}

async function runLinkedin({ userId, session, payload }) {
  const resume = await repos.resume.findById(session.resumeId, userId)
  const analysis = await linkedinService.analyze({ userId, profileText: resume?.resume_text || '', targetTitle: resume?.job_title || null }).catch(() => null)
  return { data: analysis || { headline: '', about: '', skills: [] }, used: analysis ? ['linkedin_analysis'] : [] }
}

async function runCover({ userId, session, payload }) {
  const tones = payload?.tones || ['professional', 'executive']
  const results = []
  const used = []
  for (const tone of tones) {
    try {
      const r = await coverLetterService.generate({ userId, resumeId: session.resumeId, jobDescription: payload?.jobDescription || '', company: payload?.company || '', tone })
      results.push({ tone, ...r })
      used.push('cover_letter_generation')
    } catch (e) { results.push({ tone, error: e.message }) }
  }
  return { data: { letters: results }, used }
}

async function runLearning({ userId, session, payload }) {
  const p = aiService.provider()
  const skills = payload?.skills_missing || session.steps?.skills?.data?.missing || []
  const system = `You build a concise, actionable Learning Plan for real skill gaps. Suggest a mix of courses, certifications, projects and interview drills. STRICT JSON.`
  const user = `MISSING_SKILLS: ${JSON.stringify(skills).slice(0, 1500)}\nReturn JSON: {\n  "items": [{"skill": string, "title": string, "kind": "course|cert|project|drill|book", "rationale": string, "time_estimate": string}]\n}`
  const out = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4, userId, operation: 'studio_learning' })
  return { data: out, used: ['career_coach'] }
}

async function runConfidence({ userId, session, payload }) {
  const ledger = session.confidence_ledger || []
  const summary = ledger.reduce((acc, e) => { acc[e.label] = (acc[e.label] || 0) + 1; return acc }, {})
  return { data: { ledger, summary } }
}

async function runVersions({ userId, session, payload }) {
  const versions = await repos.resumeVersion.findByUser(userId, { limit: 20 }).catch(() => [])
  return { data: { versions } }
}

async function runDeliverables({ userId, session, payload }) {
  const svc = new StudioService()
  const bundle = await svc.exportBundle(userId, session.id)
  return { data: bundle }
}

const STEP_RUNNERS = {
  scan: runScan,
  interview: runInterview,
  skills: runSkills,
  achievements: runAchievements,
  experience: runExperience,
  sections: runSections,
  timeline: runTimeline,
  jd: runJd,
  recruiter: runRecruiter,
  health: runHealth,
  linkedin: runLinkedin,
  cover: runCover,
  learning: runLearning,
  confidence: runConfidence,
  versions: runVersions,
  deliverables: runDeliverables,
}

export const studioService = new StudioService()
