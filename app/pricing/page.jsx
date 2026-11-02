// The public Pricing page. A server component.
//
// Everything on it is read from the plan catalog (services/entitlements/plan.catalog.js) and from the pricing FAQ text module, so
// the page cannot disagree with what the product sells. No price or limit is typed in here; tests/policy/policy-content.test.mjs
// fails if a rupee amount appears in this file.
//
// Payments: a paid plan only shows a checkout button when the public Razorpay key is configured (NEXT_PUBLIC_RAZORPAY_KEY_ID, the
// same value the checkout API hands to the browser). Otherwise every paid plan shows a disabled "Payments opening soon" button and a
// notice near the top says so, so the page never offers a payment it cannot take. The variable is read by name when the page is
// rendered (not inlined at build time), and the page is rendered on every request, so setting the variable is enough.
import Link from 'next/link'
import { Check, Minus, ShieldCheck, RefreshCw, FileText, Sparkles, Mic } from 'lucide-react'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { BreadcrumbJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { PolicyBlock, PolicyContactBox, PolicyLinks, policyMetadata } from '@/packages/seo/PolicyPage'
import { faqFromSections, stripInline } from '@/packages/seo/policies/markup'
import pricingFaq from '@/packages/seo/policies/pricing-faq'
import { PASSES, billingNote, countOf, joinNames, usableAiActions, periodLabel } from '@/packages/seo/policies/_shared'
import { SEED_PLANS, VOICE_PACK, formatInr, planLimits, UNLIMITED } from '@/services/entitlements/plan.catalog'
import { PlanCta } from './PlanCta'
import { PricingJsonLd } from './PricingJsonLd'

export const dynamic = 'force-dynamic'

export const metadata = policyMetadata(
  { slug: 'pricing', title: 'Pricing' },
  {
    description: PASSES
      ? 'Plans and prices for Not Cooked Jobs in Indian rupees: a Free plan, a one-time Trial Pass, and Basic and Premium plans for a month or a year, paid once with nothing to renew. See exactly what each plan includes.'
      : 'Plans and prices for Not Cooked Jobs in Indian rupees: a Free plan, a one-time Trial Pass, and Basic and Premium plans billed monthly or yearly. See exactly what each plan includes.',
  },
)

// ---------------------------------------------------------------------------------------------------------------------
// What the catalog says, turned into the words the page uses
// ---------------------------------------------------------------------------------------------------------------------

const PAYMENT_KEY_VAR = 'NEXT_PUBLIC_RAZORPAY_KEY_ID'

// The plans are shown grouped by tier (Free and Trial, then Basic monthly and yearly, then Premium monthly and yearly). Any plan
// the catalog adds later is still shown, after these, in catalog order.
const LAYOUT_ORDER = ['free', 'trial_pass', 'basic_monthly', 'basic_yearly', 'premium_monthly', 'premium_yearly']

function shownPlans() {
  const rank = (plan) => {
    const at = LAYOUT_ORDER.indexOf(plan.code)
    return at === -1 ? LAYOUT_ORDER.length + plan.display_order : at
  }
  return SEED_PLANS.filter((plan) => plan.visible !== false && plan.active !== false).sort((a, b) => rank(a) - rank(b))
}

const TOOL_NAMES = { resume_analysis: 'resume check', ats_analysis: 'ATS match', resume_rewrite: 'resume rewrite' }

// The features that are included or not, plan by plan, other than the numbers.
const FEATURES = [
  { label: 'Resume rewrite', codes: ['resume_rewrite'] },
  { label: 'Interview preparation and skill-gap analysis', codes: ['interview_preparation', 'skill_gap_analysis'] },
  { label: 'Cover letters', codes: ['cover_letter_generation'] },
  { label: 'LinkedIn profile review', codes: ['linkedin_analysis'] },
  { label: 'Career coach', codes: ['career_coach'] },
]

const includes = (plan, codes) => codes.every((code) => plan.entitlements?.[code]?.enabled)
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1)
const orInfinity = (n) => (n === UNLIMITED ? Infinity : n)

// The AI tools that have a small limit of their own inside the pool (today: the three tools of the Free plan).
function cappedTools(plan) {
  return Object.entries(plan.entitlements || {})
    .filter(([, e]) => e && e.enabled && e.fair_usage && !e.unlimited)
    .map(([code, e]) => ({ name: TOOL_NAMES[code] || code.replace(/_/g, ' '), quota: e.quota }))
}

function toolsText(tools) {
  const names = joinNames(tools.map((t) => t.name))
  const quotas = new Set(tools.map((t) => t.quota))
  return quotas.size === 1 ? `${names}, ${[...quotas][0]} each` : joinNames(tools.map((t) => `${t.name} ${t.quota}`))
}

// "a month" for a monthly allowance. The Trial Pass has one allowance for its whole length, and nothing is added to "none" or "unlimited".
const monthly = (plan, n) => (plan.trial || n === 0 || n === UNLIMITED ? '' : ' a month')

function quantity(plan, n, singular, plural) {
  if (n === UNLIMITED) return `Unlimited ${plural || `${singular}s`}`
  return `${capital(countOf(n, singular, plural))}${monthly(plan, n)}`
}

function priceSuffix(plan) {
  if (!plan.price_paise) return 'no time limit'
  if (plan.trial) return `one time · ${plan.duration_days} days`
  if (PASSES) return `one payment · ${periodLabel(plan)}` // a plan sold as a pass is paid once and simply ends: never "/ month"
  if (plan.duration_days === 365) return '/ year'
  if (plan.duration_days === 30) return '/ month'
  return `/ ${plan.duration_days} days`
}

// Lines of a plan card: { on, text }. "on" decides the tick or the dash.
function cardLines(plan) {
  const l = planLimits(plan)
  const usable = usableAiActions(plan)
  const tools = cappedTools(plan)
  const lines = [
    { on: usable > 0, text: tools.length ? `${usable} AI actions${monthly(plan, usable)}: ${toolsText(tools)}` : `${usable} AI actions${monthly(plan, usable)}` },
    { on: l.textInterviews !== 0, text: quantity(plan, l.textInterviews, 'text interview') },
    { on: l.voiceInterviews !== 0, text: quantity(plan, l.voiceInterviews, 'voice interview') },
    { on: l.jobSearches !== 0, text: quantity(plan, l.jobSearches, 'job search', 'job searches') },
    { on: l.pdfExports !== 0, text: quantity(plan, l.pdfExports, 'PDF export') },
  ]
  for (const feature of FEATURES) {
    const on = includes(plan, feature.codes)
    lines.push({ on, text: on ? feature.label : `${feature.label} not included` })
  }
  return lines
}

// The yearly plans are compared with their monthly twin in plain words, because Premium Yearly has lower monthly limits.
function yearlyNotes(plan, plans) {
  if (plan.duration_days !== 365) return []
  const twin = plans.find((p) => p.code === plan.code.replace(/_yearly$/, '_monthly'))
  if (!twin) return []
  const notes = []
  const saved = twin.price_paise * 12 - plan.price_paise
  if (saved > 0) notes.push(`Costs ${formatInr(saved)} less than twelve ${twin.name} payments.`)

  const mine = planLimits(plan)
  const theirs = planLimits(twin)
  const metrics = [
    { mine: usableAiActions(plan), theirs: usableAiActions(twin), say: (n) => `${n} AI actions` },
    { mine: mine.textInterviews, theirs: theirs.textInterviews, say: (n) => countOf(n, 'text interview') },
    { mine: mine.voiceInterviews, theirs: theirs.voiceInterviews, say: (n) => countOf(n, 'voice interview') },
  ].filter((m) => m.mine !== m.theirs)
  if (!metrics.length) notes.push(`Same monthly limits as ${twin.name}.`)
  else if (metrics.every((m) => orInfinity(m.mine) < orInfinity(m.theirs))) notes.push(`Lower monthly limits than ${twin.name}, which has ${joinNames(metrics.map((m) => m.say(m.theirs)))} a month.`)
  else notes.push(`The monthly limits differ from ${twin.name}. The comparison table below has the details.`)
  return notes
}

// ---------------------------------------------------------------------------------------------------------------------
// The comparison table
// ---------------------------------------------------------------------------------------------------------------------

const shortBilling = (plan) => {
  if (!plan.price_paise) return 'No payment'
  if (plan.trial || PASSES) return 'One payment, no renewal'
  return `Renews every ${plan.duration_days === 365 ? 'year' : 'month'}`
}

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

function PlanCard({ plan, plans, paymentsEnabled }) {
  const lines = cardLines(plan)
  const notes = yearlyNotes(plan, plans)
  const perMonth = plan.duration_days === 365 ? `About ${formatInr(plan.price_paise / 12)} a month` : null
  return (
    <li className="flex">
      <article data-plan={plan.code} aria-labelledby={`plan-${plan.code}`} className="glass flex w-full flex-col rounded-3xl p-6">
        <h3 id={`plan-${plan.code}`} className="font-display text-2xl leading-tight text-foreground/95">{plan.name}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground lg:min-h-[2.75rem]">{plan.description}</p>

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

// The same look as the policy pages for the long answers below.
const PROSE = 'text-[14px] leading-relaxed text-foreground/85 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_li]:leading-relaxed [&_strong]:text-primary [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:opacity-80'

function Eyebrow({ children }) {
  return <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">{children}</div>
}

export default function PricingPage() {
  const plans = shownPlans()
  const paymentsEnabled = Boolean((process.env[PAYMENT_KEY_VAR] || '').trim())
  const faqs = faqFromSections(pricingFaq.sections)
  const voice = formatInr(VOICE_PACK.price_paise)

  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Pricing', href: '/pricing' }]} />
      <FAQJsonLd faqs={faqs} />
      <PricingJsonLd plans={plans} voicePack={VOICE_PACK} />

      <div className="relative min-h-screen overflow-hidden bg-[#050308] text-foreground">
        <div className="pointer-events-none absolute inset-0">
          <div
            className="absolute inset-0"
            style={{ background: 'radial-gradient(45% 55% at 20% 10%, rgba(245,201,123,0.12) 0%, transparent 60%), radial-gradient(35% 45% at 85% 70%, rgba(168,139,250,0.10) 0%, transparent 60%)' }}
          />
        </div>
        <div className="relative z-10">
          <MarketingHeader />

          <main className="container mx-auto max-w-6xl px-4 pb-16 sm:px-6">
            {/* Hero */}
            <section className="mx-auto max-w-3xl pt-14 text-center md:pt-20" aria-labelledby="pricing-heading">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
                <Sparkles className="h-3 w-3" aria-hidden="true" /> Plans and pricing
              </div>
              <h1 id="pricing-heading" className="mt-8 font-display text-4xl leading-[1.02] md:text-6xl">
                <span className="text-gold-gradient">Simple prices,</span>{' '}
                <span className="italic text-foreground/95">in rupees.</span>
              </h1>
              <p className="mt-6 text-[15px] leading-relaxed text-muted-foreground">
                Start free. Pay only when you need more. Prices are in Indian rupees and include applicable taxes, if any.
              </p>
              <ul className="mt-8 flex flex-col items-center justify-center gap-3 text-[12.5px] text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-8">
                <li className="inline-flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" /> Payments are processed by Razorpay</li>
                <li className="inline-flex items-center gap-2"><RefreshCw className="h-4 w-4 text-primary" aria-hidden="true" /> {PASSES ? 'Nothing renews: pay once per plan' : 'Cancel renewal at any time'}</li>
                <li className="inline-flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
                  <Link href="/refund" className="underline underline-offset-4 transition hover:text-foreground">Refund and cancellation policy</Link>
                </li>
              </ul>
              {!paymentsEnabled ? (
                <p role="status" className="mx-auto mt-8 max-w-xl rounded-2xl border border-primary/25 bg-primary/[0.06] px-5 py-3 text-[13px] leading-relaxed text-foreground/90">
                  Payments are opening soon, so the paid plans cannot be bought yet. The Free plan is available now.
                </p>
              ) : null}
            </section>

            {/* Plans */}
            <section id="plans" aria-labelledby="plans-heading" className="mt-16 scroll-mt-24">
              <div className="mb-8 text-center">
                <Eyebrow>01 · Plans</Eyebrow>
                <h2 id="plans-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                  Choose what <span className="italic text-gold-gradient">fits.</span>
                </h2>
              </div>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-flow-col lg:grid-cols-3 lg:grid-rows-[auto_auto]">
                {plans.map((plan) => <PlanCard key={plan.code} plan={plan} plans={plans} paymentsEnabled={paymentsEnabled} />)}
              </ul>
              <p className="mx-auto mt-6 max-w-3xl text-center text-[12.5px] leading-relaxed text-muted-foreground">
                Every plan includes the resume builder, the job tracker and the analytics dashboard without a limit. An AI action is one request to a language model, such as a resume check; <a href="#what-is-an-ai-action" className="underline underline-offset-4 hover:text-foreground">see what counts</a>. Allowances reset on the first day of each month.{PASSES ? ' A paid plan is one payment for its period. It ends by itself and nothing renews; you can add more time whenever you like.' : ''}
              </p>
            </section>

            {/* One extra voice interview */}
            <section id="extra-voice-interview" aria-labelledby="extra-voice-heading" className="mt-16 scroll-mt-24">
              <div className="glass flex flex-col gap-6 rounded-3xl p-6 md:flex-row md:items-center md:justify-between md:p-8">
                <div className="flex items-start gap-4">
                  <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                    <Mic className="h-5 w-5 text-primary" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 id="extra-voice-heading" className="font-display text-2xl leading-tight md:text-3xl">{VOICE_PACK.name}</h2>
                    <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed text-muted-foreground">
                      {VOICE_PACK.description} You can buy it on any plan, including Free. It is a one-time payment and does not renew.
                    </p>
                    <p className="mt-2 max-w-xl text-[12.5px] leading-relaxed text-muted-foreground">
                      It has no cash value and cannot be transferred to another person or account.
                    </p>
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
            </section>

            {/* Comparison */}
            <section id="compare" aria-labelledby="compare-heading" className="mt-16 scroll-mt-24">
              <div className="mb-8 text-center">
                <Eyebrow>02 · Compare</Eyebrow>
                <h2 id="compare-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                  Every plan, <span className="italic text-purple-gradient">side by side.</span>
                </h2>
                <p className="mx-auto mt-3 max-w-xl text-[13px] text-muted-foreground">On a small screen, scroll the table sideways.</p>
              </div>
              <div
                role="region"
                tabIndex={0}
                aria-label="Comparison of all plans. Scrolls sideways on small screens."
                className="overflow-x-auto rounded-3xl border border-white/10 bg-white/[0.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <table className="w-full min-w-[56rem] border-collapse text-left text-[13px] leading-snug">
                  <caption className="sr-only">What each plan includes, and what it costs</caption>
                  <thead>
                    <tr className="border-b border-white/10">
                      <th scope="col" className="sticky left-0 z-10 w-36 bg-[#0b0912] px-3 py-4 text-[10px] sm:w-56 sm:px-4 font-medium uppercase tracking-[0.2em] text-muted-foreground">Plan</th>
                      {plans.map((plan) => (
                        <th key={plan.code} scope="col" className="px-3 py-4 align-bottom">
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
                        {plans.map((plan) => (
                          <td key={plan.code} className="px-3 py-3 align-top text-foreground/85"><Cell cell={row.cell(plan)} /></td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mx-auto mt-4 max-w-3xl text-center text-[12.5px] leading-relaxed text-muted-foreground">
                Text interviews and voice interviews are counted separately from AI actions. Job searches and PDF exports have their own limits.
              </p>
            </section>

            {/* Questions */}
            <section id="faq" aria-labelledby="faq-heading" className="mx-auto mt-20 max-w-3xl scroll-mt-24">
              <div className="mb-8 text-center">
                <Eyebrow>03 · Questions</Eyebrow>
                <h2 id="faq-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                  Pricing <span className="italic text-gold-gradient">questions.</span>
                </h2>
              </div>
              <div className="space-y-8">
                {pricingFaq.sections.map((section) => (
                  <div key={section.id} id={section.id} className="scroll-mt-24">
                    <h3 className="font-display text-xl leading-tight text-foreground/95">{stripInline(section.heading)}</h3>
                    <div className={`mt-2 space-y-3 ${PROSE}`}>
                      {section.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
                    </div>
                  </div>
                ))}
              </div>
              <div className={PROSE}>
                <PolicyContactBox />
              </div>
              <PolicyLinks current="pricing" />
            </section>
          </main>

          <MarketingFooter />
        </div>
      </div>
    </>
  )
}
