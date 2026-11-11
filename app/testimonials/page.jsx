import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
export const metadata = { title: 'Testimonials', description: 'Early Member feedback about Not Cooked Jobs, published only with the member’s permission.' }

// Until members have agreed to be quoted, this page says so. It used to show six quotes with names and roles; nobody could say whose words they were,
// so they were taken down. Add a quote here only when the member has said, in writing, that we may publish it with the name and role shown.
const QUOTES = []

export default function Page() {
  return (
    <MarketingPageShell eyebrow="Testimonials" title="What Early Members" emphasis="actually say." tone="gold"
      subtitle="We publish a quote only when the member has agreed to it, with the name and role they chose.">
      {QUOTES.length === 0 ? (
        <div className="not-prose mt-4 glass rounded-3xl p-8 border-l-2 border-primary/40">
          <p className="font-display italic text-[18px] leading-relaxed text-foreground/95">No testimonials yet.</p>
          <p className="mt-3 text-[14px] leading-relaxed text-muted-foreground">Not Cooked Jobs is new. When Early Members tell us what the Career OS did for them and say we may publish it, their words will appear here. Until then this page stays empty rather than show quotes we cannot stand behind.</p>
          <p className="mt-3 text-[14px] leading-relaxed text-muted-foreground">Used it and want to share your experience? Email <a href="mailto:support@notcookedjobs.com?subject=Testimonial">support@notcookedjobs.com</a>. You choose the name and role we show, and you can ask us to take it down at any time.</p>
        </div>
      ) : (
        <div className="not-prose mt-4 grid gap-4 md:grid-cols-2">
          {QUOTES.map((t, i) => (
            <blockquote key={i} className="glass rounded-3xl p-6 border-l-2 border-primary/40">
              <p className="font-display italic text-[16px] leading-relaxed text-foreground/95">“{t.q}”</p>
              <div className="mt-4 flex items-center gap-3 text-[12px]">
                <div className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-primary/30 to-secondary/30 font-medium text-primary">{t.a[0]}</div>
                <div><div className="font-medium">{t.a}</div><div className="text-muted-foreground">{t.role}</div></div>
              </div>
            </blockquote>
          ))}
        </div>
      )}
    </MarketingPageShell>
  )
}
