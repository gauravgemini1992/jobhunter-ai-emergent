// Main engine orchestrator. Composes: parser → analyzers → sections → aggregator
// → recommendation ranking → LLM narrator → cache.
import { normalize, detectSections, parseJobDescription } from './parser.js'
import { runAllAnalyzers, composeOverall, collectRecommendations } from './aggregator.js'
import { analyzeAllSections } from './sections.js'
import { narrateReport } from './narrator.js'
import { cacheKey, readCache, writeCache } from './cache.js'
import { ENGINE_VERSION, ENGINE_NAME } from './version.js'

// Build a chart-ready visual analytics payload (frontend can render directly).
function buildVisualAnalytics(scores, sections, keyword, skill) {
  const scoreChart = Object.entries(scores).filter(([k]) => k !== 'overall').map(([code, s]) => ({ code, name: s.name || code, value: s.value }))
  const sectionChart = Object.entries(sections).map(([code, s]) => ({ code, name: s.name, value: s.score }))
  return {
    score_radar: scoreChart,
    section_bar: sectionChart,
    keyword_coverage: { matched_pct: keyword?.signals?.coverage_pct || 0, missing_count: keyword?.signals?.missing_count || 0, matched_count: keyword?.signals?.matched_count || 0 },
    skill_donut: { matched: (skill?.detail?.matched || []).length, missing: (skill?.detail?.missing || []).length, critical_missing: (skill?.detail?.critical_missing || []).length, match_pct: skill?.detail?.match_pct || 0 },
    action_verb_gauge: { strong_pct: scores.action_verbs?.detail?.strong_pct || 0 },
    readability_gauge: { flesch: scores.readability?.detail?.flesch || 0, value: scores.readability?.value || 0 },
  }
}

// Legacy-shaped extract for backward compatibility with existing frontend/report code.
function buildLegacyShape({ engineOut, resumeMeta, jobDescription, userId, resumeId }) {
  const s = engineOut.score_map
  return {
    userId, resumeId,
    job_description: jobDescription || null,
    overall_ats_score: engineOut.scores.overall,
    scores: {
      formatting: s.formatting?.value ?? 0,
      keyword_match: s.keyword_match?.value ?? 0,
      grammar: s.grammar?.value ?? 0,
      readability: s.readability?.value ?? 0,
      section_completeness: s.completeness?.value ?? 0,
      achievements: s.achievements?.value ?? 0,
      action_verbs: s.action_verbs?.value ?? 0,
      keyword_density: s.keyword_match?.detail?.placement_pct ?? 0,
      recruiter_readability: s.recruiter_readiness?.value ?? 0,
      industry_match: s.industry_relevance?.value ?? 0,
      experience_relevance: s.experience_match?.value ?? 0,
    },
    matched_keywords: s.keyword_match?.detail?.matched || [],
    missing_keywords: s.keyword_match?.detail?.missing || [],
    missing_skills: (s.skill_match?.detail?.critical_missing || []).map(item => ({ item, why_matters: 'Explicitly required by the job description.', impact: 'high' })),
    missing_certifications: [],
    missing_tools: [],
    missing_technologies: [],
    strengths: engineOut.narrative?.strengths || [],
    weaknesses: engineOut.narrative?.weaknesses || [],
    career_risks: engineOut.narrative?.weaknesses?.slice(0, 3) || [],
    immediate_improvements: (engineOut.narrative?.priority_improvements || []).slice(0, 6).map(p => ({ title: p.title, why_matters: p.reason || '', impact: p.impact || 'medium', how_to_improve: p.example_rewrite || p.fix || '', example_rewrite: p.example_rewrite || null, section: p.section || null, priority: p.priority || 'medium' })),
    long_term_improvements: (engineOut.narrative?.priority_improvements || []).slice(6).map(p => ({ title: p.title, why_matters: p.reason || '', impact: p.impact || 'medium', how_to_improve: p.example_rewrite || p.fix || '', priority: p.priority || 'medium' })),
    recruiter_perspective: engineOut.narrative?.recruiter_summary || '',
    executive_summary: engineOut.narrative?.executive_summary || '',
    rule_signals: engineOut.rule_signals,
    provider: engineOut.narrative?._llm_provider || 'deterministic',
  }
}

export async function analyzeResume({ userId, resumeId, resumeText, jobDescription, resumeMeta = {}, useCache = true }) {
  const started = Date.now()
  const key = cacheKey({ resumeText, jobDescription })
  const timings = { parse_ms: 0, analyze_ms: 0, narrate_ms: 0, llm_ms: 0 }

  if (useCache) {
    const hit = await readCache(key)
    if (hit) {
      return { ...hit, metadata: { ...(hit.metadata || {}), cache_hit: true, cache_key: key, engine_version: ENGINE_VERSION, elapsed_ms: Date.now() - started } }
    }
  }

  const norm = normalize(resumeText || '')
  const sectionsIdx = detectSections(norm)
  const jd = jobDescription ? parseJobDescription(jobDescription) : null
  timings.parse_ms = Date.now() - started

  const t1 = Date.now()
  const scoreMap = await runAllAnalyzers({ resumeText: norm, jd, sectionsIdx, resumeMeta })
  const composed = composeOverall(scoreMap)
  const sections = analyzeAllSections(sectionsIdx)
  const priorityFixes = collectRecommendations(scoreMap)
  timings.analyze_ms = Date.now() - t1

  const flatScores = {
    overall: composed.overall,
    keyword_match: scoreMap.keyword_match.value,
    skill_match: scoreMap.skill_match.value,
    responsibilities_match: scoreMap.responsibilities_match.value,
    experience_match: scoreMap.experience_match.value,
    seniority_alignment: scoreMap.seniority_alignment.value,
    education_match: scoreMap.education_match.value,
    formatting: scoreMap.formatting.value,
    readability: scoreMap.readability.value,
    grammar: scoreMap.grammar.value,
    action_verbs: scoreMap.action_verbs.value,
    completeness: scoreMap.completeness.value,
    achievements: scoreMap.achievements.value,
    role_relevance: scoreMap.role_relevance.value,
    industry_relevance: scoreMap.industry_relevance.value,
    recruiter_readiness: scoreMap.recruiter_readiness.value,
  }

  const engineOut = {
    engine_version: ENGINE_VERSION,
    engine_name: ENGINE_NAME,
    scores: flatScores,
    score_map: scoreMap,
    score_breakdown: composed.breakdown,
    sections,
    priority_fixes: priorityFixes,
    keyword_intelligence: {
      matched: scoreMap.keyword_match.detail?.matched || [],
      missing: scoreMap.keyword_match.detail?.missing || [],
      high_priority: (scoreMap.keyword_match.detail?.missing || []).slice(0, 8),
      overused: scoreMap.keyword_match.detail?.overused || [],
      coverage_pct: scoreMap.keyword_match.signals?.coverage_pct || 0,
      placement_pct: scoreMap.keyword_match.detail?.placement_pct || 0,
      skill_matched: scoreMap.keyword_match.detail?.skill_matched || [],
      skill_missing: scoreMap.keyword_match.detail?.skill_missing || [],
      jd_provided: scoreMap.keyword_match.signals?.jd_provided || false,
    },
    skill_intelligence: {
      matched: scoreMap.skill_match.detail?.matched || [],
      missing: scoreMap.skill_match.detail?.missing || [],
      critical_missing: scoreMap.skill_match.detail?.critical_missing || [],
      transferable: scoreMap.skill_match.detail?.transferable || [],
      emerging: scoreMap.skill_match.detail?.emerging || [],
      recommended: scoreMap.skill_match.detail?.recommended || [],
      match_pct: scoreMap.skill_match.detail?.match_pct || 0,
      // Phase 5 additions -- additive only, existing fields above are unchanged
      // in shape so existing UI/consumers keep working untouched.
      matched_strong: scoreMap.skill_match.detail?.matched_strong || [],
      matched_weak: scoreMap.skill_match.detail?.matched_weak || [],
      transferable_evidence: scoreMap.skill_match.detail?.transferable_evidence || [],
      genuinely_missing: scoreMap.skill_match.detail?.genuinely_missing || [],
      required_missing: scoreMap.skill_match.detail?.required_missing || [],
    },
    responsibilities_analysis: scoreMap.responsibilities_match.detail,
    experience_analysis: scoreMap.experience_match.detail,
    seniority_analysis: scoreMap.seniority_alignment.detail,
    education_analysis: scoreMap.education_match.detail,
    achievement_analysis: scoreMap.achievements.detail,
    formatting_analysis: scoreMap.formatting.detail,
    grammar_analysis: scoreMap.grammar.detail,
    readability_analysis: scoreMap.readability.detail,
    recruiter_insights: null, // filled by narrator below
    visual_analytics: buildVisualAnalytics(flatScores && scoreMap, sections, scoreMap.keyword_match, scoreMap.skill_match),
    rule_signals: {
      word_count: scoreMap.formatting.signals?.word_count,
      bullet_count: scoreMap.formatting.signals?.bullets_count,
      has_email: scoreMap.formatting.signals?.contact_email,
      has_phone: scoreMap.formatting.signals?.contact_phone,
      has_linkedin: scoreMap.formatting.signals?.contact_linkedin,
      action_verb_count: scoreMap.action_verbs.signals?.strong_count,
      quantified_count: scoreMap.achievements.signals?.quantified_bullets,
      sections_detected: Object.fromEntries((Object.keys(sectionsIdx)).map(k => [k, !!sectionsIdx[k]])),
    },
  }

  // LLM narrator — recruiter prose only, deterministic fallback baked in.
  const t2 = Date.now()
  const narrative = await narrateReport({ resumeText: norm, jobDescription, engineOut, timings, userId })
  timings.narrate_ms = Date.now() - t2
  engineOut.narrative = narrative
  engineOut.recruiter_insights = {
    top_strengths: narrative.strengths || [],
    top_risks: narrative.weaknesses || [],
    recruiter_summary: narrative.recruiter_summary || '',
    hiring_confidence: narrative.hiring_confidence || 'medium',
    interview_readiness: narrative.interview_readiness || 'mostly ready',
    recruiter_recommendation: narrative.recruiter_recommendation || '',
    priority_fixes: narrative.priority_improvements || priorityFixes.slice(0, 6),
  }

  // Compose the final response (legacy shape + all new fields).
  const legacy = buildLegacyShape({ engineOut, resumeMeta, jobDescription, userId, resumeId })
  const report = {
    ...legacy,
    // New fields (v3.1.2)
    engine_version: ENGINE_VERSION,
    engine_name: ENGINE_NAME,
    detailed_scores: engineOut.scores,
    score_map: Object.fromEntries(Object.entries(engineOut.score_map).map(([k, v]) => [k, { code: v.code, name: v.name, value: v.value, weight: v.weight, confidence: v.confidence, evidence: v.evidence, signals: v.signals, recommendations: v.recommendations }])),
    score_breakdown: engineOut.score_breakdown,
    sections: engineOut.sections,
    priority_fixes: engineOut.priority_fixes,
    keyword_intelligence: engineOut.keyword_intelligence,
    skill_intelligence: engineOut.skill_intelligence,
    responsibilities_analysis: engineOut.responsibilities_analysis,
    experience_analysis: engineOut.experience_analysis,
    seniority_analysis: engineOut.seniority_analysis,
    education_analysis: engineOut.education_analysis,
    achievement_analysis: engineOut.achievement_analysis,
    formatting_analysis: engineOut.formatting_analysis,
    grammar_analysis: engineOut.grammar_analysis,
    readability_analysis: engineOut.readability_analysis,
    recruiter_insights: engineOut.recruiter_insights,
    visual_analytics: engineOut.visual_analytics,
    metadata: {
      engine_version: ENGINE_VERSION,
      engine_name: ENGINE_NAME,
      analyzed_at: new Date().toISOString(),
      elapsed_ms: Date.now() - started,
      timings,
      cache_hit: false,
      cache_key: key,
      jd_provided: !!jobDescription,
      llm_used: !!narrative._llm,
    },
  }

  await writeCache(key, report)
  return report
}
