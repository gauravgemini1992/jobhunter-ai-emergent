'use client'
// v3.4.0 — Founding Member Beta pricing UI (client component).
import Link from 'next/link'
import { GoldMandalaLogo, GradientButton } from '@/components/ds'
import { Crown, MessageSquare, ArrowRight, Sparkles, Rocket, Bell } from 'lucide-react'

const BENEFITS = [
  { icon: Sparkles, title: 'Unlimited Beta Access', body: 'Every intelligence engine, uncapped. Resume, ATS, Career, Interview, Applications, Offers.' },
  { icon: Rocket,   title: 'Early Feature Access', body: 'You see new capabilities weeks before public launch — voice interviews, video, and more.' },
  { icon: Crown,    title: 'Founding Member Recognition', body: 'Permanent “Founding Member” badge on your profile. Your input shapes the roadmap.' },
  { icon: Bell,     title: 'Direct Line to Founders', body: 'Feedback goes straight to us. Feature votes count 3× during Beta.' },
]

const PLAN_TEASERS = [
  { name: 'Starter',    price: 'Free forever', desc: 'Core intelligence — always free' },
  { name: 'Pro',        price: 'Coming Soon',  desc: 'Unlimited AI + priority scoring', highlight: true },
  { name: 'Career+',    price: 'Coming Soon',  desc: 'Voice coach, video rehearsal, priority support' },
  { name: 'Enterprise', price: 'Coming Soon',  desc: 'Teams, integrations, SSO, admin controls' },
]

export function BetaPricing() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050308] text-foreground">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 20% 15%, rgba(245,201,123,0.16) 0%, transparent 60%), radial-gradient(35% 45% at 85% 80%, rgba(168,139,250,0.14) 0%, transparent 60%)' }} />
      </div>
      <div className="relative z-10">
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#060916]/60 backdrop-blur-2xl">
          <div className="container mx-auto flex items-center justify-between gap-3 px-4 sm:px-6 py-3">
            <Link href="/" className="flex items-center gap-2 sm:gap-3 min-w-0">
              <GoldMandalaLogo size={32} animated={false} />
              <div className="text-[13px] font-medium whitespace-nowrap">Not <span className="font-display italic">Cooked</span> Jobs</div>
            </Link>
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <Link href="/sign-in" className="hidden sm:inline text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">Sign in</Link>
              <Link href="/sign-up"><GradientButton variant="gold" size="sm" icon={ArrowRight}><span className="hidden sm:inline">Claim Founding Access</span><span className="sm:hidden">Join Beta</span></GradientButton></Link>
            </div>
          </div>
        </header>

        <section className="container mx-auto px-4 sm:px-6 pt-16 md:pt-24 pb-12 md:pb-16 text-center max-w-4xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
            <Crown className="h-3 w-3" /> Founding Member Beta
          </div>
          <h1 className="mt-6 font-display leading-[1.02] text-[clamp(2.5rem,9vw,6rem)] md:text-8xl md:leading-[0.98]">
            <span className="text-gold-gradient">Free during Beta.</span><br />
            <span className="italic text-purple-gradient">Exclusive by design.</span>
          </h1>
          <p className="mt-6 mx-auto max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
            Not Cooked Jobs is not a freemium job board. It’s an AI Career Operating System, and it’s free during Beta because early users shape it. Every Founding Member gets permanent recognition, uncapped access, and direct influence on the roadmap.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/sign-up"><GradientButton variant="gold" size="lg" icon={ArrowRight}>Claim Founding Access</GradientButton></Link>
            <Link href="/#s2" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
              See the Career OS <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </section>

        <section className="container mx-auto px-4 sm:px-6 pb-12 md:pb-16">
          <div className="text-center mb-8 md:mb-10">
            <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">01 · What you get</div>
            <h2 className="mt-3 font-display text-3xl leading-tight md:text-5xl">
              Every Beta member is a <span className="italic text-gold-gradient">founding member</span>.
            </h2>
          </div>
          <div className="grid gap-4 md:gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {BENEFITS.map((b, i) => (
              <div key={i} className="glass rounded-3xl p-5 md:p-6">
                <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                  <b.icon className="h-5 w-5 text-primary" />
                </div>
                <div className="mt-4 font-display text-xl leading-tight">{b.title}</div>
                <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{b.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="container mx-auto px-4 sm:px-6 pb-12 md:pb-16">
          <div className="text-center mb-8 md:mb-10">
            <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">02 · After Beta</div>
            <h2 className="mt-3 font-display text-3xl leading-tight md:text-5xl">
              Premium plans, <span className="italic text-purple-gradient">coming soon.</span>
            </h2>
            <p className="mt-3 max-w-xl mx-auto text-[13px] text-muted-foreground">
              We’ll enable paid plans once the platform is battle-tested by Founding Members. No credit card required today.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PLAN_TEASERS.map((p) => (
              <div key={p.name} className={`glass rounded-3xl p-5 md:p-6 ${p.highlight ? 'border-primary/40 bg-primary/[0.05]' : ''}`}>
                {p.highlight && (
                  <div className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-[9px] uppercase tracking-[0.22em] text-primary mb-3">
                    Most anticipated
                  </div>
                )}
                <div className="font-display text-2xl leading-tight">{p.name}</div>
                <div className="mt-2 text-[11px] uppercase tracking-[0.24em] text-primary/80">{p.price}</div>
                <p className="mt-3 text-[13px] text-muted-foreground min-h-[38px]">{p.desc}</p>
                <div className="mt-5 pt-4 border-t border-white/[0.06] text-[11px] text-muted-foreground/80">Founding Members priced-in first.</div>
              </div>
            ))}
          </div>
        </section>

        <section className="container mx-auto px-4 sm:px-6 pb-20 md:pb-24 text-center">
          <div className="glass rounded-3xl p-6 md:p-10 max-w-3xl mx-auto">
            <div className="grid mx-auto h-14 w-14 place-items-center rounded-2xl border border-secondary/25 bg-secondary/10">
              <MessageSquare className="h-6 w-6 text-secondary" />
            </div>
            <h3 className="mt-5 font-display text-2xl md:text-4xl leading-tight">
              <span className="text-gold-gradient">Your voice</span>{' '}
              <span className="italic text-purple-gradient">shapes the roadmap.</span>
            </h3>
            <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
              Founding Members can vote on features, request new capabilities, and receive early access to voice mock interviews, video simulation, and the recruiter marketplace.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link href="/sign-up"><GradientButton variant="gold" icon={Crown}>Become a Founding Member</GradientButton></Link>
              <Link href="/beta" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
                See the roadmap <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>
          <div className="mt-10 flex items-center justify-center gap-3 text-[10px] uppercase tracking-[0.32em] text-muted-foreground/60">
            <span className="h-px w-8 bg-muted-foreground/30" />
            <span>Not Cooked Jobs · The Career Operating System</span>
            <span className="h-px w-8 bg-muted-foreground/30" />
          </div>
        </section>
      </div>
    </div>
  )
}
