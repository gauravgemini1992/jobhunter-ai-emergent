// Phase 10 — Adaptive Interviewing + Evaluation.
//
// Pure, synchronous, zero-`@/`-import module (same discipline as
// services/interview/role-profile.js and services/ats/engine/analyzers.js —
// smoke-testable with plain `node`, no AI call, no database).
//
// Two independent, deterministic capabilities, kept together because both
// share one idea: adapt to what the product already knows about this
// candidate and this answer, instead of treating every candidate the same.
//
//   1. calibrateRubricWeights(seniorityLevel) — reweights the EXISTING
//      deterministic rubric criteria (services/interview/rubrics.js) by how
//      much each should count at a given seniority level. It never changes
//      how an individual criterion's evidence-based score is computed (the
//      text-analysis in rubrics.js is untouched) — it only changes which
//      signals matter more for the overall score. A junior candidate isn't
//      penalized for thin business-impact/leadership signal they haven't
//      had the career runway to develop yet; a senior/executive candidate
//      is held to a higher bar on exactly those criteria, since demonstrating
//      them IS the job at that level. Level 3 (Senior) is the level the
//      original DEFAULT_RUBRIC_WEIGHTS was implicitly tuned for, so it is
//      defined here as a deliberate no-op — zero behavior change for the
//      level most existing sessions already used.
//
//   2. selectNextQuestionIndex(...) — chooses which of the REMAINING,
//      already-generated questions to ask next based on the candidate's
//      recent running performance, instead of a fixed original array
//      order. Every generated question is still asked exactly once — only
//      the ORDER adapts. No new AI call, no new question content, and it
//      always terminates (returns null once nothing remains).

// ---------------------------------------------------------------------------
// 1. Seniority-calibrated rubric weighting
// ---------------------------------------------------------------------------

// Multipliers applied on top of the caller's base weights (normally
// DEFAULT_RUBRIC_WEIGHTS from services/interview/config.js), keyed by the
// Phase 5/7 SENIORITY_LEVELS scale (1 Entry .. 5 Executive). A criterion not
// listed for a level keeps its base weight (multiplier 1). Level 3 has no
// entries at all — see rationale above.
export const SENIORITY_WEIGHT_ADJUSTMENTS = Object.freeze({
  1: { business_impact: 0.6, leadership: 0.6, problem_solving: 0.85, star_method: 1.2, communication: 1.15, completeness: 1.1 },
  2: { business_impact: 0.8, leadership: 0.8, problem_solving: 0.95, star_method: 1.1, communication: 1.05 },
  3: {},
  4: { business_impact: 1.2, leadership: 1.25, problem_solving: 1.15, star_method: 0.9 },
  5: { business_impact: 1.35, leadership: 1.4, problem_solving: 1.2, star_method: 0.85, confidence: 1.1 },
})

// Returns a new weights object, same keys as `baseWeights`, renormalized so
// the values still sum to 1.0 (a weighted average stays comparable across
// seniority levels). Unknown/missing seniorityLevel falls back to Senior
// (level 3) — i.e. today's exact default behavior, never throwing.
export function calibrateRubricWeights(baseWeights, seniorityLevel) {
  const base = baseWeights && typeof baseWeights === 'object' ? baseWeights : {}
  const level = SENIORITY_WEIGHT_ADJUSTMENTS[seniorityLevel] ? seniorityLevel : 3
  const adjustments = SENIORITY_WEIGHT_ADJUSTMENTS[level] || {}
  const keys = Object.keys(base)
  if (!keys.length) return { ...base }
  const raw = {}
  let sum = 0
  for (const k of keys) {
    const w = (typeof base[k] === 'number' ? base[k] : 0) * (adjustments[k] ?? 1)
    raw[k] = w
    sum += w
  }
  if (sum <= 0) return { ...base }
  const out = {}
  for (const k of keys) out[k] = raw[k] / sum
  return out
}

// ---------------------------------------------------------------------------
// 2. Adaptive next-question selection
// ---------------------------------------------------------------------------

const DIFFICULTY_RANK = { easy: 1, beginner: 1, medium: 2, intermediate: 2, hard: 3, advanced: 3 }

function difficultyRank(q) {
  const d = String(q?.difficulty || 'medium').toLowerCase()
  return DIFFICULTY_RANK[d] || 2
}

// questions: the full, already-generated array (each item may carry a
//   `difficulty` field — 'easy'|'medium'|'hard' or 'beginner'|'intermediate'|
//   'advanced'; anything else/missing is treated as medium).
// askedIndices: indices into `questions` already asked (any order).
// recentScores: overall_score values (0-100) from the most recently
//   evaluated answers, oldest first — only the last two are used, so a
//   single rough patch or single strong answer doesn't overcorrect the
//   whole session.
//
// Returns the index of the next question to ask, or null when every index
// has already been asked. Never returns an already-asked index, and never
// invents an index outside `questions`.
export function selectNextQuestionIndex({ questions, askedIndices = [], recentScores = [] } = {}) {
  if (!Array.isArray(questions) || !questions.length) return null
  const asked = new Set(askedIndices)
  const remaining = questions.map((_, i) => i).filter((i) => !asked.has(i))
  if (!remaining.length) return null

  // No performance signal yet (first question, or caller didn't pass any) —
  // preserve the original generated order exactly (today's behavior).
  if (!Array.isArray(recentScores) || !recentScores.length) return remaining[0]

  const sample = recentScores.slice(-2)
  const trend = sample.reduce((a, b) => a + (Number(b) || 0), 0) / sample.length

  const targetRank = trend >= 75 ? 3 : trend <= 50 ? 1 : 2 // excelling -> hardest remaining, struggling -> easiest, steady -> medium

  const ranked = remaining
    .map((i) => ({ i, dist: Math.abs(difficultyRank(questions[i]) - targetRank) }))
    // Stable tie-break on original order so behavior stays predictable and
    // testable, not just "closest, whichever JS happens to sort first."
    .sort((a, b) => a.dist - b.dist || a.i - b.i)

  return ranked[0].i
}
