// Questions and answers shown on the Pricing page (and emitted as FAQ structured data). Plain data, no React.
//
// Every price and limit is read from the plan catalog, so this text cannot drift away from the plans. The heading of each
// section is the question; the blocks are the answer. What a plan includes and leaves out (the Free plan above all) is derived from
// the catalog's entitlements, never typed here. How the paid plans are sold (one payment per period, or renewing) follows
// NCJ_BILLING_MODE, see _shared.js.

import { SEED_PLANS, UNLIMITED, accessDays } from '@/services/entitlements/plan.catalog'
import {
  P, PASSES, AHEAD_LIMIT_TEXT, WORKING_DAY_NOTE, VOICE_PRICE, TRIAL_DAYS, FREE_DAYS_TEXT, price, planByCode, planLimits, countOf, joinNames, usableAiActions, cappedTools, notIncluded,
} from './_shared'

const limitsOf = (code) => planLimits(planByCode(code))
const freePlan = planByCode('free')
const free = limitsOf('free')
const trial = limitsOf('trial_pass')

const texts = (n) => (n === UNLIMITED ? 'unlimited text interviews' : countOf(n, 'text interview'))
const videos = (n) => (n === UNLIMITED ? 'unlimited video interviews' : countOf(n, 'video interview'))
const actions = (n) => (n === UNLIMITED ? 'unlimited AI actions' : countOf(n, 'AI action'))

// How a yearly plan compares with its monthly twin, month by month. Every number is read from the catalog, and the sentence follows what
// the numbers say: the same allowances, lower on some lines (Basic Yearly has fewer video interviews a month than Basic Monthly) or lower
// on every line (Premium Yearly). A plan that changes can therefore never leave a false sentence behind. Where a yearly plan is higher on
// any line the answer simply says the allowances differ and shows both sets.
const LINES = [
  { key: 'aiActions', noun: 'AI action', say: actions },
  { key: 'textInterviews', noun: 'text interview', say: texts },
  { key: 'voiceInterviews', noun: 'video interview', say: videos },
]
const rank = (n) => (n === UNLIMITED ? Infinity : n)
const allowanceSet = (limits) => joinNames(LINES.map((line) => line.say(limits[line.key])))

function yearlyAnswer(yearlyCode, monthlyCode) {
  const yearly = planByCode(yearlyCode)
  const monthly = planByCode(monthlyCode)
  const y = planLimits(yearly)
  const m = planLimits(monthly)
  const differing = LINES.filter((line) => y[line.key] !== m[line.key])
  const lowerLines = differing.filter((line) => rank(y[line.key]) < rank(m[line.key]))
  const onlyLower = differing.length > 0 && lowerLines.length === differing.length
  const cheaper = yearly.price_paise < monthly.price_paise * 12
  const sets = `${yearly.name} gives ${allowanceSet(y)} every month. ${monthly.name} gives ${allowanceSet(m)} every month.`

  if (!differing.length) {
    return `${yearly.name} has the same monthly allowances as ${monthly.name}: ${allowanceSet(y)} every month. It costs ${price(yearlyCode)} for the year${cheaper ? `, which is less than twelve ${monthly.name} payments` : ''}.`
  }
  if (!onlyLower) {
    return `${yearly.name} and ${monthly.name} have different monthly allowances. ${sets} ${yearly.name} costs ${price(yearlyCode)} for the year.`
  }
  const everyLine = lowerLines.length === LINES.length
  const nouns = joinNames(lowerLines.map((line) => line.noun))
  const one = lowerLines.length === 1
  const heading = everyLine
    ? `${yearly.name} has lower monthly allowances than ${monthly.name}.`
    : `${yearly.name} has ${one ? 'a lower' : 'lower'} ${nouns} ${one ? 'allowance' : 'allowances'} than ${monthly.name}.`
  const reason = everyLine ? 'the allowances are lower' : `the ${nouns} ${one ? 'allowance is' : 'allowances are'} lower`
  const priceSentence = cheaper
    ? `The yearly price of ${price(yearlyCode)} is less than twelve ${monthly.name} payments, and ${reason}.`
    : `The yearly price is ${price(yearlyCode)}, and ${reason}.`
  return `**${heading}** ${sets} ${priceSentence} If you need the higher ${everyLine || !one ? 'allowances' : 'allowance'}, choose ${monthly.name}.`
}

// The Free plan, in words, from the catalog: the AI tools it allows (with their own small numbers), its job searches, what is unlimited
// and what is left out.
const freeWindowed = Boolean(accessDays(freePlan)) // the Free plan works for a few days from sign-up (FREE_DAYS_TEXT), then the tools lock
const freeTools = cappedTools(freePlan) // for example ["2 resume checks", "2 ATS matches"]
const freeUsable = usableAiActions(freePlan)
const freeLeftOut = notIncluded(freePlan)

const interviewLines = SEED_PLANS.map((plan) => {
  const l = planLimits(plan)
  const when = plan.trial || accessDays(plan) ? '' : ' a month'
  return `${plan.name}: ${texts(l.textInterviews)} and ${videos(l.voiceInterviews)}${when}`
})

export const pricingFaq = {
  slug: 'pricing-faq',
  title: 'Pricing questions',
  summary: PASSES
    ? 'Plain answers about AI actions, limits, interviews, yearly plans, how long a payment lasts, refunds, tax and payment methods.'
    : 'Plain answers about AI actions, limits, interviews, yearly plans, renewals, refunds, tax and payment methods.',
  updated: P.updated,
  sections: [
    {
      id: 'what-is-an-ai-action',
      heading: 'What is an AI action?',
      blocks: [
        {
          type: 'p',
          text: 'An AI action is any request that uses a language model to do work for you. That means a resume check, an ATS match against a job description, a resume rewrite, a cover letter, a LinkedIn profile review, a skill-gap analysis, a message to the career coach, and each AI step of interview preparation. Every plan has one monthly pool of AI actions, and all of these draw from it.',
        },
        {
          type: 'p',
          text: 'Some things never use an AI action. The resume builder, the job tracker and the analytics dashboard are included on every plan without a limit. Job searches and PDF exports have their own monthly limits on the plans that include them. Text interviews and video interviews are counted separately from AI actions, with their own allowances.',
        },
        {
          type: 'p',
          text: 'Not every plan includes every tool. The [comparison table](/pricing#compare) shows what each plan includes.',
        },
      ],
    },
    {
      id: 'at-the-limit',
      heading: 'What happens when I reach a limit?',
      blocks: [
        {
          type: 'p',
          text: 'You can keep using everything that is not at its limit. The tool that has reached its limit becomes available again when your allowance resets on the first day of the next month (UTC, which is 05:30 IST). Allowances do not roll over.',
        },
        {
          type: 'p',
          text: `We never charge you extra for going over a limit. If you need another video interview before the reset, you can buy one extra video interview for ${VOICE_PRICE} on any plan, or choose a plan with a higher allowance.`,
        },
      ],
    },
    {
      id: 'text-vs-voice',
      heading: 'How many text and video interviews does each plan include?',
      blocks: [
        {
          type: 'p',
          text: 'Text interviews and video interviews are counted separately from AI actions. A video interview is a live interview with the AI interviewer on camera. If you would rather not be on camera, you can do it as a voice-only interview, which uses the same allowance. The allowances are:',
        },
        { type: 'ul', items: interviewLines },
        {
          type: 'p',
          text: `An [extra video interview](/pricing#extra-voice-interview) costs ${VOICE_PRICE} and can be bought on any plan, including Free.`,
        },
      ],
    },
    {
      id: 'yearly-vs-monthly',
      heading: 'How do the yearly plans compare with the monthly plans?',
      blocks: [
        { type: 'p', text: yearlyAnswer('basic_yearly', 'basic_monthly') },
        { type: 'p', text: yearlyAnswer('premium_yearly', 'premium_monthly') },
      ],
    },
    {
      id: 'free-plan',
      heading: 'What does the Free plan include?',
      blocks: [
        {
          type: 'p',
          text: freeWindowed
            ? `The Free plan costs nothing and asks for no card. It is a short taste of the resume tools: the tools work for ${FREE_DAYS_TEXT} after you sign up. In those ${FREE_DAYS_TEXT} it includes:`
            : 'The Free plan costs nothing and has no time limit. It is a taste of the resume tools. Each month it includes:',
        },
        {
          type: 'ul',
          items: [
            freeTools.length
              ? `${freeUsable} AI actions in all: ${joinNames(freeTools)}`
              : `${freeUsable} AI actions`,
            `${free.jobSearches} job searches`,
            'the resume builder, the job tracker and the analytics dashboard, without a limit',
          ],
        },
        {
          type: 'p',
          text: `${freeLeftOut.length ? `It does not include ${joinNames(freeLeftOut)}. ` : ''}The Trial Pass (${price('trial_pass')} for ${TRIAL_DAYS} days, with ${videos(trial.voiceInterviews)}) lets you try the paid features, and you can buy an extra video interview for ${VOICE_PRICE}.`,
        },
        ...(freeWindowed
          ? [
              {
                type: 'p',
                text: `When the ${FREE_DAYS_TEXT} are over, the tools lock. You can still sign in and see everything you saved, and an extra video interview you bought still works. The Trial Pass or a paid plan opens the tools again. We never charge you unless you choose to buy. If your account already existed when this rule began, your ${FREE_DAYS_TEXT} count from the day it began.`,
              },
            ]
          : []),
      ],
    },
    {
      id: 'trial-pass',
      heading: 'What is the Trial Pass?',
      blocks: [
        {
          type: 'p',
          text: `The Trial Pass is a one-time payment of ${price('trial_pass')} for ${TRIAL_DAYS} days of paid-plan features: ${videos(trial.voiceInterviews)} with the AI interviewer (voice only if you prefer), ${trial.aiActions} AI actions and ${texts(trial.textInterviews)}, with up to ${trial.jobSearches} job searches and ${trial.pdfExports} PDF exports. It does not renew, and when it ends your account goes back to the Free plan.`,
        },
      ],
    },
    {
      id: 'extra-voice',
      heading: 'What is an extra video interview?',
      blocks: [
        {
          type: 'p',
          text: `It is one more video interview with the AI interviewer (voice only if you prefer), for ${VOICE_PRICE} on any plan, including Free. It stays in your account until you use it. It has no cash value and cannot be transferred to another person or account.`,
        },
      ],
    },
    ...(PASSES
      ? [
          {
            id: 'renewals',
            heading: 'Do the plans renew automatically?',
            blocks: [
              {
                type: 'p',
                text: 'No. Each paid plan is one payment for its period, which is 30 days or a year. It ends by itself, there is nothing to cancel, and we keep no card or UPI details for charging you again. You can buy again whenever you like. Settings → Billing shows the date your plan ends.',
              },
              { type: 'p', text: 'The Trial Pass and the extra video interview are one-time payments too.' },
              {
                type: 'p',
                text: 'The details are in the [Refund and Cancellation Policy](/refund) and in the [Terms of Service](/terms#plans-and-payments).',
              },
            ],
          },
          {
            id: 'adding-time',
            heading: 'Can I add time to a plan that is still running?',
            blocks: [
              {
                type: 'p',
                text: `Yes. Buy the same plan again and the new period starts the day the running one ends, so you lose no day you paid for. A plan can be bought up to ${AHEAD_LIMIT_TEXT} ahead. A different paid plan can be bought once the running one ends; to switch sooner, write to us and we will help.`,
              },
              {
                type: 'p',
                text: 'Your monthly allowances are counted per calendar month (UTC), not from the day you pay, so they reset on the first day of each month while your plan runs.',
              },
            ],
          },
        ]
      : [
          {
            id: 'renewals',
            heading: 'Do the plans renew automatically, and how do I cancel?',
            blocks: [
              {
                type: 'p',
                text: 'Basic and Premium plans, monthly and yearly, renew automatically at the end of each paid period until you cancel. You can cancel at any time under Settings → Billing → "Cancel renewal", and you keep your plan until the end of the period you paid for.',
              },
              { type: 'p', text: 'The Trial Pass is a one-time payment and does not renew. An extra video interview is also a one-time payment.' },
              {
                type: 'p',
                text: 'The details are in the [Refund and Cancellation Policy](/refund) and in the [Terms of Service](/terms#plans-and-payments).',
              },
            ],
          },
        ]),
    {
      id: 'refunds',
      heading: 'Can I get a refund?',
      blocks: [
        {
          type: 'p',
          text: PASSES
            ? `In these cases, yes. A duplicate or wrong charge, or a plan that did not activate, is refunded in full. The first time you buy a paid plan, you are refunded in full if you ask within ${P.refundWindowWorkingDays} working days and have barely used it. Time you added to a plan that has not started yet is refunded in full if you ask within ${P.refundWindowWorkingDays} working days, and a plan bought again is refunded in full if you ask within ${P.repeatRefundHours} hours and have not used it. An unused extra video interview is refunded if you ask within ${P.refundWindowWorkingDays} working days. The Trial Pass (${price('trial_pass')}) is not refundable unless it did not activate.`
            : `In these cases, yes. A duplicate or wrong charge, or a plan that did not activate, is refunded in full. The first time you buy a paid plan, you are refunded in full if you ask within ${P.refundWindowWorkingDays} working days and have barely used it. A renewal you report within ${P.repeatRefundHours} hours and have not used is refunded in full. An unused extra video interview is refunded if you ask within ${P.refundWindowWorkingDays} working days. The Trial Pass (${price('trial_pass')}) is not refundable unless it did not activate.`,
        },
        { type: 'p', text: `${WORKING_DAY_NOTE} The exact rules are in the [Refund and Cancellation Policy](/refund).` },
      ],
    },
    {
      id: 'taxes',
      heading: 'Do the prices include tax?',
      blocks: [
        {
          type: 'p',
          text: 'Prices are in Indian rupees and include applicable taxes, if any. Payments are taken in Indian rupees only.',
        },
      ],
    },
    {
      id: 'payment-methods',
      heading: 'How can I pay?',
      blocks: [
        {
          type: 'p',
          text: 'Payments are processed by Razorpay. At checkout Razorpay shows the methods available to you, which can include UPI, cards, netbanking and wallets. We do not see or store your card or bank details.',
        },
      ],
    },
  ],
}

export default pricingFaq
