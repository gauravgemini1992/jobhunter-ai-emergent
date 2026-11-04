import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { BUSINESS } from '@/packages/seo/business'
import Link from 'next/link'
import { Clock, ShieldCheck, MessageSquare, Bug, LifeBuoy } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Support Center',
  description: 'How to get help with the AI Career Operating System — response times, categories, workflow, and where to reach the team.',
  alternates: { canonical: '/support' },
  openGraph: { title: 'Support · Not Cooked Jobs', description: 'Every ticket gets a reply. Here\'s our SLA.', url: `${BASE}/support`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Support · Not Cooked Jobs', description: 'Every ticket gets a reply. Here\'s our SLA.', images: ['/og-default.png'] },
  keywords: ['support', 'sla', 'response time', 'help', 'notcookedjobs support'],
}

const SLAS = [
  { label: 'Security', hours: '4 hours', color: 'text-red-300' },
  { label: 'P0 bug (blocks a career decision)', hours: 'Same day', color: 'text-primary' },
  { label: 'Founding Member ticket', hours: '8 business hours', color: 'text-primary' },
  { label: 'General support', hours: '24 business hours', color: 'text-foreground/85' },
  { label: 'Feature request', hours: 'Reviewed monthly', color: 'text-muted-foreground' },
]

const CATEGORIES = [
  { key: 'bug',      label: 'Bug',       text: 'Something is broken or wrong. Include screenshot + URL + steps to reproduce.' },
  { key: 'access',   label: 'Access',    text: 'Sign-in issue, verification email missing, cannot open a page.' },
  { key: 'billing',  label: 'Billing',   text: 'Refund, invoice, subscription question. Include registered email + reference.' },
  { key: 'security', label: 'Security',  text: 'Suspected vulnerability, account compromise, or data exposure. Never post publicly.' },
  { key: 'feature',  label: 'Feature',   text: 'Idea or wishlist. Founding Members get 3× vote weight on the public roadmap.' },
  { key: 'feedback', label: 'Feedback',  text: 'Everything else — rolled up weekly and shared with the whole team.' },
]

const FAQ = [
  { q: 'Is there in-app chat during Beta?', a: 'No. Every request goes through email so nothing is lost. Chat lands after Beta.' },
  { q: 'Who reads my ticket?', a: 'A human. During Beta one of the founders reviews every Founding Member ticket personally.' },
  { q: 'Where can I see current status?', a: 'Live at /status. Incident history and 90-day uptime open post-Beta.' },
]

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Support', href: '/support' }]} />
      <FAQJsonLd faqs={FAQ} />
      <MarketingPageShell eyebrow="Support Center" title="A reply." emphasis="With a clear time on it." tone="purple"
        subtitle="Support without ambiguity. Every category has an SLA. Every ticket is labelled within one business hour.">
        <div className="not-prose glass rounded-3xl p-6 mt-4">
          <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Response times</div>
          <div className="mt-4 divide-y divide-white/[0.05]">
            {SLAS.map((s) => (
              <div key={s.label} className="flex items-center justify-between py-3 text-[13px]">
                <span className="text-foreground/85">{s.label}</span>
                <span className={`inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] ${s.color}`}><Clock className="h-3 w-3" />{s.hours}</span>
              </div>
            ))}
          </div>
        </div>

        <h2>Support categories</h2>
        <div className="not-prose grid gap-3 md:grid-cols-2">
          {CATEGORIES.map((c) => (
            <div key={c.key} className="glass rounded-2xl p-5">
              <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">{c.label}</div>
              <p className="mt-2 text-[13px] text-muted-foreground">{c.text}</p>
            </div>
          ))}
        </div>

        <h2>Support workflow</h2>
        <ol>
          <li>Send a message to the channel that fits (see <Link href="/contact">/contact</Link>).</li>
          <li>Ticket is labelled within one business hour.</li>
          <li>Reply lands within the SLA above.</li>
          <li>Founding Members are prioritised; one founder replies personally.</li>
          <li>Weekly voice-of-user review clusters top themes into product decisions.</li>
        </ol>

        <h2>Support hours</h2>
        <p>{BUSINESS.policy.supportHours} during Beta. Security incidents are 24/7.</p>

        <h2>Support status</h2>
        <p>Live system status: <Link href="/status">/status</Link>. Recent releases: <Link href="/changelog">/changelog</Link>. Incident disclosures during Beta: <Link href="/updates">/updates</Link>.</p>

        <h2>Common questions</h2>
        <ul>{FAQ.map(f => (<li key={f.q}><strong>{f.q}</strong> {f.a}</li>))}</ul>

        <div className="not-prose mt-8 flex flex-wrap gap-3">
          <Link href="/help" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 hover:border-primary/40 transition"><LifeBuoy className="h-3.5 w-3.5" />Help Center</Link>
          <Link href="/contact" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] rounded-full border border-primary/40 bg-primary/10 text-primary px-4 py-2"><MessageSquare className="h-3.5 w-3.5" />Contact us</Link>
          <a href="mailto:security@notcookedjobs.com" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 hover:border-primary/40 transition"><ShieldCheck className="h-3.5 w-3.5" />Report security issue</a>
          <a href="mailto:support@notcookedjobs.com?subject=Bug%20Report" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 hover:border-primary/40 transition"><Bug className="h-3.5 w-3.5" />Report a bug</a>
        </div>
      </MarketingPageShell>
    </>
  )
}
