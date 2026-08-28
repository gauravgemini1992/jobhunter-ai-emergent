// Pure, dependency-free gap-tiering logic for Phase 6's Resume Gap
// Intelligence, split out from gap-intelligence.service.js specifically so
// it has no `@/`-aliased imports (Mongo, AI service, etc.) and can be
// smoke-tested with plain `node`, matching the pattern established by
// services/ats/engine/{parser,analyzers}.js.
//
// See gap-intelligence.service.js for the full 6-tier design rationale.

/**
 * Merge Phase 5's analyzeSkills output with an optional semantic-match array
 * (semantic.service.js's matchSkills().semantic_matches shape) into 5 of the
 * 6 Phase 6 evidence tiers. The 6th (the would_fabricate/genuinely_missing
 * split) is intentionally NOT decided here -- it needs an AI judgment
 * grounded in the resume text, which lives in gap-intelligence.service.js.
 * Everything still unresolved after this merge is returned in
 * `stillUnresolved` for that next step to classify.
 */
export function mergeDeterministicTiers({ skillResult, semanticMatches = [] }) {
  const d = skillResult.detail || {}
  const gaps = []

  for (const skill of d.matched_strong || []) {
    gaps.push({ skill, tier: 'already_present', evidence: [`Mentioned multiple times on the resume.`], confidence: 0.95 })
  }
  for (const skill of d.matched_weak || []) {
    gaps.push({ skill, tier: 'present_but_weak', evidence: [`Mentioned once on the resume — thin evidence.`], confidence: 0.8 })
  }

  const transferableEvidenceBySkill = new Map((d.transferable_evidence || []).map(t => [t.skill, t.related_skills]))
  for (const skill of d.transferable || []) {
    const related = transferableEvidenceBySkill.get(skill) || []
    gaps.push({ skill, tier: 'transferable', evidence: related.length ? [`Related experience found: ${related.join(', ')}.`] : ['Related-category experience found on the resume.'], confidence: 0.6 })
  }

  const semanticBySkill = new Map((semanticMatches || []).map(m => [m.jd_skill, m]))
  const stillUnresolved = []
  for (const skill of d.genuinely_missing || []) {
    const sem = semanticBySkill.get(skill)
    if (sem) {
      gaps.push({ skill, tier: 'other_experience_evidence', evidence: [`Semantically related to "${sem.resume_skill}" elsewhere on the resume (similarity ${Math.round((sem.similarity || 0) * 100)}%).`], confidence: sem.tier === 'equivalent' ? 0.7 : 0.55 })
    } else {
      stillUnresolved.push(skill)
    }
  }

  return { gaps, stillUnresolved }
}

/** Default (AI-unavailable / fallback) classification: always the safer tier. */
export function fallbackClassify(skills) {
  return skills.map(skill => ({ skill, tier: 'genuinely_missing', evidence: ['No evidence found on the resume for this skill.'], confidence: 0.5, fabrication_risk: null, coaching_note: 'Consider a real project, course, or role that would give you genuine experience with this before claiming it.' }))
}
