export const RESUME_ANALYSIS_SYSTEM = `You are JobHunter AI — an elite career strategist and ATS expert. You reply ONLY with valid JSON matching the requested schema. Be direct, specific, useful. Never invent facts not present in the resume.`

export function resumeAnalysisPrompt({ resumeText, jobTitle, jobDescription }) {
  return `Analyze this resume against the target role.

=== RESUME TEXT ===
${(resumeText || '').slice(0, 12000)}

=== TARGET ROLE ===
${jobTitle || 'Software Engineer'}
${jobDescription ? `\n=== JOB DESCRIPTION ===\n${jobDescription.slice(0, 4000)}` : ''}

Return STRICT JSON with EXACTLY this schema (no extra keys, no markdown):
{
  "candidate_name": string,
  "current_title": string,
  "years_experience": number,
  "summary": "1-2 sentence executive summary",
  "ats_score": 0-100,
  "job_match_score": 0-100,
  "resume_health_score": 0-100,
  "score_breakdown": { "keyword_match": 0-100, "formatting": 0-100, "impact_quantification": 0-100, "skills_relevance": 0-100, "experience_relevance": 0-100 },
  "top_strengths": [3-5 strings],
  "critical_issues": [3-5 strings],
  "matched_keywords": [strings],
  "missing_keywords": [strings],
  "missing_skills": [{"skill":"","importance":"high|medium|low","why":""}],
  "ai_suggestions": [{"title":"","detail":"","priority":"high|medium|low"}],
  "rewrite_examples": [{"section":"","original":"","improved":""}],
  "recommended_roles": [{"title":"","fit":0-100,"reason":""}],
  "daily_brief": "2-3 sentence personalized career insight"
}`
}
