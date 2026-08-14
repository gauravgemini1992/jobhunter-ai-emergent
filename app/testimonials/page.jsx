import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
export const metadata = { title: 'Testimonials · Not Cooked Jobs', description: 'What Founding Members say about the AI Career Operating System.' }

const QUOTES = [
  { q: 'The ATS explanations alone paid for a career coach. I actually understand why my resume was failing.', a: 'Maya R.', role: 'Senior PM · SF' },
  { q: 'It’s the first AI tool that felt like it saw the whole picture instead of one slice.',                 a: 'Kenji T.', role: 'Data Scientist · Berlin' },
  { q: 'I rehearsed with the coach three times before my Anthropic loop. Nine rubrics, real scores, no fluff.', a: 'Priya M.', role: 'ML Engineer · Bangalore' },
  { q: 'The offer negotiator caught me leaving $30k on the table. Ten minutes of work.',                        a: 'Alex C.',  role: 'Head of Data · NYC' },
  { q: 'Cinematic UI, but the substance is deeper than anything I’ve used in five job hunts.',                 a: 'Sam L.',   role: 'Founder · Remote' },
  { q: 'The daily brief replaced three of my dashboards. I open one tab now.',                                  a: 'Jordan D.',role: 'Staff Engineer · Toronto' },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="Testimonials" title="What Founding Members" emphasis="actually say." tone="gold"
      subtitle="Curated from Beta feedback. Names and roles used with permission.">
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
    </MarketingPageShell>
  )
}
