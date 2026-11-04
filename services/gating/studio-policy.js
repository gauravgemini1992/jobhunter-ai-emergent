// The plan rules for the Career Intelligence Studio.
//
// The Studio is sixteen guided steps, and a few of them do paid work: an ATS scan, an adaptive interview, bullet writing, a job-description
// comparison, a recruiter roadmap, a LinkedIn review, cover letters, a learning plan. Each of those draws on the same plan tool the stand-alone
// page for it uses (ATS Analysis, Interview Preparation, Resume Rewrite, Skill Gap Analysis, Career Coach, LinkedIn Analysis, Cover Letter
// Generation), so a plan that does not include a tool does not get it through the Studio either, and the Studio never hands out a use the
// stand-alone page would refuse.
//
// What a person sees when a step's tool is not in their plan (or its allowance is used up): the step is shown as a LOCKED card, in plain words,
// with the way to unlock it. The step still counts as done (the data it stores says `locked: true`), because the Studio unlocks one step after
// the other and a walk that stopped dead at the first locked step would lock the person out of every step after it, including the free ones.
// Running the step again after upgrading replaces the card with the real result.
//
// What is counted: a use is taken only for work that really happened (the step runners report it in `used`), and only after the step's result
// has been saved. Nothing at all is counted, or refused, unless NCJ_PLAN_GATES=on and the plan update has been applied (see planGuard).
//
// The Free plan's two days apply on top: when they are over, `resume_builder` (the Studio's own door) is locked, so the Studio says so plainly
// instead of opening.
import { planGuard, planSettle } from './feature-gate.js'

// Which plan tool each step uses, and what to do when one of them is out of reach.
//   uses(session, payload)  the tools this run would use (empty: the step does no paid work)
//   lock                    'any'   one tool missing locks the step      (the step is only that tool's work)
//                           'all'   the step is locked only when every one of its tools is missing (the others still run)
//                           'never' the tool is one optional part of the step; the rest still runs
export const STUDIO_STEP_POLICY = Object.freeze({
  scan:         { uses: () => ['ats_analysis'], lock: 'any' },
  interview:    { uses: () => ['interview_preparation'], lock: 'any' },
  skills:       { uses: () => [], lock: 'any' },
  achievements: { uses: () => ['resume_rewrite'], lock: 'any' },
  experience:   { uses: () => [], lock: 'any' },
  sections:     { uses: () => [], lock: 'any' },
  timeline:     { uses: () => [], lock: 'any' },
  jd:           { uses: (session, payload) => (payload?.jobDescription ? ['ats_analysis', 'skill_gap_analysis'] : []), lock: 'all' },
  recruiter:    { uses: () => ['career_coach'], lock: 'never' },
  health:       { uses: () => [], lock: 'any' },
  linkedin:     { uses: () => ['linkedin_analysis'], lock: 'any' },
  cover:        { uses: () => ['cover_letter_generation'], lock: 'any' },
  learning:     { uses: () => ['career_coach'], lock: 'any' },
  confidence:   { uses: () => [], lock: 'any' },
  versions:     { uses: () => [], lock: 'any' },
  deliverables: { uses: () => [], lock: 'any' },
})

// What a locked step stores in place of its result (and what the locked card on the page shows).
export function lockedMarker(denial, { step, feature }) {
  return {
    locked: true,
    step,
    feature,
    code: denial?.code || 'PLAN_REQUIRED',
    message: denial?.message || 'This step is not part of your plan.',
    upgrade_url: denial?.upgrade_url || '/pricing',
    plan: denial?.plan || null,
    free_window: denial?.free_window || null,
    lockedAt: new Date().toISOString(),
  }
}

// The Studio's own door: is the resume tool part of the plan and are the free days open? The 402 here is a refusal of the whole request.
export async function studioDoor(userId) {
  return planGuard(userId, 'resume_builder', { mode: 'access' })
}

// Decides one step run. Returns
//   { ok:false, decision }                    the Studio itself is closed for this person (free days over): answer 402
//   { ok:true, skip }                         every tool the step is made of is out of reach: store `skip` (a locked marker) instead of running
//   { ok:true, allow, settle(result) }        run the step; `allow[feature] === false` marks a tool to leave out; settle() takes the uses afterwards
export async function studioStepPlan(userId, session, stepKey, payload = {}) {
  const door = await studioDoor(userId)
  if (!door.ok) return { ok: false, decision: door }

  const policy = STUDIO_STEP_POLICY[stepKey]
  const features = [...new Set(policy?.uses ? policy.uses(session, payload) : [])]
  const guards = {}
  const allow = {}
  const denials = []
  for (const feature of features) {
    const guard = await planGuard(userId, feature)
    guards[feature] = guard
    allow[feature] = !!guard.ok
    if (!guard.ok) denials.push({ feature, guard })
  }

  const lock = policy?.lock || 'any'
  const lockIt = denials.length > 0 && (lock === 'any' || (lock === 'all' && denials.length === features.length))
  if (lockIt) {
    const first = denials[0]
    return { ok: true, skip: lockedMarker(first.guard, { step: stepKey, feature: first.feature }) }
  }

  return {
    ok: true,
    allow,
    // The step runners say which tools they really used (`used: ['ats_analysis', ...]`, a tool once per use). One use is taken for each, and
    // only for a tool that was both allowed and counted by the guard (a plan that is not on the new catalog yet counts nothing).
    async settle(result) {
      for (const feature of result?.used || []) {
        const guard = guards[feature]
        if (guard?.ok) await planSettle(guard, userId, feature, { kind: 'studio', step: stepKey })
      }
    },
  }
}
