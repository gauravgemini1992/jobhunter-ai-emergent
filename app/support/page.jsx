import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import Link from 'next/link'
import { Mail, MessageSquare, LifeBuoy, Bug, Sparkles } from 'lucide-react'

export const metadata = { title: 'Support · Not Cooked Jobs' }

const CHANNELS = [
  { icon: Mail, title: 'Email', hint: 'For anything private or account-related', to: 'mailto:hello@notcookedjobs.dev', label: 'hello@notcookedjobs.dev' },
  { icon: LifeBuoy, title: 'Help Center', hint: 'Guides + FAQ', to: '/help', label: 'Open Help →' },
  { icon: Bug, title: 'Report a bug', hint: 'We triage every bug within 24h in Beta', to: '/feedback?kind=bug', label: 'Open bug report →' },
  { icon: Sparkles, title: 'Suggest a feature', hint: 'Founding Members votes count 3×', to: '/feedback?kind=feature', label: 'Suggest a feature →' },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="Support" title="We’re here" emphasis="during Beta." tone="gold"
      subtitle="Every Founding Member has a direct line to the team. Pick a channel below — all four go straight to us.">
      <div className="not-prose mt-4 grid gap-3 md:grid-cols-2">
        {CHANNELS.map((c) => (
          <Link key={c.title} href={c.to} className="glass rounded-2xl p-5 hover:border-primary/40 transition">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                <c.icon className="h-4 w-4 text-primary" />
              </div>
              <div className="min-w-0">
                <div className="font-display text-lg leading-tight">{c.title}</div>
                <div className="mt-1 text-[12px] text-muted-foreground">{c.hint}</div>
                <div className="mt-3 text-[12px] text-primary">{c.label}</div>
              </div>
            </div>
          </Link>
        ))}
      </div>
      <h2 className="mt-12">Response times</h2>
      <ul>
        <li>Critical bug: same business day</li>
        <li>Account issue: within 24h</li>
        <li>Feature request: acknowledged within 48h</li>
      </ul>
    </MarketingPageShell>
  )
}
