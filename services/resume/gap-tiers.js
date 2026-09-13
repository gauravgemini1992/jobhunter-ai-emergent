// Pure, dependency-free gap-tiering logic for Phase 6's Resume Gap
// Intelligence, split out from gap-intelligence.service.js specifically so
// it has no `@/`-aliased imports (Mongo, AI service, etc.) and can be
// smoke-tested with plain `node`, matching the pattern established by
// services/ats/engine/{parser,analyzers}.js.
//
// See gap-intelligence.service.js for the full 6-tier design rationale.
//
// Resume Intelligence / Job-Specific Optimization phase, STEP B addition:
// every gap now also carries `importance` (required/preferred/unspecified,
// from the JD parser's own tiering -- see parser.js's parseJobDescription)
// and `status`, the directive-mandated 4-value vocabulary
// (MATCHED/PARTIAL/MISSING/UNCLEAR) derived from the 6 evidence tiers below.
// `status` is presentational only -- it is always DERIVED FROM `tier`, never
// the other way around, so the fabrication guardrail in rewrite.service.js
// (which switches on `tier`, not `status`) is completely unaffected by this
// change. Gaps also get a ready-to-use `recommendation` object (directive
// §7) shaped exactly like analyzers.js's own `rec()` output.

// Evidence tier -> directive status. `would_fabricate` still reads as MISSING
// (there genuinely is no honest evidence for it -- the distinct guardrail
// behavior lives entirely in `tier`, not in this display-only status).
export const STATUS_BY_TIER = {
  already_present: 'MATCHED',
  present_but_weak: 'PARTIAL',
  other_experience_evidence: 'PARTIAL',
  transferable: 'PARTIAL',
  genuinely_missing: 'MISSING',
  would_fabricate: 'MISSING',
}

// `unclear` is an override, not a 7th tier: used only when the
// classification itself couldn't be made confidently (the one AI judgment
// call in gap-intelligence.service.js failed, timed out, or didn't return an
// answer for this specific skill). The underlying `tier` stays at the
// conservative `genuinely_missing` either way, so the no-fabrication
// guardrail is never weakened by an uncertain classification -- only the
// human-facing label changes.
export function statusForTier(tier, { unclear = false } = {}) {
  if (unclear) return 'UNCLEAR'
  return STATUS_BY_TIER[tier] || 'UNCLEAR'
}

// Directive §7: a real suggested-fix action per fixable gap, shaped exactly
// like services/ats/engine/analyzers.js's own `rec()` recommendation objects
// (title/reason/impact/priority/difficulty/section/fix) so it can be handed
// straight to POST /resume/rewrite/apply-recommendation unchanged.
// `already_present` gets no recommendation -- there is nothing to fix.
//
// Deliberately never sets `estimated_gain`: that field is exactly the
// LLM-guessed/hardcoded-fallback number directive §9 forbids using as a
// score. The real number comes from actually accepting the change and
// re-running the deterministic engine (STEP E's projectScore), never a guess
// attached here.
function recommendationForGap({ skill, tier, importance }) {
  if (tier === 'already_present') return null
  const importanceLabel = importance === 'required' ? 'required' : importance === 'preferred' ? 'preferred' : 'relevant'
  const byTier = {
    present_but_weak: {
      title: `Strengthen "${skill}"`,
      reason: `"${skill}" is ${importanceLabel} for this role and appears on your resume only once — thin evidence for an ATS or a recruiter skimming for it.`,
      fix: `Add one concrete, quantified bullet under Experience that clearly demonstrates ${skill} in action.`,
      priority: importance === 'required' ? 'high' : 'medium',
      difficulty: 'easy',
    },
    other_experience_evidence: {
      title: `Surface "${skill}" explicitly`,
      reason: `Your resume shows related real experience, but never names "${skill}" directly — an ATS keyword scan can miss it even though the substance is there.`,
      fix: `Reword the existing bullet to explicitly name ${skill}, without changing what you actually did.`,
      priority: importance === 'required' ? 'high' : 'low',
      difficulty: 'easy',
    },
    transferable: {
      title: `Frame transferable experience for "${skill}"`,
      reason: `You don't have direct experience with "${skill}", but you have adjacent skills in the same category.`,
      fix: `Explicitly frame the related skill as transferable to ${skill} — never imply direct hands-on experience you don't have.`,
      priority: importance === 'required' ? 'medium' : 'low',
      difficulty: 'easy',
    },
    genuinely_missing: {
      title: `Close the gap: "${skill}"`,
      reason: `The role lists "${skill}" as ${importanceLabel} and your resume shows no evidence of it at all.`,
      fix: `NOT FOUND IN RESUME. The honest fix is real experience (a project, course, or role) — Nova will not fabricate this.`,
      priority: importance === 'required' ? 'high' : 'medium',
      difficulty: 'hard',
    },
    would_fabricate: {
      title: `Cannot safely add "${skill}"`,
      reason: `There is no honest way to phrase "${skill}" on your resume without misrepresenting your actual experience.`,
      fix: `Cannot safely add this claim. Consider gaining real experience with ${skill} before claiming it.`,
      priority: 'low',
      difficulty: 'hard',
    },
  }
  const t = byTier[tier]
  if (!t) return null
  return { ...t, impact: importance === 'required' ? 'high' : 'medium', section: 'skills|experience' }
}

/**
 * Attach `importance`, `status`, and `recommendation` to one gap object.
 * Exported so gap-intelligence.service.js can apply the exact same
 * decoration to its AI-classified (would_fabricate/genuinely_missing) gaps
 * as the deterministic ones below get -- one place owns the mapping.
 */
export function decorateGap(gap, importanceBySkill = {}, { unclear = false } = {}) {
  const importance = importanceBySkill?.[gap.skill] || 'unspecified'
  return { ...gap, importance, status: statusForTier(gap.tier, { unclear }), recommendation: recommendationForGap({ skill: gap.skill, tier: gap.tier, importance }) }
}

/**
 * Merge Phase 5's analyzeSkills output with an optional semantic-match array
 * (semantic.service.js's matchSkills().semantic_matches shape) into 5 of the
 * 6 Phase 6 evidence tiers. The 6th (the would_fabricate/genuinely_missing
 * split) is intentionally NOT decided here -- it needs an AI judgment
 * grounded in the resume text, which lives in gap-intelligence.service.js.
 * Everything still unresolved after this merge is returned in
 * `stillUnresolved` for that next step to classify.
 *
 * `skillResult.detail.skill_importance` (added in analyzers.js's STEP B
 * change) is a canon -> required/preferred/unspecified lookup covering every
 * JD skill; every gap below is decorated with it plus a directive-vocabulary
 * `status` and, where there's something fixable, a ready-to-use
 * `recommendation`.
 */
export function mergeDeterministicTiers({ skillResult, semanticMatches = [] }) {
  const d = skillResult.detail || {}
  const importanceBySkill = d.skill_importance || {}
  const gaps = []

  for (const skill of d.matched_strong || []) {
    gaps.push(decorateGap({ skill, tier: 'already_present', evidence: [`Mentioned multiple times on the resume.`], confidence: 0.95 }, importanceBySkill))
  }
  for (const skill of d.matched_weak || []) {
    gaps.push(decorateGap({ skill, tier: 'present_but_weak', evidence: [`Mentioned once on the resume — thin evidence.`], confidence: 0.8 }, importanceBySkill))
  }

  const transferableEvidenceBySkill = new Map((d.transferable_evidence || []).map(t => [t.skill, t.related_skills]))
  for (const skill of d.transferable || []) {
    const related = transferableEvidenceBySkill.get(skill) || []
    gaps.push(decorateGap({ skill, tier: 'transferable', evidence: related.length ? [`Related experience found: ${related.join(', ')}.`] : ['Related-category experience found on the resume.'], confidence: 0.6 }, importanceBySkill))
  }

  const semanticBySkill = new Map((semanticMatches || []).map(m => [m.jd_skill, m]))
  const stillUnresolved = []
  for (const skill of d.genuinely_missing || []) {
    const sem = semanticBySkill.get(skill)
    if (sem) {
      gaps.push(decorateGap({ skill, tier: 'other_experience_evidence', evidence: [`Semantically related to "${sem.resume_skill}" elsewhere on the resume (similarity ${Math.round((sem.similarity || 0) * 100)}%).`], confidence: sem.tier === 'equivalent' ? 0.7 : 0.55 }, importanceBySkill))
    } else {
      stillUnresolved.push(skill)
    }
  }

  return { gaps, stillUnresolved, importanceBySkill }
}

/** Default (AI-unavailable / fallback) classification: always the safer tier,
 * and always UNCLEAR -- this path means the judgment genuinely couldn't be
 * made, not that the skill is confidently missing. */
export function fallbackClassify(skills, importanceBySkill = {}) {
  return skills.map(skill => decorateGap({ skill, tier: 'genuinely_missing', evidence: ['No evidence found on the resume for this skill.'], confidence: 0.5, fabrication_risk: null, coaching_note: 'Consider a real project, course, or role that would give you genuine experience with this before claiming it.' }, importanceBySkill, { unclear: true }))
}
