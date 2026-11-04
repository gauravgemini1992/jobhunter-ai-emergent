// Career Intelligence Layer — the unified brain of JobHunter AI.
// Every module reads from here; every user event contributes back.
// Renamed from 'Success Probability' → 'Career Intelligence' (analytical, not predictive).
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { coerce, SHAPE_DAILY_BRIEF, SHAPE_COPILOT, SHAPE_CAREER_SCORE } from '@/services/ai/coerce'
import { workDone } from '@/services/gating/work-flag.js'
// Step 7 (Application Tracking) — deterministic application-tracking
// signals for the daily brief (see dailyBrief() below). Both services are
// leaf-level (no dependency back on this file), so this stays a one-way
// import with no circularity risk.
import { remindersService } from '@/services/applications/reminders.service'
import { applicationAnalyticsService } from '@/services/applications/analytics.service'

export class CareerIntelligenceService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /** Assemble the user's full Career Graph — the single source of truth. */
  async getCareerGraph(userId) {
    const [resumes, cp, atsList, apps, saved, coach] = await Promise.all([
      repos.resume.findByUser(userId, { limit: 5 }),
      repos.careerProfile.getForUser(userId),
      repos.ats.findByUser(userId, { limit: 3 }),
      repos.application.findByUser(userId, { limit: 50 }),
      repos.job.findByUser(userId, { filter: { saved: true }, limit: 20 }),
      repos.coach.findByUser(userId, { limit: 5 }),
    ])
    return {
      user_id: userId,
      latest_resume: resumes[0] || null,
      resume_count: resumes.length,
      career_profile: cp?.profile || null,
      latest_ats: atsList[0] || null,
      applications: apps,
      saved_jobs: saved,
      recent_conversations: coach.length,
      updated_at: new Date().toISOString(),
    }
  }

  /** Compute Career Intelligence Score with 8 sub-metrics. */
  async computeScore({ userId, targetRole, jobDescription }) {
    const g = await this.getCareerGraph(userId)
    if (!g.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })
    const a = g.latest_resume.analysis || {}
    const ats = g.latest_ats?.overall_ats_score ?? a.ats_score ?? 60
    const cp = g.career_profile || {}

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Career Intelligence engine. Analyse the user's ENTIRE career graph — never just the resume. Output STRICT JSON. Every sub-score must include confidence + reasoning + top_factors. Never present as guarantee.`
    const user = `CAREER GRAPH:\nLatest ATS: ${ats}%\nResumes uploaded: ${g.resume_count}\nApplications: ${g.applications.length} (funnel: ${g.applications.map(x => x.status).join(', ') || 'none'})\nSaved jobs: ${g.saved_jobs.length}\nSeniority: ${cp.seniority || '?'} · Years: ${cp.years_experience || '?'}\nSkills: ${(cp.skills || []).slice(0, 25).join(', ')}\nIndustries: ${(cp.industries || []).join(', ')}\nStrengths: ${(a.top_strengths || []).slice(0, 4).join('; ')}\nGaps: ${(a.missing_keywords || []).slice(0, 12).join(', ')}\nTarget role: ${targetRole || g.latest_resume.job_title || 'unspecified'}\n${jobDescription ? `JD: ${jobDescription.slice(0, 1500)}` : ''}\n\nReturn JSON:\n{\n  "overall_score": 0-100,\n  "one_line_verdict": string,\n  "sub_scores": {\n    "resume_quality":       {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "ats_readiness":        {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "interview_readiness":  {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "market_fit":           {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "skill_readiness":      {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "career_growth":        {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "leadership":           {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "recruiter_appeal":     {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]}\n  },\n  "biggest_lever": "the ONE change that would most improve overall score",\n  "tag_line": "3-4 word branding tag e.g. 'Strong · Interview-ready'"\n}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.25, userId, operation: 'career_intelligence' })
    // Server-side guard: coerce every AI-produced field to its expected type
    // so the UI never receives an object where a string was promised.
    const shaped = coerce(raw, SHAPE_CAREER_SCORE)
    return {
      ...shaped,
      target_role: targetRole || g.latest_resume.job_title,
      _meta: { model: p.defaultModel, provider: p.name, generated_at: new Date().toISOString(), disclaimer: 'Analytical assessment, not a guarantee.', graph_summary: { resumes: g.resume_count, applications: g.applications.length, saved: g.saved_jobs.length } },
    }
  }

  /** Proactive Copilot recommendations — what to do NEXT based on the graph. */
  async copilotRecommendations(userId) {
    const g = await this.getCareerGraph(userId)
    // No resume: a fixed card, no model call (work_done false: the route takes no Career Coach use for it, see services/gating/work-flag.js)
    if (!g.latest_resume) return workDone({ recommendations: [{ title: 'Upload your resume to unlock everything', action: 'upload_resume', priority: 'high' }] }, false)
    const p = this.ai.provider()
    const a = g.latest_resume.analysis || {}
    const system = `You are Nova, NotCookedJobs' proactive AI career OS. You already know the user—don't ask questions. Produce actionable, personalized next-actions. Output STRICT JSON.`
    const user = `Career context: ATS ${g.latest_ats?.overall_ats_score ?? a.ats_score ?? '?'}%, target: ${g.latest_resume.job_title || '?'}, apps: ${g.applications.length}, saved: ${g.saved_jobs.length}, missing skills: ${(a.missing_keywords || []).slice(0, 8).join(', ')}, strengths: ${(a.top_strengths || []).slice(0, 3).join('; ')}.

STRICT OUTPUT RULES (must follow, no exceptions):
- Every string field must be a plain string, NOT an object or array.
- "priority" is one of exactly: "high" | "medium" | "low".
- "recommendations" is an array. Each item's title, reason, expected_impact fields are strings.

Return JSON:
{
  "greeting": "personalized greeting mentioning something specific from their career",
  "insight": "1-sentence observation about their current state",
  "recommendations": [{
    "title": "string, plain text",
    "reason": "why this specific action, right now",
    "action": "update_resume|find_courses|search_jobs|generate_cover_letter|improve_ats|research_company|schedule_interview_prep|apply_to_similar",
    "priority": "high|medium|low",
    "expected_impact": "string, plain text"
  }],
  "weekly_focus": "the ONE thing to focus on this week (plain string)"
}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4, userId, operation: 'copilot_recommendations' })
    return coerce(raw, SHAPE_COPILOT)
  }

  /** AI Job Strategy — which companies/roles to apply to this week. */
  async jobStrategy(userId) {
    const g = await this.getCareerGraph(userId)
    if (!g.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })
    const p = this.ai.provider()
    const cp = g.career_profile || {}
    const system = `You are JobHunter AI's Job Strategist. Suggest concrete companies to apply to THIS WEEK based on the user's real profile. Group by ATS-probability tier. Output JSON.`
    const user = `Target role: ${g.latest_resume.job_title}\nIndustries: ${(cp.industries || []).join(', ') || '?'}\nSkills: ${(cp.skills || []).slice(0, 15).join(', ')}\nLocation preference: ${cp.location || 'India'}\nATS: ${g.latest_ats?.overall_ats_score ?? '?'}%\n\nReturn JSON:\n{\n  "this_week": {\n    "high_probability": [{"company": string, "role_variant": string, "why": string, "ats_probability": 0-100}],\n    "stretch":          [{"company": string, "role_variant": string, "why": string, "ats_probability": 0-100}],\n    "safety_net":       [{"company": string, "role_variant": string, "why": string, "ats_probability": 0-100}]\n  },\n  "strategy_summary": "2 sentences on the week's strategy",\n  "next_week_prep": ["3 actions to prep for next week"]\n}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.5, userId, operation: 'job_strategy' })
  }

  /** Weekly Career Report — the Monday morning briefing. */
  async weeklyReport(userId) {
    const g = await this.getCareerGraph(userId)
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600e3).toISOString()
    const recentApps = g.applications.filter(a => a.createdAt >= weekAgo)
    const recentResumes = (await repos.resume.findByUser(userId, { limit: 10 })).filter(r => r.createdAt >= weekAgo)
    const atsChange = g.latest_ats && recentResumes.length ? (g.latest_ats.overall_ats_score - (recentResumes[recentResumes.length - 1]?.analysis?.ats_score || g.latest_ats.overall_ats_score)) : 0

    const p = this.ai.provider()
    const a = g.latest_resume?.analysis || {}
    const system = `You are JobHunter AI's Weekly Career Report author. Warm but data-driven. Output JSON.`
    const user = `Week signals: new applications ${recentApps.length}, new resumes ${recentResumes.length}, ATS change ${atsChange > 0 ? '+' : ''}${atsChange}, saved jobs ${g.saved_jobs.length}, target role ${g.latest_resume?.job_title || '?'}, missing skills ${(a.missing_keywords || []).slice(0, 6).join(', ')}\n\nReturn JSON:\n{\n  "greeting": "warm personalized greeting",\n  "headline_stats": [\n    {"label": "Applications this week", "value": string, "trend": "up|down|flat"},\n    {"label": "ATS change", "value": string, "trend": "up|down|flat"},\n    {"label": "Skills to add", "value": string, "trend": "flat"}\n  ],\n  "wins": [strings],\n  "gaps": [strings],\n  "suggested_goal": string,\n  "recommended_actions": [{"title": string, "why": string}],\n  "motivation": "1 sentence closer"\n}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.5, userId, operation: 'weekly_report' })
  }

  /**
   * Today's Career Brief — the AI Career Mission Control briefing.
   * This is what the user sees every time they open the app.
   * A concise, personalized, action-oriented briefing referencing REAL signals
   * from their Career Graph (jobs, applications, ATS trends, roadmap, interviews).
   */
  async dailyBrief(userId, { firstName } = {}) {
    const g = await this.getCareerGraph(userId)
    const a = g.latest_resume?.analysis || {}
    const cp = g.career_profile || {}

    // Compute deterministic signals to feed into the AI so it can't hallucinate.
    const yesterday = new Date(Date.now() - 24 * 3600e3).toISOString()
    const twoDays = new Date(Date.now() - 48 * 3600e3).toISOString()
    const savedRecent = g.saved_jobs.filter(j => (j.createdAt || '') >= twoDays)
    const applicationsToday = g.applications.filter(x => (x.createdAt || '') >= yesterday).length

    // ATS delta (last two ATS reports)
    const atsList = (await repos.ats.findByUser(userId, { limit: 2 })) || []
    const atsDelta = atsList.length >= 2 ? (atsList[0].overall_ats_score || 0) - (atsList[1].overall_ats_score || 0) : 0

    // Roadmap presence
    const roadmap = await repos.roadmap.latest(userId).catch(() => null)
    // Interview recency
    const lastInterview = (await repos.interview.findByUser(userId, { limit: 1 }))?.[0] || null
    const daysSinceInterview = lastInterview ? Math.floor((Date.now() - new Date(lastInterview.createdAt).getTime()) / (24 * 3600e3)) : null

    // Step 7 (Application Tracking) — the missing connection: Nova's
    // Copilot Nudge rail (packages/ui/copilot/CopilotNudges.jsx) has always
    // read `brief.follow_ups_due` for its "N follow-ups due" nudge, but
    // nothing ever populated that field, so the nudge could never fire.
    // Both counts are real, deterministic, and reuse existing services —
    // remindersService.due() (already the same query the "reminders due"
    // API route uses) and the stalledApplications() aggregation added
    // alongside this. Fetched defensively so a failure here never blocks
    // the rest of the brief.
    // v3.1.8 Offer Intelligence — same gap as follow_ups_due/stalled_
    // applications above: CopilotNudges.jsx's "You have an offer to review"
    // nudge has always checked brief.offer_received / brief.offers_pending,
    // but nothing ever populated either field (the `offers` collection
    // didn't exist yet when that nudge was written), so it could never
    // fire. Reads the real offers collection via repos.offer — deliberately
    // NOT the applications.status === 'offer' proxy used elsewhere (e.g.
    // computeRecruiterReadiness / computeBusinessIntelligence above), since
    // that proxy predates this collection and an application can now reach
    // the offer stage without an Offer record ever being created.
    const [dueReminders, stalled, userOffers] = await Promise.all([
      remindersService.due({ userId, limit: 50 }).catch(() => []),
      applicationAnalyticsService.stalledApplications(userId).catch(() => ({ count: 0 })),
      repos.offer.findByUser(userId, { limit: 200 }).catch(() => []),
    ])
    const followUpsDue = dueReminders.length
    const stalledCount = stalled.count || 0
    const offersPendingCount = userOffers.filter(o => ['received', 'reviewing', 'negotiating'].includes(o.status)).length
    const hasNewOffer = userOffers.some(o => o.status === 'received')

    // Career Intelligence Score (approximate from dashboard signal)
    const ats = atsList[0]?.overall_ats_score ?? a.ats_score ?? 0
    const funnelEng = Math.min(30, g.applications.length * 1.5)
    const cis = Math.max(0, Math.min(100, Math.round(ats * 0.55 + (a.resume_health_score || 0) * 0.15 + funnelEng)))

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Career Mission Control briefer. Produce a WARM, CONCISE morning brief that reads like a personal chief-of-staff update. Ground EVERY claim in the deterministic signals provided — never invent numbers. Use "you/your" and reference SPECIFIC facts (target role, companies, skills). Output STRICT JSON.`
    const userMsg = `USER: ${firstName || cp.full_name?.split(' ')[0] || 'there'}
TARGET ROLE: ${g.latest_resume?.job_title || cp.target_role || '(not set)'}
CURRENT SIGNALS (deterministic — do not fabricate):
- Career Intelligence Score: ${cis}
- Latest ATS score: ${ats}%
- ATS change since last report: ${atsDelta > 0 ? '+' : ''}${atsDelta} pts
- Applications total: ${g.applications.length}, added in last 24h: ${applicationsToday}
- Saved jobs total: ${g.saved_jobs.length}, added last 48h: ${savedRecent.length}
- Recent saved: ${savedRecent.slice(0, 3).map(j => `${j.title} @ ${j.company}`).join(' | ') || '(none)'}
- Roadmap present: ${roadmap ? 'yes — target ' + roadmap.target_role : 'no'}
- Last mock interview: ${lastInterview ? `${daysSinceInterview}d ago (readiness ${lastInterview.readiness_score ?? '—'})` : 'never'}
- Follow-ups due right now: ${followUpsDue}
- Applications stalled ${stalled.threshold_days || 14}+ days with no status change: ${stalledCount}
- Top skill gaps: ${(a.missing_keywords || []).slice(0, 5).join(', ') || '(none flagged)'}
- Strengths: ${(a.top_strengths || []).slice(0, 3).join('; ')}

Return JSON:
{
  "greeting": "1-line warm greeting mentioning their first name and target role/industry (plain string)",
  "headline": "2-sentence status headline referencing the strongest signal today (plain string)",
  "today_signals": [
    {"emoji": "single emoji character as string", "text": "one-line signal referencing a REAL number from above (plain string)"}
  ],
  "recommended_actions": [
    {
      "title": "concrete action (verb first, plain string)",
      "reason": "1-sentence why THIS user, right now (plain string)",
      "cta_href": "/resume|/ats|/jobs|/applications|/interview|/roadmap|/coach|/companies",
      "priority": "high|medium|low",
      "estimated_effort": "e.g. 5 min | 30 min | 2 hours (plain string)"
    }
  ],
  "focus_of_the_day": "the ONE thing worth doing today (plain string)",
  "career_intelligence_score": ${cis},
  "score_verdict": "excellent|strong|building|early"
}

STRICT OUTPUT RULES (must follow):
- Every string field must be a plain JSON string, not an object or nested schema.
- today_signals[i].text and recommended_actions[i].title MUST be strings.
- 4-6 today_signals max
- 3-5 recommended_actions max
- No numbers not present in the deterministic signals above
- No motivational fluff — be concrete
- If the user has no resume, EVERY recommendation must be to upload one first`
    const brief = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: userMsg }], temperature: 0.45, userId, operation: 'daily_brief' })
    // Server-side guard: force every user-visible field into its declared shape
    // so the UI never receives an object where a string was promised.
    const shaped = coerce(brief, SHAPE_DAILY_BRIEF)
    return {
      ...shaped,
      // Step 7 — deterministic, NOT LLM-shaped (added after coerce() on
      // purpose so a schema meant for the AI-generated fields above can
      // never strip these). CopilotNudges.jsx reads follow_ups_due
      // directly; stalled_applications feeds its own nudge.
      follow_ups_due: followUpsDue,
      stalled_applications: stalledCount,
      offer_received: hasNewOffer,
      offers_pending: offersPendingCount,
      _meta: {
        generated_at: new Date().toISOString(),
        signals: {
          cis, ats, ats_delta: atsDelta, applications_total: g.applications.length, applications_today: applicationsToday,
          saved_total: g.saved_jobs.length, saved_recent: savedRecent.length,
          has_roadmap: !!roadmap, days_since_interview: daysSinceInterview,
          follow_ups_due: followUpsDue, stalled_applications: stalledCount,
          offers_pending: offersPendingCount,
        },
        disclaimer: 'Brief compiled from your Career Graph. All figures are deterministic — not AI estimates.',
      },
    }
  }
}
export const careerIntelligenceService = new CareerIntelligenceService()
