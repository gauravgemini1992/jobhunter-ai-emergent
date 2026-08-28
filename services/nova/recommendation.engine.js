// v4.1.0 Phase 5 — Nova Intelligent Recommendation Engine.
//
// PURPOSE
//   Given a rich user context, produce a ranked list of highly-personalized
//   "next best actions" the user can take today. This is the brain that powers:
//     • Today with Nova hero (primary + secondary recs)
//     • Dashboard proactive nudges
//     • Empty state CTAs
//     • Timeline suggestions
//
// DESIGN
//   • Deterministic first — rules over LLM. Same context → same recs.
//   • Every rule is a pure function receiving `ctx` and returning either
//     null (rule doesn't apply) or a Recommendation object.
//   • Recommendations are scored, sorted, deduplicated, and returned.
//   • Optional LLM copy-polish can be layered on top by the caller.
//
// Recommendation shape:
//   {
//     id: string,             // stable id — key used for dismissal / analytics
//     kind: string,            // taxonomy (resume, ats, interview, skill, apply, cert, journey)
//     priority: number,        // 0-100 — higher = more urgent
//     title: string,           // short, action-first ("Improve your ATS score")
//     reason: string,          // 1 sentence — why this matters right now
//     benefit: string,         // 1 sentence — what user gains by doing it
//     estimated_time: string,  // "3 min", "15 min", "1 hour"
//     cta: { label, href },    // primary action
//     secondary_cta?: { label, href },
//     dismissable: boolean,
//     expires_at?: string,     // ISO — hides the rec after this
//     source: string,          // rule name — for telemetry
//   }

const DAY = 24 * 60 * 60 * 1000
const iso = (ms) => new Date(Date.now() + ms).toISOString()

function rec(partial) {
  return {
    dismissable: true,
    estimated_time: '5 min',
    expires_at: iso(3 * DAY),
    ...partial,
  }
}

// ────────────────────────────────────────────────────────────────
// RULES — evaluated in order. Each returns rec or null.
// Keep every rule small, testable, and deterministic.
// ────────────────────────────────────────────────────────────────

const RULES = [
  // 1. No resume yet → the single most important step.
  function ruleUploadResume(ctx) {
    if (ctx?.resume?.id) return null
    return rec({
      id: 'nova.rec.upload_resume',
      kind: 'resume',
      priority: 100,
      title: 'Upload your resume',
      reason: 'Nova needs a resume to personalise everything — from ATS scoring to interview practice.',
      benefit: 'Unlock your ATS score, tailored recommendations, and a full career readiness plan.',
      estimated_time: '2 min',
      cta: { label: 'Upload resume', href: '/resume' },
      source: 'rule_no_resume',
      sources: [], // no data yet — nothing to attribute
    })
  },

  // 2. Resume exists but no ATS run yet.
  function ruleRunATS(ctx) {
    if (!ctx?.resume?.id) return null
    if (ctx?.ats?.id) return null
    return rec({
      id: 'nova.rec.run_ats',
      kind: 'ats',
      priority: 92,
      title: 'Run your first ATS analysis',
      reason: 'Recruiters filter with ATS before a human ever reads your CV.',
      benefit: 'See exactly which keywords and formatting gaps are hurting your callback rate.',
      estimated_time: '3 min',
      cta: { label: 'Analyse ATS', href: '/ats' },
      source: 'rule_no_ats',
      sources: ['resume'],
    })
  },

  // 3. ATS score is low (<60) → focused fix.
  function ruleFixATS(ctx) {
    const s = ctx?.ats?.score
    if (typeof s !== 'number') return null
    if (s >= 60) return null
    return rec({
      id: 'nova.rec.fix_ats_low',
      kind: 'ats',
      priority: 90,
      title: `Lift your ATS score from ${s}`,
      reason: `An ATS score of ${s} means most applications are filtered before a recruiter opens your CV.`,
      benefit: 'Move above the 70+ threshold and multiply your callback probability.',
      estimated_time: '15 min',
      cta: { label: 'Open Resume Rewrite', href: '/resume' },
      secondary_cta: { label: 'See ATS details', href: '/ats' },
      source: 'rule_ats_low',
      sources: ['resume', 'ats'],
    })
  },

  // 4. ATS mid (60-79) → optimize.
  function ruleImproveATS(ctx) {
    const s = ctx?.ats?.score
    if (typeof s !== 'number') return null
    if (s < 60 || s >= 80) return null
    return rec({
      id: 'nova.rec.improve_ats',
      kind: 'ats',
      priority: 78,
      title: `Push ATS from ${s} → 90`,
      reason: 'You are past the filter — now optimize for the recruiter shortlist.',
      benefit: 'Higher-ranked applications get read first, before roles hit the "1000+ applicants" wall.',
      estimated_time: '12 min',
      cta: { label: 'Optimize resume', href: '/resume' },
      source: 'rule_ats_mid',
      sources: ['resume', 'ats'],
    })
  },

  // 5. ATS strong (80+) but no mock interview yet.
  function ruleStartInterviewPrep(ctx) {
    const s = ctx?.ats?.score
    if (typeof s !== 'number' || s < 80) return null
    if ((ctx?.interviews?.count || 0) > 0) return null
    return rec({
      id: 'nova.rec.start_mock_interview',
      kind: 'interview',
      priority: 88,
      title: 'Start your first mock interview',
      reason: 'Your resume is ATS-ready. The next lever is delivery under pressure.',
      benefit: 'Turn interview anxiety into repeatable answers before the real conversation.',
      estimated_time: '20 min',
      // Fixed this pass: this rule reads its "have they interviewed yet"
      // signal from `interview_sessions` via repos.interview (see
      // context.engine.js) — that's System A's data, served at /interview,
      // the nav-linked, most complete interview experience. The CTA used to
      // point at /mock-interview (System C), a flag-gated, disconnected
      // backend with its own separate session collection and no working
      // client-side voice UI yet — a real user following this
      // recommendation would land somewhere Nova's own count doesn't even
      // track. Routing to the system Nova actually reads from.
      cta: { label: 'Practice interview', href: '/interview' },
      source: 'rule_ready_for_interview',
      sources: ['ats', 'resume'],
    })
  },

  // 6. Interviews attempted but average score is weak.
  function ruleImproveInterview(ctx) {
    const c = ctx?.interviews
    if (!c?.count) return null
    if (typeof c.avgScore !== 'number' || c.avgScore >= 70) return null
    return rec({
      id: 'nova.rec.improve_interview',
      kind: 'interview',
      priority: 82,
      title: 'Sharpen your interview answers',
      reason: `Your average mock-interview score is ${c.avgScore}. Recruiters look for 75+.`,
      benefit: 'Convert more first rounds into on-sites with tighter, benefit-led answers.',
      estimated_time: '25 min',
      // Same fix as ruleStartInterviewPrep: c.avgScore above comes from
      // interview_sessions (System A, /interview) — route the primary CTA
      // there instead of the disconnected, flag-gated /mock-interview.
      cta: { label: 'Rehearse again', href: '/interview' },
      secondary_cta: { label: 'Review last session', href: '/interview/history' },
      source: 'rule_interview_low',
      sources: ['interview'],
    })
  },

  // 7. Studio never opened yet but resume+ATS present.
  function ruleRunStudio(ctx) {
    if (!ctx?.resume?.id || !ctx?.ats?.id) return null
    if (ctx?.studio?.sessions > 0) return null
    return rec({
      id: 'nova.rec.run_studio',
      kind: 'journey',
      priority: 76,
      title: 'Run the Career Intelligence Studio',
      reason: 'One session runs 15 AI diagnostics and returns a complete career report.',
      benefit: 'Get a full playbook — resume, LinkedIn, learning plan, and cover letter — in one pass.',
      estimated_time: '10 min',
      cta: { label: 'Open Studio', href: '/studio' },
      source: 'rule_no_studio',
      sources: ['resume', 'ats'],
    })
  },

  // 8. Skill gap exists.
  function ruleSkillGap(ctx) {
    const gaps = ctx?.skills?.missing || []
    if (!gaps.length) return null
    const top = gaps.slice(0, 3).join(', ')
    return rec({
      id: 'nova.rec.skill_gap',
      kind: 'skill',
      priority: 70,
      title: 'Close your biggest skill gap',
      reason: `Recruiters expect ${top} for your target role — they're missing from your resume.`,
      benefit: 'Fill the top-3 gaps and become a stronger fit on every future application.',
      estimated_time: '20 min',
      cta: { label: 'View learning plan', href: '/roadmap' },
      source: 'rule_skill_gap',
      sources: ['skills', 'resume'],
    })
  },

  // 9. No applications logged in last 7 days.
  function ruleApplicationMomentum(ctx) {
    const a = ctx?.applications
    if (!a) return null
    if (a.last7 > 0) return null
    if (!ctx?.resume?.id) return null // don't nag users who haven't onboarded
    return rec({
      id: 'nova.rec.log_application',
      kind: 'apply',
      priority: 68,
      title: 'Log one application today',
      reason: 'You have not logged an application in the past 7 days. Momentum compounds.',
      benefit: 'Consistent tracking keeps recruiters, follow-ups and offers from slipping through.',
      estimated_time: '3 min',
      cta: { label: 'Add application', href: '/applications' },
      source: 'rule_no_apps_week',
      sources: ['activity'],
    })
  },

  // 10. Interview readiness < 60.
  function ruleBoostReadiness(ctx) {
    const r = ctx?.readiness?.interview
    if (typeof r !== 'number') return null
    if (r >= 60) return null
    return rec({
      id: 'nova.rec.boost_readiness',
      kind: 'interview',
      priority: 66,
      title: 'Boost your interview readiness',
      reason: `Interview readiness is at ${r}%. Consistent practice is the single biggest lever.`,
      benefit: 'Get to 80%+ before your next real interview and turn nerves into muscle memory.',
      estimated_time: '30 min',
      // Same fix: readiness.interview is derived partly from interviews.avgScore
      // (interview_sessions / System A) — route to /interview, not /mock-interview.
      cta: { label: 'Rehearse now', href: '/interview' },
      source: 'rule_readiness_low',
      sources: ['interview', 'career'],
    })
  },

  // 11. Career Health strong (80+) → certification push.
  function ruleCertification(ctx) {
    const h = ctx?.readiness?.career
    if (typeof h !== 'number' || h < 70) return null
    return rec({
      id: 'nova.rec.certification',
      kind: 'cert',
      priority: 55,
      title: 'Add a certification to lock in credibility',
      reason: 'Your career health is strong — a targeted cert compounds your advantage.',
      benefit: 'Signal proven expertise to hiring managers before the interview begins.',
      estimated_time: '2 hours (over a week)',
      cta: { label: 'Explore certs', href: '/roadmap' },
      source: 'rule_cert_push',
      sources: ['career', 'skills'],
    })
  },

  // 12. Celebration — everything strong, keep momentum.
  function ruleCelebrate(ctx) {
    const ats = ctx?.ats?.score
    const iv = ctx?.readiness?.interview
    if (typeof ats !== 'number' || ats < 85) return null
    if (typeof iv !== 'number' || iv < 75) return null
    return rec({
      id: 'nova.rec.celebrate_apply',
      kind: 'apply',
      priority: 62,
      title: 'Start applying — you are ready',
      reason: 'ATS 85+ and interview readiness 75+. This is the shortlist zone.',
      benefit: 'Trust the process. Send five targeted applications this week and track outcomes.',
      estimated_time: '30 min',
      cta: { label: 'Find jobs', href: '/jobs' },
      secondary_cta: { label: 'Track applications', href: '/applications' },
      source: 'rule_ready_apply',
      sources: ['ats', 'interview'],
    })
  },
]

// ────────────────────────────────────────────────────────────────
// Public API
// ────────────────────────────────────────────────────────────────

function dedupe(recs) {
  const seen = new Set()
  const out = []
  for (const r of recs) {
    if (!r || seen.has(r.id)) continue
    seen.add(r.id)
    out.push(r)
  }
  return out
}

function applyDismissals(recs, dismissed = []) {
  const now = Date.now()
  const active = new Set(
    (dismissed || [])
      .filter((d) => !d.until || new Date(d.until).getTime() > now)
      .map((d) => d.id)
  )
  return recs.filter((r) => !active.has(r.id))
}

export const recommendationEngine = {
  /**
   * Rank all applicable recommendations for a user.
   * @param {object} ctx  Rich user context (from context.engine.gather)
   * @param {object} opts { dismissed: Array<{id, until}>, limit?: number }
   * @returns {Array<Recommendation>}
   */
  rank(ctx = {}, opts = {}) {
    const raw = RULES.map((rule) => {
      try { return rule(ctx) } catch { return null }
    }).filter(Boolean)
    const unique = dedupe(raw)
    const active = applyDismissals(unique, opts.dismissed)
    active.sort((a, b) => (b.priority || 0) - (a.priority || 0))
    return typeof opts.limit === 'number' ? active.slice(0, opts.limit) : active
  },

  /** Highest priority single recommendation. */
  top(ctx = {}, opts = {}) {
    const [first] = this.rank(ctx, opts)
    return first || null
  },

  /** Primary + up to N secondary. */
  hero(ctx = {}, opts = {}) {
    const all = this.rank(ctx, opts)
    return { primary: all[0] || null, secondary: all.slice(1, 3) }
  },
}
