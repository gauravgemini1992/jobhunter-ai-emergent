// Milestone 1 (First-Time User Experience) — career profile smoke test.
//
// Proves two things without needing Mongo or a running server:
//   1. CareerProfileUpdateSchema (packages/types/schemas.js) accepts exactly
//      the shape onboarding/settings send, and rejects garbage — this is the
//      one gate standing between a client payload and the career_profiles
//      write path (repositories/mongo/career_profile.mongo.repo.js's new
//      upsertForUser).
//   2. Nova's daily-briefing personalization (profileOpening/summarizeReadiness
//      in services/nova/readiness-narrative.js, used by daily-briefing.engine.js)
//      only speaks from real, stored evidence — a captured target_role/seniority
//      and a real skills gap from the resume analysis — and never invents a
//      role, level, or skill that isn't actually present in the context object.
//
// Both modules are pure, zero-@-alias-import (readiness-narrative.js was
// split out of daily-briefing.engine.js specifically so it stays plain-node
// testable without pulling in the AI provider tree or Mongo), so this runs
// with plain `node`.
import { CareerProfileUpdateSchema } from '../packages/types/schemas.js'
import { profileOpening, summarizeReadiness } from '../services/nova/readiness-narrative.js'

let fails = 0
function check(cond, msg) { if (!cond) { console.error('FAIL:', msg); fails++ } else { console.log('ok:', msg) } }

// ---- CareerProfileUpdateSchema ----

check(
  CareerProfileUpdateSchema.safeParse({}).success,
  'an empty patch is valid — onboarding/settings may send just one field at a time'
)

check(
  CareerProfileUpdateSchema.safeParse({
    target_role: 'Product Manager', seniority: 'mid', industries: ['Product', 'Technology'],
    career_goal: 'Move into a PM role', location: 'Bengaluru, India', work_mode: 'hybrid',
  }).success,
  'a full, realistic onboarding payload validates'
)

check(
  !CareerProfileUpdateSchema.safeParse({ seniority: 'godlike' }).success,
  'an out-of-taxonomy seniority value is rejected (must be one of resume/templates.data.js SENIORITIES)'
)

check(
  !CareerProfileUpdateSchema.safeParse({ work_mode: 'anywhere' }).success,
  'an out-of-enum work_mode value is rejected'
)

check(
  !CareerProfileUpdateSchema.safeParse({ industries: ['a', 'b', 'c', 'd', 'e', 'f'] }).success,
  'more than 5 industries is rejected (onboarding is meant to stay short, not become a taxonomy picker)'
)

check(
  !CareerProfileUpdateSchema.safeParse({ target_role: '' }).success,
  'an empty-string target_role is rejected rather than silently stored as blank'
)

// A client trying to slip userId/id/createdAt through this payload should find
// nothing in the schema that echoes them back — the schema only knows the six
// real profile fields, so mass-assignment has nothing to attach to even before
// base.mongo.repo.js's own IMMUTABLE_FIELDS sanitize() strips them again.
const parsedWithExtra = CareerProfileUpdateSchema.safeParse({ target_role: 'PM', userId: 'attacker-controlled', id: 'x' })
check(
  parsedWithExtra.success && !('userId' in parsedWithExtra.data) && !('id' in parsedWithExtra.data),
  'unknown/server-controlled fields (userId, id) are stripped by the schema, not passed through'
)

// ---- Nova personalization: real evidence only ----

check(
  profileOpening({}) === null,
  'with no profile and no skills evidence at all, profileOpening returns null (falls through to the generic message) rather than inventing a role'
)

const withProfileOnly = profileOpening({ profile: { target_role: 'Product Manager', seniority: 'mid' } })
check(
  withProfileOnly === "You're targeting Product Manager roles at the mid-career level.",
  `profile-only context produces the exact target_role/seniority sentence, no invented detail (got: ${JSON.stringify(withProfileOnly)})`
)

const withProfileAndGap = profileOpening({
  profile: { target_role: 'Product Manager', seniority: 'mid' },
  skills: { improving: ['project ownership'], missing: ['product discovery'] },
})
check(
  withProfileAndGap.includes('Product Manager') && withProfileAndGap.includes('mid-career') &&
  withProfileAndGap.includes('project ownership') && withProfileAndGap.includes('product discovery'),
  `profile + real strength/gap evidence produces the full personalized sentence (got: ${JSON.stringify(withProfileAndGap)})`
)

const gapOnly = profileOpening({ skills: { missing: ['SQL'] } })
check(
  gapOnly === "Right now your evidence for SQL is limited — that's the fastest lever available.",
  `a resume-only gap signal (no profile yet) still personalizes around the real gap (got: ${JSON.stringify(gapOnly)})`
)

check(
  summarizeReadiness({}) === 'Nova will build a full readiness picture as you upload a resume and run your first ATS check.',
  'with zero evidence anywhere, summarizeReadiness says so plainly instead of manufacturing a readiness narrative'
)

check(
  summarizeReadiness({ profile: { target_role: 'Data Analyst' } }).includes('Data Analyst'),
  'summarizeReadiness prefers the profile-aware opening over the generic score readout when a profile exists'
)

const noProfileButScores = summarizeReadiness({ readiness: { career: 62, interview: 40 }, ats: { score: 71 } })
check(
  noProfileButScores.includes('62%') && noProfileButScores.includes('71'),
  'with no profile but real computed scores, falls back to the score-readout sentence (never blank)'
)

console.log(fails ? `\n${fails} FAILURES` : '\nAll career-profile smoke assertions passed.')
process.exit(fails ? 1 : 0)
