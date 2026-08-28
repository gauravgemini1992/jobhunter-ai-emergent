// Weighted score aggregator + composite ATS score composer.
// The overall_ats_score is a weighted average using each analyzer's weight,
// discounted by its confidence. No hidden magic — the math is visible below.
import { analyzeKeywords, analyzeSkills, analyzeResponsibilities, analyzeSeniorityAlignment, analyzeExperience, analyzeEducation, analyzeFormatting, analyzeGrammar, analyzeReadability, analyzeActionVerbs, analyzeCompleteness, analyzeAchievements, analyzeRoleRelevance, analyzeIndustryRelevance, analyzeRecruiterReadiness } from './analyzers.js'
import { getWeights } from './config.js'

export async function runAllAnalyzers(ctx) {
  const weights = await getWeights().catch(() => ({}))
  const w = (obj, code) => ({ ...obj, weight: weights[code] ?? obj.weight })
  const first = {
    keyword_match:        w(analyzeKeywords(ctx), 'keyword_match'),
    skill_match:          w(analyzeSkills(ctx), 'skill_match'),
    responsibilities_match: w(analyzeResponsibilities(ctx), 'responsibilities_match'),
    experience_match:     w(analyzeExperience(ctx), 'experience_match'),
    seniority_alignment:  w(analyzeSeniorityAlignment(ctx), 'seniority_alignment'),
    education_match:      w(analyzeEducation(ctx), 'education_match'),
    formatting:           w(analyzeFormatting(ctx), 'formatting'),
    grammar:              w(analyzeGrammar(ctx), 'grammar'),
    readability:          w(analyzeReadability(ctx), 'readability'),
    action_verbs:         w(analyzeActionVerbs(ctx), 'action_verbs'),
    completeness:         w(analyzeCompleteness(ctx), 'completeness'),
    achievements:         w(analyzeAchievements(ctx), 'achievements'),
    role_relevance:       w(analyzeRoleRelevance(ctx), 'role_relevance'),
    industry_relevance:   w(analyzeIndustryRelevance(ctx), 'industry_relevance'),
  }
  const recruiter = w(analyzeRecruiterReadiness({ scores: first }), 'recruiter_readiness')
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
