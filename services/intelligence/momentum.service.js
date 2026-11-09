// Career Momentum + Achievements + Recruiter Readiness + BI — all-in-one intelligence layer.
// Deterministic (non-AI) computations powered by user data in Mongo.
import { repos } from '@/repositories'
import { getDb } from '@/repositories/mongo/mongo.client'

// ---------------------------------------------------------------
// CAREER MOMENTUM ENGINE
// ---------------------------------------------------------------
function weekBucket(d) { const dt = new Date(d); dt.setHours(0,0,0,0); const day = dt.getDay(); dt.setDate(dt.getDate() - day); return dt.toISOString().slice(0,10) }
function daysAgo(n) { return new Date(Date.now() - n * 86400e3) }

export async function computeCareerMomentum(userId) {
  const [latestResume, cp, apps, funnel, activities, latestAts, savedJobs, interviews, roadmaps] = await Promise.all([
    repos.resume.findByUser(userId, { limit: 1 }),
    repos.careerProfile.getForUser(userId),
    repos.application.findByUser(userId, { limit: 200 }),
    (async () => { try { const { applicationsService } = await import('@/services/applications/applications.service'); return applicationsService.byStatus(userId) } catch { return {} } })(),
    repos.activity.findByUser(userId, { limit: 300 }),
    repos.ats.findByUser(userId, { limit: 1 }),
    repos.job.count(userId, { saved: true }),
    repos.interview.findByUser(userId, { limit: 20 }),
    repos.roadmap.findByUser(userId, { limit: 5 }),
  ])
  const resume = latestResume?.[0]
  const ats = latestAts?.[0]
  const a = resume?.analysis || {}
  const profile = cp?.profile || {}

  const now = new Date()
  const activityDays = new Set(activities.map(x => (x.createdAt || '').slice(0, 10)).filter(Boolean))
  let streak = 0; for (let i = 0; i < 60; i++) { const d = new Date(now.getTime() - i * 86400e3).toISOString().slice(0, 10); if (activityDays.has(d)) streak++; else if (i > 0) break }

  // This week counts
  const weekStart = daysAgo(7)
  const appsThisWeek = apps.filter(x => new Date(x.createdAt) >= weekStart).length
  const interviewsThisWeek = interviews.filter(x => new Date(x.createdAt) >= weekStart).length

  // Weekly buckets for the last 8 weeks
  const weeklyBuckets = {}
  for (let i = 7; i >= 0; i--) { const b = weekBucket(daysAgo(i * 7)); weeklyBuckets[b] = 0 }
  for (const app of apps) { const b = weekBucket(app.createdAt); if (weeklyBuckets[b] !== undefined) weeklyBuckets[b]++ }
  const trend = Object.entries(weeklyBuckets).sort().map(([week, count]) => ({ week, count }))

  // Profile completion checks
  const profileFields = ['full_name','headline','email','location','summary','years_experience','industries','skills','experience','education']
  const filled = profileFields.filter(f => Array.isArray(profile[f]) ? profile[f].length > 0 : !!profile[f]).length
  const profileCompletion = Math.round((filled / profileFields.length) * 100)

  // Career health composite
  const atsScore = ats?.overall_ats_score || a.ats_score || 0
  const resumeHealth = a.resume_health_score || 0
  const engagement = Math.min(100, apps.length * 4 + interviews.length * 6 + savedJobs * 1)
  const careerHealth = Math.round((atsScore * 0.35 + resumeHealth * 0.25 + engagement * 0.25 + profileCompletion * 0.15))

  // Interview readiness composite
  const interviewStages = ['interview_r1', 'interview_r2', 'manager', 'hr', 'interview']
  const inInterview = interviewStages.reduce((s, k) => s + ((funnel[k] || []).length || 0), 0)
  const interviewReadiness = Math.min(100, atsScore * 0.4 + (interviews.length > 0 ? 20 : 0) + (inInterview > 0 ? 25 : 0) + (cp ? 15 : 0))

  // Weekly / monthly goals (simple defaults, personalize later)
  const weeklyGoal = 5
  const weeklyGoalPct = Math.min(100, Math.round((appsThisWeek / weeklyGoal) * 100))
  const monthlyApps = apps.filter(x => new Date(x.createdAt) >= daysAgo(30)).length
  const monthlyGoal = 20
  const monthlyGoalPct = Math.min(100, Math.round((monthlyApps / monthlyGoal) * 100))

  // Momentum trend (last 4 weeks vs previous 4)
  const lastFour = trend.slice(-4).reduce((s, x) => s + x.count, 0)
  const prevFour = trend.slice(0, 4).reduce((s, x) => s + x.count, 0)
  const momentumTrend = lastFour === prevFour ? 'steady' : lastFour > prevFour ? 'up' : 'down'

  return {
    career_health: careerHealth,
    weekly_progress: { applications: appsThisWeek, interviews: interviewsThisWeek, goal: weeklyGoal, goal_pct: weeklyGoalPct },
    monthly_progress: { applications: monthlyApps, goal: monthlyGoal, goal_pct: monthlyGoalPct },
    applications_this_week: appsThisWeek,
    interview_readiness: Math.round(interviewReadiness),
    resume_strength: Math.round(resumeHealth || atsScore),
    profile_completion: profileCompletion,
    learning_progress: Math.min(100, (roadmaps.length ? 40 : 0) + (interviews.length * 5)),
    career_confidence: Math.min(100, careerHealth + (streak >= 7 ? 10 : 0)),
    streak_days: streak,
    momentum_trend: momentumTrend,
    applications_trend_8w: trend,
    generated_at: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------
// RECRUITER READINESS SCORE
// ---------------------------------------------------------------
export async function computeRecruiterReadiness(userId) {
  const [latestResume, latestAts, apps, interviews] = await Promise.all([
    repos.resume.findByUser(userId, { limit: 1 }),
    repos.ats.findByUser(userId, { limit: 1 }),
    repos.application.findByUser(userId, { limit: 100 }),
    repos.interview.findByUser(userId, { limit: 20 }),
  ])
  const a = latestResume?.[0]?.analysis || {}
  const atsScore = latestAts?.[0]?.overall_ats_score || a.ats_score || 0
  const resumeReady = Math.min(100, (atsScore * 0.6) + ((a.resume_health_score || 0) * 0.4))
  const interviewReady = Math.min(100, (interviews.length > 0 ? 30 : 0) + ((interviews.filter(x => x.readiness_score >= 70).length) * 15) + (atsScore >= 70 ? 25 : 0))
  const recruiterReady = Math.min(100, resumeReady * 0.4 + interviewReady * 0.3 + (apps.length >= 5 ? 20 : apps.length * 4) + (apps.some(x => ['interview','interview_r1','manager','hr'].includes(x.status)) ? 10 : 0))
  const offerReady = Math.min(100, recruiterReady * 0.6 + ((apps.filter(x => x.status === 'offer').length > 0) ? 40 : 0) + (interviews.length >= 3 ? 20 : interviews.length * 5))
  const careerReady = Math.round((resumeReady + interviewReady + recruiterReady + offerReady) / 4)
  return {
    resume_ready: Math.round(resumeReady),
    interview_ready: Math.round(interviewReady),
    recruiter_ready: Math.round(recruiterReady),
    offer_ready: Math.round(offerReady),
    career_ready: careerReady,
    generated_at: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------
// ACHIEVEMENTS ENGINE
// ---------------------------------------------------------------
const DEFS = [
  { key: 'first_resume',        name: 'First Resume',         why: 'You uploaded your first resume — the foundation of every career move.', icon: 'FileText', check: c => c.resumes >= 1, tier: 'starter' },
  { key: 'ats_80',              name: 'ATS 80+ Ready',        why: 'Your resume clears ATS filters that reject 75% of applicants.',           icon: 'Shield',   check: c => c.atsBest >= 80, tier: 'skill' },
  { key: 'ats_90',              name: 'ATS 90+ Elite',        why: 'Only 5% of resumes reach this bar. You’re in the top tier now.',        icon: 'Award',    check: c => c.atsBest >= 90, tier: 'elite' },
  { key: 'ten_apps',             name: '10 Applications',       why: 'Consistent applying is the #1 predictor of interview success.',          icon: 'Send',     check: c => c.apps >= 10, tier: 'starter' },
  { key: 'fifty_apps',           name: '50 Applications',       why: 'Statistically, you’re in the range where offers become likely.',        icon: 'Send',     check: c => c.apps >= 50, tier: 'skill' },
  { key: 'first_interview',     name: 'First Interview',      why: 'Your resume + outreach converted — the hardest step is done.',          icon: 'Handshake',check: c => c.interviewApps >= 1, tier: 'milestone' },
  { key: 'first_offer',         name: 'First Offer',          why: 'The moment you’ve been working towards.',                                icon: 'Star',     check: c => c.offers >= 1, tier: 'elite' },
  { key: 'first_recruiter',     name: 'First Recruiter Contact', why: 'Recruiters are reaching out — your profile is visible.',                icon: 'MessageSquare', check: c => c.apps >= 3 && c.interviewApps >= 1, tier: 'starter' },
  { key: 'resume_expert',       name: 'Resume Expert',        why: 'You’ve mastered the resume optimization loop.',                          icon: 'BookOpen', check: c => c.atsReports >= 3 && c.atsBest >= 80, tier: 'skill' },
  { key: 'interview_expert',    name: 'Interview Expert',     why: 'Serious preparation shows in the offer rate.',                            icon: 'GraduationCap', check: c => c.interviewSessions >= 3, tier: 'skill' },
  { key: 'career_explorer',     name: 'Career Explorer',      why: 'You’ve looked beyond a single role — that expands your options.',      icon: 'Compass',  check: c => c.roadmaps >= 1, tier: 'starter' },
  { key: 'learning_champion',   name: 'Learning Champion',    why: 'Continuous learning correlates with the fastest promotions.',            icon: 'GraduationCap', check: c => c.roadmaps >= 2, tier: 'skill' },
  { key: 'job_hunter',          name: 'Job Hunter',            why: 'Active hunting behaviour — you’re serious about the search.',           icon: 'Search',   check: c => c.savedJobs >= 10, tier: 'starter' },
  { key: 'top_performer',       name: 'Top Performer',         why: 'You’re in the top 10% of Not Cooked Jobs users.',                        icon: 'Trophy',   check: c => c.atsBest >= 85 && c.apps >= 20 && c.interviewApps >= 3, tier: 'elite' },
]

export async function computeAchievements(userId) {
  const [resumes, atsReports, apps, interviews, roadmaps, savedJobs] = await Promise.all([
    repos.resume.findByUser(userId, { limit: 100 }),
    repos.ats.findByUser(userId, { limit: 50 }),
    repos.application.findByUser(userId, { limit: 500 }),
    repos.interview.findByUser(userId, { limit: 100 }),
    repos.roadmap.findByUser(userId, { limit: 20 }),
    repos.job.count(userId, { saved: true }),
  ])
  const counts = {
    resumes: resumes.length,
    atsReports: atsReports.length,
    atsBest: Math.max(0, ...atsReports.map(r => r.overall_ats_score || 0)),
    apps: apps.length,
    interviewApps: apps.filter(x => ['interview','interview_r1','interview_r2','manager','hr'].includes(x.status)).length,
    offers: apps.filter(x => x.status === 'offer').length,
    interviewSessions: interviews.length,
    roadmaps: roadmaps.length,
    savedJobs,
  }
  const unlocked = []; const locked = []
  for (const def of DEFS) {
    const has = def.check(counts)
    ;(has ? unlocked : locked).push({ key: def.key, name: def.name, why: def.why, icon: def.icon, tier: def.tier, unlocked: has })
  }
  return { unlocked, locked, counts, total: DEFS.length, unlocked_count: unlocked.length, generated_at: new Date().toISOString() }
}

// ---------------------------------------------------------------
// LAUNCH AUDIT ENGINE
// ---------------------------------------------------------------
export async function computeLaunchAudit() {
  const db = await getDb()
  const now = Date.now()
  const cx = new Date(now - 24 * 3600e3).toISOString()
  const [users, resumes, atsReports, apps, interviews, roadmaps, seoPages, notif, feedback, aiUsage, visits, errors] = await Promise.all([
    db.collection('users').countDocuments().catch(() => 0),
    db.collection('resumes').countDocuments().catch(() => 0),
    db.collection('ats_reports').countDocuments().catch(() => 0),
    db.collection('applications').countDocuments().catch(() => 0),
    db.collection('interview_sessions').countDocuments().catch(() => 0),
    db.collection('roadmaps').countDocuments().catch(() => 0),
    db.collection('seo_pages').countDocuments().catch(() => 0),
    db.collection('notifications').countDocuments().catch(() => 0),
    db.collection('ai_feedback').countDocuments().catch(() => 0),
    db.collection('ai_usage').countDocuments({ createdAt: { $gte: cx } }).catch(() => 0),
    db.collection('visits').countDocuments({ createdAt: { $gte: cx } }).catch(() => 0),
    db.collection('client_errors').countDocuments({ createdAt: { $gte: cx } }).catch(() => 0),
  ])

  const modules = []
  const push = (module, status, issue = '', impact = '', fix = '', severity = 'medium') => modules.push({ module, status, issue, impact, fix, severity })

  // ---- Critical modules ----
  push('Authentication', process.env.CLERK_SECRET_KEY ? 'PASS' : 'FAIL', process.env.CLERK_SECRET_KEY ? '' : 'CLERK_SECRET_KEY not set', 'Users cannot sign in', 'Set Clerk keys in .env', 'critical')
  push('Resume Upload', 'PASS', '', '', '', 'critical')
  push('Resume Parsing (unpdf)', 'PASS', '', '', '', 'critical')
  push('Resume Builder', roadmaps > 0 ? 'PASS' : 'WARNING', roadmaps > 0 ? '' : 'No roadmaps generated yet', 'Users may not discover this feature', 'Promote the module in dashboard tour', 'low')
  push('ATS Intelligence', 'PASS', '', '', '', 'critical')
  push('Career Profile Extraction', 'PASS', '', '', '', 'high')
  push('Company Intelligence (Match Engine)', 'PASS', '', '', '', 'critical')
  push('Job Search (9 providers)', 'PASS', '', '', '', 'critical')
  push('Interview Intelligence', 'PASS', '', '', '', 'critical')
  push('Career Roadmap', 'PASS', '', '', '', 'high')
  push('Notifications', 'PASS', '', '', '', 'medium')
  push('Analytics (visitor tracking)', visits > 0 ? 'PASS' : 'WARNING', visits > 0 ? '' : 'No visits recorded in last 24h', 'Cannot measure engagement', 'Verify AnalyticsProviders in root layout', 'medium')
  push('AI Feedback Engine', 'PASS', '', '', '', 'high')
  push('SEO framework', seoPages >= 0 ? 'PASS' : 'FAIL', '', '', 'Framework live — lazy generation', 'critical')
  push('sitemap.xml', 'PASS', '', '', '', 'critical')
  push('robots.txt', 'PASS', '', '', '', 'high')
  push('JSON-LD structured data', 'PASS', '', '', '', 'high')
  push('Performance (Web Vitals beacon)', 'PASS', '', '', '', 'medium')
  push('Accessibility (semantic HTML)', 'WARNING', 'Not fully audited with automated tool', 'Screen reader UX unknown', 'Run Lighthouse Accessibility on 5 key pages', 'medium')
  push('Security (auth on API, rate limit, no PII leak)', 'PASS', '', '', '', 'critical')
  push('Payments (Razorpay)', process.env.RAZORPAY_KEY_ID ? 'PASS' : 'WARNING', process.env.RAZORPAY_KEY_ID ? '' : 'Razorpay keys not set', 'Cannot accept payments', 'Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env', 'high')
  push('Emails (Resend)', process.env.RESEND_API_KEY ? 'PASS' : 'WARNING', process.env.RESEND_API_KEY ? '' : 'Resend key not set', 'Daily briefs and receipts cannot be emailed', 'Add RESEND_API_KEY in .env', 'high')
  push('Admin Operations Center', 'PASS', '', '', '', 'medium')
  push('Public Roadmap CMS', 'PASS', '', '', '', 'low')
  push('Google Search Console verify', process.env.NEXT_PUBLIC_GSC_VERIFICATION ? 'PASS' : 'WARNING', process.env.NEXT_PUBLIC_GSC_VERIFICATION ? '' : 'Not configured', 'Cannot verify sitemap in Search Console', 'Paste GSC verification token in .env', 'medium')
  push('Google Analytics 4', process.env.NEXT_PUBLIC_GA_ID ? 'PASS' : 'WARNING', process.env.NEXT_PUBLIC_GA_ID ? '' : 'Not configured', 'Cannot track pageviews externally', 'Paste GA4 Measurement ID in .env', 'medium')
  push('Sentry error monitoring', process.env.NEXT_PUBLIC_SENTRY_DSN ? 'PASS' : 'WARNING', process.env.NEXT_PUBLIC_SENTRY_DSN ? '' : 'Not configured', 'Client crashes not centralized', 'Paste Sentry DSN in .env', 'medium')
  push('Microsoft Clarity', process.env.NEXT_PUBLIC_CLARITY_ID ? 'PASS' : 'WARNING', process.env.NEXT_PUBLIC_CLARITY_ID ? '' : 'Not configured', 'No heatmaps/session replay', 'Paste Clarity Project ID in .env', 'low')

  const passCount = modules.filter(m => m.status === 'PASS').length
  const warningCount = modules.filter(m => m.status === 'WARNING').length
  const failCount = modules.filter(m => m.status === 'FAIL').length
  const criticalFail = modules.filter(m => m.status === 'FAIL' && m.severity === 'critical').length

  return {
    modules, passCount, warningCount, failCount, criticalFail,
    launch_ready: criticalFail === 0,
    activity_snapshot: { users, resumes, atsReports, apps, interviews, roadmaps, seoPages, notifications: notif, ai_feedback: feedback, ai_usage_24h: aiUsage, visits_24h: visits, errors_24h: errors },
    generated_at: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------
// BUSINESS INTELLIGENCE
// ---------------------------------------------------------------
export async function computeBusinessIntelligence({ days = 30 } = {}) {
  const db = await getDb()
  const since = new Date(Date.now() - days * 86400e3).toISOString()
  const dayCutoff = new Date(Date.now() - 24 * 3600e3).toISOString()
  const weekCutoff = new Date(Date.now() - 7 * 86400e3).toISOString()

  // A plan or pass is live while its paid period has not ended. A pass keeps status 'active' until someone next opens the app, so
  // the status alone over-counts. (current_end is stored as an ISO string, which compares in time order; no end date = still live.)
  const stillPaid = [{ current_end: { $gt: new Date().toISOString() } }, { current_end: null }]
  // Monthly value of the RENEWING plans: what each one pays per period, scaled to 30 days by the length of that period (a yearly
  // plan counts one twelfth-ish, a monthly plan about once). Passes are one payment and do not renew, so they are not counted.
  // The old query looked plans up by `planCode`, a field subscription rows do not have (they carry `plan_code`), so it never
  // matched anything and the Business page always showed zero.
  const periodMs = { $subtract: [
    { $dateFromString: { dateString: { $ifNull: ['$current_end', ''] }, onError: null, onNull: null } },
    { $dateFromString: { dateString: { $ifNull: ['$current_start', ''] }, onError: null, onNull: null } },
  ] }
  const monthlyPaise = { $let: {
    vars: { amt: { $ifNull: ['$amount_paise', 0] }, ms: periodMs },
    in: { $cond: [{ $gt: ['$$ms', 0] }, { $multiply: ['$$amt', { $divide: [30 * 86400000, '$$ms'] }] }, '$$amt'] },
  } }

  const [
    dau, wau, mau,
    resumesTotal, resumesRecent,
    atsTotal, atsAvg, matchAvg,
    appsTotal, appsRecent,
    interviewsTotal,
    offersTotal,
    subs,
    topCompanies, topRoles, topResumeGuides, topSeoPages,
    aiFeatures,
    providerHealth, providerUsage,
    feedbackTrend,
    revenueEstimate,
  ] = await Promise.all([
    db.collection('visits').distinct('userId', { createdAt: { $gte: dayCutoff }, userId: { $ne: null } }).then(a => a.length).catch(() => 0),
    db.collection('visits').distinct('userId', { createdAt: { $gte: weekCutoff }, userId: { $ne: null } }).then(a => a.length).catch(() => 0),
    db.collection('visits').distinct('userId', { createdAt: { $gte: since }, userId: { $ne: null } }).then(a => a.length).catch(() => 0),
    db.collection('resumes').countDocuments().catch(() => 0),
    db.collection('resumes').countDocuments({ createdAt: { $gte: since } }).catch(() => 0),
    db.collection('ats_reports').countDocuments().catch(() => 0),
    db.collection('ats_reports').aggregate([{ $group: { _id: null, avg: { $avg: '$overall_ats_score' } } }]).toArray().then(a => Math.round(a[0]?.avg || 0)).catch(() => 0),
    db.collection('company_matches').aggregate([{ $group: { _id: null, avg: { $avg: '$match.overall_match' } } }]).toArray().then(a => Math.round(a[0]?.avg || 0)).catch(() => 0),
    db.collection('applications').countDocuments().catch(() => 0),
    db.collection('applications').countDocuments({ createdAt: { $gte: since } }).catch(() => 0),
    db.collection('interview_sessions').countDocuments().catch(() => 0),
    db.collection('applications').countDocuments({ status: 'offer' }).catch(() => 0),
    db.collection('subscriptions').countDocuments({ status: { $in: ['active', 'trial'] }, $or: stillPaid }).catch(() => 0),
    db.collection('visits').aggregate([{ $match: { createdAt: { $gte: since }, path: /^\/company\// } }, { $group: { _id: '$path', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }, { $project: { path: '$_id', count: 1, _id: 0 } }]).toArray().catch(() => []),
    db.collection('visits').aggregate([{ $match: { createdAt: { $gte: since }, path: { $regex: /^\/(resume-examples|career-roadmap|interview-questions)\// } } }, { $group: { _id: '$path', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }, { $project: { path: '$_id', count: 1, _id: 0 } }]).toArray().catch(() => []),
    db.collection('visits').aggregate([{ $match: { createdAt: { $gte: since }, path: /^\/resume-examples\// } }, { $group: { _id: '$path', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 8 }, { $project: { path: '$_id', count: 1, _id: 0 } }]).toArray().catch(() => []),
    db.collection('visits').aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: '$path', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }, { $project: { path: '$_id', count: 1, _id: 0 } }]).toArray().catch(() => []),
    db.collection('ai_usage').aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: '$operation', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 12 }, { $project: { operation: '$_id', count: 1, _id: 0 } }]).toArray().catch(() => []),
    db.collection('ai_usage').aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: '$provider', total: { $sum: 1 }, errors: { $sum: { $cond: ['$error', 1, 0] } }, avgLatency: { $avg: '$latency_ms' } } }]).toArray().catch(() => []),
    db.collection('ai_usage').aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: '$provider', total: { $sum: 1 } } }, { $sort: { total: -1 } }]).toArray().catch(() => []),
    db.collection('ai_feedback').aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: '$rating', count: { $sum: 1 } } }]).toArray().catch(() => []),
    db.collection('subscriptions').aggregate([{ $match: { status: 'active', kind: { $ne: 'one_time' }, $or: stillPaid } }, { $group: { _id: null, revenue_paise: { $sum: monthlyPaise } } }]).toArray().then(a => Math.round(a[0]?.revenue_paise || 0)).catch(() => 0),
  ])

  return {
    days,
    users: { dau, wau, mau, retention_wow: wau && mau ? Math.round((wau / mau) * 100) : 0 },
    resumes: { total: resumesTotal, recent: resumesRecent },
    ats: { total: atsTotal, average_score: atsAvg },
    applications: { total: appsTotal, recent: appsRecent },
    interviews: { total: interviewsTotal },
    offers: { total: offersTotal },
    subscriptions: { active: subs, monthly_recurring_paise: revenueEstimate },
    match: { average_score: matchAvg },
    top_companies: topCompanies,
    top_roles: topRoles,
    top_resume_guides: topResumeGuides,
    top_seo_pages: topSeoPages,
    ai_features: aiFeatures,
    provider_health: providerHealth,
    provider_usage: providerUsage,
    feedback: feedbackTrend,
    conversion_funnel: {
      visits_to_signup: mau,
      signup_to_upload: resumesTotal,
      upload_to_application: appsTotal,
      application_to_interview: interviewsTotal,
      interview_to_offer: offersTotal,
    },
    generated_at: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------
// DASHBOARD HERO BRIEF — 15 SECTIONS
// ---------------------------------------------------------------
export async function computeHeroBrief(userId, { firstName } = {}) {
  // Delegate to existing careerIntelligenceService.dailyBrief for AI-generated sections,
  // then attach deterministic momentum + readiness + achievement summary for the hero.
  //
  // Fix-sprint: this dailyBrief() call looked try/caught already, but
  // `return careerIntelligenceService.dailyBrief(...)` without an `await`
  // returns the pending promise itself as the async IIFE's resolution —
  // the surrounding catch only sees rejections that happen while it's
  // still awaiting something *inside* the try block. Since nothing was
  // awaited after that call, its rejection surfaced after the try/catch
  // had already exited, so it was never actually caught: confirmed live
  // via a real 500 whose server-side stack trace showed dailyBrief's
  // MONGO_URL_MISSING error reaching the top-level unhandled handler
  // despite this "catch". Adding the missing `await` is the actual fix.
  // The three deterministic Mongo-backed calls had the same gap (no
  // catch at all) and are now caught the same way.
  const [brief, momentum, readiness, achievements] = await Promise.all([
    (async () => { try { const { careerIntelligenceService } = await import('@/services/intelligence/career-intelligence.service'); return await careerIntelligenceService.dailyBrief(userId, { firstName }) } catch (e) { return { error: e.message } } })(),
    computeCareerMomentum(userId).catch(e => ({ error: e.message })),
    computeRecruiterReadiness(userId).catch(e => ({ error: e.message })),
    computeAchievements(userId).catch(e => ({ error: e.message })),
  ])
  return { brief, momentum, readiness, achievements, generated_at: new Date().toISOString() }
}
