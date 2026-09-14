import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'
import { Mail, ShieldCheck, Building2, Handshake, Newspaper, Bug, Sparkles, MessageSquare, Twitter, Linkedin, Clock } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Contact Not Cooked Jobs · Support, Security, Partnerships, Media',
  description: 'Reach the Not Cooked Jobs team. Product support, security disclosures, partnerships, press, bug reports, and feature requests — each with a clear response time.',
  alternates: { canonical: '/contact' },
  openGraph: { title: 'Contact · Not Cooked Jobs', description: 'Every message gets a reply.', url: `${BASE}/contact`, siteName: 'Not Cooked Jobs', type: 'website' },
  twitter: { card: 'summary_large_image', title: 'Contact · Not Cooked Jobs' },
  keywords: ['contact notcookedjobs', 'career os support', 'security disclosure', 'partnerships', 'press'],
}

const CHANNELS = [
  { icon: MessageSquare, label: 'Product Support',       email: 'support@notcookedjobs.com',       sla: 'Reply within 24 business hours · Founding Members within 8h',       who: 'Bugs, access issues, billing questions, account help.' },
  { icon: ShieldCheck,   label: 'Security Disclosure',   email: 'security@notcookedjobs.com',      sla: 'Acknowledged within 4 hours · First response within 24 hours',      who: 'Report vulnerabilities, suspected data exposure, or account compromise.' },
  { icon: Building2,     label: 'Enterprise & Teams',    email: 'teams@notcookedjobs.com',         sla: 'Reply within 2 business days',                                      who: 'Team plans, SSO, admin console, roll-outs for bootcamps or universities.' },
  { icon: Handshake,     label: 'Partnerships',          email: 'partners@notcookedjobs.com',      sla: 'Reply within 3 business days',                                      who: 'Distribution, integrations, co-marketing, revenue-share proposals.' },
  { icon: Newspaper,     label: 'Media & Press',         email: 'press@notcookedjobs.com',         sla: 'Reply within 24 hours for time-sensitive requests',                 who: 'Interviews, quotes, boilerplate, media assets, launch coverage.' },
  { icon: Bug,           label: 'Bug Report',            email: 'support@notcookedjobs.com?subject=Bug%20Report', sla: 'Triaged within 24 hours · P0 fixed same day',              who: 'Broken flow, incorrect output, unexpected error. Include screenshot + URL.' },
  { icon: Sparkles,      label: 'Feature Request',       email: 'hello@notcookedjobs.com?subject=Feature%20Request', sla: 'Reviewed monthly and voted at 3× by Founding Members',           who: 'Ideas, wishlist items, or roadmap suggestions.' },
  { icon: Mail,          label: 'General',               email: 'hello@notcookedjobs.com',         sla: 'Reply within 24 business hours',                                    who: 'Anything else — we read every message.' },
]

const FAQ = [
  { q: 'When are your support hours?', a: 'Mon–Fri, 09:00–19:00 IST during Beta. Emergencies (security, outages) are covered 24/7 via the Security channel.' },
  { q: 'How fast do you respond?', a: 'General support within 24 business hours. Founding Members within 8. Security disclosures acknowledged within 4 hours around the clock.' },
  { q: 'Is there a chat or phone number?', a: 'Not during Beta. Every request goes through email so nothing gets lost. Post-Beta we\'ll add in-app chat.' },
  { q: 'Can I request a feature?', a: 'Yes — use the Feature Request channel above or vote on the public roadmap at /product-roadmap. Founding Members get 3× vote weight.' },
  { q: 'How do I report a security issue?', a: 'Email security@notcookedjobs.com. Do not post publicly. We follow responsible disclosure and acknowledge within 4 hours.' },
]

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Contact', href: '/contact' }]} />
      <FAQJsonLd faqs={FAQ} />
      <MarketingPageShell eyebrow="Contact" title="Every message" emphasis="gets a reply." tone="gold"
        subtitle="Pick the channel that matches your ask. Each one lists the expected response time so you always know what to expect.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {CHANNELS.map((c) => (
            <a key={c.label} href={`mailto:${c.email}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                <c.icon className="h-5 w-5 text-primary" />
              </div>
              <div className="mt-5 font-display text-xl leading-tight">{c.label}</div>
              <div className="mt-1 font-mono text-[12px] text-muted-foreground break-all">{c.email}</div>
              <div className="mt-3 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.24em] text-primary"><Clock className="h-3 w-3" /> {c.sla}</div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">{c.who}</p>
            </a>
          ))}
        </div>

        <h2>Support workflow</h2>
        <ol>
          <li>You send us a message via the channel that matches your ask.</li>
          <li>We label the ticket within 1 business hour (<code>bug</code>, <code>feature</code>, <code>billing</code>, <code>access</code>, <code>feedback</code>, <code>security</code>).</li>
          <li>You get a reply within the SLA shown above.</li>
          <li>Founding Members are prioritised, and one of the founders replies personally during Beta.</li>
          <li>Every resolved case rolls up into our weekly <em>voice-of-user</em> review that shapes the roadmap.</li>
        </ol>

        <h2>Support hours</h2>
        <p>Monday to Friday, 09:00–19:00 IST (Founding Member Beta). Security incidents are covered 24/7 through the Security channel.</p>

        <h2>Support status</h2>
        <p>Live system status is at <Link href="/status">/status</Link>. Historical incidents post-Beta will publish 90-day rolling uptime. During Beta, incidents (if any) are disclosed on <Link href="/updates">/updates</Link> within 24 hours.</p>

        <h2>Social channels (public)</h2>
        <div className="not-prose flex flex-wrap gap-2 mt-2">
          <a href="https://twitter.com/notcookedjobs" target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition inline-flex items-center gap-1.5"><Twitter className="h-3 w-3" />X</a>
          <a href="https://www.linkedin.com/company/notcookedjobs" target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition inline-flex items-center gap-1.5"><Linkedin className="h-3 w-3" />LinkedIn</a>
        </div>

        <h2>Frequently asked</h2>
        <ul>{FAQ.map(f => (<li key={f.q}><strong>{f.q}</strong> {f.a}</li>))}</ul>

        <h2>Legal & policy</h2>
        <p><Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link> · <Link href="/cookies">Cookies</Link> · <Link href="/refund">Refund policy</Link> · <Link href="/accessibility">Accessibility Statement</Link> · <Link href="/trust/responsible-ai">Responsible AI</Link> · <Link href="/trust/security">Security</Link>.</p>
      </MarketingPageShell>
    </>
  )
}
