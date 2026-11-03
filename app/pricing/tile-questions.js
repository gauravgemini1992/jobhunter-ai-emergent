// The basic questions that sit inside each plan card on /pricing as animated dropdowns, and their short answers.
//
// Plain JS, no React, no prices typed in: every number, price, number of days and name is read from the plan catalog (through
// _shared.js and plan-text.js), so an answer in a card cannot disagree with the plan it sits in. How a plan is paid for follows
// NCJ_BILLING_MODE like the rest of the page (one payment per period, or renewing until cancelled).
//
// The video interview is what Not Cooked Jobs is built around, so every card has a question about it, first: what it is and how many the
// plan includes (or, for a plan that has none, the quickest way to get one). The page about it is /video-interview.
//
// An answer is a list of blocks in the same format as the policy text ({ type: 'p', text }), drawn by PolicyBlock, so the only
// inline markup is **bold** and [label](href). Each question is { key, question, blocks }; the card turns `key` into the id
// "tq-<plan code>-<key>". The longer answers to the same questions are in the "Pricing questions" section further down the page,
// and an answer that has a longer version links to it.
import { accessDays, planLimits, periodLabel } from '@/services/entitlements/plan.catalog'
import {
  FREE_DAYS_TEXT, P, PASSES, TRIAL_DAYS, VOICE_PRICE, countOf, joinNames, notIncluded, planByCode, price, usableAiActions, cappedTools,
} from '@/packages/seo/policies/_shared'
import { yearlyNotes } from './plan-text'

const videos = (n) => countOf(n, 'video interview')
const texts = (n) => countOf(n, 'text interview')
const jobs = (n) => countOf(n, 'job search', 'job searches')
const pdfs = (n) => countOf(n, 'PDF export')
const p = (text) => ({ type: 'p', text })
const VIDEO_LINK = 'Read how a [video interview works](/video-interview).'

// What the Free plan leaves out that the Trial Pass adds, in words ("the resume rewrite, cover letters and PDF export").
function trialAdds(free) {
  const trial = planByCode('trial_pass')
  const left = new Set(notIncluded(trial))
  return notIncluded(free).filter((name) => !left.has(name))
}

// What the Trial Pass opens, said without repeating the list that the sentence before it just gave: "The Trial Pass (...) adds all of
// these except the LinkedIn review and the career coach." when it opens most of them, else it names the few it adds.
function trialSentence(left, adds, trial) {
  if (!adds.length) return ''
  const kept = left.filter((name) => !adds.includes(name))
  if (adds.length * 2 >= left.length) return `${trial} adds all of these${kept.length ? ` except ${joinNames(kept)}` : ''}. `
  return `${trial} adds ${joinNames(adds)}. `
}

function freeQuestions(plan) {
  const l = planLimits(plan)
  const windowed = !!accessDays(plan)
  const tools = cappedTools(plan)
  const usable = usableAiActions(plan)
  const left = notIncluded(plan)
  const adds = trialAdds(plan)
  const whatYouGet = `${usable} AI actions${tools.length ? ` (${joinNames(tools)})` : ''} and ${jobs(l.jobSearches)}, plus the resume builder, the job tracker and the analytics dashboard`
  const trial = `The Trial Pass (${price('trial_pass')} for ${TRIAL_DAYS} days, with ${videos(planLimits(planByCode('trial_pass')).voiceInterviews)})`
  const trialVideos = planLimits(planByCode('trial_pass')).voiceInterviews
  const out = [
    {
      key: 'video',
      question: l.voiceInterviews ? 'How many video interviews do I get?' : 'Does the Free plan include a video interview?',
      blocks: [
        p(l.voiceInterviews
          ? `Yes. The Free plan includes ${videos(l.voiceInterviews)}${windowed ? ` during the ${FREE_DAYS_TEXT}` : ' a month'}. A video interview is a live interview with an AI interviewer, on camera. A voice-only interview uses the same allowance.`
          : `No. A video interview is a live interview with an AI interviewer, on camera, and the Free plan is for checking your resume. The Trial Pass (${price('trial_pass')} for ${TRIAL_DAYS} days) includes ${videos(trialVideos)}, and you can add one on its own for ${VOICE_PRICE}.`),
        p(VIDEO_LINK),
      ],
    },
    {
      key: 'includes',
      question: 'What does the Free plan include?',
      blocks: [
        p(windowed
          ? `For ${FREE_DAYS_TEXT} after you sign up you get ${whatYouGet}. It costs nothing and asks for no card.`
          : `It costs nothing and has no time limit. Each month you get ${whatYouGet}.`),
        p(`${left.length ? `It does not include ${joinNames(left)}. ` : ''}${trialSentence(left, adds, trial)}You can also add one video interview on its own for ${VOICE_PRICE}.`),
      ],
    },
  ]
  if (windowed) {
    out.push({
      key: 'after',
      question: `What happens after the ${FREE_DAYS_TEXT}?`,
      blocks: [
        p(`The tools lock. You can still sign in and see everything you saved. ${trial} or a paid plan opens them again. We never charge you unless you choose to buy.`),
        p('Read the [full answer](/pricing#free-plan).'),
      ],
    })
  }
  return out
}

function trialQuestions(plan) {
  const l = planLimits(plan)
  const usable = usableAiActions(plan)
  return [
    {
      key: 'video',
      question: 'What is the video interview in the Trial Pass?',
      blocks: [
        p(`A live interview with an AI interviewer, on camera. The questions are built from your resume and what you choose when you set it up, the interviewer usually follows up when an answer is thin, and you get a scored report afterwards. You can do it by voice only if you prefer, and that uses the same allowance. The Trial Pass includes ${videos(l.voiceInterviews)}, and you can add another for ${VOICE_PRICE}.`),
        p(VIDEO_LINK),
      ],
    },
    {
      key: 'what',
      question: 'What is the Trial Pass?',
      blocks: [
        p(`A one-time payment of ${price(plan.code)} for ${TRIAL_DAYS} days of paid-plan features: ${videos(l.voiceInterviews)} with a live AI interviewer (voice only if you prefer), ${texts(l.textInterviews)}, ${usable} AI actions, ${jobs(l.jobSearches)} and ${pdfs(l.pdfExports)}.`),
        p('When it ends, your account goes back to the Free plan and everything you saved stays. Read the [full answer](/pricing#trial-pass).'),
      ],
    },
    {
      key: 'renew',
      question: 'Does the Trial Pass renew automatically?',
      blocks: [
        p('No. It is a single payment that ends by itself. We keep no card or UPI details for charging you again, so there is nothing to cancel.'),
        p('Access starts the moment you pay, so the Trial Pass is not refundable, unless you were charged twice or it did not activate. See the [refund policy](/refund#trial-pass).'),
      ],
    },
  ]
}

// "Does this plan renew automatically?" in the words of the way the plans are sold.
function renewBlocks(plan) {
  const period = periodLabel(plan)
  const every = plan.duration_days === 365 ? 'year' : 'month'
  if (PASSES) {
    return [
      p(`No. ${plan.name} is one payment for ${period}. It ends by itself on the date shown under Settings → Billing, so there is nothing to cancel, and we keep no card or UPI details for charging you again.`),
      p('Buy it again whenever you like: the new period starts the day the running one ends, so you lose no day you paid for. Read the [full answer](/pricing#renewals).'),
    ]
  }
  return [
    p(`Yes. ${plan.name} renews every ${every} until you cancel. Cancel any time under Settings → Billing → "Cancel renewal" and you keep the plan until the end of the period you paid for.`),
    p('Read the [full answer](/pricing#renewals).'),
  ]
}

function refundBlocks(plan) {
  return [
    p(`Yes, in clear cases. A duplicate or wrong charge, or a plan that did not activate, is refunded in full. The first time you buy a paid plan, you are refunded in full if you ask within ${P.refundWindowWorkingDays} working days and have barely used it.`),
    p('The rules are in the [refund policy](/refund). Read the [full answer](/pricing#refunds).'),
  ]
}

function videoBlocks(plan) {
  const n = planLimits(plan).voiceInterviews
  return [
    p(`${plan.name} includes ${videos(n)} a month. A video interview is a live interview with an AI interviewer, on camera, and a voice-only interview uses the same allowance. It starts again on the first day of each month, and if you need another before then you can add one for ${VOICE_PRICE}.`),
    p(VIDEO_LINK),
  ]
}

function paidQuestions(plan, plans) {
  const out = [{ key: 'video', question: 'How many video interviews do I get?', blocks: videoBlocks(plan) }]
  const notes = yearlyNotes(plan, plans)
  if (notes.length) {
    const twin = plans.find((x) => x.code === plan.code.replace(/_yearly$/, '_monthly'))
    out.push({
      key: 'yearly',
      question: `How does it compare with ${twin ? twin.name : 'monthly'}?`,
      blocks: [...notes.map((note) => p(note)), p('Read the [full answer](/pricing#yearly-vs-monthly).')],
    })
  }
  out.push({ key: 'renew', question: 'Does this plan renew automatically?', blocks: renewBlocks(plan) })
  out.push({ key: 'refund', question: 'Can I get a refund?', blocks: refundBlocks(plan) })
  return out
}

// The questions of one plan's card, in the order they are shown.
export function tileQuestions(plan, plans) {
  if (!plan.price_paise) return freeQuestions(plan)
  if (plan.trial) return trialQuestions(plan)
  return paidQuestions(plan, plans)
}
