'use client'
// v3.2.1 — Cinematic AI Career Operating System landing.
// Not a features page. A guided journey. Scenes progress like a product launch.
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence, useScroll, useTransform } from 'framer-motion'
import {
  AuroraBg, GlassCard, GoldMandalaLogo, GradientButton, GlowRing,
  StatCounter, ScorePill, SectionHeader, MotionSection, ChoiceCard,
  CapabilityCard, JourneyTimeline, AICompanion,
} from '@/components/ds'
import { CareerOrbit, ParticleField } from '@/components/ds/three'
import {
  Sparkles, Brain, Target, Rocket, Compass, LineChart, Briefcase, GraduationCap,
  FileText, Users, Trophy, Sun, ArrowRight, Star, Zap, TrendingUp, MapPin, Send,
} from 'lucide-react'

const GOALS = [
  { id: 'ai',    icon: Brain,        title: 'AI Engineer',        sub: 'Build the future',            skills: ['Python', 'PyTorch', 'LLMs', 'MLOps'] },
  { id: 'pm',    icon: Target,       title: 'Product Leader',     sub: 'Ship what matters',           skills: ['Strategy', 'Discovery', 'A/B Testing', 'Roadmap'] },
  { id: 'fnd',   icon: Rocket,       title: 'Founder',            sub: 'Own the outcome',             skills: ['Fundraising', 'Sales', 'Product', 'Ops'] },
  { id: 'nomad', icon: Compass,      title: 'Global Freelancer',  sub: 'Work anywhere',               skills: ['Client Ops', 'Portfolio', 'Pricing', 'Networking'] },
  { id: 'data',  icon: LineChart,    title: 'Data Scientist',     sub: 'Turn data into insight',      skills: ['SQL', 'Stats', 'Modelling', 'Storytelling'] },
  { id: 'lead',  icon: Briefcase,    title: 'Executive',          sub: 'Lead at scale',               skills: ['Leadership', 'P&L', 'Strategy', 'Comms'] },
]

const CAPABILITIES = [
  { icon: FileText,     eyebrow: 'Resume Intelligence',    title: 'Your resume, beaten into shape',      body: 'Rule-based scoring + AI reasoning + semantic understanding + a recruiter narrator — all in one report.',       accent: 'gold',   metric: '92', metricLabel: 'ATS Score' },
  { icon: Sparkles,     eyebrow: 'Career Intelligence',    title: 'See your 2030 self',                  body: 'A personalised skill roadmap, salary bands, certifications, and gap analysis grounded in your resume.',           accent: 'purple', metric: '68', metricLabel: 'Career Health' },
  { icon: Brain,        eyebrow: 'Interview Intelligence', title: 'Rehearse until you are ready',        body: 'Deterministic 9-criterion rubric + a coaching LLM that never fabricates numbers. Mock, review, improve.',       accent: 'gold',   metric: '74', metricLabel: 'Readiness' },
  { icon: MapPin,       eyebrow: 'Application Intelligence',title: 'Every application, one record',      body: 'Timeline, reminders, documents, intelligence — connected to every ATS report, resume version and interview.',  accent: 'purple', metric: '18', metricLabel: 'In flight' },
  { icon: Trophy,       eyebrow: 'Offer Intelligence',     title: 'Negotiate with data on your side',    body: 'Deterministic offer readiness across 6 dimensions, compensation analysis, and grounded negotiation playbooks.', accent: 'gold',   metric: '87', metricLabel: 'Offer Fit' },
  { icon: TrendingUp,   eyebrow: 'Career Timeline',        title: 'Growth you can trace',                body: 'Every application, interview and offer becomes a milestone on the same continuous story of your career.',      accent: 'purple', metric: '5y', metricLabel: 'Horizon' },
]

const TESTIMONIALS = [
  { name: 'Aditi Rao',    role: 'Senior PM · Fintech',   quote: 'Not Cooked Jobs told me exactly why I was invisible to ATS. Two rewrites later I had three interviews.' },
  { name: 'Marcus Chen',  role: 'Staff Engineer',        quote: 'The mock interview rubric caught the habits my managers never bothered to name. I nailed the panel round.' },
  { name: 'Priya Sharma', role: 'Head of Data',          quote: 'Negotiation prep alone paid for a year of the subscription. Grounded, evidence-first. No hallucinations.' },
]

const PLANS = [
  { name: 'Explorer', price: 'Free',      period: 'forever',   features: ['3 resume scans', '3 mock interviews / mo', 'Career Copilot chat', 'Basic ATS score'], cta: 'Start free', highlight: false, variant: 'outline' },
  { name: 'Pro',      price: '$19',       period: 'per month', features: ['Unlimited resume rewrites', 'Full ATS Intelligence', 'Interview mock lifecycle', 'Career roadmap + salary bands', 'Application intelligence'], cta: 'Go Pro', highlight: true, variant: 'gold' },
  { name: 'Executive',price: '$49',       period: 'per month', features: ['Everything in Pro', 'Offer negotiation playbooks', 'Multi-offer comparison', 'Priority Copilot latency', 'Concierge onboarding'], cta: 'Talk to us', highlight: false, variant: 'purple' },
]

export default function HomePage() {
  const [logoDone, setLogoDone] = useState(false)
  const [greetName] = useState('there')
  const [goalId, setGoalId] = useState(null)
  const [roadmapReady, setRoadmapReady] = useState(false)
  const { scrollYProgress } = useScroll()
  const scrollGlowOpacity = useTransform(scrollYProgress, [0, 0.5, 1], [0.4, 0.7, 0.5])

  // Auto-advance logo reveal into the AI welcome scene.
  useEffect(() => { const t = setTimeout(() => setLogoDone(true), 1800); return () => clearTimeout(t) }, [])

  const chosenGoal = GOALS.find(g => g.id === goalId)

  // When user picks a goal, "AI generates roadmap" plays.
  useEffect(() => { if (goalId) { setRoadmapReady(false); const t = setTimeout(() => setRoadmapReady(true), 1200); return () => clearTimeout(t) } }, [goalId])

  return (
    <AuroraBg className="min-h-screen">
      {/* ===================== SCENE 1 · LOGO REVEAL ===================== */}
      <AnimatePresence>
        {!logoDone && (
          <motion.div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-[#050813]"
            initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}>
            <GoldMandalaLogo size={220} subtitle="The Career Operating System" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Persistent top bar — appears after logo reveal */}
      <motion.header
        initial={{ opacity: 0, y: -14 }} animate={{ opacity: logoDone ? 1 : 0, y: logoDone ? 0 : -14 }}
        transition={{ delay: 0.2, duration: 0.5 }}
        className="fixed top-0 inset-x-0 z-40 backdrop-blur-md">
        <div className="container mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <GoldMandalaLogo size={36} animated={false} />
            <div className="text-sm font-medium tracking-tight text-foreground">Not <span className="italic font-display">Cooked</span> Jobs</div>
          </div>
          <nav className="hidden md:flex items-center gap-8 text-sm text-muted-foreground">
            <a href="#capabilities" className="hover:text-foreground transition">Capabilities</a>
            <a href="#os" className="hover:text-foreground transition">The OS</a>
            <a href="#pricing" className="hover:text-foreground transition">Pricing</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link href="/sign-in" className="text-sm text-muted-foreground hover:text-foreground transition">Sign in</Link>
            <Link href="/sign-up"><GradientButton variant="gold" size="sm" icon={ArrowRight}>Enter the OS</GradientButton></Link>
          </div>
        </div>
      </motion.header>

      {/* ===================== SCENE 2 · AI WELCOME (HERO) ===================== */}
      <section className="relative min-h-[100svh] flex items-center overflow-hidden">
        <div className="absolute inset-0 pointer-events-none opacity-70"><ParticleField className="h-full w-full" /></div>
        <div className="container mx-auto px-6 grid lg:grid-cols-2 gap-10 items-center pt-32 pb-16 relative">
          <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: logoDone ? 1 : 0, y: logoDone ? 0 : 24 }}
            transition={{ delay: 0.4, duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/8 px-3 py-1 text-[11px] uppercase tracking-[0.22em] text-primary/90">
              <Sun className="h-3 w-3" /> Good morning, {greetName}
            </div>
            <h1 className="font-display leading-[0.96] text-5xl md:text-7xl lg:text-8xl">
              <span className="text-gold-gradient">The future isn't</span><br />
              <span className="italic text-purple-gradient">predetermined.</span><br />
              <span className="text-foreground/90">Build it.</span>
            </h1>
            <p className="text-lg text-muted-foreground max-w-xl">A cinematic AI Career Operating System that unifies resume, ATS, applications, interviews and offers — one intelligence layer, one career.</p>
            <div className="flex flex-wrap gap-3">
              <Link href="/sign-up"><GradientButton variant="gold" size="lg" icon={ArrowRight}>Begin your journey</GradientButton></Link>
              <a href="#capabilities"><GradientButton variant="ghost" size="lg">Watch the tour</GradientButton></a>
            </div>
            <div className="pt-4 flex items-center gap-6 text-xs text-muted-foreground">
              <div className="flex items-center gap-2"><Zap className="h-3.5 w-3.5 text-primary" /> Powered by JobHunter AI</div>
              <div className="hidden md:flex items-center gap-2"><Star className="h-3.5 w-3.5 text-primary" /> Deterministic + explainable</div>
            </div>
          </motion.div>
          <motion.div initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: logoDone ? 1 : 0, scale: logoDone ? 1 : 0.94 }}
            transition={{ delay: 0.65, duration: 1.0 }}
            className="relative aspect-square max-w-[560px] mx-auto w-full">
            <CareerOrbit className="absolute inset-0" />
            <motion.div style={{ opacity: scrollGlowOpacity }}
              className="pointer-events-none absolute inset-[-8%] rounded-full bg-[radial-gradient(closest-side,rgba(245,201,123,0.28),transparent_65%)]" />
            <div className="absolute -bottom-2 left-1/2 -translate-x-1/2">
              <AICompanion greeting="Career Copilot online" />
            </div>
          </motion.div>
        </div>
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-[10px] uppercase tracking-[0.24em] text-muted-foreground/70 animate-pulse">Scroll to enter</div>
      </section>

      {/* ===================== SCENE 3 · CHOOSE YOUR FUTURE ===================== */}
      <MotionSection className="py-28 relative">
        <div className="container mx-auto px-6">
          <SectionHeader kicker="01 · Choose your future" title={<>Where do you see yourself in <span className="italic">2030</span>?</>} subtitle="Pick a destination. The OS builds the roadmap." />
          <div className="mt-12 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {GOALS.map(g => <ChoiceCard key={g.id} icon={g.icon} title={g.title} subtitle={g.sub} selected={goalId === g.id} onClick={() => setGoalId(g.id)} />)}
          </div>
        </div>
      </MotionSection>

      {/* ===================== SCENE 4 · AI GENERATES ROADMAP ===================== */}
      <AnimatePresence>
        {chosenGoal && (
          <MotionSection key={chosenGoal.id} className="pb-28">
            <div className="container mx-auto px-6">
              <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7 }}>
                <GlassCard glow="gold" className="p-8 md:p-12">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-primary/90 mb-3">
                    <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                    {roadmapReady ? 'Your roadmap is ready' : 'AI is composing your roadmap…'}
                  </div>
                  <h3 className="font-display text-3xl md:text-5xl text-gold-gradient leading-[1.04]">A 5-year path to {chosenGoal.title}</h3>
                  <p className="mt-3 text-muted-foreground max-w-2xl">Grounded in your resume, target JD and our deterministic ATS + Career engines. Every milestone links back to a real capability inside the OS.</p>
                  <div className="mt-8">
                    <JourneyTimeline items={[
                      { year: 'Now',    title: 'Assess',  sub: 'ATS + Career Gap' },
                      { year: 'Y1',     title: 'Learn',   sub: chosenGoal.skills[0] + ' + ' + chosenGoal.skills[1] },
                      { year: 'Y2',     title: 'Build',   sub: 'Ship 3 flagship projects' },
                      { year: 'Y3',     title: 'Apply',   sub: 'Interview + land role' },
                      { year: 'Y5',     title: chosenGoal.title.split(' ')[0], sub: 'Lead & scale impact' },
                    ]} activeIndex={roadmapReady ? 4 : 0} />
                  </div>
                  <div className="mt-8 flex flex-wrap gap-2">
                    {chosenGoal.skills.map(s => <ScorePill key={s} label={s} variant="gold" icon={Sparkles} />)}
                  </div>
                </GlassCard>
              </motion.div>
            </div>
          </MotionSection>
        )}
      </AnimatePresence>

      {/* ===================== SCENE 5 · MATCHED OPPORTUNITIES ===================== */}
      <MotionSection className="py-28">
        <div className="container mx-auto px-6">
          <SectionHeader kicker="02 · AI-matched opportunities" title="The right roles find you." subtitle="Semantic search + skill-match ranking + salary + hiring speed — filtered to only what fits your trajectory." align="left" />
          <div className="mt-10 grid md:grid-cols-3 gap-5">
            {[
              { c: 'Stripe',   r: 'Staff PM · Fintech',        loc: 'Bengaluru · Hybrid', match: 94, sal: '₹ 65–85 LPA', tags: ['Hiring fast', 'Easy apply'] },
              { c: 'Anthropic', r: 'ML Engineer · Alignment',   loc: 'Remote (SF)',        match: 88, sal: '$220–280k',  tags: ['Sponsors visa'] },
              { c: 'Ramp',     r: 'Head of Data',              loc: 'New York · Onsite',  match: 82, sal: '$260–320k',  tags: ['New listing'] },
            ].map((j, i) => (
              <GlassCard key={i} delay={i * 0.08} className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-primary/25 to-secondary/25 flex items-center justify-center border border-primary/25 text-primary text-sm font-medium">{j.c[0]}</div>
                    <div>
                      <div className="text-sm font-medium">{j.c}</div>
                      <div className="text-xs text-muted-foreground">{j.loc}</div>
                    </div>
                  </div>
                  <ScorePill value={j.match + '%'} label="match" variant={j.match >= 90 ? 'gold' : 'purple'} />
                </div>
                <div className="font-display text-xl leading-tight">{j.r}</div>
                <div className="text-sm text-muted-foreground">{j.sal}</div>
                <div className="mt-auto flex flex-wrap gap-2 pt-3">
                  {j.tags.map(t => <ScorePill key={t} label={t} variant="mint" size="sm" />)}
                </div>
              </GlassCard>
            ))}
          </div>
        </div>
      </MotionSection>

      {/* ===================== SCENE 6-11 · 6 CAPABILITY SCENES ===================== */}
      <section id="capabilities" className="relative py-16">
        <div className="container mx-auto px-6 space-y-28">
          {CAPABILITIES.map((c, i) => (
            <MotionSection key={c.eyebrow} delay={i * 0.02}>
              <div className={`grid lg:grid-cols-2 gap-10 items-center ${i % 2 === 1 ? 'lg:[&>div:first-child]:order-2' : ''}`}>
                <div className="space-y-5">
                  <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/8 px-3 py-1 text-[11px] uppercase tracking-[0.22em] text-primary/90">{String(i + 3).padStart(2, '0')} · {c.eyebrow}</div>
                  <h3 className={`font-display leading-[1.02] text-4xl md:text-6xl ${c.accent === 'purple' ? 'text-purple-gradient' : 'text-gold-gradient'}`}>{c.title}</h3>
                  <p className="text-muted-foreground text-lg max-w-lg">{c.body}</p>
                  <div className="flex gap-3 pt-2">
                    <GradientButton variant={c.accent === 'purple' ? 'purple' : 'gold'} icon={ArrowRight}>Open workspace</GradientButton>
                    <GradientButton variant="ghost">See report</GradientButton>
                  </div>
                </div>
                <GlassCard glow={c.accent === 'purple' ? 'purple' : 'gold'} className="p-8 h-full min-h-[320px] flex flex-col items-center justify-center gap-4">
                  <GlowRing value={parseInt(c.metric, 10) || 78} label={c.metricLabel} variant={c.accent} size={180} />
                  <div className="flex flex-wrap gap-2 justify-center max-w-sm">
                    <ScorePill label="Cached" variant="gold" icon={Zap} />
                    <ScorePill label="Deterministic" variant="purple" />
                    <ScorePill label="Explainable" variant="mint" />
                  </div>
                </GlassCard>
              </div>
            </MotionSection>
          ))}
        </div>
      </section>

      {/* ===================== SCENE 12 · CAREER OS HUB ===================== */}
      <MotionSection id="os" className="py-32">
        <div className="container mx-auto px-6 text-center">
          <SectionHeader kicker="12 · The Career Operating System" title={<>Every capability, orbiting <span className="italic">you</span>.</>} subtitle="Not a job portal. Not a coach app. A single intelligence layer with your career at its centre." />
          <div className="relative mt-14 mx-auto aspect-square max-w-[620px]">
            <CareerOrbit className="absolute inset-0" />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center">
                <div className="font-display italic text-4xl md:text-5xl text-aurora">You</div>
                <div className="mt-2 text-xs uppercase tracking-[0.22em] text-primary/80">At the centre</div>
              </div>
            </div>
          </div>
          <div className="mt-10 grid grid-cols-2 md:grid-cols-6 gap-3 max-w-4xl mx-auto">
            {['Resume', 'ATS', 'Career', 'Interview', 'Applications', 'Offers'].map((n, i) => (
              <motion.div key={n} initial={{ opacity: 0, y: 8 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.06 }}
                className="glass rounded-full px-3 py-2 text-xs text-center border-primary/20">{n}</motion.div>
            ))}
          </div>
        </div>
      </MotionSection>

      {/* ===================== SCENE 13 · PRICING ===================== */}
      <MotionSection id="pricing" className="py-28">
        <div className="container mx-auto px-6">
          <SectionHeader kicker="13 · Pricing" title="Simple. Grounded. Fair." subtitle="Every plan uses the same intelligence engines. Higher tiers unlock more depth and more turns." />
          <div className="mt-12 grid md:grid-cols-3 gap-5">
            {PLANS.map((p, i) => (
              <GlassCard key={p.name} delay={i * 0.08} glow={p.highlight ? 'gold' : 'soft'} className={`p-8 flex flex-col gap-4 ${p.highlight ? 'border-primary/40' : ''}`}>
                <div className="flex items-center justify-between">
                  <div className="font-display text-2xl">{p.name}</div>
                  {p.highlight && <ScorePill label="Most popular" variant="gold" icon={Star} />}
                </div>
                <div className="flex items-baseline gap-2">
                  <span className={`font-display text-5xl ${p.highlight ? 'text-gold-gradient' : ''}`}>{p.price}</span>
                  <span className="text-sm text-muted-foreground">{p.period}</span>
                </div>
                <ul className="space-y-2 text-sm text-foreground/85 pt-2">
                  {p.features.map(f => <li key={f} className="flex gap-2 items-start"><Sparkles className="h-3.5 w-3.5 mt-0.5 text-primary/80 flex-shrink-0" />{f}</li>)}
                </ul>
                <div className="mt-auto pt-4"><GradientButton variant={p.variant} className="w-full" icon={ArrowRight}>{p.cta}</GradientButton></div>
              </GlassCard>
            ))}
          </div>
        </div>
      </MotionSection>

      {/* ===================== SCENE 14 · TESTIMONIALS ===================== */}
      <MotionSection className="py-28">
        <div className="container mx-auto px-6">
          <SectionHeader kicker="14 · Trusted by builders" title={<>Careers, <span className="italic">un-cooked</span>.</>} />
          <div className="mt-12 grid md:grid-cols-3 gap-5">
            {TESTIMONIALS.map((t, i) => (
              <GlassCard key={t.name} delay={i * 0.08} className="p-7 flex flex-col gap-4">
                <div className="flex gap-1">{Array.from({ length: 5 }).map((_, k) => <Star key={k} className="h-3.5 w-3.5 text-primary fill-primary" />)}</div>
                <div className="font-display italic text-lg leading-snug">"{t.quote}"</div>
                <div className="mt-auto pt-3">
                  <div className="text-sm font-medium">{t.name}</div>
                  <div className="text-xs text-muted-foreground">{t.role}</div>
                </div>
              </GlassCard>
            ))}
          </div>
        </div>
      </MotionSection>

      {/* ===================== SCENE 15 · FINAL CTA ===================== */}
      <section className="relative py-32 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none"><ParticleField className="h-full w-full opacity-40" /></div>
        <div className="container mx-auto px-6 relative">
          <div className="max-w-3xl mx-auto text-center">
            <GoldMandalaLogo size={92} subtitle="The Career Operating System" />
            <h2 className="mt-8 font-display text-5xl md:text-7xl leading-[1.02]">
              <span className="text-gold-gradient">Build the career</span><br />
              <span className="italic text-purple-gradient">only you can build.</span>
            </h2>
            <p className="mt-5 text-muted-foreground text-lg">Every honest worker deserves an unfair advantage. Not Cooked Jobs is yours.</p>
            <div className="mt-8 flex flex-wrap gap-3 justify-center">
              <Link href="/sign-up"><GradientButton variant="gold" size="lg" icon={Send}>Enter the OS</GradientButton></Link>
              <Link href="/design-system"><GradientButton variant="ghost" size="lg">Explore the design system</GradientButton></Link>
            </div>
            <div className="mt-14 grid grid-cols-2 md:grid-cols-4 gap-6">
              {[
                { v: 25000, s: '+', l: 'Opportunities' },
                { v: 10000, s: '+', l: 'Companies' },
                { v: 50000, s: '+', l: 'Careers unlocked' },
                { v: 98,    s: '%', l: 'Satisfaction' },
              ].map(k => (
                <div key={k.l} className="text-center">
                  <div className="font-display text-3xl md:text-4xl text-gold-gradient"><StatCounter value={k.v} suffix={k.s} /></div>
                  <div className="mt-1 text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{k.l}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Footer signature */}
      <footer className="border-t border-white/5 py-10">
        <div className="container mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <GoldMandalaLogo size={28} animated={false} />
            <div className="text-sm text-muted-foreground">Not Cooked Jobs · Career OS · v3.2.1</div>
          </div>
          <div className="text-xs italic font-display text-muted-foreground">The future isn't predetermined. Build it.</div>
        </div>
      </footer>

      {/* Persistent Copilot orb (bottom-right) */}
      <div className="fixed bottom-6 right-6 z-30 hidden md:block">
        <AICompanion greeting="Career Copilot" />
      </div>
    </AuroraBg>
  )
}
