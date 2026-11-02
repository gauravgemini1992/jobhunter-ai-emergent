// Shipping and Delivery Policy. Not Cooked Jobs is a digital service, so this page explains how a paid plan or credit is
// delivered, and what to do when it is not. Plain data, no React; numbers come from business.js.

import { P, PASSES, mail } from './_shared'

export const shipping = {
  slug: 'shipping',
  title: 'Shipping and Delivery Policy',
  summary: 'Not Cooked Jobs is a digital service and nothing is shipped. This page says when a paid plan or credit becomes active and what to do if it does not.',
  updated: P.updated,
  glance: [
    { icon: 'globe', title: 'Nothing is shipped', text: 'It is an online service: no courier, no delivery address and no delivery charge.', to: 'digital-service' },
    { icon: 'zap', title: 'Active within minutes', text: 'A plan or credit switches on as soon as Razorpay confirms your payment.', to: 'delivery-time' },
    { icon: 'clock', title: `Not active after ${P.activationCheckMinutes} minutes?`, text: 'Email billing with your payment ID. We fix it, or we refund you in full.', to: 'not-active' },
    { icon: 'wifi', title: 'Use it from anywhere', text: 'Any browser, any place you can connect. Payments are taken in Indian rupees.', to: 'availability' },
  ],
  sections: [
    {
      id: 'digital-service',
      heading: 'A digital service',
      blocks: [
        {
          type: 'p',
          text: 'Not Cooked Jobs is an online service. Nothing is shipped: there is no physical product, no courier and no delivery address. When you pay for a plan or for an extra voice interview, what you receive is access to features, or a credit, in your account.',
        },
        {
          type: 'p',
          text: 'Access is delivered electronically to the account you were signed in to when you paid. There are no shipping or delivery charges.',
        },
      ],
    },
    {
      id: 'delivery-time',
      heading: 'When it becomes active',
      blocks: [
        {
          type: 'p',
          text: 'A plan or credit is switched on electronically as soon as Razorpay confirms your payment to us. This normally happens within minutes. You can see your plan, the date it ends and your allowances under Settings → Billing.',
        },
        ...(PASSES
          ? [
              {
                type: 'p',
                text: 'A paid plan runs for the period you bought, counted from the moment your payment is confirmed. If you buy the same plan while it is still running, the new period starts when the running one ends. Nothing renews.',
              },
            ]
          : []),
        {
          type: 'p',
          text: 'Some payments take longer to confirm, for example a UPI or netbanking payment that your bank leaves pending. Access starts when the payment is confirmed, not when you first try to pay.',
        },
      ],
    },
    {
      id: 'not-active',
      heading: 'If it is not active',
      blocks: [
        {
          type: 'p',
          text: `If your plan or credit is still not active ${P.activationCheckMinutes} minutes after you paid, email ${mail('billing')} with the address you sign in with and the payment ID from your receipt or bank message. We will fix it and switch on what you paid for. If we cannot, we will refund the payment in full, as set out in the [Refund and Cancellation Policy](/refund#duplicate-or-wrong-charge).`,
        },
        {
          type: 'p',
          text: `We reply within ${P.supportReplyWorkingDays} working days. Please write as soon as you see the problem, so that we can find the payment while it is fresh.`,
        },
      ],
    },
    {
      id: 'availability',
      heading: 'Availability',
      blocks: [
        {
          type: 'p',
          text: 'The Service is online, so you can use it from anywhere you can reach it with a browser. Payments are taken in Indian rupees. Access depends on your connection and on services run by other companies, and the Service can be unavailable for short periods because of maintenance or faults. We do not promise uninterrupted access; see the [Terms of Service](/terms#disclaimers).',
        },
      ],
    },
    {
      id: 'contact',
      heading: 'Contact',
      blocks: [
        {
          type: 'p',
          text: `Delivery and billing questions: ${mail('billing')}. We answer ${P.supportHours}. The [Pricing](/pricing) page lists what each plan includes.`,
        },
      ],
    },
  ],
}

export default shipping
