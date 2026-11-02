// The public Pricing page. A server component.
//
// Everything on it is read from the plan catalog (services/entitlements/plan.catalog.js) and from the pricing FAQ text module, so
// the page cannot disagree with what the product sells. No price or limit is typed in here; tests/policy/policy-content.test.mjs
// fails if a rupee amount appears in this file. The words that describe a plan live in plan-text.js, the basic questions inside each
// plan card (and their answers) in tile-questions.js, the suggestions of the "which plan fits me?" helper are worked out in finder.js,
// and PlanFinder.jsx (a client component) only shows them.
//
// The video interview is what Not Cooked Jobs is built around, so it leads: it is the first line of every plan card, it has a section of
// its own (#video-interview) and the extra video interview sits right under it (#extra-voice-interview, an address that is kept because
// links already point at it).
//
// All the words are drawn by the server and are always visible: the plan cards, their questions (closed <details> elements, which still
// hold their answers), the comparison table and the FAQ are in the HTML that is sent. The interactive parts (the sticky section pills, the
// plan finder, the pointer light on cards, the slide of the card questions, the column that lights up in the table, "open all" on the
// questions) only add behaviour on top, so the page also works without JavaScript.
//
// Payments: a paid plan only shows a checkout button when the public Razorpay key is configured (NEXT_PUBLIC_RAZORPAY_KEY_ID, the
// same value the checkout API hands to the browser). Otherwise every paid plan shows a disabled "Payments opening soon" button and a
// notice near the top says so, so the page never offers a payment it cannot take. The variable is read by name when the page is
// rendered (not inlined at build time), and the page is rendered on every request, so setting the variable is enough.
import Link from 'next/link'
import {
  Camera, Check, ClipboardCheck, Crown, FileText, Gift, ListChecks, MessagesSquare, Minus, RefreshCw, Rocket, ShieldCheck, Sparkles, Ticket, Video,
} from 'lucide-react'
import { BreadcrumbJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { CHIP, FaqItem, PolicyBlock, PolicyContactBox, PolicyFrame, PolicyHero, PolicyLinks, policyMetadata } from '@/packages/seo/PolicyPage'
import { CompareRegion, FaqControls, ScrollSpyPills, Spotlight, TileMotion } from '@/packages/seo/PageChrome'
import { faqFromSections, stripInline } from '@/packages/seo/policies/markup'
import pricingFaq from '@/packages/seo/policies/pricing-faq'
import { FREE_DAYS_TEXT, PASSES, billingNote, countOf, usableAiActions } from '@/packages/seo/policies/_shared'
import { VOICE_PACK, accessDays, formatInr, planLimits, UNLIMITED } from '@/services/entitlements/plan.catalog'
import { PlanCta } from './PlanCta'
import { PlanFinder } from './PlanFinder'
import { PricingJsonLd } from './PricingJsonLd'
import { TileQuestions } from './TileQuestions'
import { buildFinder } from './finder'
import { FEATURES, TOOL_NAMES, cappedTools, cardLines, includes, priceSuffix, shortBilling, shownPlans } from './plan-text'
import { tileQuestions } from './tile-questions'

export const dynamic = 'force-dynamic'

export const metadata = policyMetadata(
  { slug: 'pricing', title: 'Pricing' },
  {
    description: PASSES
      ? `Plans and prices for Not Cooked Jobs in Indian rupees: live AI video interviews, resume and ATS checks, ${FREE_DAYS_TEXT ? `a Free plan for ${FREE_DAYS_TEXT}` : 'a Free plan'}, a one-time Trial Pass, and Basic and Premium plans for a month or a year, paid once with nothing to renew. See exactly what each plan includes.`
      : `Plans and prices for Not Cooked Jobs in Indian rupees: live AI video interviews, resume and ATS checks, ${FREE_DAYS_TEXT ? `a Free plan for ${FREE_DAYS_TEXT}` : 'a Free plan'}, a one-time Trial Pass, and Basic and Premium plans billed monthly or yearly. See exactly what each plan includes.`,
  },
)

const PAYMENT_KEY_VAR = 'NEXT_PUBLIC_RAZORPAY_KEY_ID'

// The quick links under the title. Each one is a section of this page (and the FAQ answers it points to are inside "faq").
const PILLS = [
  { id: 'plans', label: 'Plans' },
  { id: 'video-interview', label: 'Video interviews' },
  { id: 'compare', label: 'Compare' },
  { id: 'faq', label: 'Questions' },
]

// ---------------------------------------------------------------------------------------------------------------------
// The comparison table
// ---------------------------------------------------------------------------------------------------------------------

// A plan with a time window (the Free plan) counts its allowances over the window, not per month.
const windowed = (plan) => Boolean(accessDays(plan))

function numberCell(plan, n) {
  if (n === 0) return { on: false, text: 'Not included' }
  if (n === UNLIMITED) return { on: true, text: windowed(plan) ? `Unlimited for the ${FREE_DAYS_TEXT}` : 'Unlimited' }
  if (plan.trial) return { on: true, text: `${n} during the ${plan.duration_days} days` }
  if (windowed(plan)) return { on: true, text: `${n} during the ${FREE_DAYS_TEXT}` }
  return { on: true, text: `${n} a month` }
}

const TABLE_ROWS = [
  { label: 'How you pay', cell: (plan) => ({ on: true, text: shortBilling(plan) }) },
  { label: 'Video interviews', cell: (plan) => numberCell(plan, planLimits(plan).voiceInterviews) },
  { label: 'AI actions', cell: (plan) => numberCell(plan, usableAiActions(plan)) },
  { label: 'Text interviews', cell: (plan) => numberCell(plan, planLimits(plan).textInterviews) },
  { label: 'Job searches', cell: (plan) => numberCell(plan, planLimits(plan).jobSearches) },
  { label: 'PDF exports', cell: (plan) => numberCell(plan, planLimits(plan).pdfExports) },
  {
    label: 'Resume check and ATS match',
    cell: (plan) => {
      if (!includes(plan, ['resume_analysis', 'ats_analysis'])) return { on: false, text: 'Not included' }
      const tools = cappedTools(plan).filter((t) => t.name === TOOL_NAMES.resume_analysis || t.name === TOOL_NAMES.ats_analysis)
      const quotas = new Set(tools.map((t) => t.quota))
      if (tools.length && quotas.size === 1) return { on: true, text: `${[...quotas][0]} each ${windowed(plan) ? `during the ${FREE_DAYS_TEXT}` : 'a month'}` }
      return { on: true, text: 'Within AI actions' }
    },
  },
  ...FEATURES.map((feature) => ({
    label: feature.label,
    cell: (plan) => (includes(plan, feature.codes) ? { on: true, text: 'Within AI actions' } : { on: false, text: 'Not included' }),
  })),
  { label: 'Resume builder, job tracker and analytics dashboard', cell: (plan) => ({ on: true, text: windowed(plan) ? `Unlimited for the ${FREE_DAYS_TEXT}` : 'Unlimited' }) },
]

function Cell({ cell }) {
  return (
    <span className="inline-flex items-start gap-1.5">
      {cell.on
        ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        : <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />}
      <span className={cell.on ? '' : 'text-muted-foreground/70'}>{cell.text}</span>
    </span>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan cards
// ---------------------------------------------------------------------------------------------------------------------

function tierIcon(code) {
  if (code === 'free') return Gift
  if (code === 'trial_pass') return Ticket
  if (code.startsWith('basic')) return Rocket
  if (code.startsWith('premium')) return Crown
  return Sparkles
}

function PlanCard({ plan, plans, paymentsEnabled, index }) {
  const lines = cardLines(plan)
  const perMonth = plan.duration_days === 365 ? `About ${formatInr(plan.price_paise / 12)} a month` : null
  const Icon = tierIcon(plan.code)
  return (
    <li className="ncj-rise flex" style={{ '--d': `${Math.min(index, 8) * 0.05}s` }}>
      <article
        id={`plan-card-${plan.code}`}
        data-plan={plan.code}
        aria-labelledby={`plan-${plan.code}`}
        className="spot glass group relative flex w-full scroll-mt-32 flex-col rounded-3xl p-6 transition duration-300 hover:border-primary/40 hover:shadow-[0_20px_70px_-24px_rgba(245,201,123,0.35)]"
      >
        {/* Shown only on the plan that the helper above suggests (see PlanFinder.jsx and globals.css). */}
        <span className="pick-badge absolute -top-3 left-6 items-center gap-1.5 rounded-full border border-primary/60 bg-[#0b0912] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-primary">
          <Sparkles className="h-3 w-3" aria-hidden="true" /> Our suggestion
        </span>

        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10 transition duration-300 group-hover:scale-105 group-hover:bg-primary/15">
            <Icon className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
          </span>
          <h3 id={`plan-${plan.code}`} className="font-display text-2xl leading-tight text-foreground/95">{plan.name}</h3>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground lg:min-h-[2.75rem]">{plan.description}</p>

        <div className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-display text-4xl leading-none text-gold-gradient">{formatInr(plan.price_paise)}</span>
          <span className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{priceSuffix(plan)}</span>
        </div>
        {perMonth ? <p className="mt-1.5 text-[12px] text-muted-foreground">{PASSES ? `${perMonth}, paid once for the year` : perMonth}</p> : null}
        <p className="mt-3 text-[12.5px] leading-relaxed text-foreground/80">{billingNote(plan)}</p>

        <ul aria-label={`What ${plan.name} includes`} className="mt-5 space-y-2 border-t border-white/10 pt-5 text-[13px] leading-snug">
          {lines.map((line) => (line.hero ? (
            // The video interview leads every card: the one line that is drawn as a small badge of its own.
            <li
              key={line.text}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 ${line.on ? 'border-primary/35 bg-primary/[0.09] font-medium text-foreground' : 'border-white/10 text-muted-foreground/70'}`}
            >
              <Video className={`h-4 w-4 shrink-0 ${line.on ? 'text-primary' : ''}`} aria-hidden="true" />
              <span>{line.text}</span>
            </li>
          ) : (
            <li key={line.text} className={`flex items-start gap-2 ${line.on ? 'text-foreground/90' : 'text-muted-foreground/70'}`}>
              {line.on
                ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                : <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>{line.text}</span>
            </li>
          )))}
        </ul>

        <TileQuestions group={plan.code} label={`Quick answers about ${plan.name}`} items={tileQuestions(plan, plans)} />

        <div className="mt-auto pt-6">
          <PlanCta planCode={plan.code} name={plan.name} free={!plan.price_paise} paymentsEnabled={paymentsEnabled} />
        </div>
      </article>
    </li>
  )
}

function Eyebrow({ children }) {
  return <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">{children}</div>
}

// A few bars that move like a sound level, beside the interviewer and the extra video interview. Decoration only.
const BARS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.05, 1.2]

// ---------------------------------------------------------------------------------------------------------------------
// The video interview
// ---------------------------------------------------------------------------------------------------------------------

// What the interview does, in four short points. Every one is something the product really does: the questions come from the person's
// own resume and the role they pick (the interviewer cannot start without a resume), a thin answer gets a follow-up, a report with scores
// follows, and the camera is a choice.
const VIDEO_POINTS = [
  { icon: ListChecks, title: 'Built around you', text: 'The questions come from your own resume and the role you pick, and match how experienced you are.' },
  { icon: MessagesSquare, title: 'It follows up', text: 'A thin answer gets a follow-up question, the way it does in a real interview.' },
  { icon: ClipboardCheck, title: 'A report afterwards', text: 'Scores for things like communication and answer structure, your strengths and what to practise next.' },
  { icon: Camera, title: 'The camera is your choice', text: 'Do it on video, voice only, or typed. Voice only uses the same allowance as video.' },
]

// A picture of the interview screen: a face that speaks, the person in a corner, and what the interviewer is saying. Drawn with plain
// shapes (no photo of anyone), hidden from screen readers, and labelled as an illustration.
function InterviewMock() {
  return (
    <div className="relative mx-auto w-full max-w-md">
      <div aria-hidden="true" className="rounded-[1.75rem] border border-white/12 bg-[#0b0912]/90 p-3 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.85)]">
        <div className="flex items-center justify-between px-2 pb-2.5 pt-1 text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            Live interview
          </span>
          <span>Camera on</span>
        </div>
        <div
          className="relative aspect-[4/3] overflow-hidden rounded-2xl"
          style={{ background: 'radial-gradient(70% 80% at 50% 28%, rgba(168,139,250,0.3) 0%, rgba(11,9,18,0) 70%), linear-gradient(180deg, #17122a 0%, #0b0912 100%)' }}
        >
          <span className="ncj-pulse-ring absolute left-1/2 top-[10%] h-[34%] w-[24%] -translate-x-1/2 rounded-full border border-primary/40" />
          <div className="absolute left-1/2 top-[15%] h-[27%] w-[19%] -translate-x-1/2 rounded-full" style={{ background: 'linear-gradient(160deg, #F7E3B8 0%, #D9A85A 100%)' }} />
          <div className="absolute left-1/2 top-[46%] h-[62%] w-[50%] -translate-x-1/2 rounded-t-[999px]" style={{ background: 'linear-gradient(180deg, #6C4CE0 0%, #2a1f5c 100%)' }} />
          <div className="absolute bottom-3 right-3 h-[34%] w-[27%] overflow-hidden rounded-xl border border-white/20 bg-[#1d1738]">
            <div className="absolute left-1/2 top-[18%] h-[30%] w-[32%] -translate-x-1/2 rounded-full bg-white/35" />
            <div className="absolute left-1/2 top-[56%] h-[62%] w-[68%] -translate-x-1/2 rounded-t-[999px] bg-white/25" />
            <span className="absolute bottom-1 left-1.5 text-[9px] uppercase tracking-[0.18em] text-white/75">You</span>
          </div>
          <div className="ncj-eq absolute bottom-3 left-4 flex h-6 items-end gap-1">
            {BARS.slice(0, 7).map((delay) => <span key={delay} className="w-1 rounded-full bg-primary/70" style={{ '--d': `${delay}s` }} />)}
          </div>
        </div>
        <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
          <div className="text-[10px] font-medium uppercase tracking-[0.2em] text-primary/80">Interviewer</div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-foreground/85">You said you led the move to the new system. What would you do differently if you ran it again?</p>
        </div>
      </div>
      <p className="mt-3 text-center text-[11px] text-muted-foreground">An illustration of the interview screen</p>
    </div>
  )
}

export default function PricingPage() {
  const plans = shownPlans()
  const paymentsEnabled = Boolean((process.env[PAYMENT_KEY_VAR] || '').trim())
  const faqs = faqFromSections(pricingFaq.sections)
  const voice = formatInr(VOICE_PACK.price_paise)
  const finder = buildFinder(plans)
  const withVideo = plans.filter((plan) => plan.price_paise > 0 && planLimits(plan).voiceInterviews !== 0)
  const everyPaidPlanHasVideo = withVideo.length > 0 && withVideo.length === plans.filter((plan) => plan.price_paise > 0).length

  const trust = (
    <>
      <a href="#video-interview" className={`${CHIP} !no-underline transition hover:border-primary/40 hover:!text-foreground`}>
        <Video className="h-3 w-3 text-primary" aria-hidden="true" /> Live AI video interviews
      </a>
      <span className={CHIP}><ShieldCheck className="h-3 w-3 text-primary" aria-hidden="true" /> Payments by Razorpay</span>
      <span className={CHIP}><RefreshCw className="h-3 w-3 text-primary" aria-hidden="true" /> {PASSES ? 'Nothing renews: pay once per plan' : 'Cancel renewal at any time'}</span>
      <Link href="/refund" className={`${CHIP} !no-underline transition hover:border-primary/40 hover:!text-foreground`}>
        <FileText className="h-3 w-3 text-primary" aria-hidden="true" /> Refund and cancellation policy
      </Link>
    </>
  )

  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Pricing', href: '/pricing' }]} />
      <FAQJsonLd faqs={faqs} />
      <PricingJsonLd plans={plans} voicePack={VOICE_PACK} />
      <TileMotion />

      <PolicyFrame>
        <main className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <PolicyHero
            slug="pricing"
            eyebrow="Plans and pricing"
            title="Simple prices,"
            emphasis="in rupees."
            summary={`${FREE_DAYS_TEXT ? `Start free for ${FREE_DAYS_TEXT}` : 'Start free'}, then pay only when you need more. ${everyPaidPlanHasVideo ? 'Every paid plan includes live video interviews with an AI interviewer. ' : ''}Prices are in Indian rupees and include applicable taxes, if any.`}
            extra={trust}
          />

          {!paymentsEnabled ? (
            <p role="status" className="ncj-rise mt-8 flex max-w-2xl items-start gap-3 rounded-2xl border border-primary/25 bg-primary/[0.06] px-5 py-3 text-[13px] leading-relaxed text-foreground/90" style={{ '--d': '0.3s' }}>
              <span aria-hidden="true" className="relative mt-1.5 flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
              </span>
              <span>Payments are opening soon, so the paid plans cannot be bought yet. The Free plan is available now.</span>
            </p>
          ) : null}

          {/* Quick links that stay under the header while the page scrolls, and light up the section being read. */}
          <div className="sticky top-[3.75rem] z-30 -mx-4 mt-10 border-y border-white/[0.06] bg-[#050308]/75 px-4 py-2.5 backdrop-blur-xl sm:-mx-6 sm:px-6">
            <ScrollSpyPills items={PILLS} label="Sections on this page" />
          </div>

          {/* Plans */}
          <section id="plans" aria-labelledby="plans-heading" className="mt-14 scroll-mt-32">
            <div className="mb-8 text-center">
              <Eyebrow>01 · Plans</Eyebrow>
              <h2 id="plans-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                Choose what <span className="italic text-gold-gradient">fits.</span>
              </h2>
            </div>

            <PlanFinder durations={finder.durations} needs={finder.needs} results={finder.results} />

            <Spotlight as="ul" aria-label="Plans" className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-flow-col lg:grid-cols-3 lg:grid-rows-[auto_auto]">
              {plans.map((plan, index) => <PlanCard key={plan.code} plan={plan} plans={plans} paymentsEnabled={paymentsEnabled} index={index} />)}
            </Spotlight>
            <p className="mx-auto mt-6 max-w-3xl text-center text-[12.5px] leading-relaxed text-muted-foreground">
              While a plan runs it includes the resume builder, the job tracker and the analytics dashboard without a limit. An AI action is one request to a language model, such as a resume check; <a href="#what-is-an-ai-action" className="underline underline-offset-4 hover:text-foreground">see what counts</a>. {FREE_DAYS_TEXT ? `The allowances of the Free plan cover its first ${FREE_DAYS_TEXT}. ` : ''}The allowances of the paid plans reset on the first day of each month.{PASSES ? ' A paid plan is one payment for its period. It ends by itself and nothing renews; you can add more time whenever you like.' : ''}
            </p>
          </section>

          {/* The video interview */}
          <section id="video-interview" aria-labelledby="video-heading" className="mt-20 scroll-mt-32">
            <Spotlight>
              <div className="spot glass relative overflow-hidden rounded-[2rem] p-6 transition duration-300 hover:border-primary/40 md:p-10">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{ background: 'radial-gradient(50% 70% at 0% 0%, rgba(245,201,123,0.12) 0%, transparent 70%), radial-gradient(45% 70% at 100% 100%, rgba(168,139,250,0.14) 0%, transparent 70%)' }}
                />
                <div className="relative grid items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
                  <div>
                    <Eyebrow>02 · Video interviews</Eyebrow>
                    <h2 id="video-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                      Practise on camera with a <span className="italic text-gold-gradient">live AI interviewer.</span>
                    </h2>
                    <p className="mt-4 max-w-xl text-[14px] leading-relaxed text-muted-foreground">
                      Reading about interviews is not the same as answering out loud. Pick a role, switch on your camera and talk to an interviewer that asks the question, listens and follows up on what you said. It is the heart of Not Cooked Jobs.
                    </p>
                    <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                      {VIDEO_POINTS.map(({ icon: Icon, title, text }) => (
                        <li key={title} className="flex items-start gap-3 rounded-2xl border border-white/10 bg-black/20 p-4 transition duration-300 hover:border-primary/30">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10">
                            <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                          </span>
                          <span>
                            <span className="block text-[13.5px] font-medium text-foreground">{title}</span>
                            <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted-foreground">{text}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-6">
                      <div className="mb-2.5 text-[10px] font-medium uppercase tracking-[0.28em] text-primary/80">Video interviews in each plan</div>
                      <ul aria-label="Video interviews in each plan" className="flex flex-wrap gap-2">
                        {withVideo.map((plan) => (
                          <li key={plan.code} className={`${CHIP} !normal-case !tracking-normal`}>
                            <span className="font-medium text-foreground/90">{plan.name}</span>
                            <span>{numberCell(plan, planLimits(plan).voiceInterviews).text}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
                        Need another one? <a href="#extra-voice-interview" className="underline underline-offset-4 hover:text-foreground">Buy a single extra video interview</a> on any plan. What is recorded, and what is not, is in the <Link href="/privacy#audio-video" className="underline underline-offset-4 hover:text-foreground">Privacy Policy</Link>.
                      </p>
                    </div>
                  </div>
                  <InterviewMock />
                </div>
              </div>
            </Spotlight>
          </section>

          {/* One extra video interview */}
          <section id="extra-voice-interview" aria-labelledby="extra-voice-heading" className="mt-6 scroll-mt-32">
            <Spotlight>
              <div className="spot glass relative overflow-hidden rounded-3xl p-6 transition duration-300 hover:border-primary/40 md:p-8">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{ background: 'radial-gradient(45% 90% at 0% 50%, rgba(245,201,123,0.10) 0%, transparent 70%), radial-gradient(40% 80% at 100% 50%, rgba(168,139,250,0.10) 0%, transparent 70%)' }}
                />
                <div className="relative flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
                  <div className="flex items-start gap-4">
                    <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                      <span aria-hidden="true" className="ncj-pulse-ring absolute inset-0 rounded-2xl border border-primary/40" />
                      <Video className="h-6 w-6 text-primary" aria-hidden="true" />
                    </div>
                    <div>
                      <h2 id="extra-voice-heading" className="font-display text-2xl leading-tight md:text-3xl">{VOICE_PACK.name}</h2>
                      <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed text-muted-foreground">
                        {VOICE_PACK.description} You can buy it on any plan, including Free. It is a one-time payment and does not renew.
                      </p>
                      <p className="mt-2 max-w-xl text-[12.5px] leading-relaxed text-muted-foreground">
                        It has no cash value and cannot be transferred to another person or account.
                      </p>
                      <div aria-hidden="true" className="ncj-eq mt-5 flex h-7 items-end gap-1">
                        {BARS.map((delay) => <span key={delay} className="w-1 rounded-full bg-primary/70" style={{ '--d': `${delay}s` }} />)}
                      </div>
                    </div>
                  </div>
                  <div className="md:w-60 md:shrink-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-display text-4xl leading-none text-gold-gradient">{voice}</span>
                      <span className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">one time · {countOf(VOICE_PACK.credits, 'video interview')}</span>
                    </div>
                    <div className="mt-4">
                      <PlanCta planCode={VOICE_PACK.code} name={VOICE_PACK.name} paymentsEnabled={paymentsEnabled} label={`Buy for ${voice}`} />
                    </div>
                  </div>
                </div>
              </div>
            </Spotlight>
          </section>

          {/* Comparison */}
          <section id="compare" aria-labelledby="compare-heading" className="mt-20 scroll-mt-32">
            <div className="mb-8 text-center">
              <Eyebrow>03 · Compare</Eyebrow>
              <h2 id="compare-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                Every plan, <span className="italic text-purple-gradient">side by side.</span>
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-[13px] text-muted-foreground">Point at a plan to light up its column. On a small screen, scroll the table sideways.</p>
            </div>
            <CompareRegion
              ariaLabel="Comparison of all plans. Scrolls sideways on small screens."
              className="overflow-x-auto rounded-3xl border border-white/10 bg-white/[0.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <table className="w-full min-w-[56rem] border-collapse text-left text-[13px] leading-snug [&_tbody_tr:hover_td]:bg-white/[0.03]">
                <caption className="sr-only">What each plan includes, and what it costs</caption>
                <thead>
                  <tr className="border-b border-white/10">
                    <th scope="col" className="sticky left-0 z-10 w-36 bg-[#0b0912] px-3 py-4 text-[10px] sm:w-56 sm:px-4 font-medium uppercase tracking-[0.2em] text-muted-foreground">Plan</th>
                    {plans.map((plan, i) => (
                      <th key={plan.code} scope="col" data-col={i + 1} className="px-3 py-4 align-bottom">
                        <div className="font-display text-lg leading-tight text-foreground/95">{plan.name}</div>
                        <div className="mt-1 text-[12px] font-normal text-primary">
                          {formatInr(plan.price_paise)} <span className="text-muted-foreground">{priceSuffix(plan)}</span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {TABLE_ROWS.map((row) => (
                    <tr key={row.label}>
                      <th scope="row" className="sticky left-0 z-10 w-36 bg-[#0b0912] px-3 py-3 text-[12.5px] font-medium text-foreground/90 sm:w-56 sm:px-4 sm:text-[13px]">{row.label}</th>
                      {plans.map((plan, i) => (
                        <td key={plan.code} data-col={i + 1} className="px-3 py-3 align-top text-foreground/85"><Cell cell={row.cell(plan)} /></td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </CompareRegion>
            <p className="mx-auto mt-4 max-w-3xl text-center text-[12.5px] leading-relaxed text-muted-foreground">
              Video interviews and text interviews are counted separately from AI actions. A video interview can be done as voice only, and it uses the same allowance. Job searches and PDF exports have their own limits.
            </p>
          </section>

          {/* Questions */}
          <section id="faq" aria-labelledby="faq-heading" className="mx-auto mt-24 max-w-3xl scroll-mt-32">
            <div className="mb-8 text-center">
              <Eyebrow>04 · Questions</Eyebrow>
              <h2 id="faq-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                Pricing <span className="italic text-gold-gradient">questions.</span>
              </h2>
              <FaqControls scope="faq" className="mt-5" />
            </div>
            <div className="space-y-3">
              {pricingFaq.sections.map((section) => (
                <FaqItem key={section.id} id={section.id} question={stripInline(section.heading)}>
                  {section.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
                </FaqItem>
              ))}
            </div>
          </section>

          <PolicyContactBox />
          <PolicyLinks current="pricing" />
        </main>
      </PolicyFrame>
    </>
  )
}
