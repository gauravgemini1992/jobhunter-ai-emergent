// Weighted score aggregator + composite ATS score composer.
// The overall_ats_score is a weighted average using each analyzer's weight,
// discounted by its confidence. No hidden magic — the math is visible below.
import { analyzeKeywords, analyzeSkills, analyzeExperience, analyzeEducation, analyzeFormatting, analyzeGrammar, analyzeReadability, analyzeActionVerbs, analyzeCompleteness, analyzeAchievements, analyzeRoleRelevance, analyzeIndustryRelevance, analyzeRecruiterReadiness } from './analyzers.js'

export function runAllAnalyzers(ctx) {
  const first = {
    keyword_match:      analyzeKeywords(ctx),
    skill_match:        analyzeSkills(ctx),
    experience_match:   analyzeExperience(ctx),
    education_match:    analyzeEducation(ctx),
    formatting:         analyzeFormatting(ctx),
    grammar:            analyzeGrammar(ctx),
    readability:        analyzeReadability(ctx),
    action_verbs:       analyzeActionVerbs(ctx),
    completeness:       analyzeCompleteness(ctx),
    achievements:       analyzeAchievements(ctx),
    role_relevance:     analyzeRoleRelevance(ctx),
    industry_relevance: analyzeIndustryRelevance(ctx),
  }
  const recruiter = analyzeRecruiterReadiness({ scores: first })
  return { ...first, recruiter_readiness: recruiter }
}

export function composeOverall(scores) {
  // Weight * confidence, normalized so it always sums to 1 across included analyzers.
  let num = 0, denom = 0
  const breakdown = {}
  for (const [code, s] of Object.entries(scores)) {
    const eff = (s.weight || 0) * (s.confidence == null ? 1 : s.confidence)
    num += (s.value || 0) * eff
    denom += eff
    breakdown[code] = { value: s.value, weight: s.weight, confidence: s.confidence, effective: Number(eff.toFixed(3)) }
  }
  const overall = denom ? Math.round(num / denom) : 0
  return { overall, breakdown }
}

// Priority fixes — rolled up from all analyzer recommendations, deduped and ranked.
export function collectRecommendations(scores) {
  const all = []
  for (const [code, s] of Object.entries(scores)) {
    for (const r of (s.recommendations || [])) all.push({ ...r, source: code })
  }
  const priorityRank = { high: 3, medium: 2, low: 1 }
  all.sort((a, b) => (priorityRank[b.priority] || 0) - (priorityRank[a.priority] || 0) || (b.estimated_gain || 0) - (a.estimated_gain || 0))
  // Dedupe by title.
  const seen = new Set(); const out = []
  for (const r of all) { if (seen.has(r.title)) continue; seen.add(r.title); out.push(r) }
  return out
}
