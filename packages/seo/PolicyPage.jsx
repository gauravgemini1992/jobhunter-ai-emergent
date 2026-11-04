// Draws a policy document from packages/seo/policies/*.js in the marketing look: a hero with the title, the date and the reading time,
// a row of "at a glance" cards, a contents list that follows the reader, the sections, a questions box and links to the other policies.
//
// Server component. The text is data, and the only inline markup it can hold is **bold** and [label](href); both are turned
// into React elements by policies/markup.js (never into an HTML string), and a link is only drawn when its address passes
// isSafeHref(). So there is no way for policy text to inject markup.
//
// All the words are drawn by the server and are always visible. The interactive parts (the reading bar, the contents list that
// follows the reader, copy buttons, the pointer light on cards) live in PageChrome.jsx and only add behaviour on top.
import { Fragment } from 'react'
import Link from 'next/link'
import {
  ArrowRight, BadgeCheck, Bot, ChevronDown, Clock, Cookie, CreditCard, Eye, FileText, Globe, Info, Lock, Mail, MessagesSquare, RotateCcw, Scale,
  ScrollText, ShieldCheck, Sparkles, Trash2, User, Video, Wifi, Zap,
} from 'lucide-react'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { BreadcrumbJsonLd } from '@/packages/seo/JsonLd'
import { BUSINESS } from '@/packages/seo/business'
import { parseInline, stripInline, isSafeHref, blocksToPlain } from '@/packages/seo/policies/markup'
import { GLANCE_ICONS } from '@/packages/seo/policies/_shared'
import { BackToTop, CopyButton, ReadingProgress, ScrollSpyToc, Spotlight } from '@/packages/seo/PageChrome'

// ---------------------------------------------------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------------------------------------------------

// The root layout adds " · Not Cooked Jobs" to every title, so the title here is only the name of the page.
export function policyMetadata(policy, { description } = {}) {
  const path = `/${policy.slug}`
  const text = description || policy.summary
  const base = process.env.NEXT_PUBLIC_BASE_URL || BUSINESS.siteUrl
  return {
    title: policy.title,
    description: text,
    alternates: { canonical: path },
    openGraph: { title: `${policy.title} · ${BUSINESS.brand}`, description: text, url: `${base}${path}`, siteName: BUSINESS.brand, type: 'website', images: ['/og-default.png'] },
    // A page's own object replaces the layout's for each key it sets, and a page that sets no `twitter` shows the home page's card when it is
    // shared on X. This is the same card as the layout's, with this page's title and description. The picture is named again here because the
    // layout's picture goes with the layout's object.
    twitter: { card: 'summary_large_image', title: `${policy.title} · ${BUSINESS.brand}`, description: text, images: ['/og-default.png'] },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Inline text
// ---------------------------------------------------------------------------------------------------------------------

function PolicyLink({ href, children }) {
  if (!isSafeHref(href)) return <>{children}</>
  if (href.startsWith('/')) return <Link href={href}>{children}</Link>
  if (href.startsWith('mailto:')) return <a href={href}>{children}</a>
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
}

export function Inline({ text }) {
  return parseInline(text).map((token, i) => {
    if (token.type === 'bold') return <strong key={i}>{token.text}</strong>
    if (token.type === 'link') return <PolicyLink key={i} href={token.href}>{token.label}</PolicyLink>
    return <Fragment key={i}>{token.text}</Fragment>
  })
}

// The look of the text inside a section or an answer. Paragraphs and lists stop at 76 characters wide (ch) however wide the card is,
// because the page container is up to 1400px and a line of 120 characters is tiring to read. Tables are not capped: they need the room.
export const PROSE = 'text-[14px] leading-relaxed text-foreground/85 [&_p]:max-w-[76ch] [&_ul]:max-w-[76ch] [&_ol]:max-w-[76ch] [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_li]:leading-relaxed [&_strong]:text-primary [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:opacity-80'

// ---------------------------------------------------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------------------------------------------------

// A real table on wide screens. On a phone each row becomes a small card with the column name above each value, so
// nothing needs sideways scrolling.
function PolicyTable({ head, rows }) {
  return (
    <div className="my-2 overflow-hidden rounded-2xl border border-white/10 bg-black/20">
      <table className="w-full border-collapse text-left text-[13px] leading-relaxed" role="table">
        <thead className="hidden bg-white/[0.05] text-[10px] uppercase tracking-[0.2em] text-muted-foreground md:table-header-group">
          <tr role="row">
            {head.map((h, i) => (
              <th key={i} scope="col" role="columnheader" className="px-4 py-3 font-medium"><Inline text={h} /></th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/10">
          {rows.map((row, ri) => (
            <tr key={ri} role="row" className="block px-4 py-3 transition-colors hover:bg-white/[0.03] md:table-row md:p-0">
              {row.map((cell, ci) => (
                <td
                  key={ci}
                  role="cell"
                  data-label={stripInline(head[ci])}
                  className={`block py-1 align-top before:mb-0.5 before:block before:text-[10px] before:uppercase before:tracking-[0.2em] before:text-muted-foreground before:content-[attr(data-label)] md:table-cell md:px-4 md:py-3 md:before:hidden ${ci === 0 ? 'font-medium text-foreground' : ''}`}
                >
                  <Inline text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function PolicyBlock({ block }) {
  switch (block.type) {
    case 'p':
      return <p><Inline text={block.text} /></p>
    case 'ul':
      return <ul>{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ul>
    case 'ol':
      return <ol>{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ol>
    case 'table':
      return <PolicyTable head={block.head} rows={block.rows} />
    default:
      return null
  }
}

// A section card: its number, a heading that can be linked to (the h2 of the section) and its content.
export function PolicyCard({ id, number, heading, children, className = '' }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className={`spot group relative scroll-mt-28 rounded-3xl border border-white/10 bg-white/[0.025] p-6 transition-colors duration-300 hover:border-primary/25 md:p-8 ${className}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          {number ? <div aria-hidden="true" className="text-[10px] uppercase tracking-[0.34em] text-primary/70">{String(number).padStart(2, '0')}</div> : null}
          <h2 id={`${id}-heading`} className="mt-1.5 font-display text-2xl leading-tight text-foreground/95 md:text-[1.75rem]">{heading}</h2>
        </div>
        <a
          href={`#${id}`}
          aria-label={`Link to the section: ${heading}`}
          className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/10 text-sm text-muted-foreground opacity-0 !no-underline transition hover:border-primary/40 hover:!text-primary focus-visible:opacity-100 group-hover:opacity-100"
        >
          <span aria-hidden="true">#</span>
        </a>
      </div>
      <div className={`mt-4 space-y-4 ${PROSE}`}>{children}</div>
    </section>
  )
}

export function PolicySections({ sections, firstNumber = 1 }) {
  return (sections || []).map((section, index) => (
    <PolicyCard key={section.id} id={section.id} number={index + firstNumber} heading={stripInline(section.heading)}>
      {section.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
    </PolicyCard>
  ))
}

// One question and its answer as a <details> element: it works without JavaScript, the answer is in the page for search engines, and
// the question (the h3) is always visible. FaqControls (PageChrome.jsx) opens the one named in the address and adds "Open all".
export function FaqItem({ id, question, children }) {
  return (
    <details id={id} className="faq-item scroll-mt-28 rounded-2xl border border-white/10 bg-black/20 transition-colors duration-300 hover:border-white/20 open:border-primary/30 open:bg-primary/[0.03]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-5 py-4 [&::-webkit-details-marker]:hidden">
        <h3 className="font-display text-lg leading-snug text-foreground/95 md:text-xl">{question}</h3>
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/12 text-primary">
          <ChevronDown className="faq-chevron h-4 w-4" />
        </span>
      </summary>
      <div className={`space-y-3 px-5 pb-5 ${PROSE}`}>{children}</div>
    </details>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Page furniture
// ---------------------------------------------------------------------------------------------------------------------

const GLANCE_ICON = {
  user: User, bot: Bot, card: CreditCard, scale: Scale, lock: Lock, clock: Clock, mail: Mail, shield: ShieldCheck, video: Video, trash: Trash2,
  cookie: Cookie, undo: RotateCcw, zap: Zap, globe: Globe, check: BadgeCheck, file: FileText, info: Info, eye: Eye, wifi: Wifi,
}
// The names the policy text may use are listed in policies/_shared.js (and the content test); every one must have a drawing.
for (const name of GLANCE_ICONS) {
  if (!GLANCE_ICON[name]) throw new Error(`PolicyPage.jsx has no icon for the at-a-glance name "${name}"`)
}

const HERO_ICON = {
  terms: ScrollText, privacy: ShieldCheck, refund: RotateCcw, shipping: Zap, cookies: Cookie, contact: MessagesSquare, pricing: Sparkles,
  'video-interview': Video,
}

// About how long the page takes to read, from its own words.
export function readingMinutes(policy) {
  const words = (policy.sections || [])
    .map((s) => `${s.heading} ${blocksToPlain(s.blocks)}`)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length
  return Math.max(1, Math.round(words / 200))
}

// "Terms of Service" -> ["Terms of", "Service"]: the last word is shown in italics, like the other marketing pages.
function splitTitle(title, emphasis) {
  if (emphasis) return [title, emphasis]
  const words = title.split(' ')
  if (words.length < 2) return [title, '']
  return [words.slice(0, -1).join(' '), words[words.length - 1]]
}

// The page background, the header, the footer, the reading bar and the "back to top" button.
export function PolicyFrame({ children, progress = true }) {
  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#050308] text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(45% 38% at 18% 6%, rgba(245,201,123,0.11) 0%, transparent 62%), radial-gradient(38% 34% at 88% 14%, rgba(168,139,250,0.11) 0%, transparent 62%), radial-gradient(40% 30% at 50% 100%, rgba(108,76,224,0.08) 0%, transparent 70%)' }}
      />
      <div className="relative z-10">
        {progress ? <ReadingProgress /> : null}
        <MarketingHeader />
        {children}
        <MarketingFooter />
        <BackToTop />
      </div>
    </div>
  )
}

// The small rounded labels under a page title ("Last updated", "7 min read"). Exported so the Pricing page draws its own the same way.
export const CHIP = 'inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-[0.18em] text-muted-foreground'

export function PolicyHero({ slug, eyebrow, title, emphasis, summary, updated, minutes, sections, extra }) {
  const Icon = HERO_ICON[slug] || FileText
  return (
    <header className="relative pt-12 md:pt-20">
      <div className="grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <div className="ncj-rise inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
            <Sparkles className="h-3 w-3" aria-hidden="true" /> {eyebrow}
          </div>
          <h1 className="ncj-rise mt-7 font-display text-4xl leading-[1.02] md:text-6xl" style={{ '--d': '0.08s' }}>
            <span className="text-gold-gradient">{title}</span>{' '}
            {emphasis ? <span className="italic text-foreground/95">{emphasis}</span> : null}
          </h1>
          <p className="ncj-rise mt-6 max-w-2xl text-[15px] leading-relaxed text-muted-foreground" style={{ '--d': '0.16s' }}>{summary}</p>
          <div className="ncj-rise mt-6 flex flex-wrap items-center gap-2.5" style={{ '--d': '0.24s' }}>
            {updated ? <span className={CHIP}><Clock className="h-3 w-3 text-primary" aria-hidden="true" /> Last updated · {updated}</span> : null}
            {minutes ? <span className={CHIP}>{minutes} min read</span> : null}
            {sections ? <span className={CHIP}>{sections} sections</span> : null}
            {extra || null}
          </div>
        </div>
        {/* The two rings move by sliding their dashes along the circle (stroke-dashoffset), never by rotating a box: a turned box has a
            larger bounding rectangle than the ring inside it and would poke out past the edge of a narrow screen as it turns. */}
        <div aria-hidden="true" className="relative hidden h-52 w-52 place-items-center md:grid lg:h-60 lg:w-60">
          <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full">
            <circle cx="50" cy="50" r="49" fill="none" stroke="rgba(245,201,123,0.22)" strokeWidth="0.5" />
            <circle cx="50" cy="50" r="49" fill="none" stroke="rgba(245,201,123,0.85)" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="0.01 38.49" className="ncj-dash-fwd" />
            <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(168,139,250,0.4)" strokeWidth="0.6" strokeDasharray="1.5 3.5" className="ncj-dash-back" />
          </svg>
          <span className="ncj-pulse-ring absolute inset-0 rounded-full border border-primary/30" />
          <div className="ncj-float glass glow-gold grid h-24 w-24 place-items-center rounded-[2rem] lg:h-28 lg:w-28">
            <Icon className="h-10 w-10 text-primary lg:h-12 lg:w-12" />
          </div>
        </div>
      </div>
    </header>
  )
}

export function PolicyGlance({ items }) {
  if (!items || !items.length) return null
  return (
    <Spotlight as="ul" aria-label="Key points" className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item, i) => {
        const Icon = GLANCE_ICON[item.icon] || Info
        return (
          <li key={item.title} className="ncj-rise" style={{ '--d': `${0.3 + i * 0.07}s` }}>
            <a
              href={`#${item.to}`}
              className="spot glass group flex h-full flex-col rounded-3xl p-5 !no-underline transition duration-300 hover:border-primary/40"
            >
              <span className="grid h-10 w-10 place-items-center rounded-2xl border border-primary/25 bg-primary/10 transition duration-300 group-hover:scale-105 group-hover:bg-primary/15">
                <Icon className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
              </span>
              <span className="mt-4 block font-display text-xl leading-tight !text-foreground">{item.title}</span>
              <span className="mt-1.5 block text-[12.5px] leading-relaxed !text-muted-foreground">{item.text}</span>
              <span className="mt-auto inline-flex items-center gap-1 pt-4 text-[10.5px] uppercase tracking-[0.2em] !text-primary">
                Read this section <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-1" aria-hidden="true" />
              </span>
            </a>
          </li>
        )
      })}
    </Spotlight>
  )
}

// The contents list. A thin wrapper so the page and the tests keep one name for it.
export function PolicyToc({ sections, label = 'On this page' }) {
  const items = sections.map((section) => ({ id: section.id, label: stripInline(section.heading) }))
  return <ScrollSpyToc items={items} label={label} />
}

export function PolicyContactBox() {
  const { emails, policy } = BUSINESS
  const rows = [
    ['Help with the Service', emails.support],
    ['Billing and refunds', emails.billing],
    ['Privacy and your data', emails.privacy],
  ]
  return (
    <aside aria-label="Questions about this page" className="spot glass relative mt-14 overflow-hidden rounded-[2rem] p-6 md:p-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(55% 90% at 0% 0%, rgba(245,201,123,0.12) 0%, transparent 70%), radial-gradient(45% 80% at 100% 100%, rgba(168,139,250,0.12) 0%, transparent 70%)' }}
      />
      <div className="relative grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:items-center">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[10px] font-medium uppercase tracking-[0.3em] text-primary">
            <Mail className="h-3 w-3" aria-hidden="true" /> Still unsure?
          </div>
          <div className="mt-5 font-display text-3xl leading-tight text-foreground/95">Questions about this page?</div>
          <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground">
            Write to us. We answer email {policy.supportHours}, and reply to most messages within {policy.supportReplyWorkingDays} working days.
          </p>
          <Link href="/contact" className="group mt-5 inline-flex items-center gap-1.5 text-[12px] uppercase tracking-[0.2em] !text-primary !no-underline transition hover:!text-foreground">
            Every address and the Grievance Officer <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" aria-hidden="true" />
          </Link>
        </div>
        <ul className="space-y-3">
          {rows.map(([label, address]) => (
            <li key={address} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-white/10 bg-black/25 px-4 py-3">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{label}</div>
                <a href={`mailto:${address}`} className="mt-0.5 block break-all text-[13.5px] !text-foreground !no-underline transition hover:!text-primary">{address}</a>
              </div>
              <CopyButton text={address} label="Copy" ariaLabel={`Copy the address ${address}`} />
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}

const POLICY_LINKS = [
  { label: 'Terms of Service', href: '/terms', text: 'The rules for using the Service', icon: ScrollText },
  { label: 'Privacy Policy', href: '/privacy', text: 'What we collect, why, and your rights', icon: ShieldCheck },
  { label: 'Refund and Cancellation', href: '/refund', text: 'When you get your money back', icon: RotateCcw },
  { label: 'Shipping and Delivery', href: '/shipping', text: 'How a plan becomes active', icon: Zap },
  { label: 'Cookie Policy', href: '/cookies', text: 'The few cookies we use, and your choice', icon: Cookie },
  { label: 'Pricing', href: '/pricing', text: 'Plans and what each one includes', icon: Sparkles },
  { label: 'Contact', href: '/contact', text: 'Who to write to, and when', icon: MessagesSquare },
]

export function PolicyLinks({ current }) {
  const links = POLICY_LINKS.filter(({ href }) => href !== `/${current}`)
  return (
    <nav aria-label="Other policies" className="mt-14">
      <div className="mb-4 text-[10px] uppercase tracking-[0.3em] text-primary/75">Read next</div>
      <Spotlight as="ul" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {links.map(({ label, href, text, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className="spot glass group flex h-full items-center gap-4 rounded-2xl p-4 !no-underline transition duration-300 hover:border-primary/40">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10 transition duration-300 group-hover:bg-primary/15">
                <Icon className="h-[17px] w-[17px] text-primary" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium !text-foreground">{label}</span>
                <span className="mt-0.5 block text-[12px] leading-snug !text-muted-foreground">{text}</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition duration-300 group-hover:translate-x-1 group-hover:text-primary" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </Spotlight>
    </nav>
  )
}

// The text column. Kept for the pages that draw their own furniture: a comfortable measure for reading, whatever the screen width.
export function PolicyBody({ children }) {
  return <div className="max-w-3xl space-y-5">{children}</div>
}

export default function PolicyPage({ policy, eyebrow = 'Legal', emphasis, children, showContactBox = true }) {
  const [title, emph] = splitTitle(policy.title, emphasis)
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: policy.title, href: `/${policy.slug}` }]} />
      <PolicyFrame>
        <main className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <PolicyHero
            slug={policy.slug}
            eyebrow={eyebrow}
            title={title}
            emphasis={emph}
            summary={policy.summary}
            updated={policy.updated}
            minutes={readingMinutes(policy)}
            sections={policy.sections.length}
          />
          <PolicyGlance items={policy.glance} />
          <div className="mt-14 grid gap-8 lg:grid-cols-[17.5rem_minmax(0,1fr)] lg:items-start lg:gap-12">
            <div className="lg:sticky lg:top-24">
              <PolicyToc sections={policy.sections} />
            </div>
            <article className="min-w-0 space-y-5">
              <PolicySections sections={policy.sections} />
              {children}
            </article>
          </div>
          {showContactBox ? <PolicyContactBox /> : null}
          <PolicyLinks current={policy.slug} />
        </main>
      </PolicyFrame>
    </>
  )
}
