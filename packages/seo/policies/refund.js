// Cancellation and Refund Policy. Plain data, no React. Numbers (days, hours, percentages) come from business.js; prices
// come from the plan catalog. tests/policy/policy-content.test.mjs checks the result.

import { P, TRIAL_DAYS, VOICE_PRICE, price, mail } from './_shared'

export const refund = {
  slug: 'refund',
  title: 'Cancellation and Refund Policy',
  summary: 'How to cancel, when you get your money back and how refunds are paid. You can cancel at any time, and clear mistakes are refunded in full.',
  updated: P.updated,
  sections: [
    {
      id: 'at-a-glance',
      heading: 'At a glance',
      blocks: [
        {
          type: 'p',
          text: 'You can cancel at any time and keep your plan until the end of the period you paid for. We refund clear mistakes in full, and we refund a new paid plan or an unused extra voice interview in the cases below.',
        },
        {
          type: 'table',
          head: ['If this happened', 'What we do'],
          rows: [
            ['You were charged twice or charged the wrong amount, or you paid and the plan or credit did not activate', 'Full refund'],
            [`First payment for a paid plan, asked for within ${P.refundWindowDays} days, with light use since you paid`, 'Full refund'],
            [`A renewal you did not want, reported within ${P.renewalRefundHours} hours, with no use since it was charged`, 'Full refund'],
            [`Trial Pass (${price('trial_pass')})`, 'Not refundable, unless it did not activate'],
            [`Extra voice interview (${VOICE_PRICE}), unused, asked for within ${P.refundWindowDays} days`, 'Refund'],
            ['A voice or video interview that failed because of our technical fault', 'The credit is restored'],
          ],
        },
      ],
    },
    {
      id: 'cancel',
      heading: 'Cancelling your plan',
      blocks: [
        {
          type: 'p',
          text: 'You can cancel a monthly or yearly plan at any time in the app: Settings → Billing → "Cancel renewal". Cancelling stops the next renewal. You keep your plan until the end of the period you have already paid for, and then your account returns to the Free plan. Your data stays in your account.',
        },
        {
          type: 'p',
          text: `Cancelling does not by itself refund a payment that has already been made; the sections below say when a refund is due. If you cannot cancel in the app, write to ${mail('billing')} and we will cancel it for you.`,
        },
      ],
    },
    {
      id: 'duplicate-or-wrong-charge',
      heading: 'Duplicate or wrong charges, and plans that did not activate',
      blocks: [
        {
          type: 'p',
          text: 'If you were charged twice for the same thing, charged an amount that does not match the price you were shown, or paid and your plan or credit did not activate, we give you a full refund. There is no usage test for these cases, so please tell us as soon as you notice.',
        },
        {
          type: 'p',
          text: 'If the problem is that something did not activate, we first try to fix it and switch on what you paid for. If we cannot, you get the refund.',
        },
      ],
    },
    {
      id: 'first-payment',
      heading: 'First payment for a paid plan',
      blocks: [
        {
          type: 'p',
          text: `When you pay for a Basic or Premium plan, monthly or yearly, for the first time, you can ask for a full refund within ${P.refundWindowDays} days of the payment if, since you paid, you have used no more than ${P.lightUsePercent}% of the plan's monthly AI actions and have not started a text, voice or video interview.`,
        },
        {
          type: 'p',
          text: 'We check this against our usage records. What counts as an AI action is explained in the [Pricing questions](/pricing#faq). Once you have used a plan\'s AI tools or run an interview, the service has been delivered and cannot be handed back.',
        },
      ],
    },
    {
      id: 'renewal',
      heading: 'Renewals',
      blocks: [
        {
          type: 'p',
          text: `Monthly and yearly plans renew automatically until you cancel. If a renewal is charged and you did not want it, tell us within ${P.renewalRefundHours} hours of the charge. If you have not used the plan since the renewal, we refund the renewal in full. If you have used it, the renewal is not refundable, but you can still cancel to stop the next one.`,
        },
        {
          type: 'p',
          text: 'To avoid a renewal you do not want, cancel before the renewal date.',
        },
      ],
    },
    {
      id: 'trial-pass',
      heading: 'Trial Pass',
      blocks: [
        {
          type: 'p',
          text: `The Trial Pass (${price('trial_pass')} for ${TRIAL_DAYS} days, paid once) is not refundable, because the access starts as soon as you have paid. The exception is the clear-case rule above: if you were charged twice, or you paid and the Trial Pass did not activate, we refund it in full.`,
        },
      ],
    },
    {
      id: 'voice-pack',
      heading: 'Extra voice interview',
      blocks: [
        {
          type: 'p',
          text: `An extra voice interview (${VOICE_PRICE}) can be refunded while it is still unused, if you ask within ${P.refundWindowDays} days of paying. Once you have used it, it is not refundable. If an interview fails because of a technical fault on our side, see the next section.`,
        },
      ],
    },
    {
      id: 'technical-faults',
      heading: 'Technical faults in an interview',
      blocks: [
        {
          type: 'p',
          text: `If a text, voice or video interview cannot be completed because of a technical fault on our side, for example the interviewer cannot start or the session breaks, we restore the interview to your allowance or restore the credit you used, instead of giving a refund. Write to ${mail('billing')} and tell us when it happened.`,
        },
        {
          type: 'p',
          text: 'Faults on your side, such as a weak connection, a blocked camera or microphone, or closing the page, are not covered.',
        },
      ],
    },
    {
      id: 'failed-renewals',
      heading: 'Failed renewals',
      blocks: [
        {
          type: 'p',
          text: 'If a renewal payment fails, Razorpay may try the payment again, as its rules allow. If it still fails, your plan ends and your account returns to the Free plan. Your data stays in your account, and you can subscribe again at any time.',
        },
        {
          type: 'p',
          text: 'RBI rules for recurring payments mean that your bank or Razorpay notifies you before a renewal is charged. Those notices come from them, not from us.',
        },
      ],
    },
    {
      id: 'how-to-ask',
      heading: 'How to ask for a refund',
      blocks: [
        { type: 'p', text: `Email ${mail('billing')} from the address you sign in with, and include:` },
        {
          type: 'ul',
          items: [
            'the email address on your account',
            'the payment ID from your Razorpay receipt or your bank message (it starts with "pay_")',
            'what happened, and which plan or credit it is about',
          ],
        },
        {
          type: 'p',
          text: `We reply within ${P.supportReplyBusinessDays} business days. If we approve a refund, we start it within ${P.refundProcessBusinessDays} business days, and it goes back to the original payment method. Banks usually show it in your account ${P.bankShowBusinessDays} business days after that, depending on the bank.`,
        },
      ],
    },
    {
      id: 'chargebacks',
      heading: 'Chargebacks and disputes',
      blocks: [
        {
          type: 'p',
          text: 'If you think a charge is wrong, please contact us first. We can usually fix it faster than a dispute with your bank. If you do raise a chargeback or dispute with your bank, we will give the bank and Razorpay the records of your payment and of your use of the Service, and we may pause the account while the dispute is open.',
        },
      ],
    },
    {
      id: 'contact',
      heading: 'Contact',
      blocks: [
        {
          type: 'p',
          text: `Billing and refunds: ${mail('billing')}. Everything else: ${mail('support')}. We answer ${P.supportHours}. See also the [Terms of Service](/terms#plans-and-payments), the [Shipping and Delivery Policy](/shipping) and the [Pricing](/pricing) page.`,
        },
      ],
    },
  ],
}

export default refund
