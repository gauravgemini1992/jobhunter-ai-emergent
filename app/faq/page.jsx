import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BUSINESS } from '@/packages/seo/business'
import { FREE_DAYS_TEXT, FROM_PRICE, TRIAL_DAYS, TRIAL_PRICE, VOICE_PACK_PRICE } from '@/packages/seo/pricing-copy'
import { QA } from './QA'
export const metadata = { title: 'FAQ · Not Cooked Jobs' }

// Prices come from the plan catalog (pricing-copy.js) and the email address and reply times from business.js, so this page cannot
// drift away from the Pricing page and the policies. Say nothing here that the app does not do: there is no delete or export button yet.
const { emails, policy } = BUSINESS

const FAQ = [
  { q: 'Is Not Cooked Jobs free?',                                   a: FREE_DAYS_TEXT
    ? `You can start free, with no card needed. The Free plan gives you ${FREE_DAYS_TEXT} to try the resume tools with small limits. After that the tools lock; you can still sign in and see everything you saved, and the Trial Pass (${TRIAL_PRICE} for ${TRIAL_DAYS} days) or a paid plan opens them again. Paid plans start at ${FROM_PRICE} a month. The Pricing page lists exactly what each plan includes.`
    : `You can start free, with no card needed. The Free plan covers the core tools with small monthly limits. Paid plans start at ${FROM_PRICE} a month and raise those limits. The Pricing page lists exactly what each plan includes.` },
  { q: 'What do the paid plans cost?',                               a: `Paid plans start at ${FROM_PRICE} a month, with a lower monthly cost when you pay for a year. The Pricing page shows every plan, what it includes and how to cancel.` },
  { q: 'What data do you collect?',                                  a: `Your resume, applications, offers, interview sessions and career profile. See our Privacy Policy and Data Retention page. To get a copy of your data or have it deleted, email ${emails.privacy} from the address on your account. We reply within ${policy.privacyRequestReplyDays} days.` },
  { q: 'Do you train third-party AI models on my data?',             a: 'No. We do not use your resume, job descriptions or interview answers to train or fine-tune AI models.' },
  { q: 'Which AI models do you use?',                                a: 'We route to leading commercial models depending on task and cost — see Trust Center → How the AI Works.' },
  { q: 'How does the ATS score work?',                               a: 'Fully deterministic. Given your resume + a target job description, our rule engine emits a 0–100 score with explainable sub-scores.' },
  { q: 'Can I use my own AI provider or key?',                       a: 'You can choose your default AI provider under Settings → AI Provider. Using your own API key is not supported.' },
  { q: 'Do you offer video interviews?',                             a: `Yes, it is the heart of the product. You practise with a live AI interviewer on video: it asks, listens and follows up, and you answer out loud. You can also choose a voice-only or a typed interview. One video interview is included in the Trial Pass (${TRIAL_PRICE} for ${TRIAL_DAYS} days), the Basic and Premium plans include some every month, and on any plan you can add one extra video interview for ${VOICE_PACK_PRICE}. The Free plan has none, and it has no typed interviews either. The Pricing page has the numbers.` },
  { q: 'What is a Founding Member?',                                 a: 'A permanent recognition for early users, with early access to new features and a direct say in the roadmap.' },
  { q: 'How do I cancel a paid plan?',                               a: 'Open Settings → Billing and choose Cancel renewal. You keep your plan until the end of the period you paid for. Our Refund and Cancellation Policy has the details.' },
  { q: 'How do I delete my account?',                                a: `Email ${emails.privacy} from the address on your account and ask us to delete it. We reply within ${policy.privacyRequestReplyDays} days. Deleting your account removes your data and cannot be undone, apart from payment records the law requires us to keep.` },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="FAQ" title="Frequently asked," emphasis="honestly answered." tone="gold">
      <QA items={FAQ} />
    </MarketingPageShell>
  )
}
