// Draws a policy document from packages/seo/policies/*.js in the marketing look: heading, "Last updated" line, a
// table of contents, the sections, a contact box and links to the other policies.
//
// Server component. The text is data, and the only inline markup it can hold is **bold** and [label](href); both are turned
// into React elements by policies/markup.js (never into an HTML string), and a link is only drawn when its address passes
// isSafeHref(). So there is no way for policy text to inject markup.
import { Fragment } from 'react'
import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd } from '@/packages/seo/JsonLd'
import { BUSINESS } from '@/packages/seo/business'
import { parseInline, stripInline, isSafeHref } from '@/packages/seo/policies/markup'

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
    openGraph: { title: `${policy.title} · ${BUSINESS.brand}`, description: text, url: `${base}${path}`, siteName: BUSINESS.brand, type: 'website' },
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

// ---------------------------------------------------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------------------------------------------------

// A real table on wide screens. On a phone each row becomes a small card with the column name above each value, so
// nothing needs sideways scrolling.
function PolicyTable({ head, rows }) {
  return (
    <div className="my-2 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
      <table className="w-full border-collapse text-left text-[13px] leading-relaxed" role="table">
        <thead className="hidden bg-white/[0.04] text-[10px] uppercase tracking-[0.2em] text-muted-foreground md:table-header-group">
          <tr role="row">
            {head.map((h, i) => (
              <th key={i} scope="col" role="columnheader" className="px-4 py-3 font-medium"><Inline text={h} /></th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/10">
          {rows.map((row, ri) => (
            <tr key={ri} role="row" className="block px-4 py-3 md:table-row md:p-0">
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

export function PolicySections({ sections }) {
  return (sections || []).map((section) => (
    <section key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`} className="scroll-mt-24 space-y-4">
      <h2 id={`${section.id}-heading`}>{stripInline(section.heading)}</h2>
      {section.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
    </section>
  ))
}

// ---------------------------------------------------------------------------------------------------------------------
// Page furniture
// ---------------------------------------------------------------------------------------------------------------------

export function PolicyToc({ sections, label = 'On this page' }) {
  return (
    <nav aria-label={label} className="glass rounded-3xl p-5 md:p-6">
      <div className="text-[10px] uppercase tracking-[0.28em] text-primary/70">{label}</div>
      <div className="mt-3 grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
        {sections.map((section) => (
          <a key={section.id} href={`#${section.id}`} className="!text-foreground/80 !no-underline transition hover:!text-primary">
            {stripInline(section.heading)}
          </a>
        ))}
      </div>
    </nav>
  )
}

export function PolicyContactBox() {
  const { emails, policy } = BUSINESS
  return (
    <aside aria-label="Questions about this page" className="glass mt-10 rounded-3xl p-5 md:p-6">
      <div className="font-display text-xl leading-tight text-foreground/95">Questions about this page?</div>
      <p className="mt-2 text-[13px] text-muted-foreground">
        Write to us. We answer email {policy.supportHours}, and reply to most messages within {policy.supportReplyBusinessDays} business days.
      </p>
      <p className="mt-3 text-[13px] text-muted-foreground">
        Help: <a href={`mailto:${emails.support}`}>{emails.support}</a>. Billing and refunds: <a href={`mailto:${emails.billing}`}>{emails.billing}</a>. Privacy: <a href={`mailto:${emails.privacy}`}>{emails.privacy}</a>. Every address and the Grievance Officer are on the <Link href="/contact">Contact</Link> page.
      </p>
    </aside>
  )
}

const POLICY_LINKS = [
  ['Terms of Service', '/terms'],
  ['Privacy Policy', '/privacy'],
  ['Refund and Cancellation', '/refund'],
  ['Shipping and Delivery', '/shipping'],
  ['Cookie Policy', '/cookies'],
  ['Pricing', '/pricing'],
  ['Contact', '/contact'],
]

export function PolicyLinks({ current }) {
  return (
    <nav aria-label="Other policies" className="mt-6 flex flex-wrap gap-2">
      {POLICY_LINKS.filter(([, href]) => href !== `/${current}`).map(([label, href]) => (
        <Link key={href} href={href} className="!no-underline rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] uppercase tracking-[0.18em] !text-muted-foreground transition hover:border-primary/40 hover:!text-foreground">
          {label}
        </Link>
      ))}
    </nav>
  )
}

// The text column. MarketingPageShell asks for a narrow article (max-w-3xl) but app/globals.css gives .container a wider
// max-width that wins, so a policy would run the full width of a desktop screen: far too long a line to read. This keeps
// the text to a comfortable measure. The spacing between its children is the shell's own (space-y-4), repeated here
// because the children are no longer the shell's direct children.
export function PolicyBody({ children }) {
  return <div className="max-w-3xl space-y-4">{children}</div>
}

// "Terms of Service" -> ["Terms of", "Service"]: the last word is shown in italics, like the other marketing pages.
function splitTitle(title, emphasis) {
  if (emphasis) return [title, emphasis]
  const words = title.split(' ')
  if (words.length < 2) return [title, '']
  return [words.slice(0, -1).join(' '), words[words.length - 1]]
}

export default function PolicyPage({ policy, eyebrow = 'Legal', emphasis, children, showContactBox = true }) {
  const [title, emph] = splitTitle(policy.title, emphasis)
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: policy.title, href: `/${policy.slug}` }]} />
      <MarketingPageShell eyebrow={eyebrow} title={title} emphasis={emph} updated={policy.updated} subtitle={policy.summary}>
        <PolicyBody>
          <PolicyToc sections={policy.sections} />
          <PolicySections sections={policy.sections} />
          {children}
          {showContactBox ? <PolicyContactBox /> : null}
          <PolicyLinks current={policy.slug} />
        </PolicyBody>
      </MarketingPageShell>
    </>
  )
}
