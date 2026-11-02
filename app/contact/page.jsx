import Link from 'next/link'
import { Mail, ShieldCheck, Building2, Handshake, Newspaper, LifeBuoy, CreditCard, Scale, Lock, Clock, ArrowUpRight } from 'lucide-react'
import { BreadcrumbJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { BUSINESS } from '@/packages/seo/business'
import { PolicyBlock, PolicyCard, PolicyFrame, PolicyHero, PolicyLinks, PolicySections, FaqItem, policyMetadata } from '@/packages/seo/PolicyPage'
import { CopyButton, DeskStatus, FaqControls, ScrollSpyToc, Spotlight } from '@/packages/seo/PageChrome'
import { faqFromSections, stripInline } from '@/packages/seo/policies/markup'
import contact from '@/packages/seo/policies/contact'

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

// "Monday to Friday, 09:00 to 19:00 IST" -> [9, 19], so the "inside our desk hours" light follows business.js.
function deskHours() {
  const found = /(\d{2}):\d{2}\s+to\s+(\d{2}):\d{2}/.exec(BUSINESS.policy.supportHours || '')
  return found ? [Number(found[1]), Number(found[2])] : [9, 19]
}

export default function Page() {
  const early = contact.sections.filter((s) => EARLY.includes(s.id))
  const late = contact.sections.filter((s) => !EARLY.includes(s.id))
  const faqs = faqFromSections(contact.faq)
  const [from, to] = deskHours()
  const tocItems = [
    ...early.map((s) => ({ id: s.id, label: stripInline(s.heading) })),
    { id: 'faq', label: 'Frequently asked questions' },
    ...late.map((s) => ({ id: s.id, label: stripInline(s.heading) })),
  ]
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Contact', href: '/contact' }]} />
      <FAQJsonLd faqs={faqs} />
      <PolicyFrame progress={false}>
        <main className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <PolicyHero
            slug="contact"
            eyebrow="Contact"
            title="Contact"
            emphasis="us."
            summary={contact.summary}
            updated={contact.updated}
            extra={<DeskStatus fromHour={from} toHour={to} />}
          />

          <Spotlight as="ul" aria-label="Contact channels" className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {contact.channels.map((c, i) => {
              const Icon = ICONS[c.icon] || Mail
              return (
                <li key={c.email} className="spot glass ncj-rise group relative flex flex-col rounded-3xl p-6 transition duration-300 hover:border-primary/40" style={{ '--d': `${0.1 + i * 0.05}s` }}>
                  <div className="flex items-start justify-between">
                    <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10 transition duration-300 group-hover:scale-105 group-hover:bg-primary/15">
                      <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-muted-foreground transition duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden="true" />
                  </div>
                  <div className="mt-5 font-display text-xl leading-tight">{c.label}</div>
                  <a
                    href={`mailto:${c.email}`}
                    className="mt-1 break-all font-mono text-[12px] !text-muted-foreground !no-underline transition after:absolute after:inset-0 after:rounded-3xl after:content-[''] group-hover:!text-foreground"
                  >
                    {c.email}
                  </a>
                  <div className="mt-3 inline-flex items-start gap-1.5 text-[10px] uppercase tracking-[0.2em] text-primary">
                    <Clock className="mt-px h-3 w-3 shrink-0" aria-hidden="true" /> <span>{c.reply}</span>
                  </div>
                  <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">{c.who}</p>
                  <div className="relative z-10 mt-auto pt-5">
                    <CopyButton text={c.email} label="Copy address" ariaLabel={`Copy the address ${c.email}`} />
                  </div>
                </li>
              )
            })}
          </Spotlight>

          <div className="mt-14 grid gap-8 lg:grid-cols-[17.5rem_minmax(0,1fr)] lg:items-start lg:gap-12">
            <div className="lg:sticky lg:top-24">
              <ScrollSpyToc items={tocItems} label="On this page" />
            </div>
            <article className="min-w-0 space-y-5">
              <PolicySections sections={early} />

              <PolicyCard id="faq" number={early.length + 1} heading="Frequently asked questions">
                <FaqControls scope="faq" className="!justify-start" />
                <div className="space-y-3">
                  {contact.faq.map((item) => (
                    <FaqItem key={item.id} id={item.id} question={stripInline(item.heading)}>
                      {item.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
                    </FaqItem>
                  ))}
                </div>
              </PolicyCard>

              <PolicySections sections={late} firstNumber={early.length + 2} />
            </article>
          </div>

          <div className="mt-10 text-center text-[13px] text-muted-foreground">
            Looking for plans and prices? <Link href="/pricing" className="text-primary underline underline-offset-4 hover:opacity-80">See the Pricing page</Link>.
          </div>
          <PolicyLinks current="contact" />
        </main>
      </PolicyFrame>
    </>
  )
}
