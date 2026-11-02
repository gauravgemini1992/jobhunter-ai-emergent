// Cancellation and Refund Policy. Plain data, no React. Numbers (days, hours, percentages) come from business.js; prices
// come from the plan catalog. tests/policy/policy-content.test.mjs checks the result.
//
// The paid plans are sold either as passes (one payment for a period, nothing renews: the default) or as renewing subscriptions
// (NCJ_BILLING_MODE, see plan.catalog.js). The text follows the mode, because what a person is told must be what really happens.

import { P, PASSES, TRIAL_DAYS, VOICE_PRICE, WORKING_DAY_NOTE, price, mail } from './_shared'

const windowDays = P.refundWindowWorkingDays
const repeat = P.repeatRefundHours

export const refund = {
  slug: 'refund',
  title: 'Cancellation and Refund Policy',
  summary: PASSES
    ? 'Nothing renews, so there is nothing to cancel. When you get your money back, how long a refund takes and how to ask. Clear mistakes are refunded in full.'
    : 'How to cancel, when you get your money back and how refunds are paid. You can cancel at any time, and clear mistakes are refunded in full.',
  updated: P.updated,
  glance: [
    { icon: 'check', title: 'Mistakes are refunded in full', text: 'Charged twice, charged the wrong amount, or paid and the plan did not activate.', to: 'duplicate-or-wrong-charge' },
    { icon: 'undo', title: `${windowDays} working days for a first purchase`, text: 'Ask within this time, with light use since you paid, and we refund it in full.', to: 'first-payment' },
    { icon: 'info', title: 'The Trial Pass is not refundable', text: 'Access starts at once. The exception is a double charge or a plan that did not activate.', to: 'trial-pass' },
    { icon: 'mail', title: 'Ask by email', text: `Send the payment ID to billing. We reply within ${P.supportReplyWorkingDays} working days, and an approved refund reaches you in about ${P.refundCreditWorkingDays}.`, to: 'how-to-ask' },
  ],
  sections: [
    {
      id: 'at-a-glance',
      heading: 'At a glance',
      blocks: [
        {
          type: 'p',
          text: PASSES
            ? `Every paid plan is one payment for a fixed period. Nothing renews, nothing is charged again unless you choose to buy again, and there is nothing to cancel. We refund clear mistakes in full, and we refund a first purchase, a plan bought again, time you added and an unused extra video interview in the cases below. ${WORKING_DAY_NOTE}`
            : `You can cancel at any time and keep your plan until the end of the period you paid for. We refund clear mistakes in full, and we refund a new paid plan, a renewal and an unused extra video interview in the cases below. ${WORKING_DAY_NOTE}`,
        },
        {
          type: 'table',
          head: ['If this happened', 'What we do'],
          rows: [
            ['You were charged twice or charged the wrong amount, or you paid and the plan or credit did not activate', 'Full refund'],
            [`First purchase of a paid plan, asked for within ${windowDays} working days, with light use since you paid`, 'Full refund'],
            ...(PASSES
              ? [
                  [`A plan you bought again after the earlier one ended, asked for within ${repeat} hours, not used since`, 'Full refund'],
                  [`Time you added to a plan that is still running, asked for within ${windowDays} working days, before the added time starts`, 'Full refund'],
                ]
              : [[`A renewal you did not want, reported within ${repeat} hours, with no use since it was charged`, 'Full refund']]),
            [`Trial Pass (${price('trial_pass')})`, 'Not refundable, unless it did not activate'],
            [`Extra video interview (${VOICE_PRICE}), unused, asked for within ${windowDays} working days`, 'Refund'],
            ['A video interview (or a voice or typed one) that failed because of our technical fault', 'The credit is restored'],
            ['We end your access, or stop providing a plan you paid for, and you did nothing wrong', 'Refund of the unused days'],
          ],
        },
      ],
    },
    PASSES
      ? {
          id: 'cancel',
          heading: 'Nothing renews',
          blocks: [
            {
              type: 'p',
              text: 'A paid plan is one payment for its period (30 days or a year). It ends by itself on the end date shown under Settings → Billing, and your account then returns to the Free plan. We do not keep your card or UPI details for charging you again, and nothing is charged unless you choose to buy. There is nothing to cancel.',
            },
            {
              type: 'p',
              text: `If you stop using a plan before it ends, the days you did not use are not refunded, except in the cases set out below. Your data stays in your account either way. If you need help with a payment, write to ${mail('billing')}.`,
            },
          ],
        }
      : {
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
        {
          type: 'p',
          text: `If a payment failed but the money left your account, your bank or Razorpay returns it automatically. Under the Reserve Bank of India's rules for failed transactions this happens within a few working days, and you do not need to ask us. If it has not come back after that, write to ${mail('billing')} with the payment details and we will help you trace it.`,
        },
      ],
    },
    {
      id: 'first-payment',
      heading: 'First purchase of a paid plan',
      blocks: [
        {
          type: 'p',
          text: `The first time you buy a Basic or Premium plan, monthly or yearly, you can ask for a full refund within ${windowDays} working days of the payment if, since you paid, you have used no more than ${P.lightUsePercent}% of the plan's monthly AI actions and have not started a text, voice or video interview. We count working days from the day after you paid, so a payment made on a weekend or a public holiday is counted from the next working day.`,
        },
        {
          type: 'p',
          text: 'We check this against our usage records. What counts as an AI action is explained in the [Pricing questions](/pricing#faq). Once you have used a plan\'s AI tools or run an interview, the service has been delivered and cannot be handed back.',
        },
      ],
    },
    PASSES
      ? {
          id: 'renewal',
          heading: 'Buying a plan again, and adding time',
          blocks: [
            {
              type: 'p',
              text: `**Time you added.** If you buy the same plan while it is still running, the new period starts when the running one ends; Settings → Billing shows the dates. While the added time has not started, nothing of it has been used, so you can ask for a full refund within ${windowDays} working days of paying. If you do, any period you added after it moves forward to fill the gap, so you lose no day you have paid for.`,
            },
            {
              type: 'p',
              text: `**A plan bought again after the earlier one ended.** This starts at once. You can ask for a full refund within ${repeat} hours of paying, if you have not used the plan since. After that, or once you have used it, it is not refundable.`,
            },
            {
              type: 'p',
              text: 'There is no automatic charge to avoid. A plan that ends is simply over until you buy again.',
            },
          ],
        }
      : {
          id: 'renewal',
          heading: 'Renewals',
          blocks: [
            {
              type: 'p',
              text: `Monthly and yearly plans renew automatically until you cancel. If a renewal is charged and you did not want it, tell us within ${repeat} hours of the charge. If you have not used the plan since the renewal, we refund the renewal in full. If you have used it, the renewal is not refundable, but you can still cancel to stop the next one.`,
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
      heading: 'Extra video interview',
      blocks: [
        {
          type: 'p',
          text: `An extra video interview (${VOICE_PRICE}) can be refunded while it is still unused, if you ask within ${windowDays} working days of paying. Once you have used it, it is not refundable. If an interview fails because of a technical fault on our side, see the next section.`,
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
      id: 'we-end-access',
      heading: 'If we end your access or stop providing a plan',
      blocks: [
        {
          type: 'p',
          text: 'If we end your access to a paid plan and you did not break the Terms or the law, or we stop providing a plan you have paid for, or a change we make takes away something the plan included when you paid, we refund the unused part of the payment, counted by the day. We will write to you about it.',
        },
      ],
    },
    ...(PASSES
      ? []
      : [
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
        ]),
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
          text: `We reply within ${P.supportReplyWorkingDays} working days. If we approve a refund, we start it straight away, for the full amount you paid, and it goes back to the original payment method. We cannot pay a refund to another account or in cash. A refund normally reaches you within ${P.refundCreditWorkingDays} working days of our approval; some banks take longer, and that time is the bank's.`,
        },
      ],
    },
    {
      id: 'disagree',
      heading: 'If you disagree with a decision',
      blocks: [
        {
          type: 'p',
          text: `If you are not happy with a refund decision, write to our Grievance Officer; the details are on the [Contact](/contact#grievance-officer) page. We acknowledge a complaint within ${P.grievanceAckHours} hours and resolve it within ${P.grievanceResolveDays} days. Nothing in this policy limits your right to approach a consumer commission.`,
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
