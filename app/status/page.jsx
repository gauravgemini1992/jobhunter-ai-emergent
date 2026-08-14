import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { CheckCircle2 } from 'lucide-react'
export const metadata = { title: 'Status · Not Cooked Jobs' }

const SERVICES = [
  { name: 'Web application',      status: 'Operational' },
  { name: 'Authentication (Clerk)', status: 'Operational' },
  { name: 'Resume Intelligence',  status: 'Operational' },
  { name: 'ATS Intelligence',     status: 'Operational' },
  { name: 'Career Intelligence',  status: 'Operational' },
  { name: 'Interview Intelligence', status: 'Operational' },
  { name: 'Application Intelligence', status: 'Operational' },
  { name: 'Offer Intelligence',   status: 'Operational' },
  { name: 'AI providers',         status: 'Operational' },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="System Status" title="All systems" emphasis="operational." tone="gold">
      <div className="not-prose mt-4 rounded-3xl glass p-6">
        <div className="flex items-center gap-3 pb-4 border-b border-white/[0.06]">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" /></span>
          <span className="font-medium text-foreground/95">All systems operational</span>
          <span className="ml-auto text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Updated moments ago</span>
        </div>
        <div className="mt-4 divide-y divide-white/[0.05]">
          {SERVICES.map((s) => (
            <div key={s.name} className="flex items-center justify-between py-3">
              <span className="text-[13px]">{s.name}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.22em] text-emerald-300">
                <CheckCircle2 className="h-3 w-3" /> {s.status}
              </span>
            </div>
          ))}
        </div>
      </div>
      <h2 className="mt-12">Historic uptime</h2>
      <p>We publish 90-day uptime per service once we exit Beta. During Beta, incidents (if any) are disclosed on <a href="/updates">Updates</a> within 24 hours.</p>
      <h2>Incident subscription</h2>
      <p>Email <a href="mailto:status@notcookedjobs.dev">status@notcookedjobs.dev</a> to subscribe. Notifications for major incidents only.</p>
    </MarketingPageShell>
  )
}
