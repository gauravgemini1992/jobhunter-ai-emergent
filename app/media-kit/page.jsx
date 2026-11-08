import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { FROM_PRICE } from '@/packages/seo/pricing-copy'
import Link from 'next/link'
import { Download, Palette, Image as ImageIcon, FileText } from 'lucide-react'
import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'Media Kit', description: 'Press kit for Not Cooked Jobs: boilerplate, brand assets and key facts for journalists, bloggers and Product Hunt curators.' })

export default function Page() {
  return (
    <MarketingPageShell eyebrow="Media Kit" title="Press," emphasis="assets, and boilerplate." tone="gold"
      subtitle="Everything a journalist, blogger, or Product Hunt curator needs.">
      <h2>Boilerplate</h2>
      <blockquote className="not-prose glass rounded-2xl p-5 text-[14px] leading-relaxed text-foreground/90 border-l-2 border-primary/40">
        Not Cooked Jobs is the world’s first AI Career Operating System. It unifies resume intelligence, ATS scoring, career roadmapping, interview coaching, application tracking and offer negotiation into one cinematic, personalised platform. Free to start.
      </blockquote>

      <h2>Fast facts</h2>
      <ul>
        <li>Category: AI Career Operating System</li>
        <li>Founded: 2025</li>
        <li>Status: Live. Early Members get a thank-you label on their profile</li>
        <li>Pricing: a Free plan, and paid plans from {FROM_PRICE} a month (see <Link href="/pricing">Pricing</Link>)</li>
        <li>Tech: Next.js 15 · React 19 · MongoDB · Clerk · provider-agnostic AI adapters</li>
      </ul>

      <h2>Assets</h2>
      <div className="not-prose mt-2 grid gap-3 md:grid-cols-2">
        {[
          { icon: ImageIcon, l: 'Logo — Gold Mandala',     hint: 'SVG · PNG · Light + Dark' },
          { icon: Palette,    l: 'Colour palette',          hint: 'Midnight-navy · Gold · Electric purple' },
          { icon: FileText,   l: 'Product one-pager',        hint: 'PDF (1 page)' },
          { icon: ImageIcon, l: 'Homepage screenshots',      hint: 'PNG · 1440×900' },
        ].map((a) => (
          <div key={a.l} className="glass rounded-2xl p-5 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><a.icon className="h-4 w-4 text-primary" /></div>
              <div><div className="font-medium">{a.l}</div><div className="text-[11px] text-muted-foreground">{a.hint}</div></div>
            </div>
            <Link href="mailto:press@notcookedjobs.com?subject=Media%20kit%20request" className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary"><Download className="h-3 w-3" /> Request</Link>
          </div>
        ))}
      </div>

      <h2>Press contact</h2>
      <p><a href="mailto:press@notcookedjobs.com">press@notcookedjobs.com</a></p>
    </MarketingPageShell>
  )
}
