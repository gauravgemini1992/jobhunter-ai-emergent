import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { QA } from './QA'
export const metadata = { title: 'FAQ · Not Cooked Jobs' }

const FAQ = [
  { q: 'Is Not Cooked Jobs really free during Beta?',                a: 'Yes. Every Founding Member gets uncapped access to every AI engine at no cost until we exit Beta. No credit card required.' },
  { q: 'What data do you collect?',                                  a: 'Your resume, applications, offers, interview sessions and career profile. See our Privacy Policy and Data Retention page. You can export or delete everything from Settings.' },
  { q: 'Do you train third-party AI models on my data?',             a: 'No. Your data is not used to train third-party foundation models.' },
  { q: 'Which AI models do you use?',                                a: 'We route to leading commercial models depending on task and cost — see Trust Center → How the AI Works.' },
  { q: 'How does the ATS score work?',                               a: 'Fully deterministic. Given your resume + a target job description, our rule engine emits a 0–100 score with explainable sub-scores.' },
  { q: 'Can I use my own AI provider or key?',                       a: 'Yes, from Settings you can configure a custom AI provider for supported engines.' },
  { q: 'Do you support voice interviews?',                           a: 'Voice interviews are in the post-Beta roadmap. We’re preparing provider-agnostic architecture now.' },
  { q: 'What is Founding Member Beta?',                              a: 'A permanent recognition for early users, unlimited beta access, early feature access, and direct influence on the roadmap.' },
  { q: 'When will premium plans launch?',                            a: 'After the Beta period completes. Founding Members get preferential pricing at launch.' },
  { q: 'How do I delete my account?',                                a: 'Settings → Account → Delete Account. Deletion propagates within 24h and is irreversible.' },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="FAQ" title="Frequently asked," emphasis="honestly answered." tone="gold">
      <QA items={FAQ} />
    </MarketingPageShell>
  )
}
