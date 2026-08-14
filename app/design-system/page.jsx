'use client'
import {
  AuroraBg, GlassCard, GoldMandalaLogo, GradientButton, GlowRing, StatCounter,
  ScorePill, SectionHeader, MotionSection, ChoiceCard, CapabilityCard,
  JourneyTimeline, AICompanion,
} from '@/components/ds'
import {
  Sparkles, Brain, Target, Trophy, Compass, LineChart, Briefcase, GraduationCap,
  Users, Rocket, Star, ArrowRight,
} from 'lucide-react'

// v3.2.0 — Design System Preview.
// Every primitive shipped in /components/ds is showcased here for QA and
// downstream page authors. Route: /design-system

export default function DesignSystemPage() {
  return (
    <AuroraBg className="min-h-screen">
      <div className="container mx-auto px-6 py-16 space-y-24">
        {/* Header */}
        <div className="flex flex-col items-center text-center gap-6">
          <GoldMandalaLogo size={128} subtitle="The Career Operating System" />
          <SectionHeader
            kicker="v3.2.0 · Design System"
            title={<>Not <span className="italic font-display">Cooked</span> Jobs</>}
            subtitle="A premium dark-luxury design system for the AI Career Operating System. Reusable primitives, purposeful motion, reference-quality glassmorphism."
          />
          <div className="flex flex-wrap gap-3 justify-center">
            <GradientButton variant="gold" icon={Sparkles}>Get started</GradientButton>
            <GradientButton variant="purple" icon={Brain}>Open Copilot</GradientButton>
            <GradientButton variant="ghost">Ghost action</GradientButton>
            <GradientButton variant="outline">Outline</GradientButton>
          </div>
        </div>

        {/* Typography */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="01 · Typography" title="Elegant, purposeful hierarchy" align="left" />
          <GlassCard>
            <div className="space-y-4">
              <div className="font-display text-6xl md:text-7xl leading-[0.98] text-gold-gradient">Beat any ATS confidently</div>
              <div className="font-display italic text-3xl text-purple-gradient">The Future Isn't Predetermined. Build It.</div>
              <div className="font-sans-brand text-base text-foreground/85 max-w-2xl">Body copy renders in Inter for maximum legibility. Display headlines use Instrument Serif for cinematic quality. Motion is smooth, restrained, and always purposeful.</div>
              <div className="text-xs uppercase tracking-[0.24em] text-primary/85">Kicker · Uppercase · Wide-Tracked</div>
            </div>
          </GlassCard>
        </MotionSection>

        {/* Scores */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="02 · Score Rings" title="Every score animates in" align="left" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            <GlassCard className="flex flex-col items-center gap-3">
              <GlowRing value={92} label="ATS Score" hint="Excellent" variant="gold" />
              <ScorePill value="+8" label="vs last week" variant="mint" />
            </GlassCard>
            <GlassCard className="flex flex-col items-center gap-3">
              <GlowRing value={74} label="Interview" variant="purple" />
              <ScorePill value="Strong" variant="purple" />
            </GlassCard>
            <GlassCard className="flex flex-col items-center gap-3">
              <GlowRing value={68} label="Career Health" variant="gold" />
              <ScorePill value="Good" variant="gold" />
            </GlassCard>
            <GlassCard className="flex flex-col items-center gap-3">
              <GlowRing value={45} label="Skill Match" variant="purple" />
              <ScorePill value="Needs work" variant="danger" />
            </GlassCard>
          </div>
        </MotionSection>

        {/* Counters */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="03 · Stat counters" title="Numbers that count up" align="left" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { v: 25000, s: '+', l: 'Active Opportunities' },
              { v: 10000, s: '+', l: 'Top Companies' },
              { v: 50000, s: '+', l: 'Successful Hires' },
              { v: 98, s: '%', l: 'User Satisfaction' },
            ].map((k, i) => (
              <GlassCard key={i} delay={i * 0.08} className="text-center">
                <div className="font-display text-4xl md:text-5xl text-gold-gradient">
                  <StatCounter value={k.v} suffix={k.s} />
                </div>
                <div className="mt-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">{k.l}</div>
              </GlassCard>
            ))}
          </div>
        </MotionSection>

        {/* Choice cards */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="04 · Choice cards" title="Where do you see yourself in 2030?" />
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { i: Brain, t: 'AI Engineer', s: 'Build the future' },
              { i: Target, t: 'Product Leader', s: 'Ship what matters' },
              { i: Rocket, t: 'Entrepreneur', s: 'Own the outcome' },
              { i: Compass, t: 'Global Freelancer', s: 'Work anywhere' },
              { i: LineChart, t: 'Data Scientist', s: 'Turn data into insight' },
              { i: Briefcase, t: 'Designer', s: 'Craft the experience' },
            ].map((c, i) => (
              <ChoiceCard key={c.t} icon={c.i} title={c.t} subtitle={c.s} selected={i === 0} />
            ))}
          </div>
        </MotionSection>

        {/* Capabilities */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="05 · Capabilities" title="Every capability, one system" align="left" />
          <div className="grid md:grid-cols-3 gap-5">
            <CapabilityCard icon={Sparkles} eyebrow="Resume Intelligence" title="Beat any ATS confidently" description="Rule-based + AI reasoning + semantic understanding + recruiter perspective — in one report." cta="Analyse now" />
            <CapabilityCard icon={Target} eyebrow="Career Intelligence" title="See your 2030 self" description="Personalised skill roadmap, salary bands, certifications and gap analysis grounded in your resume." cta="Open roadmap" accent="purple" />
            <CapabilityCard icon={Users} eyebrow="Interview Intelligence" title="Rehearse until you're ready" description="Deterministic rubric scoring across 9 dimensions plus a coaching LLM that never fabricates numbers." cta="Start mock" />
          </div>
        </MotionSection>

        {/* Journey timeline */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="06 · Journey timeline" title="Your 5-year career journey" />
          <GlassCard>
            <JourneyTimeline activeIndex={2} items={[
              { year: 'Year 1', title: 'Learn', sub: 'Foundational skills' },
              { year: 'Year 2', title: 'Build', sub: 'Ship real projects' },
              { year: 'Year 3', title: 'Apply', sub: 'Interview + land' },
              { year: 'Year 4', title: 'Grow', sub: 'Own outcomes' },
              { year: 'Year 5', title: 'Lead', sub: 'Scale impact' },
            ]} />
          </GlassCard>
        </MotionSection>

        {/* Pills */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="07 · Score pills" title="Compact status atoms" align="left" />
          <GlassCard>
            <div className="flex flex-wrap gap-2">
              <ScorePill value={92} label="ATS" variant="gold" icon={Trophy} />
              <ScorePill value={74} label="Interview Readiness" variant="purple" icon={Brain} />
              <ScorePill value="+8" label="vs last week" variant="mint" />
              <ScorePill label="Needs work" variant="danger" />
              <ScorePill label="Draft" variant="neutral" />
              <ScorePill value="Pro" label="Plan" variant="gold" icon={Star} />
              <ScorePill value="Beta" variant="purple" />
            </div>
          </GlassCard>
        </MotionSection>

        {/* AI Companion */}
        <MotionSection className="space-y-6">
          <SectionHeader kicker="08 · AI Companion" title="Always available. Never in the way." align="left" />
          <GlassCard className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground max-w-md">The persistent Copilot orb sits in the bottom-right of every authenticated page. Click opens a slide-in chat drawer wired to <code className="text-primary/80">/api/coach/chat</code>.</div>
            <AICompanion greeting="Career Copilot" />
          </GlassCard>
        </MotionSection>

        {/* CTA */}
        <MotionSection>
          <GlassCard glow="gold" className="text-center py-14">
            <SectionHeader
              kicker="Ready when you are"
              title={<>Build your future, <span className="italic font-display text-purple-gradient">today</span>.</>}
              subtitle="Every capability of Not Cooked Jobs is grounded in the source-of-truth backend. This design system is the surface that finally makes it feel like magic."
            />
            <div className="mt-8 flex flex-wrap gap-3 justify-center">
              <GradientButton variant="gold" size="lg" icon={ArrowRight}>Enter the OS</GradientButton>
              <GradientButton variant="ghost" size="lg">Read the docs</GradientButton>
            </div>
          </GlassCard>
        </MotionSection>

        {/* Footer signature */}
        <div className="pt-4 text-center">
          <div className="font-display italic text-lg text-muted-foreground">The Future Isn't Predetermined. Build It.</div>
          <div className="mt-1 text-xs uppercase tracking-[0.24em] text-primary/70">Not Cooked Jobs · v3.2.0</div>
        </div>
      </div>
    </AuroraBg>
  )
}
