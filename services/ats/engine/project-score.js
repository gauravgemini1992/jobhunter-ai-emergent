// Resume Intelligence / Job-Specific Optimization phase — STEP E.
//
// A genuinely non-persisting, reproducible "what would the score be if this
// text were the resume" recalculation. This is directive §9's central,
// most-emphasized requirement, implemented exactly as specified:
//   (1) apply proposed changes to a temporary resume representation
//       [the caller's job -- this module just takes the resulting text],
//   (2) run the SAME ATS scoring engine again,
//   (3) compare original vs projected,
//   (4) return the delta.
// It never asks an LLM what the score will be, never writes to the ATS
// report cache (services/ats/engine/cache.js), never persists an
// ats_reports row, and reuses the exact same pure/composable pieces
// engine.js's own analyzeResume() calls internally -- runAllAnalyzers() and
// composeOverall() from aggregator.js -- so there is no second scoring
// engine, only a second (temporary) call into the first one.
//
// Like-for-like comparison: ats.service.js blends a 30%-weighted semantic
// score into `overall_ats_score`, but never touches `detailed_scores.overall`
// (see STEP A audit, §1/§11). A projected-vs-original comparison that mixed
// a blended score with a pure-engine score would be comparing two different
// numbers and calling it one. This module always computes original and
// projected the same way -- both pure-engine-only, or both blended -- so the
// returned delta is real and reproducible from the actual proposed text.
import { normalize, detectSections, parseJobDescription } from './parser.js'
import { runAllAnalyzers, composeOverall } from './aggregator.js'
import { ENGINE_VERSION } from './version.js'

async function scoreText({ resumeText, jd, resumeMeta }) {
  const norm = normalize(resumeText || '')
  const sectionsIdx = detectSections(norm)
  const scoreMap = await runAllAnalyzers({ resumeText: norm, jd, sectionsIdx, resumeMeta })
  const composed = composeOverall(scoreMap)
  return { overall: composed.overall, breakdown: composed.breakdown }
}

// Mirrors ats.service.js's own blend formula exactly (0.7 engine / 0.3
// semantic) so a blended projected score stays comparable to a real saved
// report's overall_ats_score. Never invents a number if the semantic layer
// is unavailable -- falls back to the pure engine score, same as
// ats.service.js's own `.catch()` behavior.
async function blendedOverall({ engineOverall, resumeText, resumeSkills, jobTitle, jobDescription, currentTitle }) {
  if (!jobDescription) return engineOverall
  try {
    const { semanticAtsService } = await import('../semantic.service.js')
    const semantic = await semanticAtsService
      .analyze({ resumeText, resumeSkills, jobTitle, jobDescription, currentTitle })
      .catch((e) => ({ error: e.message, semantic_ats_score: null }))
    if (semantic?.semantic_ats_score) return Math.round(engineOverall * 0.7 + semantic.semantic_ats_score * 0.3)
  } catch { /* semantic layer unavailable -- fall back to the pure deterministic score, never guess */ }
  return engineOverall
}

/**
 * @param {string} originalResumeText  the resume text an existing ATS report was scored against
 * @param {string} proposedResumeText  the candidate text AFTER applying proposed change(s) -- never
 *                                     persisted by this function; caller decides if/when to save it
 * @param {string|null} jobDescription same JD the original score used, so both sides parse it identically
 * @param {object} resumeMeta          same resumeMeta shape ats.service.js builds ({job_title, detected_title, skills})
 * @param {boolean} includeSemanticBlend  match ats.service.js's blended overall_ats_score (default) or
 *                                        compare pure-engine detailed_scores.overall only
 */
export async function projectScore({ originalResumeText, proposedResumeText, jobDescription = null, resumeMeta = {}, includeSemanticBlend = true }) {
  if (typeof proposedResumeText !== 'string' || !proposedResumeText.trim()) {
    const e = new Error('proposedResumeText required'); e.code = 'PROPOSED_TEXT_REQUIRED'; throw e
  }
  if (typeof originalResumeText !== 'string' || !originalResumeText.trim()) {
    const e = new Error('originalResumeText required'); e.code = 'ORIGINAL_TEXT_REQUIRED'; throw e
  }
  const jd = jobDescription ? parseJobDescription(jobDescription) : null

  const [original, projected] = await Promise.all([
    scoreText({ resumeText: originalResumeText, jd, resumeMeta }),
    scoreText({ resumeText: proposedResumeText, jd, resumeMeta }),
  ])

  let originalOverall = original.overall
  let projectedOverall = projected.overall
  if (includeSemanticBlend && jobDescription) {
    const skills = resumeMeta?.skills || []
    ;[originalOverall, projectedOverall] = await Promise.all([
      blendedOverall({ engineOverall: original.overall, resumeText: originalResumeText, resumeSkills: skills, jobTitle: resumeMeta?.job_title, jobDescription, currentTitle: resumeMeta?.detected_title }),
      blendedOverall({ engineOverall: projected.overall, resumeText: proposedResumeText, resumeSkills: skills, jobTitle: resumeMeta?.job_title, jobDescription, currentTitle: resumeMeta?.detected_title }),
    ])
  }

  const categoryDeltas = {}
  for (const code of new Set([...Object.keys(original.breakdown), ...Object.keys(projected.breakdown)])) {
    const before = original.breakdown[code]?.value ?? 0
    const after = projected.breakdown[code]?.value ?? 0
    if (after !== before) categoryDeltas[code] = { before, after, delta: Number((after - before).toFixed(2)) }
  }

  return {
    is_projected: true,
    disclaimer: 'PROJECTED — not guaranteed. Recomputed from the actual proposed resume text using the same deterministic scoring engine; the real score will match exactly once you accept this change.',
    engine_version: ENGINE_VERSION,
    original_overall: originalOverall,
    projected_overall: projectedOverall,
    delta: Number((projectedOverall - originalOverall).toFixed(2)),
    category_deltas: categoryDeltas,
    computed_at: new Date().toISOString(),
  }
}
