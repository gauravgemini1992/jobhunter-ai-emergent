// Opportunity Intelligence — per-job pre-application AI analysis.
// One of JobHunter AI's core differentiators.
// For each job the user considers, compute:
//   - Overall Match %  (blended)
//   - ATS Probability
//   - Interview Probability
//   - Offer Probability
//   - Missing Skills
//   - Resume Version Recommendation
//   - Cover Letter Recommendation
//   - Recruiter Interest Estimate
//   - Suggested Next Action
// All powered by the user's Career Graph — never generic.
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { careerIntelligenceService } from '@/services/intelligence/career-intelligence.service'
import { semanticAtsService } from '@/services/ats/semantic.service'
import { diag } from '@/services/observability/rc22-log'

export class OpportunityIntelligenceService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /**
   * Analyze a single job opportunity against the user's Career Graph.
   * @param {object} params
   * @param {string} params.userId
   * @param {object} params.job — { external_id, title, company, description, location, salary, url }
   */
  async analyze({ userId, job }) {
    const t = diag.start('opportunity.svc.analyze', { userId, title: job?.title, company: job?.company })
    if (!job?.title || !job?.company) { t.fail(new Error('missing job.title/company')); throw new Error('Job title and company required') }
    const graph = await careerIntelligenceService.getCareerGraph(userId)
    t.log('graph_loaded', {
      has_resume: !!graph.latest_resume,
      resume_text_len: graph.latest_resume?.resume_text?.length || 0,
      resume_encryption_error: graph.latest_resume?._encryption_error || null,
      skills_count: (graph.latest_resume?.analysis?.skills || graph.latest_resume?.analysis?.top_skills || []).length,
      applications: graph.applications?.length || 0,
    })
    if (!graph.latest_resume) { t.fail(new Error('no_resume')); throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' }) }
    if (graph.latest_resume._encryption_error) { t.fail(new Error('resume_encryption_error: ' + graph.latest_resume._encryption_error)); throw Object.assign(new Error(graph.latest_resume._encryption_error_message || 'Resume data unavailable'), { code: 'RESUME_UNREADABLE' }) }

    const analysis = graph.latest_resume.analysis || {}
    const cp = graph.career_profile || {}
    const resumeText = graph.latest_resume.resume_text || ''

    // Fast semantic layer (deterministic scores). Not awaited before the AI
    // call so both can proceed in parallel where possible.
    const semanticPromise = semanticAtsService.analyze({
      resumeText,
      resumeSkills: analysis.skills || analysis.top_skills || [],
      jobTitle: job.title,
      jobDescription: job.description || '',
      currentTitle: analysis.detected_title || cp.current_role,
    }).catch(e => { t.log('semantic_error', { msg: e.message }); return ({ semantic_ats_score: 60, skill_match: { coverage_score: 60, summary: {} }, role_fit: { role_fit_score: 60 } }) })

    const sem = await semanticPromise
    t.log('semantic_done', { semantic_ats_score: sem?.semantic_ats_score, role_fit: sem?.role_fit?.role_fit_score })

    const system = `You are JobHunter AI's Opportunity Intelligence Engine. Given a specific job posting AND a specific candidate's Career Graph, produce a rigorous, EXPLAINABLE recommendation. Never generic. Every probability must include reasoning based on real signals. Output STRICT JSON.`
    const user = `CANDIDATE:
Current title: ${analysis.detected_title || cp.current_role || 'unspecified'}
Years: ${cp.years_experience || analysis.years_of_experience || '?'}
Seniority: ${cp.seniority || analysis.experience_level || 'mid'}
ATS baseline: ${graph.latest_ats?.overall_ats_score ?? analysis.ats_score ?? '?'}%
Key skills: ${(analysis.skills || analysis.top_skills || []).slice(0, 15).join(', ')}
Strengths: ${(analysis.top_strengths || []).slice(0, 3).join('; ')}
Existing gaps: ${(analysis.missing_keywords || []).slice(0, 8).join(', ')}
Recent applications: ${graph.applications.length} (${graph.applications.map(a => a.status).slice(0, 8).join(', ')})

JOB OPPORTUNITY:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location || 'not specified'}
Salary: ${job.salary || 'not specified'}
Description: ${(job.description || '').slice(0, 3000)}

SEMANTIC LAYER (deterministic):
Semantic ATS score: ${sem.semantic_ats_score}
Skill coverage: ${sem.skill_match?.coverage_score}% (${sem.skill_match?.summary?.exact || 0} exact, ${sem.skill_match?.summary?.semantic || 0} semantic, ${sem.skill_match?.summary?.missing || 0} missing)
Role fit: ${sem.role_fit?.role_fit_score}%
Role equivalency: ${JSON.stringify(sem.role_equivalency || {})}

SCORING MATRIX (use these weights when computing overall_match.value):
- Skill coverage (semantic): 35%
- Role fit + title alignment: 25%
- Experience level match: 15%
- Industry / domain relevance: 10%
- Location / mode (remote-friendly bonus): 5%
- Growth stretch (missing skills that are learnable): 10%
Score must reflect this weighted matrix, not a single dimension.

Return JSON:
{
  "overall_match": {"value": 0-100, "verdict": "excellent|strong|fair|stretch|weak", "explanation": "why this % based on their real profile"},
  "probabilities": {
    "ats_pass":       {"value": 0-100, "reasoning": string, "confidence": 0-1, "top_factors": [strings]},
    "interview_call": {"value": 0-100, "reasoning": string, "confidence": 0-1, "top_factors": [strings]},
    "offer":          {"value": 0-100, "reasoning": string, "confidence": 0-1, "top_factors": [strings]}
  },
  "missing_skills": [
    {"skill": string, "why_matters": string, "how_to_bridge": string, "time_to_learn": string, "critical": true|false}
  ],
  "resume_recommendation": {
    "verdict": "use_as_is|light_tweaks|targeted_rewrite|new_version_needed",
    "changes_needed": [strings],
    "keywords_to_add": [strings],
    "bullets_to_reframe": [{"original_theme": string, "reframe_as": string}],
    "expected_ats_boost": "+X%"
  },
  "cover_letter_recommendation": {
    "should_write": true|false,
    "hook_angle": "the specific angle to lead with",
    "3_key_points": [strings],
    "tone": "warm|analytical|bold|humble",
    "length_words": "150-250 style"
  },
  "recruiter_interest_estimate": {"value": 0-100, "reasoning": string, "signals": [strings]},
  "suggested_next_action": {
    "action": "apply_now|tweak_resume_first|build_skill_first|save_for_later|skip",
    "reasoning": "why this action given the analysis",
    "priority": "high|medium|low",
    "estimated_effort": "e.g., 15 min | 2 hours | 1 week"
  },
  "why_this_recommendation": "2-3 sentence explanation of the overall recommendation, linking the probabilities to the action"
}`

    const p = this.ai.provider()
    t.log('llm_request', { provider: p.name, model: p.defaultModel, prompt_chars_user: user.length })
    let ai
    try {
      ai = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.35, userId, operation: 'opportunity_intelligence' })
    } catch (e) {
      t.fail(e, { stage: 'llm_generateJSON', provider: p.name, model: p.defaultModel })
      throw e
    }
    t.log('llm_response', {
      has_overall_match: !!ai?.overall_match,
      overall_value: ai?.overall_match?.value,
      keys: Object.keys(ai || {}).slice(0, 10),
    })
    const ai_finalized = ai
    t.ok({ provider: p.name, model: p.defaultModel, overall_match: ai?.overall_match?.value })
    return {
      job: { external_id: job.external_id || null, title: job.title, company: job.company, location: job.location || null, url: job.url || null },
      semantic: sem,
      ...ai_finalized,
      _meta: {
        provider: p.name,
        model: p.defaultModel,
        generated_at: new Date().toISOString(),
        disclaimer: 'Probabilities are analytical estimates, not guarantees. They reflect the fit between your Career Graph and this job posting.',
      },
    }
  }
}

export const opportunityIntelligenceService = new OpportunityIntelligenceService()
