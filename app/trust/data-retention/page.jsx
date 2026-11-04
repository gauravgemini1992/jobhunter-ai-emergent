import { TrustPageShell } from '../TrustShell'
import { BUSINESS } from '@/packages/seo/business'

import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'Data Retention', description: 'How long Not Cooked Jobs keeps your data, what it stores, and how to ask us to delete it.' })

// Keep this page in step with the "How long we keep data" section of the Privacy Policy (packages/seo/policies/privacy.js), which reads the
// automatic deletion times from services/maintenance/retention.policy.js. Say nothing here that the app does not do: there is no
// delete-everything or export button yet, so those requests go by email.
const { emails, policy } = BUSINESS

export default function Page() {
  return (
    <TrustPageShell eyebrow="Data Retention" title="Your data," emphasis="your timelines." tone="gold" updated="November 2026">
      <h2>What we keep</h2>
      <ul>
        <li>Account data (your resumes, profile, tracker, interviews and settings): kept until you ask us to delete it. We do not remove accounts automatically when they are inactive.</li>
        <li>Resumes and analyses: kept for as long as you keep them; deletable from <a href="/reports">Reports</a>.</li>
        <li>Interview sessions: kept in <a href="/interview/history">Session History</a> until you delete them.</li>
        <li>Applications and offers: kept until you delete them.</li>
        <li>Usage records, request logs and error reports: deleted automatically after the times in the <a href="/privacy#retention">retention table of our Privacy Policy</a>.</li>
      </ul>
      <h2>Delete my data</h2>
      <p>There is no delete-everything or export button in the app yet. To get a copy of your data, or to have your account and data deleted, email <a href={`mailto:${emails.privacy}`}>{emails.privacy}</a> from the address on your account. We reply within {policy.privacyRequestReplyDays} days. Deletion cannot be undone, apart from payment records the law requires us to keep.</p>
    </TrustPageShell>
  )
}
