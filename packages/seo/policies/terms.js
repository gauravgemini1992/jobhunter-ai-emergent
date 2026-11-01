// Terms of Service. Plain data, no React. Prices, limits, dates and email addresses are never typed here: they come from
// plan.catalog.js and business.js through _shared.js, and tests/policy/policy-content.test.mjs checks the result.
//
// Inline markup is limited to **bold** and [label](href); see markup.js.

import { SEED_PLANS, formatInr } from '@/services/entitlements/plan.catalog'
import { B, P, TRIAL_DAYS, VOICE_PRICE, price, mail, billingNote, operatorSentence, operatorFacts, grievanceBlocks } from './_shared'

const planRows = SEED_PLANS.map((plan) => [plan.name, formatInr(plan.price_paise), billingNote(plan)])

export const terms = {
  slug: 'terms',
  title: 'Terms of Service',
  summary: 'The rules for using Not Cooked Jobs: who can use it, what the plans and payments are, what we promise and what we do not.',
  updated: P.updated,
  sections: [
    {
      id: 'agreement',
      heading: 'Agreement to these Terms',
      blocks: [
        {
          type: 'p',
          text: `These Terms of Service ("Terms") are an agreement between you and ${B.brand} ("we", "us", "our") for your use of the website at [${B.domain}](${B.siteUrl}) and the career tools on it (the "Service"). By creating an account or using the Service, you agree to these Terms and to our [Privacy Policy](/privacy), our [Refund and Cancellation Policy](/refund) and our [Shipping and Delivery Policy](/shipping), which are part of them. If you do not agree, please do not use the Service.`,
        },
        { type: 'p', text: operatorSentence() },
        ...(B.operator.legalName ? [{ type: 'ul', items: operatorFacts() }] : []),
      ],
    },
    {
      id: 'eligibility',
      heading: 'Who can use the Service',
      blocks: [
        {
          type: 'p',
          text: `You must be at least ${P.minAge} years old and able to enter into a binding contract under Indian law to use the Service. Under the Digital Personal Data Protection Act, 2023, a person under ${P.minAge} is a child, and we do not offer the Service to children. If we find that an account belongs to someone under ${P.minAge}, we may close it.`,
        },
      ],
    },
    {
      id: 'accounts',
      heading: 'Your account',
      blocks: [
        {
          type: 'p',
          text: `You sign up and sign in through Clerk, the sign-in provider we use, with the method you choose there. You are responsible for keeping your sign-in details safe and for everything that is done through your account. Give us accurate information, and tell us at once at ${mail('support')} if you think someone else has used your account.`,
        },
        { type: 'p', text: 'An account is for one person. Do not share it, sell access to it or let other people use your plan.' },
      ],
    },
    {
      id: 'service',
      heading: 'What the Service does',
      blocks: [
        { type: 'p', text: B.serviceDescription },
        {
          type: 'p',
          text: "**Job listings.** The jobs shown in the Service are collected from public company career pages and job boards. We are not the employer, a recruiter or a staffing agency for any listing, and we take no part in hiring decisions. When you apply, you do that on the company's own career portal, under that company's terms and privacy policy. We cannot promise that a listing is still open, that its details are complete or correct, or that you will get an interview or a job.",
        },
        {
          type: 'p',
          text: 'The Service is online and depends on your internet connection and on services run by other companies (see Third-party services below). It can be unavailable for short periods because of maintenance or faults. We do not promise that it will be available all the time.',
        },
      ],
    },
    {
      id: 'ai',
      heading: 'AI features and interview practice',
      blocks: [
        {
          type: 'p',
          text: 'Many features use artificial intelligence to read your documents and to produce text, scores, suggestions and questions. AI output is advisory only. It can be wrong, incomplete or out of date, and the same input can give different results on different days. Check everything before you rely on it or send it to an employer. A score or estimate is not a promise of how any particular employer, recruiter or applicant tracking system will treat your resume.',
        },
        {
          type: 'p',
          text: '**Mock interviews.** The interview practice in the Service is a simulation run by an AI interviewer. It is not a real interview, no real employer is involved, and how you do in practice does not predict what will happen in a real hiring process. In a video interview your camera and microphone are recorded, as explained in our [Privacy Policy](/privacy#audio-video).',
        },
        {
          type: 'p',
          text: 'You are responsible for what you send to employers. Do not use AI output to state experience, qualifications or results that are not true.',
        },
      ],
    },
    {
      id: 'acceptable-use',
      heading: 'Acceptable use',
      blocks: [
        { type: 'p', text: 'You agree not to:' },
        {
          type: 'ul',
          items: [
            'break the law, or use the Service to harass, deceive or harm anyone',
            "upload a resume or other content that you have no right to use, or that holds another person's personal data without their permission",
            'use the AI tools to make a resume or application with false claims about who you are, what you have done or what you have qualified for',
            'scrape, copy or bulk-download the Service, its job listings or its content, or use bots or scripts to operate it, unless we have agreed in writing',
            'try to get around plan limits, payments or security, or share an account to avoid paying',
            'send spam through the Service, or use it to contact recruiters or employers in bulk',
            'probe, test or attack the Service, or interfere with how it works for other people',
          ],
        },
        {
          type: 'p',
          text: `If you find a security problem, please report it to ${mail('security')} and do not publish it. We may limit, suspend or end access if these rules are broken (see Suspension and termination below).`,
        },
      ],
    },
    {
      id: 'your-content',
      heading: 'Your content',
      blocks: [
        {
          type: 'p',
          text: 'Your content is your resume, the details you add to your profile, your applications and notes, your interview answers and recordings, and anything else you put into the Service. You keep ownership of it.',
        },
        {
          type: 'p',
          text: 'You give us a limited, non-exclusive licence to store, process and display your content, and to send it to the service providers named in our [Privacy Policy](/privacy#service-providers), only so that we can run the Service for you. For example, we use it to analyse your resume, to match it against a job description, to run an interview or to keep your tracker. We do not sell your content. You promise that you have the right to give us the content you upload.',
        },
      ],
    },
    {
      id: 'plans-and-payments',
      heading: 'Plans, prices and payments',
      blocks: [
        {
          type: 'p',
          text: 'The Service has a Free plan and paid plans. The plans, their prices and their monthly allowances are on the [Pricing](/pricing) page and are summarised here.',
        },
        { type: 'table', head: ['Plan', 'Price', 'How you pay'], rows: planRows },
        {
          type: 'p',
          text: 'Prices are in Indian rupees and include applicable taxes, if any.',
        },
        {
          type: 'p',
          text: "**Payments.** You pay online through Razorpay. Razorpay shows the payment methods available to you at checkout, which can include UPI, cards, netbanking and wallets. Razorpay handles your payment details under its own terms and [privacy policy](https://razorpay.com/privacy/). We do not see or store your card or bank details. We receive a confirmation of the payment and its identifiers from Razorpay.",
        },
        {
          type: 'p',
          text: '**Monthly and yearly plans renew automatically.** A Basic or Premium plan, monthly or yearly, renews automatically at the end of each paid period and charges the same payment method again, until you cancel. For recurring payments your bank or Razorpay may ask you to approve the payment and may send you a notice before each charge. We do not control those notices.',
        },
        {
          type: 'p',
          text: `**Trial Pass.** The Trial Pass is a one-time payment of ${price('trial_pass')} for ${TRIAL_DAYS} days of paid-plan features, with the allowances shown on the Pricing page. It does not renew. When the ${TRIAL_DAYS} days end, your account goes back to the Free plan.`,
        },
        {
          type: 'p',
          text: '**Monthly allowances.** Each plan includes monthly allowances for AI actions, text interviews and voice interviews, and limits on some other features. Allowances reset on the first day of each calendar month (UTC). Allowances you do not use do not roll over to the next month.',
        },
        {
          type: 'p',
          text: `**Extra voice interview.** On any plan, including Free, you can buy one extra voice or video interview for ${VOICE_PRICE}. It stays in your account until you use it. It has no cash value, and it cannot be transferred to another person or account.`,
        },
        {
          type: 'p',
          text: '**Delivery.** Paid plans and credits are digital. We switch them on in your account electronically after Razorpay confirms your payment. See the [Shipping and Delivery Policy](/shipping).',
        },
        {
          type: 'p',
          text: '**Price changes.** If we change the price of a plan, the new price applies from your next renewal, and we will tell you before it does so that you can cancel first.',
        },
        {
          type: 'p',
          text: '**Refunds.** Our [Refund and Cancellation Policy](/refund) says when you can get your money back.',
        },
      ],
    },
    {
      id: 'cancellation',
      heading: 'Cancelling a plan',
      blocks: [
        {
          type: 'p',
          text: 'You can cancel a monthly or yearly plan at any time in the app: Settings → Billing → "Cancel renewal". Cancelling stops the next renewal. You keep your plan until the end of the period you have already paid for, and then your account goes back to the Free plan. Your data stays in your account.',
        },
        {
          type: 'p',
          text: `Cancelling does not by itself refund a payment you have already made. If you cannot cancel in the app, write to ${mail('billing')} and we will cancel it for you. For when a refund is due, see the [Refund and Cancellation Policy](/refund).`,
        },
      ],
    },
    {
      id: 'intellectual-property',
      heading: 'Ownership of the Service',
      blocks: [
        {
          type: 'p',
          text: 'The Service, including its software, design, text, scoring methods, names and logos, belongs to us or to the people who license it to us, and the law protects it. These Terms give you a personal, limited, non-exclusive right to use the Service while your account is active. They do not give you ownership of any part of it.',
        },
        {
          type: 'p',
          text: 'You may use the output the Service creates for you, such as rewritten resume text or a cover letter draft, for your own job search. AI output can be similar for different people, so we do not promise that it is unique.',
        },
        { type: 'p', text: 'If you send us feedback or ideas, we may use them to improve the Service without owing you anything for them.' },
      ],
    },
    {
      id: 'third-party-services',
      heading: 'Third-party services',
      blocks: [
        {
          type: 'p',
          text: 'The Service relies on other companies, for example for sign-in (Clerk), payments (Razorpay), AI models (OpenAI and Google), storage and hosting. Their services are covered by their own terms. The companies that handle your data are listed in our [Privacy Policy](/privacy#service-providers). We are not responsible for services that we do not run.',
        },
        {
          type: 'p',
          text: "Job listings link to company websites that we do not control. What you do on those websites, including applying for a job, is between you and the company.",
        },
      ],
    },
    {
      id: 'disclaimers',
      heading: 'Disclaimers',
      blocks: [
        {
          type: 'p',
          text: 'The Service is provided "as is" and "as available". As far as the law allows, we do not promise that the Service will be uninterrupted, free of errors or right for your purpose, or that using it will lead to interviews, offers or a job. Scores, estimates and AI output are guidance only.',
        },
        { type: 'p', text: 'Nothing in these Terms takes away a right that you have under Indian consumer law and that cannot be excluded.' },
      ],
    },
    {
      id: 'liability',
      heading: 'Limit of liability',
      blocks: [
        {
          type: 'p',
          text: `As far as the law allows, we are not liable for indirect or consequential loss, or for loss of income, opportunity or data, that comes from using the Service. Our total liability to you for any claim about the Service is limited to the fees you paid us in the ${P.liabilityCapMonths} months before the claim arose. None of this limits a liability that the law does not allow us to limit, including liability for fraud or for death or personal injury caused by negligence.`,
        },
      ],
    },
    {
      id: 'indemnity',
      heading: 'Your responsibility for claims',
      blocks: [
        {
          type: 'p',
          text: 'You agree to cover our reasonable losses that come from a claim by someone else because you broke these Terms or the law, or because of content that you uploaded without the right to use it. We will tell you about the claim and let you take part in answering it.',
        },
      ],
    },
    {
      id: 'suspension-termination',
      heading: 'Suspension and termination',
      blocks: [
        {
          type: 'p',
          text: `You can stop using the Service at any time. To close your account and have your data deleted, write to ${mail('privacy')}; we answer such requests within ${P.privacyRequestReplyDays} days, as set out in the [Privacy Policy](/privacy#your-rights). Closing an account does not by itself cancel a paid plan, so cancel the renewal first.`,
        },
        {
          type: 'p',
          text: 'We may suspend or end your access if you break these Terms or the law, if your use puts the Service or other people at risk, or if a payment is reversed or disputed. Where we reasonably can, we will tell you why first.',
        },
        {
          type: 'p',
          text: 'When access ends, the parts of these Terms that by their nature continue, such as ownership, disclaimers, liability and governing law, continue to apply.',
        },
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to these Terms',
      blocks: [
        {
          type: 'p',
          text: 'We may update these Terms, for example when we add a feature or when the law changes. The date at the top of this page shows when they last changed. If a change affects what you pay or your rights in a major way, we will tell you before it takes effect. If you keep using the Service after a change takes effect, you accept the new Terms. If you do not accept them, you can stop using the Service and cancel your plan.',
        },
      ],
    },
    {
      id: 'governing-law',
      heading: 'Governing law and disputes',
      blocks: [
        {
          type: 'p',
          text: `These Terms are governed by the laws of ${P.governingLaw}. The courts at ${P.courts} have jurisdiction over disputes about them. Nothing in this section limits any right you have as a consumer under Indian law, including the right to approach a consumer commission that has jurisdiction.`,
        },
        { type: 'p', text: `Please write to us first at ${mail('support')}. Most problems can be fixed quickly without a dispute.` },
      ],
    },
    {
      id: 'grievance-officer',
      heading: 'Grievance Officer',
      blocks: grievanceBlocks(),
    },
    {
      id: 'contact',
      heading: 'Contact',
      blocks: [
        {
          type: 'p',
          text: `Questions about these Terms: ${mail('legal')}. Billing and refunds: ${mail('billing')}. Help with the Service: ${mail('support')}. All our contact details are on the [Contact](/contact) page.`,
        },
      ],
    },
  ],
}

export default terms
