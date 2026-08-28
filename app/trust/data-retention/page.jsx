import { TrustPageShell } from '../TrustShell'

export const metadata = { title: 'Data Retention · Not Cooked Jobs' }

export default function Page() {
  return (
    <TrustPageShell eyebrow="Data Retention" title="Your data," emphasis="your timelines." tone="gold" updated="June 2025">
      <h2>What we keep</h2>
      <ul>
        <li>Account: kept while your account is active.</li>
        <li>Resumes and analyses: kept for as long as you keep them; deletable from <a href="/reports">Reports</a>.</li>
        <li>Interview sessions: kept in <a href="/interview/history">Session History</a> until you delete them.</li>
        <li>Applications and offers: kept until you delete them.</li>
        <li>System logs: 30 days rolling.</li>
      </ul>
      <h2>Delete my data</h2>
      <p>You can export or delete all your data at any time from <a href="/settings">Settings</a>. Deletions propagate within 24 hours and are irreversible.</p>
      <h2>Backups</h2>
      <p>Encrypted backups are retained for 30 days for disaster-recovery only. They are not queryable by any human or AI system.</p>
    </TrustPageShell>
  )
}
