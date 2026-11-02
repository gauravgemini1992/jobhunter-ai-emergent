// The public Pricing page. A server component.
//
// Everything on it is read from the plan catalog (services/entitlements/plan.catalog.js) and from the pricing FAQ text module, so
// the page cannot disagree with what the product sells. No price or limit is typed in here; tests/policy/policy-content.test.mjs
// fails if a rupee amount appears in this file. The words that describe a plan live in plan-text.js, the suggestions of the "which
// plan fits me?" helper are worked out in finder.js, and PlanFinder.jsx (a client component) only shows them.
//
// All the words are drawn by the server and are always visible: the plan cards, the comparison table and the questions are in the HTML
// that is sent. The interactive parts (the sticky section pills, the plan finder, the pointer light on cards, the column that lights
// up in the table, "open all" on the questions) only add behaviour on top, so the page also works without JavaScript.
//
// Payments: a paid plan only shows a checkout button when the public Razorpay key is configured (NEXT_PUBLIC_RAZORPAY_KEY_ID, the
// same value the checkout API hands to the browser). Otherwise every paid plan shows a disabled "Payments opening soon" button and a
// notice near the top says so, so the page never offers a payment it cannot take. The variable is read by name when the page is
// rendered (not inlined at build time), and the page is rendered on every request, so setting the variable is enough.
import Link from 'next/link'
import { Check, Crown, FileText, Gift, Mic, Minus, RefreshCw, Rocket, ShieldCheck, Sparkles, Ticket } from 'lucide-react'
import { BreadcrumbJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { CHIP, FaqItem, PolicyBlock, PolicyContactBox, PolicyFrame, PolicyHero, PolicyLinks, policyMetadata } from '@/packages/seo/PolicyPage'
import { CompareRegion, FaqControls, ScrollSpyPills, Spotlight } from '@/packages/seo/PageChrome'
import { faqFromSections, stripInline } from '@/packages/seo/policies/markup'
import pricingFaq from '@/packages/seo/policies/pricing-faq'
import { PASSES, billingNote, countOf, usableAiActions } from '@/packages/seo/policies/_shared'
import { VOICE_PACK, formatInr, planLimits, UNLIMITED } from '@/services/entitlements/plan.catalog'
import { PlanCta } from './PlanCta'
import { PlanFinder } from './PlanFinder'
import { PricingJsonLd } from './PricingJsonLd'
import { buildFinder } from './finder'
import { FEATURES, TOOL_NAMES, cappedTools, cardLines, includes, priceSuffix, shortBilling, shownPlans, yearlyNotes } from './plan-text'

export const dynamic = 'force-dynamic'

export const metadata = policyMetadata(
  { slug: 'pricing', title: 'Pricing' },
  {
    description: PASSES
      ? 'Plans and prices for Not Cooked Jobs in Indian rupees: a Free plan, a one-time Trial Pass, and Basic and Premium plans for a month or a year, paid once with nothing to renew. See exactly what each plan includes.'
      : 'Plans and prices for Not Cooked Jobs in Indian rupees: a Free plan, a one-time Trial Pass, and Basic and Premium plans billed monthly or yearly. See exactly what each plan includes.',
  },
)

const PAYMENT_KEY_VAR = 'NEXT_PUBLIC_RAZORPAY_KEY_ID'

// The quick links under the title. Each one is a section of this page (and the FAQ answers it points to are inside "faq").
const PILLS = [
  { id: 'plans', label: 'Plans' },
  { id: 'extra-voice-interview', label: 'Voice interview' },
  { id: 'compare', label: 'Compare' },
  { id: 'faq', label: 'Questions' },
]

// ---------------------------------------------------------------------------------------------------------------------
// The comparison table
// ---------------------------------------------------------------------------------------------------------------------

function numberCell(plan, n) {
  if (n === 0) return { on: false, text: 'Not included' }
  if (n === UNLIMITED) return { on: true, text: 'Unlimited' }
  return { on: true, text: plan.trial ? `${n} during the ${plan.duration_days} days` : `${n} a month` }
}

const TABLE_ROWS = [
  { label: 'How you pay', cell: (plan) => ({ on: true, text: shortBilling(plan) }) },
  { label: 'AI actions', cell: (plan) => numberCell(plan, usableAiActions(plan)) },
  { label: 'Text interviews', cell: (plan) => numberCell(plan, planLimits(plan).textInterviews) },
  { label: 'Voice interviews', cell: (plan) => numberCell(plan, planLimits(plan).voiceInterviews) },
  { label: 'Job searches', cell: (plan) => numberCell(plan, planLimits(plan).jobSearches) },
  { label: 'PDF exports', cell: (plan) => numberCell(plan, planLimits(plan).pdfExports) },
  {
    label: 'Resume check and ATS match',
    cell: (plan) => {
      if (!includes(plan, ['resume_analysis', 'ats_analysis'])) return { on: false, text: 'Not included' }
      const tools = cappedTools(plan).filter((t) => t.name === TOOL_NAMES.resume_analysis || t.name === TOOL_NAMES.ats_analysis)
      const quotas = new Set(tools.map((t) => t.quota))
      if (tools.length && quotas.size === 1) return { on: true, text: `${[...quotas][0]} each a month` }
      return { on: true, text: 'Within AI actions' }
    },
  },
  ...FEATURES.map((feature) => ({
    label: feature.label,
    cell: (plan) => (includes(plan, feature.codes) ? { on: true, text: 'Within AI actions' } : { on: false, text: 'Not included' }),
  })),
  { label: 'Resume builder, job tracker and analytics dashboard', cell: () => ({ on: true, text: 'Unlimited' }) },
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
  const notes = yearlyNotes(plan, plans)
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
          {lines.map((line) => (
            <li key={line.text} className={`flex items-start gap-2 ${line.on ? 'text-foreground/90' : 'text-muted-foreground/70'}`}>
              {line.on
                ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                : <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>{line.text}</span>
            </li>
          ))}
        </ul>

        {notes.length ? (
          <div className="mt-4 space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-[12px] leading-relaxed text-muted-foreground">
            {notes.map((note) => <p key={note}>{note}</p>)}
          </div>
        ) : null}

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

// A few bars that move like a sound level, beside the extra voice interview. Decoration only.
const BARS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.05, 1.2]

export default function PricingPage() {
  const plans = shownPlans()
  const paymentsEnabled = Boolean((process.env[PAYMENT_KEY_VAR] || '').trim())
  const faqs = faqFromSections(pricingFaq.sections)
  const voice = formatInr(VOICE_PACK.price_paise)
  const finder = buildFinder(plans)

  const trust = (
    <>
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

      <PolicyFrame>
        <main className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <PolicyHero
            slug="pricing"
            eyebrow="Plans and pricing"
            title="Simple prices,"
            emphasis="in rupees."
            summary="Start free. Pay only when you need more. Prices are in Indian rupees and include applicable taxes, if any."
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
              Every plan includes the resume builder, the job tracker and the analytics dashboard without a limit. An AI action is one request to a language model, such as a resume check; <a href="#what-is-an-ai-action" className="underline underline-offset-4 hover:text-foreground">see what counts</a>. Allowances reset on the first day of each month.{PASSES ? ' A paid plan is one payment for its period. It ends by itself and nothing renews; you can add more time whenever you like.' : ''}
            </p>
          </section>

          {/* One extra voice interview */}
          <section id="extra-voice-interview" aria-labelledby="extra-voice-heading" className="mt-20 scroll-mt-32">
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
                      <Mic className="h-6 w-6 text-primary" aria-hidden="true" />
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
                      <span className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">one time · {countOf(VOICE_PACK.credits, 'voice interview')}</span>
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
              <Eyebrow>02 · Compare</Eyebrow>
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
              Text interviews and voice interviews are counted separately from AI actions. Job searches and PDF exports have their own limits.
            </p>
          </section>

          {/* Questions */}
          <section id="faq" aria-labelledby="faq-heading" className="mx-auto mt-24 max-w-3xl scroll-mt-32">
            <div className="mb-8 text-center">
              <Eyebrow>03 · Questions</Eyebrow>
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
