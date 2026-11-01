// Questions and answers shown on the Pricing page (and emitted as FAQ structured data). Plain data, no React.
//
// Every price and limit is read from the plan catalog, so this text cannot drift away from the plans. The heading of each
// section is the question; the blocks are the answer.

import { SEED_PLANS } from '@/services/entitlements/plan.catalog'
import { P, VOICE_PRICE, TRIAL_DAYS, price, planByCode, planLimits, countOf, usableAiActions } from './_shared'

const limitsOf = (code) => planLimits(planByCode(code))
const free = limitsOf('free')
const trial = limitsOf('trial_pass')
const basicYearly = limitsOf('basic_yearly')
const premiumMonthly = limitsOf('premium_monthly')
const premiumYearly = limitsOf('premium_yearly')

const texts = (n) => countOf(n, 'text interview')
const voices = (n) => countOf(n, 'voice interview')

// The Free plan caps three AI tools one by one, inside the shared pool.
const freeCaps = ['resume_analysis', 'ats_analysis', 'resume_rewrite'].map((code) => planByCode('free').entitlements[code].quota)
const freeCapText = new Set(freeCaps).size === 1 ? `each up to ${freeCaps[0]} times a month` : `with monthly limits of ${freeCaps.join(', ')} respectively`
const freeUsable = usableAiActions(planByCode('free'))

const interviewLines = SEED_PLANS.map((plan) => {
  const l = planLimits(plan)
  const when = plan.trial ? '' : ' a month'
  return `${plan.name}: ${texts(l.textInterviews)} and ${voices(l.voiceInterviews)}${when}`
})

export const pricingFaq = {
  slug: 'pricing-faq',
  title: 'Pricing questions',
  summary: 'Plain answers about AI actions, limits, interviews, yearly plans, renewals, refunds, tax and payment methods.',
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
          text: 'Some things never use an AI action. The resume builder, the job tracker and the analytics dashboard are included on every plan without a limit. Job searches and PDF exports have their own monthly limits on each plan. Text interviews and voice interviews are counted separately from AI actions, with their own allowances.',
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
          text: `We never charge you extra for going over a limit, and nothing is billed automatically. If you need another voice interview before the reset, you can buy one extra voice interview for ${VOICE_PRICE} on any plan, or you can move to a plan with a higher allowance.`,
        },
      ],
    },
    {
      id: 'text-vs-voice',
      heading: 'How many text and voice interviews does each plan include?',
      blocks: [
        {
          type: 'p',
          text: 'Text interviews and voice interviews are counted separately from AI actions. A voice interview allowance covers a voice or video interview with the AI interviewer. The allowances are:',
        },
        { type: 'ul', items: interviewLines },
        {
          type: 'p',
          text: `An [extra voice interview](/pricing#extra-voice-interview) costs ${VOICE_PRICE} and can be bought on any plan, including Free.`,
        },
      ],
    },
    {
      id: 'yearly-vs-monthly',
      heading: 'How do the yearly plans compare with the monthly plans?',
      blocks: [
        {
          type: 'p',
          text: `Basic Yearly has the same monthly allowances as Basic Monthly: ${basicYearly.aiActions} AI actions, ${texts(basicYearly.textInterviews)} and ${voices(basicYearly.voiceInterviews)} every month. It costs ${price('basic_yearly')} for the year, which is less than twelve Basic Monthly payments.`,
        },
        {
          type: 'p',
          text: `**Premium Yearly has lower monthly allowances than Premium Monthly.** Premium Yearly gives ${premiumYearly.aiActions} AI actions, ${texts(premiumYearly.textInterviews)} and ${voices(premiumYearly.voiceInterviews)} every month. Premium Monthly gives ${premiumMonthly.aiActions} AI actions, ${texts(premiumMonthly.textInterviews)} and ${voices(premiumMonthly.voiceInterviews)} every month. The yearly price of ${price('premium_yearly')} is less than twelve Premium Monthly payments, and the allowances are lower. If you need the higher allowances, choose Premium Monthly.`,
        },
      ],
    },
    {
      id: 'free-plan',
      heading: 'What does the Free plan include?',
      blocks: [
        { type: 'p', text: 'The Free plan costs nothing and has no time limit. Each month it includes:' },
        {
          type: 'ul',
          items: [
            `up to ${freeUsable} AI actions, for three tools only: the resume check, the ATS match and the resume rewrite, ${freeCapText}`,
            `${texts(free.textInterviews)} and ${voices(free.voiceInterviews)}`,
            `${free.jobSearches} job searches and ${free.pdfExports} PDF exports`,
            'the resume builder, the job tracker and the analytics dashboard, without a limit',
          ],
        },
        {
          type: 'p',
          text: `The shared pool of AI actions on the Free plan is ${free.aiActions}, but the limits on those three tools are reached first. Interview preparation, skill-gap analysis, cover letters, the LinkedIn review and the career coach are not part of the Free plan. You can buy an extra voice interview for ${VOICE_PRICE}.`,
        },
      ],
    },
    {
      id: 'trial-pass',
      heading: 'What is the Trial Pass?',
      blocks: [
        {
          type: 'p',
          text: `The Trial Pass is a one-time payment of ${price('trial_pass')} for ${TRIAL_DAYS} days of paid-plan features: ${trial.aiActions} AI actions and ${texts(trial.textInterviews)}, with up to ${trial.jobSearches} job searches and ${trial.pdfExports} PDF exports. It does not include voice interviews. It does not renew, and when it ends your account goes back to the Free plan.`,
        },
      ],
    },
    {
      id: 'extra-voice',
      heading: 'What is an extra voice interview?',
      blocks: [
        {
          type: 'p',
          text: `It is one more voice or video interview with the AI interviewer, for ${VOICE_PRICE} on any plan, including Free. It stays in your account until you use it. It has no cash value and cannot be transferred to another person or account.`,
        },
      ],
    },
    {
      id: 'renewals',
      heading: 'Do the plans renew automatically, and how do I cancel?',
      blocks: [
        {
          type: 'p',
          text: 'Basic and Premium plans, monthly and yearly, renew automatically at the end of each paid period until you cancel. You can cancel at any time under Settings → Billing → "Cancel renewal", and you keep your plan until the end of the period you paid for.',
        },
        { type: 'p', text: 'The Trial Pass is a one-time payment and does not renew. An extra voice interview is also a one-time payment.' },
        {
          type: 'p',
          text: 'The details are in the [Refund and Cancellation Policy](/refund) and in the [Terms of Service](/terms#plans-and-payments).',
        },
      ],
    },
    {
      id: 'refunds',
      heading: 'Can I get a refund?',
      blocks: [
        {
          type: 'p',
          text: `In these cases, yes. A duplicate or wrong charge, or a plan that did not activate, is refunded in full. A first payment for a paid plan is refunded in full if you ask within ${P.refundWindowDays} days and have barely used it. A renewal you report within ${P.renewalRefundHours} hours and have not used is refunded in full. An unused extra voice interview is refunded if you ask within ${P.refundWindowDays} days. The Trial Pass (${price('trial_pass')}) is not refundable unless it did not activate.`,
        },
        { type: 'p', text: 'The exact rules are in the [Refund and Cancellation Policy](/refund).' },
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
