// What the "which plan fits me?" helper on /pricing suggests, worked out on the server from the plan catalog.
//
// The helper asks two things: how long the person will use the product, and what they need most. (When the Free plan works for only a few
// days, "just a quick look" is a first answer, and it is the only one the Free plan can be suggested for.) Every pair of answers has its suggestion
// ready before the page is sent (PlanFinder.jsx only shows the one that matches the two answers), and nothing in it is written by
// hand: a plan is suggested only if the catalog says it includes what the answer needs, the cheapest such plan for the length of time wins,
// and every number in the reasons is read from the catalog. When the catalog changes, the suggestions change with it.
//
// Plain JS, no React, no prices typed in.
import { VOICE_PACK, accessDays, formatInr, planLimits, periodLabel } from '@/services/entitlements/plan.catalog'
import { FREE_DAYS_TEXT, billingNote, countOf, usableAiActions } from '@/packages/seo/policies/_shared'
import { cappedTools, capital, monthly, priceSuffix, quantity, toolsText, yearlyNotes } from './plan-text'

export const DURATIONS = [
  { key: 'week', label: 'About a week', hint: 'An interview is coming up soon' },
  { key: 'month', label: 'A month or two', hint: 'Applying actively right now' },
  { key: 'year', label: 'Most of a year', hint: 'A long search or a career change' },
]

// A Free plan that works for a few days is the answer to "just a quick look", and to nothing longer.
const QUICK = { key: 'quick', label: 'Just a quick look', hint: 'Check one resume against one job' }
const hasFreeWindow = (plans) => plans.some((p) => !p.price_paise && accessDays(p))
export const durationsFor = (plans) => (hasFreeWindow(plans) ? [QUICK, ...DURATIONS] : DURATIONS)

// What each answer needs a plan to include. An answer also needs everything above it (someone who wants to practise text interviews
// will also reach for the resume tools), so a suggestion never leaves out what a person at that level reaches for next.
// `pack: true` means a plan without the feature can still be suggested with one extra voice interview added on top.
export const NEEDS = [
  { key: 'check', label: 'Check my resume', hint: 'See how it matches a job', needs: ['resume_analysis', 'ats_analysis'] },
  { key: 'improve', label: 'Improve my resume', hint: 'Rewrites, cover letters, PDF downloads', needs: ['resume_rewrite', 'cover_letter_generation', 'pdf_export'] },
  { key: 'text', label: 'Practise text interviews', hint: 'Typed questions and answers', needs: ['text_interviews'] },
  { key: 'voice', label: 'Practise video interviews', hint: 'Answer a live AI interviewer on camera', needs: ['voice_interviews'], pack: true },
  { key: 'coach', label: 'Career coach and LinkedIn review', hint: 'The full set of tools', needs: ['career_coach', 'linkedin_analysis'] },
]

// How long one payment on a plan lasts, as a word: free (no time limit), quick (free for a few days), a week, a month, a year.
const kindOf = (plan) => (!plan.price_paise ? (accessDays(plan) ? 'quick' : 'free') : plan.trial || plan.duration_days <= 7 ? 'week' : plan.duration_days >= 360 ? 'year' : 'month')

// The order in which lengths of plan are tried for each answer about time.
const PREFER = { quick: ['quick', 'week', 'month', 'year'], week: ['week', 'month', 'year'], month: ['month', 'year', 'week'], year: ['year', 'month', 'week'] }

const cheapest = (list) => list.reduce((a, b) => (b.total < a.total ? b : a))

// The plan to suggest for a length of time and a need, or null when no plan in the catalog has what the need asks for.
function suggest(plans, duration, needIndex) {
  const options = []
  for (const plan of plans) {
    let packs = 0
    let fits = true
    for (const need of NEEDS.slice(0, needIndex + 1)) {
      if (need.needs.every((code) => plan.entitlements?.[code]?.enabled)) continue
      if (need.pack) packs = 1
      else fits = false
    }
    if (fits) options.push({ plan, packs, total: plan.price_paise + packs * VOICE_PACK.price_paise, kind: kindOf(plan) })
  }
  if (!options.length) return null
  // A plan that costs nothing and has everything needed wins at any length of time, unless it only works for a few days: then it
  // wins only for "just a quick look".
  const free = options.find((o) => o.total === 0 && (o.kind === 'free' || (o.kind === 'quick' && duration === 'quick')))
  if (free) return { ...free, exact: true }
  for (const kind of PREFER[duration]) {
    const inKind = options.filter((o) => o.kind === kind)
    if (inKind.length) return { ...cheapest(inKind), exact: kind === duration }
  }
  const usable = options.filter((o) => o.kind !== 'quick' || duration === 'quick')
  return usable.length ? { ...cheapest(usable), exact: false } : null
}

// The suggestion in the words the page shows. Every line comes from the catalog.
function describe({ plan, packs, total, exact }, plans, needIndex, duration) {
  const l = planLimits(plan)
  const usable = usableAiActions(plan)
  const tools = cappedTools(plan)
  const reasons = [tools.length ? `${usable} AI actions${monthly(plan, usable)}: ${toolsText(tools)}` : `${usable} AI actions${monthly(plan, usable)}`]
  reasons.push(quantity(plan, l.jobSearches, 'job search', 'job searches'))
  if (needIndex >= 1) {
    reasons.push('Resume rewrite and cover letters')
    reasons.push(quantity(plan, l.pdfExports, 'PDF export'))
  }
  if (needIndex >= 2) reasons.push(quantity(plan, l.textInterviews, 'text interview'))
  if (needIndex >= 3) {
    if (l.voiceInterviews !== 0) reasons.push(quantity(plan, l.voiceInterviews, 'video interview'))
    if (packs) reasons.push(`${capital(countOf(packs, 'extra video interview'))} added, ${formatInr(VOICE_PACK.price_paise)} each`)
  }
  if (needIndex >= 4) reasons.push('Career coach and LinkedIn profile review')

  const notes = []
  if (!plan.price_paise) {
    const paid = plans.filter((p) => p.price_paise > 0)
    if (paid.length) {
      const first = paid.reduce((a, b) => (b.price_paise < a.price_paise ? b : a))
      notes.push(accessDays(plan)
        ? `Nothing to pay. The tools work for ${FREE_DAYS_TEXT} from sign-up, then they lock. To keep going, the cheapest way in is the ${first.name}: ${formatInr(first.price_paise)} for ${periodLabel(first)}.`
        : `Nothing to pay. When you want more, the cheapest way in is the ${first.name}: ${formatInr(first.price_paise)} for ${periodLabel(first)}.`)
    } else notes.push('Nothing to pay.')
  } else {
    if (!exact) {
      notes.push(duration === 'quick'
        ? `The Free plan does not have everything above, so ${plan.name} is the shortest plan that does (${periodLabel(plan)}).`
        : duration === 'week'
          ? `No plan that lasts a week has everything above, so ${plan.name} is the shortest that does (${periodLabel(plan)}).`
          : `${plan.name} is the closest match (${periodLabel(plan)}).`)
    }
    // Someone who only wants to check a resume once does not need a paid plan: say so, from the catalog.
    if (needIndex === 0 && duration !== 'quick' && plans.some((p) => !p.price_paise && accessDays(p))) notes.push(`If one quick check is all you want, the Free plan works for ${FREE_DAYS_TEXT} at no cost.`)
    notes.push(...yearlyNotes(plan, plans))
    notes.push(billingNote(plan))
  }

  return {
    planCode: plan.code,
    planName: plan.name,
    priceText: plan.price_paise ? formatInr(plan.price_paise) : 'Free',
    periodText: priceSuffix(plan),
    extraText: packs ? `Plus ${formatInr(packs * VOICE_PACK.price_paise)} for ${countOf(packs, 'extra video interview')}` : '',
    totalText: packs ? `${formatInr(total)} in all` : '',
    reasons,
    notes,
  }
}

// { durations, needs, results }: results is keyed "week:check", "month:voice" and so on. Plain data, safe to hand to a client component.
export function buildFinder(plans) {
  const results = {}
  const durations = durationsFor(plans)
  for (const duration of durations) {
    NEEDS.forEach((need, index) => {
      const pick = suggest(plans, duration.key, index)
      results[`${duration.key}:${need.key}`] = pick ? describe(pick, plans, index, duration.key) : null
    })
  }
  return {
    durations,
    needs: NEEDS.map(({ key, label, hint }) => ({ key, label, hint })),
    results,
  }
}
