// v4.1.0 Phase 5 — Career Journey Timeline Engine.
//
// Derives a milestone timeline from context — no separate collection required.
// Every milestone has: id, title, description, achieved (bool), achievedAt,
// order, icon (semantic), tone.

function ms(id, title, description, achieved, achievedAt, extra = {}) {
  return { id, title, description, achieved: !!achieved, achievedAt: achievedAt || null, ...extra }
}

export const timelineEngine = {
  build(ctx = {}) {
    const resume = ctx?.resume
    const previousResume = ctx?.previousResume
    const ats = ctx?.ats
    const previousAts = ctx?.previousAts
    const interviews = ctx?.interviews
    const applications = ctx?.applications
    const readiness = ctx?.readiness || {}

    const items = [
      ms('resume_uploaded',
        'Resume Uploaded',
        'Your first CV is on the platform — every recommendation starts from here.',
        !!resume?.id,
        resume?.updatedAt,
        { icon: 'file', tone: 'gold' }
      ),
      ms('resume_improved',
        'Resume Improved',
        'You have iterated at least once — refinement is how great resumes are built.',
        !!previousResume?.id,
        previousResume?.updatedAt,
        { icon: 'sparkles', tone: 'gold' }
      ),
      ms('ats_analyzed',
        'First ATS Analysis',
        'You are now measuring what recruiters actually see.',
        !!ats?.id,
        ats?.updatedAt,
        { icon: 'shield', tone: 'emerald' }
      ),
      ms('ats_improved',
        'ATS Improved',
        'Your ATS score has moved up over time — the compounding kind of progress.',
        !!previousAts && typeof ats?.score === 'number' && typeof previousAts?.score === 'number' && ats.score > previousAts.score,
        ats?.updatedAt,
        { icon: 'trending-up', tone: 'emerald' }
      ),
      ms('first_interview',
        'First Interview Practice',
        'You crossed the line from planning to practising.',
        (interviews?.count || 0) >= 1,
        interviews?.lastAt,
        { icon: 'mic', tone: 'purple' }
      ),
      ms('interview_master',
        'Interview Master',
        'Average mock-interview score above 75 — recruiters call this shortlist quality.',
        typeof interviews?.avgScore === 'number' && interviews.avgScore >= 75,
        interviews?.lastAt,
        { icon: 'trophy', tone: 'purple' }
      ),
      ms('career_ready',
        'Career Ready',
        'Composite readiness above 80. You are in the interview conversion zone.',
        typeof readiness?.career === 'number' && readiness.career >= 80,
        null,
        { icon: 'rocket', tone: 'gold' }
      ),
      ms('applications_started',
        'Applications Started',
        'You began the outbound funnel — every offer starts as a logged application.',
        (applications?.total || 0) >= 1,
        applications?.lastAt,
        { icon: 'send', tone: 'cyan' }
      ),
      ms('future_offer',
        'Future Offer',
        'When you land an offer, Nova will help you evaluate and negotiate it.',
        (applications?.stages?.offer || 0) >= 1 || (applications?.stages?.accepted || 0) >= 1,
        null,
        { icon: 'award', tone: 'gold' }
      ),
    ].map((m, i) => ({ ...m, order: i }))

    const unlocked = items.filter((m) => m.achieved).length
    const total = items.length
    return { items, unlocked, total, percent: Math.round((unlocked / total) * 100) }
  },
}
