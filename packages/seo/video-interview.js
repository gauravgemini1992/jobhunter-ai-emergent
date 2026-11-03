// What the public site says about the video interview, in ONE place.
//
// The video interview is what Not Cooked Jobs is built around, so it is promoted on the home page, in the footer of every page, in the
// quick answers inside the plan cards on /pricing and on a page of its own (/video-interview). They all read this file, and it reads the
// plan catalog (services/entitlements/plan.catalog.js), so how many video interviews a plan includes, what an extra one costs and how many
// days the Free plan lasts are never typed twice: change a plan and every page follows. tests/policy/policy-content.test.mjs checks that.
//
// Plain JS and no React, and it imports only two files that have no imports of their own (the catalog and business.js), so the home
// page (a client component) can use it as well as the server pages. Nothing here may claim more than the product does: the sentences about
// what is recorded repeat the Privacy Policy (packages/seo/policies/privacy.js, section "audio-video"), and every page that quotes them
// links to it. The set-up steps repeat the real set-up screen (app/(dashboard)/interview/page.jsx: the interview type, Text, Voice or
// Video, the optional role and company, easy, medium or hard, and 3, 5, 7 or 10 questions).
import { SEED_PLANS, VOICE_PACK, accessDays, formatInr, planLimits, UNLIMITED } from '@/services/entitlements/plan.catalog'
import { BUSINESS } from '@/packages/seo/business'

// The plans in the order the Pricing page shows them (a plan added to the catalog later is shown after these, in catalog order).
const LAYOUT_ORDER = ['free', 'trial_pass', 'basic_monthly', 'basic_yearly', 'premium_monthly', 'premium_yearly']

function shown() {
  const rank = (plan) => {
    const at = LAYOUT_ORDER.indexOf(plan.code)
    return at === -1 ? LAYOUT_ORDER.length + (plan.display_order || 0) : at
  }
  return SEED_PLANS.filter((plan) => plan.visible !== false && plan.active !== false).sort((a, b) => rank(a) - rank(b))
}

const FREE_PLAN = SEED_PLANS.find((plan) => plan.code === 'free') || null
const TRIAL_PLAN = SEED_PLANS.find((plan) => plan.code === 'trial_pass') || null
const FREE_DAYS = accessDays(FREE_PLAN)

// How a plan's video interviews are counted, in the words the Pricing table uses: "1 during the 7 days", "2 a month", "Not included".
export function videoAllowanceText(plan) {
  const n = planLimits(plan).voiceInterviews
  if (n === 0) return 'Not included'
  if (n === UNLIMITED) return 'Unlimited'
  if (plan.trial) return `${n} during the ${plan.duration_days} days`
  if (accessDays(plan)) return `${n} during the ${accessDays(plan)} ${accessDays(plan) === 1 ? 'day' : 'days'}`
  return `${n} a month`
}

// Every plan that includes a video interview: [{ code, name, count, text, priceLabel, trial }].
export function videoPlans() {
  return shown()
    .filter((plan) => planLimits(plan).voiceInterviews !== 0)
    .map((plan) => ({
      code: plan.code,
      name: plan.name,
      count: planLimits(plan).voiceInterviews,
      text: videoAllowanceText(plan),
      priceLabel: formatInr(plan.price_paise),
      trial: !!plan.trial,
    }))
}

// True when every plan that costs money includes at least one video interview.
export function everyPaidPlanHasVideo() {
  const paid = shown().filter((plan) => plan.price_paise > 0)
  return paid.length > 0 && paid.every((plan) => planLimits(plan).voiceInterviews !== 0)
}

const videoCount = (n) => (n === UNLIMITED ? 'unlimited video interviews' : `${n} video ${n === 1 ? 'interview' : 'interviews'}`)

// True when every monthly or yearly plan (a paid plan that is not the one-off Trial Pass) includes a video interview.
function everyRenewingPlanHasVideo() {
  const plans = shown().filter((plan) => plan.price_paise > 0 && !plan.trial)
  return plans.length > 0 && plans.every((plan) => planLimits(plan).voiceInterviews !== 0)
}

export const FREE_HAS_VIDEO = !!FREE_PLAN && planLimits(FREE_PLAN).voiceInterviews !== 0
export const FREE_DAYS_LABEL = FREE_DAYS ? `${FREE_DAYS} ${FREE_DAYS === 1 ? 'day' : 'days'}` : null

export const EXTRA_VIDEO = Object.freeze({
  name: VOICE_PACK.name,
  priceLabel: formatInr(VOICE_PACK.price_paise),
  credits: VOICE_PACK.credits,
})

// The Trial Pass in a few facts (name, price, days, how many video interviews), for the answers that point a person to the cheapest way in.
export const TRIAL = TRIAL_PLAN
  ? Object.freeze({
    name: TRIAL_PLAN.name,
    priceLabel: formatInr(TRIAL_PLAN.price_paise),
    days: TRIAL_PLAN.duration_days,
    videoCount: planLimits(TRIAL_PLAN).voiceInterviews,
  })
  : null

// ---------------------------------------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------------------------------------

// The headline promise, said the same way everywhere it is used.
export const VIDEO_TAGLINE = 'Practise on camera with a live AI interviewer.'
export const VIDEO_INTRO = 'Reading about interviews is not the same as answering out loud. Choose the kind of interview you want, switch on your camera and talk to an interviewer that asks the question, listens and follows up on what you said.'

// The footer line under "What we do" and the promise in the footer, in short.
export const VIDEO_PILLAR_TEXT = 'A live AI interviewer that asks, listens and follows up while you answer on camera. Voice only or text if you prefer, with a scored report afterwards.'

// What the Free plan costs and where the video interview starts, for a promise next to a "Start free" button: it must never suggest that
// the Free plan includes a video interview when it does not.
export function freePlanPromise() {
  const start = FREE_DAYS_LABEL ? `Start free for ${FREE_DAYS_LABEL}, with no payment.` : 'Start without paying.'
  if (FREE_HAS_VIDEO) return `${start} A video interview is included.`
  if (everyPaidPlanHasVideo()) return `${start} Video interviews come with every paid plan${TRIAL && TRIAL.videoCount ? `, including the ${TRIAL.name}` : ''}.`
  return `${start} Paid plans give you more.`
}

// One sentence for a call to action that sits beside a button that starts a free account.
export function startFreeNote() {
  if (FREE_HAS_VIDEO) return 'The Free plan needs no payment and includes a video interview.'
  if (everyPaidPlanHasVideo()) return `The Free plan needs no payment. Video interviews come with every paid plan${TRIAL && TRIAL.videoCount ? `, including the ${TRIAL.name} (${TRIAL.priceLabel} for ${TRIAL.days} days)` : ''}.`
  return 'The Free plan needs no payment. Paid plans give you more.'
}

// Whether the paid plans can be bought, as the pages that are built once (the footer, the home page and the FAQ) can know it: a payment key
// was set when the site was built. It is the same public key /pricing and /video-interview read on every request (NEXT_PUBLIC_RAZORPAY_KEY_ID),
// so adding or removing the key means the site has to be built again, not only restarted ("Save, rebuild, and deploy" on Render), and the
// Dockerfile passes the key to the build for exactly that reason (a build argument; tests/policy/policy-content.test.mjs checks it). Until the
// rebuild, the Pricing pages (which look at the key on every request) and these three can disagree. It is written out in full, not looked
// up by name, because a build only puts a public variable into the browser's copy of the code when it is written this way.
export function paymentsEnabledAtBuild() {
  return Boolean((process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim())
}

// The sentence for a place that quotes a price or names a paid plan, while the paid plans cannot be bought yet (no payment key): a price shown
// beside a "Start free" button must not leave anyone thinking they can pay today. Empty once payments are on, so it is simply left out.
export const PAYMENTS_SOON_NOTE = 'Payments are opening soon, so the paid plans and the extra video interview cannot be bought yet.'
export function paymentsSoonNote() {
  return paymentsEnabledAtBuild() ? '' : PAYMENTS_SOON_NOTE
}

// What the interview does, in four short points. Every one is something the product really does: the questions are built from the
// person's own resume and the choices they make on the set-up screen (the interviewer cannot start without a resume), a thin answer
// usually gets a follow-up, a report with scores follows, and the camera is a choice. `icon` is a name each page maps to its own drawing.
export const VIDEO_POINTS = [
  { icon: 'list', title: 'Built around you', text: 'The questions are built from your own resume and from what you choose: the type of interview, the role and company if you add them, and how hard it is.' },
  { icon: 'messages', title: 'It follows up', text: 'When an answer is thin, the interviewer usually asks a follow-up question, the way a real interviewer would.' },
  { icon: 'clipboard', title: 'A report afterwards', text: 'Scores for things like communication and answer structure, your strengths and what to practise next.' },
  { icon: 'camera', title: 'The camera is your choice', text: 'Choose video, voice only or text. A voice-only interview uses the same allowance as video, and a text interview has its own.' },
]

// How a video interview goes, step by step (the set-up options are the ones on the interview page).
export const VIDEO_STEPS = [
  { title: 'Set it up', text: 'Choose the type of interview (behavioral, technical, HR or scenario) and pick Video. Add a target role and company if you like, set it to easy, medium or hard, and choose 3, 5, 7 or 10 questions.' },
  { title: 'Allow your camera and microphone', text: 'Your browser asks first. If you would rather not be on camera, choose a voice-only or a text interview instead.' },
  { title: 'Talk it through', text: 'The interviewer greets you, asks a question and listens. You answer out loud, the interviewer replies when you pause, and a thin answer usually gets a follow-up.' },
  { title: 'Read your report', text: 'You get an interview readiness score, scores for things like communication and answer structure, your strengths and what to practise next.' },
]

// The answer to "Do you offer video interviews?" on the FAQ pages, with the numbers read from the plans.
export function videoOfferAnswer() {
  const freeText = FREE_PLAN ? planLimits(FREE_PLAN).textInterviews : 0
  const clauses = []
  if (TRIAL && TRIAL.videoCount) clauses.push(`the ${TRIAL.name} (${TRIAL.priceLabel} for ${TRIAL.days} days) includes ${videoCount(TRIAL.videoCount)}`)
  clauses.push(everyRenewingPlanHasVideo() ? 'the monthly and yearly plans include some every month' : 'some of the monthly and yearly plans include some every month')
  clauses.push(`on any plan you can add one extra video interview for ${EXTRA_VIDEO.priceLabel}`)
  const joined = `${clauses.slice(0, -1).join(', ')}, and ${clauses[clauses.length - 1]}`
  const free = FREE_HAS_VIDEO
    ? 'The Free plan includes one too.'
    : `The Free plan does not include a video interview${freeText === 0 ? ' or a text interview' : ''}.`
  const soon = paymentsSoonNote()
  return `Yes, it is the heart of the product. You practise with a live AI interviewer while your camera is on: it asks, listens and follows up, and you answer out loud. You can also choose a voice-only or a text interview. ${joined.charAt(0).toUpperCase()}${joined.slice(1)}. ${free}${soon ? ` ${soon}` : ''} The Pricing page has the numbers.`
}


// The questions people ask, as sections in the same shape as the policy text ({ id, heading, blocks }), so the page draws them with the
// same pieces as the Pricing page's questions and the search engines get the same FAQ markup from them. Inline markup: **bold** and
// [label](href) only. `paymentsEnabled: false` (the page passes it when no payment key is configured, the way /pricing decides) adds a line
// to "Can I try one without a paid plan?" saying the paid ways in cannot be bought yet, so the answer never offers what cannot be taken.
export function videoFaqSections({ paymentsEnabled = true } = {}) {
  const allowanceItems = shown().map((plan) => `**${plan.name}:** ${videoAllowanceText(plan)}`)
  const cheapest = []
  cheapest.push(`an [extra video interview](/pricing#extra-voice-interview) for ${EXTRA_VIDEO.priceLabel}, which works on any plan, including Free`)
  if (TRIAL && TRIAL.videoCount) cheapest.push(`the [${TRIAL.name}](/pricing#plans) (${TRIAL.priceLabel} for ${TRIAL.days} days), which includes ${videoCount(TRIAL.videoCount)} and the paid tools`)
  const freeSentence = FREE_HAS_VIDEO
    ? 'The Free plan includes a video interview.'
    : `The Free plan does not include a video interview. The ways in are ${cheapest.join(', or ')}.`

  return [
    {
      id: 'what-is-it',
      heading: 'What is a video interview on Not Cooked Jobs?',
      blocks: [
        { type: 'p', text: 'It is a practice interview with an AI interviewer. You switch on your camera, the interviewer asks a question, listens to your answer out loud and follows up on what you said. It is the heart of Not Cooked Jobs.' },
        { type: 'p', text: 'The questions are built from your own resume and from what you choose when you set it up. When the interview ends you get a report with an interview readiness score, your strengths and what to practise next.' },
      ],
    },
    {
      id: 'camera',
      heading: 'Do I have to be on camera?',
      blocks: [
        { type: 'p', text: "No. You can choose a voice-only interview, which uses the same allowance as a video interview, or a text interview, which has its own allowance. Only video interviews are recorded. In a voice interview, as in a video one, your browser turns your speech into text, and some browsers do this with a service run by the browser's maker, under its own privacy terms." },
      ],
    },
    {
      id: 'recorded',
      heading: 'What is recorded?',
      blocks: [
        { type: 'p', text: 'Only video interviews are recorded. Text and voice interviews are not. In a video interview, if you allow your browser to use your camera and microphone, the app records your camera and microphone for the whole interview and also makes a separate audio-only copy. When the interview ends, both are uploaded to our servers. We send the audio, or the recording itself when there is no separate audio copy, to OpenAI to make a transcript. The transcript is saved in our database in encrypted form, and you can read it in your interview report.' },
        { type: 'p', text: "Separately from any recording, in a voice or a video interview your browser turns your speech into text and sends us the text of your answer. Some browsers do this with a service run by the browser's maker, under its own privacy terms. A text interview uses only the text you type." },
        { type: 'p', text: `Recording files are held in the memory of our application servers, not in a permanent archive, so a recording can be lost when our servers restart or are updated. The transcript and your report are kept in our database. You can ask us to delete a recording and its transcript by writing to [${BUSINESS.emails.privacy}](mailto:${BUSINESS.emails.privacy}). The full text is in the [Privacy Policy](/privacy#audio-video).` },
      ],
    },
    {
      id: 'how-many',
      heading: 'How many video interviews do I get?',
      blocks: [
        { type: 'p', text: 'Each plan has its own number. Allowances are counted per calendar month (UTC, which is 05:30 IST), so a monthly or yearly plan starts again on the first day of each month while it runs:' },
        { type: 'ul', items: allowanceItems },
        { type: 'p', text: `Need another one before then? An [extra video interview](/pricing#extra-voice-interview) costs ${EXTRA_VIDEO.priceLabel} on any plan. It stays in your account until you use it.` },
      ],
    },
    {
      id: 'try-it',
      heading: 'Can I try one without a paid plan?',
      blocks: [
        { type: 'p', text: freeSentence },
        ...(paymentsEnabled ? [] : [{ type: 'p', text: `${PAYMENTS_SOON_NOTE} The Free plan is available now.` }]),
        { type: 'p', text: 'The [plans and prices](/pricing) are on the pricing page, and nothing is charged unless you choose to pay.' },
      ],
    },
    {
      id: 'what-you-need',
      heading: 'What do I need to start?',
      blocks: [
        { type: 'p', text: 'A resume saved in your account, because the questions are built from it. For video, a browser that lets the page use your camera and microphone. Voice and video interviews also need a browser that can turn speech into text: the interview page suggests Chrome, Edge or Safari 14.5 or later, and tells you when yours cannot, so you can choose a text interview instead.' },
      ],
    },
    {
      id: 'real-person',
      heading: 'Is the interviewer a real person?',
      blocks: [
        { type: 'p', text: 'No. The interviewer is an AI, not a person, and it speaks to you in a synthetic voice. In a video interview a face moves with the voice when our video service is available; when it is not, the interview carries on with the voice alone. It is practice and advice, not a hiring decision, and it is not connected to any employer. We never promise a job.' },
      ],
    },
  ]
}

// The title, description and address of the page about the video interview. The root layout adds " · Not Cooked Jobs" (18 characters) to
// every title, so this one is kept short enough for the whole tab title to fit in a search result (60 characters), and the words people
// search for come first. The live AI interviewer is in the page's heading and in the description.
export const VIDEO_PAGE = Object.freeze({
  slug: 'video-interview',
  path: '/video-interview',
  title: 'Practise video interviews with AI',
  // About 140 characters, with the words people search for first, so a search result shows all of it.
  description: 'Practise video interviews on camera with a live AI interviewer. It asks questions from your resume, follows up and gives you a scored report.',
})
