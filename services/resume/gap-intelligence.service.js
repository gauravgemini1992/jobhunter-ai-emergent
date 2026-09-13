// Resume Gap Intelligence (Phase 6).
//
// Turns ATS's "you are missing X" into "here is how to improve X" by
// classifying every JD skill gap into one of 6 evidence tiers, per the
// product mandate:
//   already_present         - clearly on the resume, demonstrated repeatedly
//   present_but_weak        - on the resume, but thin (mentioned once)
//   other_experience_evidence - not named directly, but the resume has
//                              semantically-related content elsewhere
//                              (different skill/phrase, same real capability)
//   transferable             - not named, but the resume has other skills in
//                              the same category (e.g. missing Vue, has React)
//   genuinely_missing        - no evidence anywhere, and closing it honestly
//                              means going and getting real experience
//   would_fabricate          - no evidence anywhere, AND there is no honest
//                              way to phrase a resume bullet that references
//                              it without misrepresenting the candidate
//
// Design principle: deterministic first, AI only where a judgment genuinely
// requires it. The first 4 tiers come straight from Phase 5's analyzeSkills
// (matched_strong/matched_weak/transferable) plus the existing embedding
// layer (semantic.service.js's matchSkills, reused as-is for
// other_experience_evidence). Only the final would_fabricate/genuinely_missing
// split -- an inherently judgment-based "is there ANY honest way to close
// this" question -- goes to the LLM, via a single batched call, and even
// then the LLM's role is to explain a decision grounded in the resume text
// it's given, not to invent evidence. If the AI call is unavailable or
// fails, every remaining gap defaults to the more conservative
// `genuinely_missing` (never silently defaults to a "safe to fabricate"
// state) with `fabrication_risk: null` marking the judgment as unmade.
import { parseJobDescription } from '@/services/ats/engine/parser'
import { analyzeSkills } from '@/services/ats/engine/analyzers'
import { semanticAtsService } from '@/services/ats/semantic.service'
import { aiService } from '@/services/ai/ai.service'
import { AI_OPERATIONS } from '@/services/ai/task-routing'
import { repos } from '@/repositories'
import { mergeDeterministicTiers, fallbackClassify, decorateGap } from './gap-tiers.js'

export { mergeDeterministicTiers } // re-exported for callers that only need the pure step

// Directive §5 order: required gaps before preferred before unspecified; within
// the same importance, the most actionable (least already-solved) status
// first. Purely a display convenience -- `by_tier`/`summary` below are
// unaffected and still group every gap correctly regardless of this order.
const IMPORTANCE_RANK = { required: 0, preferred: 1, unspecified: 2 }
const STATUS_RANK = { MISSING: 0, PARTIAL: 1, UNCLEAR: 2, MATCHED: 3 }
function byActionability(a, b) {
  return (IMPORTANCE_RANK[a.importance] ?? 3) - (IMPORTANCE_RANK[b.importance] ?? 3)
    || (STATUS_RANK[a.status] ?? 4) - (STATUS_RANK[b.status] ?? 4)
}

/**
 * The one AI-judgment step: for skills with zero deterministic/semantic
 * evidence, decide whether there is ANY honest way to reference them on the
 * resume, or whether doing so would misrepresent the candidate. Batched into
 * a single call regardless of how many skills need judging.
 */
async function classifyFabricationRisk({ skills, resumeText, userId, importanceBySkill = {} }) {
  if (!skills.length) return []
  try {
    const { provider, model } = aiService.providerFor(AI_OPERATIONS.RESUME_TAILORING)
    const system = `You are a resume-honesty auditor. You will be given a candidate's resume and a list of skills the resume has NO evidence for at all. For each skill, decide: is there ANY honest, non-fabricated way this candidate could reference it on their resume (e.g. a real but differently-described adjacent experience), or would doing so require inventing something not actually true of them? Ground every judgment in the resume text you are given. NEVER invent facts about the candidate. Return STRICT JSON.`
    const user = `RESUME:\n${(resumeText || '').slice(0, 8000)}\n\nSKILLS WITH NO DETECTED EVIDENCE:\n${JSON.stringify(skills)}\n\nReturn JSON EXACTLY:\n{ "classifications": [{ "skill": string, "fabrication_risk": boolean, "reasoning": string, "coaching_note": string }] }`
    const out = await Promise.race([
      provider.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.2, model, userId, operation: AI_OPERATIONS.RESUME_TAILORING }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('gap_intelligence_timeout')), 22000)),
    ])
    const list = Array.isArray(out?.classifications) ? out.classifications : []
    const bySkill = new Map(list.map(c => [c.skill, c]))
    return skills.map(skill => {
      const c = bySkill.get(skill)
      // The AI didn't address this specific skill at all -- conservative
      // tier, and UNCLEAR (not MISSING): the judgment genuinely wasn't made.
      if (!c) return decorateGap({ skill, tier: 'genuinely_missing', evidence: ['No evidence found on the resume for this skill.'], confidence: 0.5, fabrication_risk: null, coaching_note: 'Consider a real project, course, or role that would give you genuine experience with this before claiming it.' }, importanceBySkill, { unclear: true })
      return decorateGap({
        skill,
        tier: c.fabrication_risk ? 'would_fabricate' : 'genuinely_missing',
        evidence: [c.reasoning || 'No evidence found on the resume for this skill.'],
        confidence: 0.7,
        fabrication_risk: !!c.fabrication_risk,
        coaching_note: c.coaching_note || null,
      }, importanceBySkill)
    })
  } catch (e) {
    // AI unavailable/failed -- default to the conservative tier for every
    // remaining skill rather than guessing or skipping the classification.
    // UNCLEAR, not MISSING: fallbackClassify already marks these unclear.
    return fallbackClassify(skills, importanceBySkill).map(g => ({ ...g, _ai_error: e.message }))
  }
}

export const gapIntelligenceService = {
  mergeDeterministicTiers,

  /**
   * Full 6-tier gap analysis for a resume against a job description.
   * Does NOT create or mutate an ATS report -- reuses the same pure
   * parseJobDescription/analyzeSkills functions the ATS engine uses, so this
   * never double-charges the ats_analysis quota or writes a duplicate report.
   */
  async analyze({ userId, resumeId, jobDescription }) {
    if (!jobDescription?.trim()) { const e = new Error('jobDescription required'); e.code = 'JD_REQUIRED'; throw e }
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
    const resumeText = resume.resume_text || ''
    if (!resumeText.trim()) { const e = new Error('Resume text is empty'); e.code = 'RESUME_EMPTY'; throw e }

    const jd = parseJobDescription(jobDescription)
    const skillResult = analyzeSkills({ resumeText, jd })

    let semanticMatches = []
    try {
      const sem = await semanticAtsService.matchSkills({
        resumeSkills: (skillResult.detail.resume_skills_full || []).map(s => s.canon),
        resumeText,
        jdSkills: skillResult.detail.genuinely_missing || [],
      })
      semanticMatches = sem.semantic_matches || []
    } catch { /* embeddings unavailable -- proceed without this tier's contribution */ }

    const { gaps, stillUnresolved, importanceBySkill } = mergeDeterministicTiers({ skillResult, semanticMatches })
    const aiClassified = await classifyFabricationRisk({ skills: stillUnresolved, resumeText, userId, importanceBySkill })

    const allGaps = [...gaps, ...aiClassified].sort(byActionability)
    const byTier = {}
    const byStatus = {}
    const byImportance = {}
    for (const g of allGaps) {
      (byTier[g.tier] = byTier[g.tier] || []).push(g)
      ;(byStatus[g.status] = byStatus[g.status] || []).push(g)
      ;(byImportance[g.importance] = byImportance[g.importance] || []).push(g)
    }

    return {
      jd_provided: true,
      total_jd_skills: (jd.dict_skills || []).length,
      gaps: allGaps,
      by_tier: byTier,
      // Directive §5: MATCHED/PARTIAL/MISSING/UNCLEAR, always derived from
      // (never duplicating the meaning of) the 6 evidence tiers above.
      by_status: byStatus,
      // Directive §3/§5: "Separate REQUIRED from PREFERRED. Do not treat
      // every keyword equally" -- every gap's JD-stated importance, straight
      // from parser.js's own required/preferred hint-block tiering.
      by_importance: byImportance,
      summary: {
        already_present: (byTier.already_present || []).length,
        present_but_weak: (byTier.present_but_weak || []).length,
        other_experience_evidence: (byTier.other_experience_evidence || []).length,
        transferable: (byTier.transferable || []).length,
        genuinely_missing: (byTier.genuinely_missing || []).length,
        would_fabricate: (byTier.would_fabricate || []).length,
      },
      status_summary: {
        MATCHED: (byStatus.MATCHED || []).length,
        PARTIAL: (byStatus.PARTIAL || []).length,
        MISSING: (byStatus.MISSING || []).length,
        UNCLEAR: (byStatus.UNCLEAR || []).length,
      },
      importance_summary: {
        required: (byImportance.required || []).length,
        preferred: (byImportance.preferred || []).length,
        unspecified: (byImportance.unspecified || []).length,
        // Directive §5 top-line number: required gaps not already MATCHED --
        // the count that should drive urgency messaging, never a fabricated
        // "match %" that isn't traceable to real gaps.
        required_open: allGaps.filter(g => g.importance === 'required' && g.status !== 'MATCHED').length,
      },
      generated_at: new Date().toISOString(),
    }
  },
}
