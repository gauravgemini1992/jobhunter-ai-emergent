import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { Sparkles } from 'lucide-react'
import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'Updates', description: 'Product updates from Not Cooked Jobs: what has shipped in the AI career operating system, newest first.' })

const UPDATES = [
  { d: 'June 24, 2025', tag: 'Cinematic', title: 'Career Health System live', body: 'Unified 0–100 score now visible in Topbar and Sidebar. Consumes existing hero-brief.' },
  { d: 'June 22, 2025', tag: 'Trust',     title: 'Trust Center foundation shipped', body: 'AI Transparency, Responsible AI, Security, How-AI-Works, Data Retention.' },
  { d: 'June 20, 2025', tag: 'Marketing', title: 'Public Demo Mode', body: '7-tab interactive product tour. Zero signup. Realistic sample data.' },
  { d: 'June 18, 2025', tag: 'UX',        title: 'Founding Member Beta positioning', body: 'Pricing redesign — exclusive, not free. Payment code path preserved for post-Beta.' },
  { d: 'June 16, 2025', tag: 'UX',        title: 'Wave 1 cinematic UI coverage', body: 'Every workspace wrapped in cinematic Room primitives.' },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="Updates" title="Everything we’ve" emphasis="shipped this month." tone="gold"
      subtitle="We build in the open. This is the running log.">
      <div className="not-prose mt-4 space-y-3">
        {UPDATES.map((u, i) => (
          <div key={i} className="glass rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="h-3 w-3 text-primary" />
              <span className="text-[10px] uppercase tracking-[0.22em] text-primary/80">{u.tag}</span>
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">· {u.d}</span>
            </div>
            <div className="font-display text-lg leading-tight">{u.title}</div>
            <p className="mt-2 text-[13px] text-muted-foreground leading-relaxed">{u.body}</p>
          </div>
        ))}
      </div>
      <h2 className="mt-12">Subscribe</h2>
      <p>Monthly digest of what shipped and what’s coming next. Email <a href="mailto:hello@notcookedjobs.com?subject=subscribe">hello@notcookedjobs.com</a> with subject “subscribe”.</p>
    </MarketingPageShell>
  )
}
