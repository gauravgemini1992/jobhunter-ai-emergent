// AI Resume Rewrite Engine (v3.1.3).
// Every rewrite is ANCHORED to an ATS-derived intent: an explicit
// recommendation, a target style, or the ATS report itself. The engine never
// invents random improvements. If no ATS context is provided, we require an
// explicit target style/section so the LLM knows the improvement axis.
import { aiService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { versionsService } from './versions.service.js'
import { diffText, diffResumes } from './diff.service.js'
import { detectSections } from '@/services/ats/engine/parser'
import { ENGINE_VERSION } from '@/services/ats/engine/version'

const SUPPORTED_STYLES  = new Set(['ats', 'executive', 'technical', 'leadership', 'startup', 'concise'])
const SUPPORTED_SECTIONS = new Set(['summary', 'experience', 'projects', 'skills', 'achievements', 'certifications', 'education', 'languages'])
const SUPPORTED_COVER_TONES = new Set(['professional', 'corporate', 'technical', 'startup', 'executive'])

async function runLLM(system, user, { temperature = 0.35, timeoutMs = 22000 } = {}) {
  const p = aiService.provider()
  const started = Date.now()
  const out = await Promise.race([
    p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('rewrite_timeout')), timeoutMs)),
  ])
  return { ...out, _ai_ms: Date.now() - started, _ai_provider: p.name }
}

async function loadResume(userId, resumeId) {
  const r = await repos.resume.findById(resumeId, userId)
  if (!r) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
  if (!r.resume_text?.trim()) { const e = new Error('Resume is empty'); e.code = 'RESUME_EMPTY'; throw e }
  return r
}

async function optionalAtsContext(atsReportId, userId) {
  if (!atsReportId) return null
  try { return await repos.ats.findById(atsReportId, userId) } catch { return null }
}

// Phase 6: gap-intelligence-aware guardrail, shared by rewriteBullet and
// rewriteSection. `gapContext` (optional) is one entry from
// gap-intelligence.service.js's `gaps[]` -- { skill, tier, evidence, ... }.
// A `would_fabricate` tier is refused deterministically (never sent to the
// LLM at all -- the guardrail must not depend on the model policing itself);
// `transferable`/`other_experience_evidence` tiers get their evidence
// injected so the model frames the gap honestly instead of guessing.
function applyGapGuardrail(gapContext) {
  if (!gapContext) return { blocked: false, promptAddendum: '' }
  if (gapContext.tier === 'would_fabricate') {
    return { blocked: true, reason: gapContext.evidence?.[0] || 'No honest way to reference this on the resume was found.' }
  }
  if (gapContext.tier === 'transferable' || gapContext.tier === 'other_experience_evidence') {
    return { blocked: false, promptAddendum: `\nGAP-CLOSING CONTEXT: the candidate does not directly have "${gapContext.skill}", but has related evidence: ${(gapContext.evidence || []).join(' ')} If you reference "${gapContext.skill}" at all, frame it explicitly as transferable/related experience (e.g. "${gapContext.skill} — transferable from ..."). NEVER state or imply direct hands-on experience with it.` }
  }
  if (gapContext.tier === 'genuinely_missing') {
    return { blocked: false, promptAddendum: `\nGAP-CLOSING CONTEXT: the candidate has no evidence at all for "${gapContext.skill}". Do NOT add it to the resume. If relevant, your "reason" field may note this is a real gap to close through actual experience, not through wording.` }
  }
  return { blocked: false, promptAddendum: '' }
}

export const rewriteService = {
  // ---------- Bullet rewrite ----------
  // `baseText` (STEP D/§10 addition): when the caller already has an
  // in-progress working draft (a previously-accepted-or-edited version's
  // resume_text), pass it here so this rewrite builds on top of it instead
  // of silently reverting to the untouched master. Defaults to the master
  // (`resume.resume_text`) exactly as before when omitted -- fully
  // backward-compatible with every existing caller.
  async rewriteBullet({ userId, resumeId, original, recommendation = null, style = 'impact', target = null, atsReportId = null, gapContext = null, baseText = null }) {
    if (!original?.trim()) { const e = new Error('bullet required'); e.code = 'BULLET_REQUIRED'; throw e }
    const guard = applyGapGuardrail(gapContext)
    if (guard.blocked) { const e = new Error(`Cannot honestly close this gap: ${guard.reason}`); e.code = 'WOULD_FABRICATE'; throw e }
    const resume = await loadResume(userId, resumeId)
    const sourceText = baseText || resume.resume_text
    const ats = await optionalAtsContext(atsReportId, userId)
    const system = `You rewrite resume BULLET POINTS for maximum ATS + recruiter impact. Follow the given ATS recommendation (if provided). Return STRICT JSON. Never invent facts.`
    const user = `TARGET ROLE: ${target || resume.job_title || 'candidate\'s target role'}
STYLE: ${style}
ORIGINAL BULLET: ${original.slice(0, 500)}
${recommendation ? `ATS RECOMMENDATION TO APPLY:\n${JSON.stringify(recommendation).slice(0, 800)}` : ''}
${ats?.priority_fixes ? `SUPPORTING ATS PRIORITY FIXES (first 3):\n${JSON.stringify((ats.priority_fixes || []).slice(0, 3))}` : ''}
${guard.promptAddendum}

Return JSON EXACTLY:
{ "improved": string, "changes": [strings], "reason": string, "ats_gain_estimate": number, "kept_facts": boolean }`
    const ai = await runLLM(system, user)
    const version = await versionsService.record({
      userId, resumeId, kind: 'ai_rewrite', source: 'ai_rewrite',
      resume_text: sourceText.replace(original, ai.improved || original),
      section_changes: { bullet: { original, improved: ai.improved } },
      origin_recommendation: recommendation || { source: 'style', style },
      ai: { provider: ai._ai_provider, model: ai._ai_model, ms: ai._ai_ms },
    })
    return { ...ai, original, version_id: version.id, engine_version: ENGINE_VERSION }
  },

  // ---------- Section rewrite ----------
  async rewriteSection({ userId, resumeId, section, style = 'ats', target = null, atsReportId = null, recommendation = null, gapContext = null, baseText = null }) {
    if (!SUPPORTED_SECTIONS.has(section)) { const e = new Error(`Unsupported section: ${section}`); e.code = 'BAD_SECTION'; throw e }
    if (!SUPPORTED_STYLES.has(style))     { const e = new Error(`Unsupported style: ${style}`);     e.code = 'BAD_STYLE';   throw e }
    const guard = applyGapGuardrail(gapContext)
    if (guard.blocked) { const e = new Error(`Cannot honestly close this gap: ${guard.reason}`); e.code = 'WOULD_FABRICATE'; throw e }
    const resume = await loadResume(userId, resumeId)
    const sourceText = baseText || resume.resume_text
    const ats = await optionalAtsContext(atsReportId, userId)
    const sections = detectSections(sourceText)
    const sectionText = sections[section] || ''
    if (!sectionText.trim()) { const e = new Error(`Section '${section}' not detected in resume`); e.code = 'SECTION_MISSING'; throw e }
    const system = `You rewrite a specific resume SECTION. You must (1) preserve all facts (dates, employers, degrees), (2) apply the ATS analysis findings, and (3) output ATS-optimized language. Return STRICT JSON.`
    const user = `TARGET ROLE: ${target || resume.job_title || 'current target'}
STYLE: ${style}
SECTION: ${section}
ORIGINAL SECTION:
${sectionText.slice(0, 3500)}
${ats ? `ATS FINDINGS FOR THIS SECTION:\n${JSON.stringify(ats.sections?.[section] || {}).slice(0, 800)}\nATS TOP PRIORITY FIXES:\n${JSON.stringify((ats.priority_fixes || []).slice(0, 5))}` : 'No ATS report attached; optimize per common ATS best practices.'}
${recommendation ? `EXPLICIT RECOMMENDATION TO APPLY:\n${JSON.stringify(recommendation).slice(0, 800)}` : ''}
${guard.promptAddendum}

Return JSON EXACTLY:
{ "improved_section": string, "changes": [{"before":string,"after":string,"why":string}], "reason": string, "ats_gain_estimate": number }`
    const ai = await runLLM(system, user)
    // Replace the section text inside the working draft (or master, if no
    // draft yet) for the version snapshot -- so accepting fix #2 builds on
    // fix #1's already-accepted text instead of reverting to the master.
    const patched = sourceText.replace(sectionText, ai.improved_section || sectionText)
    const diff = diffText(sectionText, ai.improved_section || sectionText, { granularity: 'line' })
    const version = await versionsService.record({
      userId, resumeId, kind: 'ai_rewrite', source: 'ai_rewrite',
      resume_text: patched,
      section_changes: { [section]: { original: sectionText, improved: ai.improved_section, changes: ai.changes || [] } },
      origin_recommendation: recommendation || { section, style },
      ats_report_id: atsReportId,
      ai: { provider: ai._ai_provider, ms: ai._ai_ms },
    })
    return { ...ai, original: sectionText, diff, version_id: version.id, engine_version: ENGINE_VERSION }
  },

  // ---------- Full resume rewrite ----------
  // `recommendation` is optional and, when present (Round 7 fix — see
  // applyRecommendation below), is surfaced explicitly to the LLM so a
  // fallback-to-full-rewrite never silently drops the specific fix the user
  // asked to apply.
  async rewriteFull({ userId, resumeId, style = 'ats', target = null, atsReportId = null, recommendation = null, baseText = null }) {
    if (!SUPPORTED_STYLES.has(style)) { const e = new Error(`Unsupported style: ${style}`); e.code = 'BAD_STYLE'; throw e }
    const resume = await loadResume(userId, resumeId)
    const sourceText = baseText || resume.resume_text
    const ats = await optionalAtsContext(atsReportId, userId)
    const system = `You produce a full resume rewrite. NEVER invent employers, roles, degrees or dates. Preserve every fact. Apply the ATS analysis to maximise ATS + recruiter score. Return STRICT JSON.`
    const user = `TARGET ROLE: ${target || resume.job_title || 'the candidate\'s target'}
STYLE: ${style}
ORIGINAL RESUME:
${sourceText.slice(0, 12000)}
${ats ? `ATS SCORE: ${ats.overall_ats_score}/100\nATS PRIORITY FIXES:\n${JSON.stringify((ats.priority_fixes || []).slice(0, 8))}\nATS SECTION SCORES:\n${JSON.stringify(Object.fromEntries(Object.entries(ats.sections || {}).map(([k, v]) => [k, v.score])))}` : ''}
${recommendation ? `SPECIFIC RECOMMENDATION TO APPLY (the section it names may not exist yet in the resume above — add it if so, using only facts already present elsewhere in the resume, never invented ones):\n${JSON.stringify(recommendation).slice(0, 800)}` : ''}

Return JSON EXACTLY:
{ "improved_resume": string, "changes_summary": [strings], "section_notes": {"summary":string?,"experience":string?,"skills":string?,"education":string?}, "reason": string, "ats_gain_estimate": number }`
    const ai = await runLLM(system, user, { timeoutMs: 45000 })
    const diff = await diffResumes(sourceText, ai.improved_resume || sourceText)
    const version = await versionsService.record({
      userId, resumeId, kind: 'ai_rewrite', source: 'ai_rewrite',
      resume_text: ai.improved_resume || sourceText,
      section_changes: null,
      origin_recommendation: recommendation || { style, full_rewrite: true },
      ats_report_id: atsReportId,
      ai: { provider: ai._ai_provider, ms: ai._ai_ms },
    })
    return { ...ai, original_text: sourceText, diff, version_id: version.id, engine_version: ENGINE_VERSION }
  },

  // ---------- Apply a specific ATS recommendation ----------
  async applyRecommendation({ userId, resumeId, recommendation, atsReportId = null, gapContext = null, baseText = null }) {
    if (!recommendation?.title) { const e = new Error('recommendation.title required'); e.code = 'REC_REQUIRED'; throw e }
    const section = recommendation.section && String(recommendation.section).split('|')[0]
    if (SUPPORTED_SECTIONS.has(section)) {
      try {
        return await this.rewriteSection({ userId, resumeId, section, style: 'ats', atsReportId, recommendation, gapContext, baseText })
      } catch (e) {
        // ROUND 7 FIX: many real recommendations ("Add missing core
        // sections", "Restate the target role in your Summary", "Add a
        // Projects section", etc.) name a section that the resume does not
        // actually have yet — that's the whole point of the recommendation.
        // rewriteSection() can only edit text that exists, so it correctly
        // throws SECTION_MISSING for these; previously that error propagated
        // straight to the user as a hard 400, meaning Accept silently failed
        // for exactly the recommendations most likely to matter (any
        // "add a missing X" fix). Fall back to a full-resume rewrite, which
        // can add the section from scratch using only facts already present
        // elsewhere in the resume — still anchored to this exact
        // recommendation via the new `recommendation` param on rewriteFull.
        if (e?.code === 'SECTION_MISSING') {
          return this.rewriteFull({ userId, resumeId, style: 'ats', atsReportId, recommendation, baseText })
        }
        throw e
      }
    }
    // Fallback: general full-resume rewrite scoped to this rec.
    return this.rewriteFull({ userId, resumeId, style: 'ats', atsReportId, recommendation, baseText })
  },

  // ---------- Cover letter generator ----------
  async generateCoverLetter({ userId, resumeId, jobDescription, tone = 'professional', atsReportId = null, hiring_manager = null, company = null }) {
    if (!SUPPORTED_COVER_TONES.has(tone)) { const e = new Error(`Unsupported tone: ${tone}`); e.code = 'BAD_TONE'; throw e }
    if (!jobDescription?.trim()) { const e = new Error('jobDescription required'); e.code = 'JD_REQUIRED'; throw e }
    const resume = await loadResume(userId, resumeId)
    const ats = await optionalAtsContext(atsReportId, userId)
    const system = `You write cover letters. Never fabricate experience. Only reference facts present in the resume. Return STRICT JSON.`
    const user = `TONE: ${tone}
HIRING MANAGER: ${hiring_manager || 'unknown'}
COMPANY: ${company || 'target company'}
JOB DESCRIPTION:
${jobDescription.slice(0, 4000)}
RESUME:
${resume.resume_text.slice(0, 8000)}
${ats ? `KEY ATS-DERIVED MATCHES:\n${JSON.stringify({ matched: (ats.skill_intelligence?.matched || []).slice(0, 8), missing: (ats.skill_intelligence?.critical_missing || []).slice(0, 4), strengths: (ats.strengths || []).slice(0, 5) })}` : ''}

Return JSON EXACTLY:
{ "body": string, "tone": string, "word_count": number, "hook": string, "closing": string, "keywords_included": [strings], "notes": [strings] }`
    const ai = await runLLM(system, user, { temperature: 0.4 })
    return { ...ai, tone, engine_version: ENGINE_VERSION }
  },
}
