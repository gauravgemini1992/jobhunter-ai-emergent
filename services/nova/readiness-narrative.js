// Pure, zero-import readiness-narrative helpers — split out of
// daily-briefing.engine.js so they can be smoke-tested directly with plain
// `node` (no Mongo, no AI provider tree), matching the same pattern already
// used by recommendation.engine.js, ats/engine/parser.js and role-profile.js.
//
// Every clause here traces to a real, stored value — cp.target_role/seniority
// from onboarding (services/nova/context.engine.js's `profile` field), and
// skills.improving/missing from the actual resume analysis. No clause fires
// unless its evidence exists in `ctx`; nothing here is a generic template
// filled with invented specifics.

export function profileOpening(ctx) {
  const profile = ctx?.profile
  const strength = ctx?.skills?.improving?.[0] || null
  const gap = ctx?.skills?.missing?.[0] || null
  const sentences = []

  if (profile?.target_role) {
    const level = profile.seniority === 'mid' ? 'mid-career' : profile.seniority
    sentences.push(`You're targeting ${profile.target_role} roles${level ? ` at the ${level} level` : ''}.`)
  }
  if (strength && gap) {
    sentences.push(`Your resume currently shows strong ${strength}, but your evidence for ${gap} is limited. Let's work on that.`)
  } else if (gap) {
    sentences.push(`Right now your evidence for ${gap} is limited — that's the fastest lever available.`)
  }
  return sentences.join(' ') || null
}

export function summarizeReadiness(ctx) {
  const r = ctx?.readiness || {}
  const parts = []
  if (typeof r.career === 'number') parts.push(`career health ${r.career}%`)
  if (typeof r.interview === 'number') parts.push(`interview readiness ${r.interview}%`)
  if (typeof ctx?.ats?.score === 'number') parts.push(`ATS ${ctx.ats.score}`)

  const opening = profileOpening(ctx)
  if (opening) return opening
  if (!parts.length) return 'Nova will build a full readiness picture as you upload a resume and run your first ATS check.'
  return `You are at ${parts.join(' · ')}. Keep compounding small wins — this is how offers happen.`
}
