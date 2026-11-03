// The page about the video interview. A server component.
//
// The video interview is what Not Cooked Jobs is built around, so it has a page of its own: what it is, how it goes, what you get, which
// plans include it and the questions people ask (with FAQ markup for search engines). Every number comes from the plan catalog through
// packages/seo/video-interview.js (shared with the home page, the footer and the plan cards on /pricing), so this page cannot disagree
// with what the plans give. No price or count is typed in here; tests/policy/policy-content.test.mjs fails if a rupee amount appears.
//
// All the words are drawn by the server and are always visible: the questions are <details> elements that still hold their answers.
// What is said about recording repeats the Privacy Policy and links to it.
//
// Payments: the page quotes prices, so it says the way /pricing does when the paid ways in cannot be bought yet. It reads the same public
// Razorpay key by name when the page is rendered (not inlined at build time), and is rendered on every request, so setting the variable is enough.
import Link from 'next/link'
import { ArrowRight, Camera, Check, ClipboardCheck, ListChecks, MessagesSquare, Minus, ShieldCheck, Video } from 'lucide-react'
import { BreadcrumbJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { CHIP, FaqItem, PolicyBlock, PolicyContactBox, PolicyFrame, PolicyHero, policyMetadata } from '@/packages/seo/PolicyPage'
import { FaqControls, Spotlight } from '@/packages/seo/PageChrome'
import InterviewerStageSlot from '@/packages/seo/InterviewerStageSlot'
import { faqFromSections, stripInline } from '@/packages/seo/policies/markup'
import {
  EXTRA_VIDEO, VIDEO_INTRO, VIDEO_PAGE, VIDEO_POINTS, VIDEO_STEPS, videoAllowanceText, videoFaqSections,
} from '@/packages/seo/video-interview'
import { formatInr } from '@/services/entitlements/plan.catalog'
import { priceSuffix, shownPlans } from '../pricing/plan-text'
import { VideoCta } from './VideoCta'

export const dynamic = 'force-dynamic'

const PAYMENT_KEY_VAR = 'NEXT_PUBLIC_RAZORPAY_KEY_ID'

export const metadata = policyMetadata(
  { slug: VIDEO_PAGE.slug, title: VIDEO_PAGE.title },
  { description: VIDEO_PAGE.description },
)

const POINT_ICON = { list: ListChecks, messages: MessagesSquare, clipboard: ClipboardCheck, camera: Camera }

function Eyebrow({ children }) {
  return <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">{children}</div>
}

export default function VideoInterviewPage() {
  const plans = shownPlans()
  const paymentsEnabled = Boolean((process.env[PAYMENT_KEY_VAR] || '').trim())
  const sections = videoFaqSections({ paymentsEnabled })
  const faqs = faqFromSections(sections)

  const trust = (
    <>
      <span className={CHIP}><Video className="h-3 w-3 text-primary" aria-hidden="true" /> Live AI interviewer</span>
      <span className={CHIP}><Camera className="h-3 w-3 text-primary" aria-hidden="true" /> Video, voice only or text</span>
      <Link href="/privacy#audio-video" className={`${CHIP} !no-underline transition hover:border-primary/40 hover:!text-foreground`}>
        <ShieldCheck className="h-3 w-3 text-primary" aria-hidden="true" /> What is recorded
      </Link>
    </>
  )

  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Video interviews', href: VIDEO_PAGE.path }]} />
      <FAQJsonLd faqs={faqs} />

      <PolicyFrame>
        <main className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <PolicyHero
            slug={VIDEO_PAGE.slug}
            eyebrow="Video interviews"
            title="Practise on camera with"
            emphasis="a live AI interviewer."
            summary={`${VIDEO_INTRO} It is the heart of Not Cooked Jobs.`}
            extra={trust}
          />

          <VideoCta className="mt-8" />

          {!paymentsEnabled ? (
            <p role="status" data-testid="video-payments-note" className="mt-5 flex max-w-2xl items-start gap-3 rounded-2xl border border-primary/25 bg-primary/[0.06] px-5 py-3 text-[13px] leading-relaxed text-foreground/90">
              <span aria-hidden="true" className="relative mt-1.5 flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
              </span>
              <span>Payments are opening soon, so the paid plans and the extra video interview cannot be bought yet. The Free plan is available now.</span>
            </p>
          ) : null}

          {/* How it goes */}
          <section id="how-it-works" aria-labelledby="how-heading" className="mt-20 scroll-mt-28">
            <div className="mb-8">
              <Eyebrow>01 · How it works</Eyebrow>
              <h2 id="how-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                Four steps, <span className="italic text-gold-gradient">start to report.</span>
              </h2>
            </div>
            <Spotlight as="ol" aria-label="How a video interview goes" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {VIDEO_STEPS.map((step, index) => (
                <li key={step.title} className="spot glass relative flex flex-col rounded-3xl p-6 transition duration-300 hover:border-primary/35">
                  <span aria-hidden="true" className="font-display text-4xl leading-none text-gold-gradient">{String(index + 1).padStart(2, '0')}</span>
                  <h3 className="mt-4 font-display text-xl leading-tight text-foreground/95">{step.title}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{step.text}</p>
                </li>
              ))}
            </Spotlight>
          </section>

          {/* What you get */}
          <section id="what-you-get" aria-labelledby="get-heading" className="mt-20 scroll-mt-28">
            <Spotlight>
              <div className="spot glass relative overflow-hidden rounded-[2rem] p-6 md:p-10">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{ background: 'radial-gradient(50% 70% at 0% 0%, rgba(245,201,123,0.12) 0%, transparent 70%), radial-gradient(45% 70% at 100% 100%, rgba(168,139,250,0.14) 0%, transparent 70%)' }}
                />
                <div className="relative grid items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
                  <div>
                    <Eyebrow>02 · What you get</Eyebrow>
                    <h2 id="get-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                      An interview that <span className="italic text-gold-gradient">answers back.</span>
                    </h2>
                    <p className="mt-4 max-w-xl text-[14px] leading-relaxed text-muted-foreground">
                      Reading a list of questions is easy. Answering them out loud, to an interviewer that follows up on what you said, is closer to a real interview.
                    </p>
                    <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                      {VIDEO_POINTS.map(({ icon, title, text }) => {
                        const Icon = POINT_ICON[icon]
                        return (
                          <li key={title} className="flex items-start gap-3 rounded-2xl border border-white/10 bg-black/20 p-4 transition duration-300 hover:border-primary/30">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10">
                              <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                            </span>
                            <span>
                              <span className="block text-[13.5px] font-medium text-foreground">{title}</span>
                              <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted-foreground">{text}</span>
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                  <InterviewerStageSlot />
                </div>
              </div>
            </Spotlight>
          </section>

          {/* In each plan */}
          <section id="plans" aria-labelledby="plans-heading" className="mt-20 scroll-mt-28">
            <div className="mb-8">
              <Eyebrow>03 · In each plan</Eyebrow>
              <h2 id="plans-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                How many you <span className="italic text-purple-gradient">get.</span>
              </h2>
              <p className="mt-3 max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground">
                Video interviews have their own allowance, separate from the AI actions you use for resume checks. A voice-only interview uses the same allowance.
              </p>
            </div>
            <div className="overflow-x-auto rounded-3xl border border-white/10 bg-white/[0.02]">
              <table className="w-full border-collapse text-left text-[13px] leading-snug">
                <caption className="sr-only">Video interviews in each plan</caption>
                <thead>
                  <tr className="border-b border-white/10 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                    <th scope="col" className="px-3 py-3.5 font-medium sm:px-4">Plan</th>
                    <th scope="col" className="px-3 py-3.5 font-medium sm:px-4">Price</th>
                    <th scope="col" className="px-3 py-3.5 font-medium sm:px-4">Video interviews</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {plans.map((plan) => {
                    const text = videoAllowanceText(plan)
                    const included = text !== 'Not included'
                    return (
                      <tr key={plan.code} data-plan={plan.code} className="transition-colors hover:bg-white/[0.03]">
                        <th scope="row" className="px-3 py-3 text-[14px] font-medium text-foreground/95 sm:px-4">{plan.name}</th>
                        <td className="px-3 py-3 text-foreground/85 sm:px-4">{formatInr(plan.price_paise)} <span className="text-muted-foreground">{priceSuffix(plan)}</span></td>
                        <td className="px-3 py-3 text-foreground/85 sm:px-4">
                          <span className="inline-flex items-start gap-1.5">
                            {included
                              ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                              : <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />}
                            <span className={included ? '' : 'text-muted-foreground/70'}>{text}</span>
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                  <tr data-plan="extra">
                    <th scope="row" className="px-3 py-3 text-[14px] font-medium text-foreground/95 sm:px-4">{EXTRA_VIDEO.name}</th>
                    <td className="px-3 py-3 text-foreground/85 sm:px-4">{EXTRA_VIDEO.priceLabel} <span className="text-muted-foreground">one time</span></td>
                    <td className="px-3 py-3 text-foreground/85 sm:px-4">
                      <span className="inline-flex items-start gap-1.5">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <span>{EXTRA_VIDEO.credits} on any plan, including Free</span>
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-[12.5px] leading-relaxed text-muted-foreground">
              <Link href="/pricing#compare" className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground">
                Compare every plan <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
              {' '}or read about the <Link href="/pricing#extra-voice-interview" className="underline underline-offset-4 hover:text-foreground">extra video interview</Link>.
            </p>
          </section>

          {/* Questions */}
          <section id="faq" aria-labelledby="faq-heading" className="mx-auto mt-24 max-w-3xl scroll-mt-28">
            <div className="mb-8 text-center">
              <Eyebrow>04 · Questions</Eyebrow>
              <h2 id="faq-heading" className="mt-3 font-display text-3xl leading-tight md:text-5xl">
                Video interview <span className="italic text-gold-gradient">questions.</span>
              </h2>
              <FaqControls scope="faq" className="mt-5" />
            </div>
            <div className="space-y-3">
              {sections.map((section) => (
                <FaqItem key={section.id} id={section.id} question={stripInline(section.heading)}>
                  {section.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
                </FaqItem>
              ))}
            </div>
          </section>

          <div className="mt-16 text-center">
            <p className="font-display text-2xl leading-tight text-foreground/95 md:text-3xl">Ready to answer out loud?</p>
            <VideoCta className="mt-6 justify-center" />
          </div>

          <PolicyContactBox />
        </main>
      </PolicyFrame>
    </>
  )
}
