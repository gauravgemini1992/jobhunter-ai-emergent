// Contact page content. Plain data, no React: the page draws the channel cards and the sections.
//
// Every card's email address is one of the addresses in business.js. Reply times are the ones the policies promise
// (business.js); nothing here promises a faster or around-the-clock answer. `icon` is only a key for the page to choose a
// drawing from.

import { B, P, mail, operatorFacts, grievanceBlocks } from './_shared'

const reply = `Reply within ${P.supportReplyWorkingDays} working days`

// A phone number is printed only once business.js has one. Until then the page says plainly that everything goes through email.
const phone = B.operator.phone
const writeToo = 'For payments, refunds, privacy requests and complaints, please write as well, so that there is a record of what you asked and what we answered.'

export const contact = {
  slug: 'contact',
  title: 'Contact us',
  summary: 'How to reach Not Cooked Jobs by email, when we answer, and which address to use for support, billing, privacy, security, teams, partners and press.',
  updated: P.updated,

  channels: [
    {
      icon: 'support',
      label: 'Product support',
      email: B.emails.support,
      who: 'Questions about using the Service, problems with your account or sign-in, and bug reports.',
      reply,
    },
    {
      icon: 'billing',
      label: 'Billing and refunds',
      email: B.emails.billing,
      who: 'Payments, renewals, cancellations, refunds, and plans or credits that did not activate. Please include the payment ID.',
      reply,
    },
    {
      icon: 'privacy',
      label: 'Privacy and data requests',
      email: B.emails.privacy,
      who: 'Access to, correction of or deletion of your data, and any question about how your data is handled.',
      reply: `${reply}; requests are completed within ${P.privacyRequestReplyDays} days`,
    },
    {
      icon: 'grievance',
      label: 'Grievance Officer',
      email: B.emails.grievance,
      who: 'Complaints about the Service, about content on it, about your data or about a payment.',
      reply: `Acknowledged within ${P.grievanceAckHours} hours, resolved within ${P.grievanceResolveDays} days`,
    },
    {
      icon: 'security',
      label: 'Security',
      email: B.emails.security,
      who: 'Report a security problem or a suspected data exposure. Please do not post the details in public.',
      reply,
    },
    {
      icon: 'teams',
      label: 'Teams and organisations',
      email: B.emails.teams,
      who: 'Colleges, bootcamps and employers who want to use Not Cooked Jobs with a group. We do not have a team plan yet; tell us what you need.',
      reply,
    },
    {
      icon: 'partners',
      label: 'Partnerships',
      email: B.emails.partners,
      who: 'Integrations, distribution and co-marketing proposals.',
      reply,
    },
    {
      icon: 'press',
      label: 'Press and media',
      email: B.emails.press,
      who: 'Interviews, quotes and questions from journalists.',
      reply,
    },
    {
      icon: 'general',
      label: 'General',
      email: B.emails.hello,
      who: 'Anything else, including ideas for features.',
      reply,
    },
  ],

  sections: [
    {
      id: 'support-hours',
      heading: 'Support hours and reply times',
      blocks: [
        {
          type: 'p',
          text: phone
            ? `We answer email ${P.supportHours}, except on public holidays. We reply to most messages within ${P.supportReplyWorkingDays} working days. You can also call ${phone} during the same hours; there is no live chat. ${writeToo}`
            : `We answer email ${P.supportHours}, except on public holidays. We reply to most messages within ${P.supportReplyWorkingDays} working days. There is no phone support and no live chat with our team: everything goes through email, so that nothing gets lost.`,
        },
      ],
    },
    {
      id: 'before-you-write',
      heading: 'Before you write',
      blocks: [
        { type: 'p', text: 'A few details help us fix things faster:' },
        {
          type: 'ul',
          items: [
            'For an account or sign-in problem: the email address you sign in with, and what you see on the screen. A screenshot helps.',
            'For a payment problem: the payment ID from your Razorpay receipt or your bank message, and the plan or credit you bought.',
            'For a bug: the page address, what you expected and what happened instead.',
            'Never send a password, a card number or a one-time code. We will never ask you for one.',
          ],
        },
        {
          type: 'p',
          text: 'Many answers are already on the [Pricing questions](/pricing#faq) and in the [Refund and Cancellation Policy](/refund).',
        },
      ],
    },
    // The operator's own details, only when they are known (business.js). Until then the page says nothing about them.
    ...(B.operator.legalName
      ? [{ id: 'operator-details', heading: 'Who runs Not Cooked Jobs', blocks: [{ type: 'ul', items: operatorFacts() }] }]
      : []),
    {
      id: 'grievance-officer',
      heading: 'Grievance Officer',
      blocks: grievanceBlocks(),
    },
    {
      id: 'policies',
      heading: 'Policies',
      blocks: [
        {
          type: 'p',
          text: 'Read these before you pay: [Terms of Service](/terms), [Privacy Policy](/privacy), [Refund and Cancellation Policy](/refund), [Shipping and Delivery Policy](/shipping), [Cookie Policy](/cookies) and [Pricing](/pricing).',
        },
      ],
    },
  ],

  // Frequently asked questions: heading is the question, blocks are the answer. The page shows them and also emits FAQ
  // structured data from them, so each answer must stand on its own.
  faq: [
    {
      id: 'when-can-i-reach-you',
      heading: 'When can I reach you?',
      blocks: [{ type: 'p', text: `You can email us at any time. We read and answer email ${P.supportHours}, except on public holidays.` }],
    },
    {
      id: 'how-fast-is-a-reply',
      heading: 'How fast will I get a reply?',
      blocks: [
        {
          type: 'p',
          text: `We reply to most messages within ${P.supportReplyWorkingDays} working days. A complaint to the Grievance Officer is acknowledged within ${P.grievanceAckHours} hours and resolved within ${P.grievanceResolveDays} days.`,
        },
      ],
    },
    {
      id: 'phone-or-chat',
      heading: 'Is there a phone number or live chat?',
      blocks: [
        {
          type: 'p',
          text: phone
            ? `There is a phone number, ${phone}, answered ${P.supportHours}. There is no live chat. ${writeToo}`
            : 'No. We do not offer phone support or live chat with our team. Every request goes through email, so that we have a written record of what you asked and what we answered.',
        },
      ],
    },
    {
      id: 'charged-but-not-active',
      heading: 'I paid but my plan is not active. What do I do?',
      blocks: [
        {
          type: 'p',
          text: `Wait a few minutes, then check Settings → Billing. If it is still not active ${P.activationCheckMinutes} minutes after you paid, email ${mail('billing')} with the payment ID. We will fix it or refund the payment in full.`,
        },
      ],
    },
    {
      id: 'report-a-security-problem',
      heading: 'How do I report a security problem?',
      blocks: [
        {
          type: 'p',
          text: `Email ${mail('security')} with what you found and how to reproduce it. Please do not post the details in public before we have had a chance to fix it.`,
        },
      ],
    },
    {
      id: 'delete-my-data',
      heading: 'How do I get my data deleted or corrected?',
      blocks: [
        {
          type: 'p',
          text: `Email ${mail('privacy')} from the address on your account. There is no self-service delete or export button yet, so we do this by hand, and we answer within ${P.privacyRequestReplyDays} days. The [Privacy Policy](/privacy#your-rights) explains your rights.`,
        },
      ],
    },
    {
      id: 'suggest-a-feature',
      heading: 'Can I suggest a feature?',
      blocks: [
        {
          type: 'p',
          text: `Yes. Email ${mail('hello')} with your idea. We read every message, but we cannot promise that a suggestion will be built.`,
        },
      ],
    },
  ],
}

export default contact
