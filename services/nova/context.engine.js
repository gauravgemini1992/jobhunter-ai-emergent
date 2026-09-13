// v4.1.0 Phase 5 \u2014 Expanded Nova Context Engine.
//
// Read-only aggregator gathering EVERYTHING Nova needs to think:
//   \u2022 Latest resume + previous resume  (for trend + memory)
//   \u2022 Latest ATS + previous ATS         (score deltas)
//   \u2022 Career profile / goals
//   \u2022 Applications: total, by-stage, last-7-days, last activity
//   \u2022 Interviews:   count, avg score, last session
//   \u2022 Studio:       session count
//   \u2022 Skills:       improving / missing
//   \u2022 Preferences:  roles / companies / industries (best-effort)
//   \u2022 Readiness:    composite career + interview scores
//
// Every fetch is defensive \u2014 a failure in one repo never breaks Nova.

import { repos } from '@/repositories'

async function safe(promise, fallback) {
  try { const v = await promise; return v == null ? fallback : v } catch { return fallback }
}

function pickTitle(resume) {
  return resume?.job_title || resume?.target_role || resume?.analysis?.recommended_roles?.[0] || null
}

// `missing_skills` on the resume analysis is an array of RICH OBJECTS
// ({ skill, importance, why } — see packages/types/schemas.js and
// services/ai/prompts/resume.prompts.js), not plain strings. Nova's context
// only ever needs the skill NAME for its briefing/coach text (e.g.
// `Gaps: ${missing.join(', ')}`), so normalize to strings here — otherwise
// every consumer that joins/renders this array produces literal
// "[object Object]" text (confirmed in the Nova hero-brief "Close your
// biggest skill gap" card and the /api/nova/coach context_summary).
function toSkillName(s) {
  if (typeof s === 'string') return s
  if (s && typeof s === 'object') return s.skill || s.name || s.label || ''
  return ''
}

function skillsFromResume(resume) {
  const a = resume?.analysis || {}
  return {
    improving: (a.top_skills || a.skills || []).map(toSkillName).filter(Boolean).slice(0, 8),
    missing:  (a.missing_skills || []).map(toSkillName).filter(Boolean).slice(0, 8),
  }
}

function preferencesFromProfile(cp) {
  if (!cp) return { roles: [], companies: [], industries: [] }
  return {
    roles:      (cp.preferred_roles || cp.target_roles || []).slice(0, 5),
    companies:  (cp.target_companies || cp.preferred_companies || []).slice(0, 5),
    industries: (cp.industries || cp.preferred_industries || []).slice(0, 5),
  }
}

function bucketApplications(list = []) {
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  const stages = {}
  let last7 = 0
  let lastAt = null
  for (const a of list) {
    const s = a.status || a.stage || 'applied'
    stages[s] = (stages[s] || 0) + 1
    const t = a.updatedAt || a.createdAt
    if (t) {
      const ts = new Date(t).getTime()
      if (now - ts <= 7 * day) last7++
      if (!lastAt || ts > new Date(lastAt).getTime()) lastAt = t
    }
  }
  return { total: list.length, stages, last7, lastAt }
}

function bucketInterviews(list = []) {
  if (!list.length) return { count: 0, avgScore: null, lastAt: null }
  const scored = list.filter((x) => typeof x.score?.overall === 'number' || typeof x.overall_score === 'number')
  const avg = scored.length
    ? Math.round(scored.reduce((s, x) => s + (x.score?.overall || x.overall_score || 0), 0) / scored.length)
    : null
  const lastAt = list.map((x) => x.updatedAt || x.endedAt || x.createdAt).filter(Boolean).sort().slice(-1)[0] || null
  return { count: list.length, avgScore: avg, lastAt }
}

function computeReadiness({ resume, ats, interviews, applications, cp }) {
  const atsScore = typeof ats?.overall_ats_score === 'number' ? ats.overall_ats_score : null
  const resumeHealth = resume?.analysis?.resume_health_score ?? null
  const interviewStage =
    (applications?.stages?.interview_r1 || 0) +
    (applications?.stages?.interview_r2 || 0) +
    (applications?.stages?.manager || 0) +
    (applications?.stages?.hr || 0)
  const activityPct = Math.min(100, (applications?.total || 0) * 5)
  const career = Math.round(((atsScore ?? 0) * 0.4) + ((resumeHealth ?? 0) * 0.3) + (activityPct * 0.3))
  const interview = Math.round(Math.min(100, ((atsScore ?? 0) * 0.4) + (interviewStage > 0 ? 30 : 0) + ((interviews?.avgScore ?? 0) * 0.3) + (cp ? 10 : 0)))
  return { career, interview, resume_ready: resumeHealth ?? (atsScore ? Math.min(100, atsScore + 5) : 0), atsScore, resumeHealth }
}

export const contextEngine = {
  async gather(userId, { page } = {}) {
    if (!userId) return { page: page || null, anonymous: true }

    const [resumes, atsList, apps, cp, ivList, studio] = await Promise.all([
      safe(repos.resume.findByUser?.(userId, { limit: 2 }), []),
      safe(repos.ats.findByUser?.(userId, { limit: 2 }), []),
      safe(repos.application.findByUser?.(userId, { limit: 100 }), []),
      safe(repos.careerProfile.getForUser?.(userId), null),
      safe(repos.interview?.findByUser?.(userId, { limit: 30 }), []),
      // studio sessions collection is optional
      (async () => {
        try {
          const { StudioSessionMongoRepository } = await import('@/repositories/mongo/studio.mongo.repo.js')
          return await new StudioSessionMongoRepository().findByUser(userId, { limit: 5 })
        } catch { return [] }
      })(),
    ])

    const resume = Array.isArray(resumes) ? resumes[0] : null
    const previousResume = Array.isArray(resumes) ? resumes[1] : null
    const ats = Array.isArray(atsList) ? atsList[0] : null
    const previousAts = Array.isArray(atsList) ? atsList[1] : null

    const applications = bucketApplications(apps)
    const interviews = bucketInterviews(ivList)
    const skills = skillsFromResume(resume)
    const prefs = preferencesFromProfile(cp)
    const readiness = computeReadiness({ resume, ats, interviews, applications, cp })

    const atsGain = (typeof ats?.overall_ats_score === 'number' && typeof previousAts?.overall_ats_score === 'number')
      ? ats.overall_ats_score - previousAts.overall_ats_score
      : null

    // Resume Intelligence / Job-Specific Optimization phase — STEP I. Nova
    // already re-fetches the user's single latest ATS report on every turn
    // (repos.ats.findByUser above, sorted newest-first) — and STEP F's
    // job-specific re-score is persisted through that exact same
    // atsService.analyze() -> repos.ats.create() path as any other
    // analysis, so a freshly finalized job-specific resume's recalculated
    // score becomes "the latest ATS report" here (and atsGain above)
    // automatically, with no new plumbing. The one genuinely new signal is
    // how many high-impact/critical fixes are still open on that latest
    // report — already computed and stored on it as `priority_fixes`,
    // just never surfaced to Nova before.
    const highImpactOpen = Array.isArray(ats?.priority_fixes)
      ? ats.priority_fixes.filter((f) => f?.priority === 'high' || f?.priority === 'critical').length
      : null

    return {
      page: page || null,
      anonymous: false,
      user: { id: userId, name: cp?.name || null },
      // Real career-profile fields, verbatim from what onboarding/settings wrote —
      // no derived or invented values. null/undefined fields mean "not captured yet"
      // and callers (TodayWithNova, daily-briefing.engine) must treat that as a gap
      // to surface, not a default to paper over.
      profile: cp ? {
        target_role: cp.target_role || null,
        seniority: cp.seniority || null,
        industries: cp.industries || cp.preferred_industries || [],
        career_goal: cp.career_goal || null,
        location: cp.location || null,
        work_mode: cp.work_mode || null,
      } : null,
      resume: resume ? {
        id: resume.id,
        name: resume.file_name || resume.name,
        job_title: pickTitle(resume),
        health_score: resume.analysis?.resume_health_score ?? null,
        updatedAt: resume.updatedAt,
      } : null,
      previousResume: previousResume ? {
        id: previousResume.id, updatedAt: previousResume.updatedAt,
        health_score: previousResume.analysis?.resume_health_score ?? null,
      } : null,
      ats: ats ? { id: ats.id, score: ats.overall_ats_score, updatedAt: ats.createdAt, high_impact_open: highImpactOpen } : null,
      previousAts: previousAts ? { id: previousAts.id, score: previousAts.overall_ats_score, updatedAt: previousAts.createdAt } : null,
      atsGain,
      applications,
      interviews,
      studio: { sessions: Array.isArray(studio) ? studio.length : 0 },
      skills,
      preferences: prefs,
      readiness,
      momentum: {
        streak_days: 0, // best-effort; the DashboardHero owns real streak data
      },
    }
  },

  summarize(ctx) {
    if (!ctx || ctx.anonymous) return ctx?.page ? `Anonymous visitor on ${ctx.page}` : 'Anonymous visitor.'
    const bits = []
    if (ctx?.resume?.job_title) bits.push(`Target: ${ctx.resume.job_title}`)
    if (ctx?.ats?.score != null) bits.push(`ATS ${ctx.ats.score}`)
    // STEP I: recalculated-score + high-impact-fix messaging — real numbers
    // already gathered above, never a separate guessed narrative.
    if (ctx?.ats?.high_impact_open) bits.push(`${ctx.ats.high_impact_open} high-impact fix${ctx.ats.high_impact_open === 1 ? '' : 'es'} open`)
    if (typeof ctx?.atsGain === 'number' && ctx.atsGain !== 0) bits.push(`ATS ${ctx.atsGain > 0 ? '+' : ''}${ctx.atsGain} since last analysis`)
    if (ctx?.readiness?.career != null) bits.push(`Career ${ctx.readiness.career}%`)
    if (ctx?.readiness?.interview != null) bits.push(`Interview ${ctx.readiness.interview}%`)
    if (ctx?.applications?.total) bits.push(`${ctx.applications.total} apps (${ctx.applications.last7} last 7d)`)
    if (ctx?.interviews?.count) bits.push(`${ctx.interviews.count} mock interviews${ctx.interviews.avgScore ? `, avg ${ctx.interviews.avgScore}` : ''}`)
    if (ctx?.skills?.missing?.length) bits.push(`Gaps: ${ctx.skills.missing.slice(0, 3).join(', ')}`)
    if (ctx?.page) bits.push(`On: ${ctx.page}`)
    return bits.length ? bits.join(' \u00b7 ') : 'Signed in, no data yet.'
  },
}
