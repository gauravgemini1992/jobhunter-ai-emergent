'use client'
// The footer at the bottom of every public page, including the home page.
//
// From top to bottom: a call-to-action band, a plain "what is Not Cooked Jobs" block with the four things it does and four promises
// we can back up, the link columns (folded up behind headings on a phone, so a visitor is not left scrolling a wall of links), and a
// bottom bar with the pages a customer looks for before paying. The bottom bar is plain links that are always on screen: no animation,
// no folding, so a payment provider's reviewer finds Terms, Privacy, Refunds, Delivery and Contact on every page.
//
// The words about the business come from packages/seo/business.js (reply time, hours), never typed twice.
import { useId, useState } from 'react'
import Link from 'next/link'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { ArrowRight, ArrowUp, ChevronDown, Clock, FileSearch, Gift, Info, Kanban, Mail, Radar, Sparkles, Trash2, Video } from 'lucide-react'
import { GoldMandalaLogo } from '@/components/ds'
import { BUSINESS } from '@/packages/seo/business'
import { VIDEO_PILLAR_TEXT, freePlanPromise, paymentsSoonNote, startFreeNote } from '@/packages/seo/video-interview'
import { openCookieSettings } from '@/packages/ui/consent/CookieConsent'
import { CopyButton, Spotlight, TopButton, useMediaQuery } from '@/packages/seo/PageChrome'

const COLUMNS = [
  {
    title: 'Product',
    links: [['Video interviews', '/video-interview'], ['Live Demo', '/demo'], ['How It Works', '/how-it-works'], ['Plans and pricing', '/pricing'], ['Product Story', '/product-story'], ['Roadmap', '/product-roadmap'], ['Design System', '/design-system'], ['Sign up', '/sign-up']],
  },
  {
    title: 'Learn',
    links: [['Search jobs', '/search'], ['Blog', '/blog'], ['Guides', '/guides'], ['Knowledge Hub', '/knowledge'], ['AI Resources', '/ai-resources'], ['Career Tools', '/tools'], ['Use Cases', '/for'], ['Blueprints', '/blueprints'], ['Comparisons', '/vs']],
  },
  {
    title: 'Community',
    links: [['Newsletter', '/newsletter'], ['Refer a friend', '/refer'], ['Community', '/community'], ['Ambassadors', '/ambassadors'], ['Partners', '/partners'], ['Testimonials', '/testimonials'], ['Case Studies', '/case-studies'], ['Academy', '/academy']],
  },
  {
    title: 'Company',
    links: [['About', '/about'], ['Mission', '/mission'], ['Vision', '/vision'], ['Founder Story', '/founder-story'], ['Careers', '/careers'], ['Press', '/press'], ['Brand', '/brand'], ['Media Kit', '/media-kit']],
  },
  {
    title: 'Trust and help',
    links: [['Trust Center', '/trust'], ['AI Transparency', '/trust/ai-transparency'], ['Responsible AI', '/trust/responsible-ai'], ['Security', '/trust/security'], ['Accessibility', '/accessibility'], ['Support', '/support'], ['FAQ', '/faq'], ['Get in touch', '/contact']],
  },
  {
    title: 'Legal',
    links: [['Terms of Service', '/terms'], ['Privacy Policy', '/privacy'], ['Refund and Cancellation', '/refund'], ['Shipping and Delivery', '/shipping'], ['Cookie Policy', '/cookies']],
  },
]

// The video interview leads: it is what Not Cooked Jobs is built around. Its words are shared with the home page and the video interview
// page (packages/seo/video-interview.js), which read the plans, so they cannot say something the plans do not.
const PILLARS = [
  { icon: Video, title: 'Practise on video', text: VIDEO_PILLAR_TEXT, href: '/video-interview', more: 'How a video interview works' },
  { icon: FileSearch, title: 'Check your resume', text: 'An ATS-style score against a real job description, and what to fix.' },
  { icon: Radar, title: 'Find openings', text: 'Jobs collected from company career pages and job boards, searchable in one place.' },
  { icon: Kanban, title: 'Track every application', text: 'One tracker for stages, reminders, documents and offers, so nothing slips.' },
]

const PROMISES = [
  { icon: Gift, title: 'A free plan', text: freePlanPromise() },
  { icon: Clock, title: `A reply in ${BUSINESS.policy.supportReplyWorkingDays} working days`, text: 'Real people read the support inbox.' },
  { icon: Trash2, title: 'Your data, your call', text: 'Ask us to correct or delete it at any time.' },
  { icon: Info, title: 'Honest about AI', text: 'It is practice and advice. We never promise a job.' },
]

const LEGAL_ROW = [
  ['Pricing', '/pricing'], ['Terms', '/terms'], ['Privacy', '/privacy'], ['Refunds', '/refund'], ['Delivery', '/shipping'], ['Contact', '/contact'], ['Cookies', '/cookies'],
]

const GOLD_PILL = 'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] px-6 py-3 text-sm font-medium tracking-tight text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.35)] transition hover:shadow-[0_0_38px_rgba(245,201,123,0.55)]'
const GHOST_PILL = 'inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 py-3 text-sm font-medium tracking-tight text-foreground transition hover:border-primary/45 hover:bg-primary/10'

function FooterColumn({ title, links, wide }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const list = (
    <ul id={id} className={`${wide || open ? 'block' : 'hidden'} space-y-2 ${wide ? '' : 'pb-4'}`}>
      {links.map(([label, href]) => (
        <li key={href}>
          <Link href={href} className="group inline-flex items-center gap-1 py-0.5 text-[12.5px] text-muted-foreground transition hover:text-foreground">
            <span className="relative">
              {label}
              <span aria-hidden="true" className="absolute -bottom-0.5 left-0 h-px w-0 bg-primary/70 transition-all duration-300 group-hover:w-full" />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
  if (wide) {
    return (
      <div>
        <div className="mb-4 text-[10px] uppercase tracking-[0.28em] text-primary/75">{title}</div>
        {list}
      </div>
    )
  }
  return (
    <div className="border-b border-white/[0.08]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between py-4 text-left text-[11px] uppercase tracking-[0.26em] text-foreground/85"
      >
        {title}
        <ChevronDown className={`h-4 w-4 text-primary/80 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {list}
    </div>
  )
}

export function SiteFooter({ variant = 'page' }) {
  // Wide screens show every column open. The server draws them open too, so a crawler and a visitor without JavaScript see all the links.
  const wide = useMediaQuery('(min-width: 768px)', true)
  const { emails, policy } = BUSINESS
  const year = new Date().getFullYear()

  return (
    <footer className={`relative overflow-hidden border-t border-white/[0.06] bg-[#050813] ${variant === 'home' ? '' : 'mt-24'}`}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/60 to-transparent" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(60% 40% at 12% 0%, rgba(245,201,123,0.07) 0%, transparent 70%), radial-gradient(45% 40% at 92% 28%, rgba(168,139,250,0.08) 0%, transparent 70%)' }}
      />

      <div className="container relative mx-auto px-6 pb-8 pt-16">
        {/* Call to action */}
        <Spotlight className="spot glass relative overflow-hidden rounded-[2rem] p-8 md:p-12">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(50% 90% at 100% 0%, rgba(168,139,250,0.16) 0%, transparent 70%), radial-gradient(40% 80% at 0% 100%, rgba(245,201,123,0.12) 0%, transparent 70%)' }} />
          <div aria-hidden="true" className="ncj-float pointer-events-none absolute right-8 top-1/2 hidden -translate-y-1/2 opacity-60 lg:block">
            <div className="ncj-spin-slow"><GoldMandalaLogo size={190} animated={false} /></div>
          </div>
          <div className="relative max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[10px] font-medium uppercase tracking-[0.3em] text-primary">
              <Sparkles className="h-3 w-3" aria-hidden="true" /> Start where you are
            </div>
            <p className="mt-6 font-display text-3xl leading-[1.05] md:text-5xl">
              <span className="text-gold-gradient">Walk into your next interview</span>{' '}
              <span className="italic text-foreground/95">prepared.</span>
            </p>
            <p className="mt-4 max-w-xl text-[14px] leading-relaxed text-muted-foreground">
              Practise on camera with a live AI interviewer, check your resume against a job description, and keep every application in one place. {startFreeNote()}
              {paymentsSoonNote() ? <>{' '}<span data-testid="footer-payments-note">{paymentsSoonNote()}</span></> : null}
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <SignedOut>
                <Link href="/sign-up" className={GOLD_PILL}>Start free <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              </SignedOut>
              <SignedIn>
                <Link href="/dashboard" className={GOLD_PILL}>Open your dashboard <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              </SignedIn>
              <Link href="/video-interview" className={GHOST_PILL}>See the video interview</Link>
              <Link href="/pricing" className={GHOST_PILL}>See plans and pricing</Link>
            </div>
          </div>
        </Spotlight>

        {/* About */}
        <div className="mt-14 grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
          <section aria-labelledby="footer-about-heading">
            <div className="flex items-center gap-3">
              <GoldMandalaLogo size={38} animated={false} />
              <div>
                <div className="text-[14px] font-medium">Not <span className="font-display italic">Cooked</span> Jobs</div>
                <div className="mt-0.5 text-[9px] uppercase tracking-[0.24em] text-muted-foreground">Career Operating System</div>
              </div>
            </div>
            <h2 id="footer-about-heading" className="mt-6 font-display text-2xl leading-tight text-foreground/95 md:text-3xl">What is Not Cooked Jobs?</h2>
            <p className="mt-3 max-w-md text-[13.5px] leading-relaxed text-muted-foreground">
              A career toolkit for job seekers, built in India. It lets you practise interviews on video with a live AI interviewer, checks your
              resume against a job description with an ATS-style score, collects openings from company career pages, and keeps every
              application, reminder and offer in one tracker.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
              <Link href="/how-it-works" className="group inline-flex items-center gap-1.5 text-[12px] uppercase tracking-[0.2em] text-primary transition hover:text-foreground">
                See how it works <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" aria-hidden="true" />
              </Link>
              <Link href="/about" className="text-[12px] uppercase tracking-[0.2em] text-muted-foreground transition hover:text-foreground">About us</Link>
            </div>

            <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-start gap-3">
                <Mail className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">Write to us</div>
                  <a href={`mailto:${emails.support}`} className="mt-1 block break-all text-[13.5px] text-foreground/95 transition hover:text-primary">{emails.support}</a>
                  <div className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{policy.supportHours}. Most messages are answered within {policy.supportReplyWorkingDays} working days.</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 pl-7">
                <CopyButton text={emails.support} label="Copy address" />
                <Link href="/contact" className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-[0.16em] text-foreground/85 transition hover:border-primary/45 hover:text-primary">All contact details</Link>
              </div>
            </div>
          </section>

          <Spotlight as="ul" aria-label="What Not Cooked Jobs does" className="grid gap-3 sm:grid-cols-2">
            {PILLARS.map(({ icon: Icon, title, text, href, more }) => (
              <li key={title} className="spot glass group rounded-3xl p-5 transition duration-300 hover:border-primary/35">
                <div className="grid h-10 w-10 place-items-center rounded-2xl border border-primary/25 bg-primary/10 transition duration-300 group-hover:scale-105 group-hover:bg-primary/15">
                  <Icon className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
                </div>
                <div className="mt-4 font-display text-xl leading-tight text-foreground/95">{title}</div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">{text}</p>
                {href ? (
                  <Link href={href} className="mt-3 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em] text-primary transition hover:text-foreground">
                    {more} <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </li>
            ))}
          </Spotlight>
        </div>

        {/* Promises */}
        <ul aria-label="What you can count on" className="mt-10 grid gap-x-8 gap-y-5 border-y border-white/[0.07] py-8 sm:grid-cols-2 lg:grid-cols-4">
          {PROMISES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/12 bg-white/[0.03]">
                <Icon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              </span>
              <span>
                <span className="block text-[13px] font-medium text-foreground/95">{title}</span>
                <span className="mt-0.5 block text-[12px] leading-relaxed text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ul>

        {/* Links */}
        <nav aria-label="Site map" className="mt-10 md:grid md:grid-cols-3 md:gap-x-8 md:gap-y-10 xl:grid-cols-6">
          {COLUMNS.map((column) => <FooterColumn key={column.title} title={column.title} links={column.links} wide={wide} />)}
        </nav>
      </div>

      {/* The bottom bar: always on screen, plain links. */}
      <div className="relative border-t border-white/[0.06] px-6 py-6">
        <div className="container mx-auto flex flex-col items-center justify-between gap-4 text-[10px] uppercase tracking-[0.26em] text-muted-foreground/80 lg:flex-row">
          <div className="text-center lg:text-left">© {year} Not Cooked Jobs · Career Operating System · Made in India</div>
          <nav aria-label="Legal and support" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
            {LEGAL_ROW.map(([label, href]) => (
              <Link key={href} href={href} className="inline-block py-1.5 transition hover:text-foreground">{label}</Link>
            ))}
            <button type="button" onClick={openCookieSettings} data-testid="cookie-settings-link" className="inline-block py-1.5 uppercase tracking-[0.26em] transition hover:text-foreground">Cookie settings</button>
            <Link href="/status" className="inline-block py-1.5 transition hover:text-foreground">Status</Link>
            <TopButton className="inline-flex items-center gap-1.5 rounded-full border border-white/12 px-3 py-1.5 uppercase tracking-[0.2em] transition hover:border-primary/40 hover:text-foreground">
              <ArrowUp className="h-3 w-3" aria-hidden="true" /> Top
            </TopButton>
          </nav>
        </div>
      </div>
    </footer>
  )
}
