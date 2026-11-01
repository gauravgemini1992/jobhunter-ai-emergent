import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { PolicyBlock, PolicyBody, PolicySections, PolicyLinks, policyMetadata } from '@/packages/seo/PolicyPage'
import { faqFromSections, stripInline } from '@/packages/seo/policies/markup'
import contact from '@/packages/seo/policies/contact'
import { Mail, ShieldCheck, Building2, Handshake, Newspaper, LifeBuoy, CreditCard, Scale, Lock, Clock } from 'lucide-react'

// The text of this page lives in packages/seo/policies/contact.js; the addresses and reply times come from business.js.
export const metadata = policyMetadata(contact, {
  description: 'How to reach Not Cooked Jobs by email: support, billing and refunds, privacy requests, the Grievance Officer, security reports, teams, partnerships and press.',
})

const ICONS = {
  support: LifeBuoy,
  billing: CreditCard,
  privacy: ShieldCheck,
  grievance: Scale,
  security: Lock,
  teams: Building2,
  partners: Handshake,
  press: Newspaper,
  general: Mail,
}

const EARLY = ['support-hours', 'before-you-write']

export default function Page() {
  const early = contact.sections.filter((s) => EARLY.includes(s.id))
  const late = contact.sections.filter((s) => !EARLY.includes(s.id))
  const faqs = faqFromSections(contact.faq)
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Contact', href: '/contact' }]} />
      <FAQJsonLd faqs={faqs} />
      <MarketingPageShell eyebrow="Contact" title="Contact" emphasis="us." tone="gold" updated={contact.updated} subtitle={contact.summary}>
        <ul aria-label="Contact channels" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 !list-none !pl-0 [&>li]:!mt-0">
          {contact.channels.map((c) => {
            const Icon = ICONS[c.icon] || Mail
            return (
              <li key={c.email} className="!pl-0">
                <a
                  href={`mailto:${c.email}`}
                  className="group glass block h-full rounded-3xl p-6 transition hover:border-primary/40 !text-foreground !no-underline"
                >
                  <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                    <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                  </div>
                  <div className="mt-5 font-display text-xl leading-tight">{c.label}</div>
                  <div className="mt-1 break-all font-mono text-[12px] text-muted-foreground">{c.email}</div>
                  <div className="mt-3 inline-flex items-start gap-1.5 text-[10px] uppercase tracking-[0.2em] text-primary">
                    <Clock className="mt-px h-3 w-3 shrink-0" aria-hidden="true" /> <span>{c.reply}</span>
                  </div>
                  <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">{c.who}</p>
                </a>
              </li>
            )
          })}
        </ul>

        <PolicyBody>
          <PolicySections sections={early} />

          <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-24 space-y-4">
            <h2 id="faq-heading">Frequently asked questions</h2>
            <div className="space-y-6">
              {contact.faq.map((item) => (
                <div key={item.id} id={item.id} className="scroll-mt-24">
                  <h3>{stripInline(item.heading)}</h3>
                  {item.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
                </div>
              ))}
            </div>
          </section>

          <PolicySections sections={late} />
          <PolicyLinks current="contact" />
        </PolicyBody>
      </MarketingPageShell>
    </>
  )
}
