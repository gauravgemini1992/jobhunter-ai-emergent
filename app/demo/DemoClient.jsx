'use client'
// v3.5.0 — Interactive public demo. Sample data only. Zero backend calls.
import { useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { GoldMandalaLogo, GradientButton } from '@/components/ds'
import {
  LayoutDashboard, FileText, Shield, Compass, MessageSquare, Send, Star, Sparkles,
  ArrowRight, Flame, TrendingUp, Trophy, Building2, CheckCircle2, Zap, Mic, Crown,
} from 'lucide-react'

const DEMO_USER = { firstName: 'Alex', lastName: 'Chen', role: 'Senior Product Manager' }

const TABS = [
  { key: 'dashboard',    label: 'Command Center', icon: LayoutDashboard, tone: 'gold' },
  { key: 'resume',       label: 'Resume',         icon: FileText,        tone: 'gold' },
  { key: 'ats',          label: 'ATS',            icon: Shield,          tone: 'gold' },
  { key: 'career',       label: 'Career Path',    icon: Compass,         tone: 'purple' },
  { key: 'interview',    label: 'Interview',      icon: MessageSquare,   tone: 'purple' },
  { key: 'applications', label: 'Applications',   icon: Send,            tone: 'cyan' },
  { key: 'offers',       label: 'Offers',         icon: Star,            tone: 'gold' },
]

function Chapter({ n, title, tone = 'gold' }) {
  const cls = tone === 'purple' ? 'text-secondary/85' : tone === 'cyan' ? 'text-cyan-200/85' : 'text-primary/85'
  const line = tone === 'purple' ? 'bg-secondary/50' : tone === 'cyan' ? 'bg-cyan-300/50' : 'bg-primary/50'
  return (
    <div className={`inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.34em] ${cls}`}>
      <span className="tabular-nums font-medium">{n}</span>
      <span className={`h-px w-9 ${line}`} />
      <span>{title}</span>
    </div>
  )
}

function ScoreRing({ value, size = 88, thickness = 8, color = '#F5C97B' }) {
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  const dash = (Math.max(0, Math.min(100, value)) / 100) * c
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={thickness} />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={color} strokeWidth={thickness} strokeLinecap="round" strokeDasharray={c}
          initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c - dash }}
          transition={{ duration: 1.4, ease: 'easeOut' }}
          style={{ filter: `drop-shadow(0 0 8px ${color}88)` }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="font-display text-2xl tabular-nums text-foreground/95">{value}</div>
      </div>
    </div>
  )
}

function Panel({ title, subtitle, tone = 'gold', className = '', children }) {
  return (
    <div className={`glass rounded-3xl p-5 ${className}`}>
      {(title || subtitle) && (
        <div className="mb-4">
          {title && <div className="font-display text-lg leading-tight text-foreground/95">{title}</div>}
          {subtitle && <div className="mt-0.5 text-[11px] text-muted-foreground">{subtitle}</div>}
        </div>
      )}
      {children}
    </div>
  )
}

/* ------------------------------- Scene bodies ---------------------------- */
function DashboardScene() {
  return (
    <div>
      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr] mb-6">
        <div className="glass rounded-3xl p-6 relative overflow-hidden">
          <div className="absolute -top-16 -right-16 w-56 h-56 rounded-full opacity-70"
               style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.25), transparent 70%)' }} />
          <div className="relative flex items-start justify-between">
            <div>
              <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">Career Health</div>
              <div className="mt-2 font-display text-6xl leading-none text-gold-gradient tabular-nums">84<span className="text-3xl text-primary/60">%</span></div>
              <div className="mt-2 text-[12px] text-muted-foreground">Composite of 7 signals · up 6% this week</div>
              <div className="mt-5 flex flex-wrap gap-2">
                <div className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1.5 text-[11px]"><Flame className="w-3 h-3 text-primary" /> 12-day streak</div>
                <div className="inline-flex items-center gap-1.5 rounded-full glass border-secondary/25 px-3 py-1.5 text-[11px]"><TrendingUp className="w-3 h-3 text-secondary" /> Momentum up</div>
                <div className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1.5 text-[11px]"><Trophy className="w-3 h-3 text-primary" /> 6/12 milestones</div>
              </div>
            </div>
            <ScoreRing value={84} size={110} thickness={10} />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2">
          {[
            { l: 'Resume ready',    v: 92, c: '#F5C97B' },
            { l: 'Interview ready', v: 78, c: '#A88BFA' },
            { l: 'Recruiter ready', v: 85, c: '#4CC9F0' },
            { l: 'Offer ready',     v: 74, c: '#7CD9A5' },
          ].map((r) => (
            <div key={r.l} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
              <ScoreRing value={r.v} size={48} thickness={5} color={r.c} />
              <div><div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{r.l}</div><div className="text-[12px] text-foreground/85">{r.v >= 80 ? 'Excellent' : 'On track'}</div></div>
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Panel title="Today’s best matches" subtitle="Ranked against your resume">
          <ul className="space-y-1.5 text-[13px] text-foreground/85">
            <li>• Stripe · Staff PM · Fintech — 94% match</li>
            <li>• Anthropic · ML Engineer — 88% match</li>
            <li>• Ramp · Head of Data — 82% match</li>
          </ul>
        </Panel>
        <Panel title="ATS improvement" subtitle="Highest-impact edit for your target role">
          <div className="text-[13px] text-foreground/85">Add “A/B Testing” and “Retention” to your Skills. Estimated +5 ATS points.</div>
        </Panel>
        <Panel title="Motivation" subtitle="Because job hunts need heart">
          <blockquote className="font-display italic text-[15px] leading-relaxed text-foreground/90">“The future isn’t predetermined. Build it.”</blockquote>
        </Panel>
      </div>
    </div>
  )
}

function ResumeScene() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <Panel title="AI recommendations" subtitle="Six edits recruiters will notice">
        <div className="space-y-2">
          {[
            { t: 'Quantify “led team” → “led team of 8”', ok: true },
            { t: 'Move “A/B testing” to top-line skills', ok: true },
            { t: 'Rewrite bullet 3 in STAR structure', ok: false },
            { t: 'Add impact metric to “launched dashboard”', ok: false },
            { t: 'Trim summary to 32 words', ok: false },
          ].map((f, i) => (
            <div key={i} className="flex items-start gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className={`grid h-5 w-5 place-items-center rounded-full border ${f.ok ? 'border-primary/60 bg-primary/20' : 'border-white/15 bg-white/[0.04]'} mt-0.5`}>
                {f.ok ? <CheckCircle2 className="h-3 w-3 text-primary" /> : <Zap className="h-3 w-3 text-muted-foreground" />}
              </div>
              <span className="text-[13px] text-foreground/85">{f.t}</span>
            </div>
          ))}
        </div>
      </Panel>
      <div className="relative mx-auto w-full max-w-md aspect-[3/4] rounded-2xl overflow-hidden"
           style={{ background: 'linear-gradient(135deg, #F5EEDD 0%, #E8D9B8 100%)', boxShadow: '0 30px 80px rgba(0,0,0,0.55), 0 0 0 1px rgba(245,201,123,0.35)' }}>
        <div className="p-7 text-[#2A1650] space-y-3 text-sm">
          <div className="flex justify-between border-b border-[#2A1650]/20 pb-3">
            <div>
              <div className="font-display text-xl leading-none">Alex Chen</div>
              <div className="mt-1 text-xs opacity-70">Senior Product Manager · SF</div>
            </div>
            <div className="text-[9px] uppercase tracking-widest opacity-60">CV · 2026</div>
          </div>
          <div className="text-[10px] uppercase tracking-wider opacity-60 pt-1">Experience</div>
          <div className="rounded px-1.5 py-0.5 leading-relaxed" style={{ background: 'rgba(245,201,123,0.42)' }}>Led team of 8 · reduced churn 40% in Q3</div>
          <div className="leading-relaxed">Shipped 3 flagship features owning P&L end-to-end</div>
          <div className="rounded px-1.5 py-0.5 leading-relaxed" style={{ background: 'rgba(245,201,123,0.42)' }}>Ran 20+ A/B tests · lifted activation 22%</div>
          <div className="text-[10px] uppercase tracking-wider opacity-60 pt-2">Skills</div>
          <div className="flex flex-wrap gap-1.5">{['Strategy','Discovery','A/B Testing','SQL','Roadmap'].map((s) => (<span key={s} className="rounded-full bg-[#2A1650]/10 px-2 py-0.5 text-[10px]">{s}</span>))}</div>
        </div>
      </div>
    </div>
  )
}

function AtsScene() {
  return (
    <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
      <div className="flex flex-col items-center gap-3">
        <ScoreRing value={92} size={180} thickness={12} color="#F5C97B" />
        <div className="text-center"><div className="font-display text-lg">ATS Score</div><div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Deterministic · explainable</div></div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {[
          { l: 'Keyword coverage', v: 88, hint: '22 of 25 target keywords present' },
          { l: 'Structure & format', v: 96, hint: 'ATS-friendly, single column, no tables' },
          { l: 'Impact language',   v: 82, hint: 'Add 3 more quantified outcomes' },
          { l: 'Section balance',   v: 90, hint: 'Skills, Experience, Education present' },
        ].map((r) => (
          <Panel key={r.l} title={r.l} subtitle={r.hint}>
            <div className="h-1.5 rounded-full bg-white/[0.05] overflow-hidden mt-2">
              <div className="h-full rounded-full" style={{ width: `${r.v}%`, background: 'linear-gradient(90deg, #A88BFA, #F5C97B)' }} />
            </div>
          </Panel>
        ))}
      </div>
    </div>
  )
}

function CareerScene() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <Panel title="Your path to VP Product" subtitle="5-year composed by AI · confidence 92%">
        <div className="relative h-40">
          <svg viewBox="0 0 700 160" className="absolute inset-0 h-full w-full">
            <defs><linearGradient id="ln" x1="0" x2="1"><stop offset="0%" stopColor="#A88BFA" /><stop offset="100%" stopColor="#F5C97B" /></linearGradient></defs>
            {[0,1,2,3].map(i => <line key={i} x1={80+i*160} y1={80} x2={240+i*160} y2={80} stroke="url(#ln)" strokeWidth="2" opacity={0.7} />)}
            {[0,1,2,3,4].map(i => <circle key={i} cx={80+i*160} cy={80} r="10" fill="#F5C97B" style={{ filter: 'drop-shadow(0 0 10px rgba(245,201,123,0.7))' }} />)}
          </svg>
          <div className="absolute inset-x-0 bottom-2 flex justify-between px-3 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            <span>Now</span><span>Y1</span><span>Y2</span><span>Y3</span><span>Y5 · VP</span>
          </div>
        </div>
      </Panel>
      <Panel title="Next milestone" subtitle="90-day sprint · 3 skills to close">
        <ul className="space-y-2 text-[13px] text-foreground/85">
          {['Ship one 0→1 product with public metrics', 'Complete Reforge PM Foundations', 'Publish 4 discovery case studies'].map((t,i)=> (
            <li key={i} className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-secondary flex-shrink-0 mt-0.5" />{t}</li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}

function InterviewScene() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_auto_1fr] items-center">
      <div className="space-y-2">
        {[
          { who: 'Coach', t: 'Walk me through a product you shipped end-to-end.' },
          { who: 'You',   t: 'At Ramp, I owned the onboarding funnel…' },
          { who: 'Coach', t: 'What metric did you move?' },
        ].map((m, i) => (
          <div key={i} className={`rounded-2xl px-3.5 py-2.5 text-[12.5px] ${m.who === 'Coach' ? 'glass border-secondary/25' : 'bg-secondary/10 border border-secondary/30 ml-6'}`}>
            <div className={`mb-1 text-[9px] uppercase tracking-[0.24em] ${m.who === 'Coach' ? 'text-secondary/80' : 'text-primary/80'}`}>{m.who}</div>
            <div className="text-foreground/90">{m.t}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-col items-center gap-5">
        <div className="relative aspect-square w-32">
          <div className="absolute inset-0 rounded-full" style={{ background: 'radial-gradient(circle at 40% 35%, #E9DDFF 0%, #A88BFA 40%, #4C1E80 100%)', boxShadow: '0 0 60px rgba(168,139,250,0.6)' }} />
          <div className="absolute inset-0 grid place-items-center font-display text-2xl italic text-white/95">AI</div>
        </div>
        <div className="flex items-center gap-1 h-16">
          {Array.from({length:28}).map((_,i)=> (
            <motion.div key={i} className="w-1 rounded-full bg-gradient-to-t from-secondary to-primary"
              animate={{ height: [6, 14 + (i%8)*4, 6] }} transition={{ duration: 0.9+(i%4)*0.15, repeat: Infinity, delay: (i%10)*0.05 }} />
          ))}
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-secondary/30 bg-secondary/10 px-4 py-2 text-[11px] uppercase tracking-[0.22em] text-secondary">
          <Mic className="h-3 w-3" /> Coach listening
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {[{l:'STAR',v:87,c:'#F5C97B'},{l:'Comms',v:92,c:'#A88BFA'},{l:'Impact',v:79,c:'#F5C97B'},{l:'Depth',v:84,c:'#A88BFA'}].map(r=> (
          <div key={r.l} className="glass rounded-2xl p-3 flex flex-col items-center">
            <ScoreRing value={r.v} size={58} thickness={5} color={r.c} />
            <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{r.l}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function ApplicationsScene() {
  const cols = [
    { l: 'Applied',    n: 18, c: 'Stripe · Ramp · +16', jobs: ['Stripe · Staff PM','Ramp · Data'] },
    { l: 'Recruiter',  n: 9,  c: 'Stripe · Anthropic', jobs: ['Anthropic · ML'] },
    { l: 'Screening',  n: 5,  c: '3 case studies live', jobs: ['Notion · PMM'] },
    { l: 'Interview',  n: 3,  c: 'Panel this Thursday', jobs: ['Vercel · DevRel'] },
    { l: 'Offer',      n: 1,  c: 'Ramp · Head of Data', jobs: ['Ramp · Head of Data'] },
  ]
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {cols.map((s) => (
          <div key={s.l} className="glass rounded-2xl p-4 min-h-[180px]">
            <div className="flex items-center justify-between">
              <div className="text-[10px] uppercase tracking-[0.22em] text-cyan-200/85">{s.l}</div>
              <div className="font-display text-2xl text-foreground/95 tabular-nums">{s.n}</div>
            </div>
            <div className="mt-2 space-y-1.5">
              {s.jobs.map((j) => (<div key={j} className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 py-1.5 text-[11px]">{j}</div>))}
            </div>
            <div className="absolute" />
          </div>
        ))}
      </div>
    </div>
  )
}

function OffersScene() {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Panel title="Ramp · Head of Data" subtitle="Received 3 days ago · Deadline in 4 days">
        <div className="flex items-end justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Base + equity</div>
            <div className="mt-1 font-display text-4xl text-gold-gradient tabular-nums">$280k <span className="text-lg text-primary/60">+ 0.15%</span></div>
          </div>
          <div className="text-right text-[11px] text-muted-foreground">Signing bonus<br /><span className="font-display text-xl text-foreground/95">$40k</span></div>
        </div>
        <div className="mt-5 rounded-2xl border border-primary/25 bg-primary/[0.06] p-3 text-[12px]">
          <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-1">AI market comparison</div>
          Above 75th percentile for SF / Head of Data. Consider negotiating +$25k or +0.05% equity.
        </div>
      </Panel>
      <Panel title="Coming up" subtitle="Two in final rounds">
        <div className="space-y-2">
          {[
            { c: 'Anthropic', r: 'ML Engineer', s: 'Panel Thursday' },
            { c: 'Stripe',    r: 'Staff PM',    s: 'Executive interview scheduled' },
          ].map((x) => (
            <div key={x.c} className="flex items-center justify-between rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div><div className="font-medium text-[13px]">{x.r}</div><div className="text-[11px] text-muted-foreground">{x.c}</div></div>
              <div className="text-[11px] text-primary/80">{x.s}</div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}

const SCENES = { dashboard: DashboardScene, resume: ResumeScene, ats: AtsScene, career: CareerScene, interview: InterviewScene, applications: ApplicationsScene, offers: OffersScene }
const NARR = {
  dashboard:    { chapter: '01 · Command Center', title: 'Good morning,',       emph: 'Alex.',            n: 'Career Health up 6% this week · 12-day streak · 3 interview follow-ups today', tone: 'gold' },
  resume:       { chapter: '02 · Resume',         title: 'Your resume,',        emph: 'in the light.',    n: 'I see six lines a recruiter would miss. Let’s fix them together.', tone: 'gold' },
  ats:          { chapter: '03 · ATS',            title: 'ATS score,',          emph: 'decoded.',         n: 'Every score is deterministic — you can see exactly why.', tone: 'gold' },
  career:       { chapter: '04 · Career Path',    title: 'Your 5-year path,',   emph: 'composed.',        n: '92% confidence · 3 skills separate you from Senior PM → VP Product.', tone: 'purple' },
  interview:    { chapter: '05 · Interview',      title: 'Rehearse until',      emph: 'panels feel easy.',n: 'Nine rubrics, scored deterministically. Every rep counts.', tone: 'purple' },
  applications: { chapter: '06 · Applications',   title: 'Every application',   emph: 'flows through your OS.', n: '36 in pipeline · 3 interviews live · next follow-up in 2 hours', tone: 'cyan' },
  offers:       { chapter: '07 · Offers',         title: 'Negotiate with',      emph: 'market intelligence.', n: 'This offer is above 75th percentile. Room to push +$25k.', tone: 'gold' },
}

export function DemoClient() {
  const [tab, setTab] = useState('dashboard')
  const Scene = SCENES[tab]
  const nar = NARR[tab]

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050813] text-foreground">
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 12% 8%, rgba(168,139,250,0.10) 0%, transparent 60%), radial-gradient(35% 45% at 95% 90%, rgba(245,201,123,0.10) 0%, transparent 60%)' }} />
      </div>

      <div className="relative z-10">
        {/* Nav bar */}
        <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#060916]/70 backdrop-blur-2xl">
          <div className="container mx-auto flex items-center justify-between px-6 py-3">
            <Link href="/" className="flex items-center gap-3">
              <GoldMandalaLogo size={32} animated={false} />
              <div className="text-[13px] font-medium">Not <span className="font-display italic">Cooked</span> Jobs</div>
              <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/10 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.24em] text-primary"><Sparkles className="h-2.5 w-2.5" /> Live Demo</span>
            </Link>
            <div className="flex items-center gap-3">
              <Link href="/sign-in" className="hidden sm:inline-flex text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">Sign in</Link>
              <Link href="/sign-up"><GradientButton variant="gold" size="sm" icon={Crown}>Claim Founding Access</GradientButton></Link>
            </div>
          </div>
        </header>

        {/* Hero */}
        <section className="container mx-auto px-6 pt-16 pb-10 text-center max-w-4xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
            <Sparkles className="h-3 w-3" /> Live · No signup
          </div>
          <h1 className="mt-8 font-display text-5xl leading-[0.98] md:text-7xl">
            <span className="text-gold-gradient">Step inside</span>{' '}
            <span className="italic text-purple-gradient">the Career OS.</span>
          </h1>
          <p className="mt-6 mx-auto max-w-xl text-[14px] leading-relaxed text-muted-foreground">
            Realistic demo data for a sample user. Click any capability below to see it in action. Nothing is saved — this is a preview room, not your account.
          </p>
        </section>

        {/* Tabs */}
        <div className="container mx-auto px-6 pb-6">
          <div className="glass rounded-full p-1.5 mx-auto max-w-4xl overflow-x-auto">
            <div className="flex items-center gap-1">
              {TABS.map((t) => {
                const active = tab === t.key
                return (
                  <button key={t.key} onClick={() => setTab(t.key)}
                    className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12px] transition whitespace-nowrap ${active ? 'bg-gradient-to-r from-primary/25 via-primary/15 to-secondary/20 text-foreground border border-primary/35' : 'text-muted-foreground hover:text-foreground'}`}>
                    <t.icon className="h-3.5 w-3.5" /> {t.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Scene body */}
        <section className="container mx-auto px-6 pb-16">
          <div className="mb-8">
            <Chapter n={nar.chapter.split(' · ')[0]} title={nar.chapter.split(' · ')[1]} tone={nar.tone} />
            <h2 className="mt-5 font-display text-4xl leading-tight md:text-5xl">
              {nar.title}{' '}
              <span className={nar.tone === 'purple' ? 'italic text-purple-gradient' : nar.tone === 'cyan' ? 'italic text-cyan-300' : 'italic text-gold-gradient'}>{nar.emph}</span>
            </h2>
            <div className="mt-4 inline-flex items-center gap-2.5 rounded-full glass border-primary/25 px-3.5 py-1.5">
              <span className="relative flex h-1.5 w-1.5">
                <span className={`absolute inline-flex h-full w-full rounded-full ${nar.tone === 'purple' ? 'bg-secondary' : nar.tone === 'cyan' ? 'bg-cyan-400' : 'bg-primary'} opacity-70 animate-ping`} />
                <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${nar.tone === 'purple' ? 'bg-secondary' : nar.tone === 'cyan' ? 'bg-cyan-400' : 'bg-primary'}`} />
              </span>
              <span className="text-[12.5px] leading-none text-foreground/85">{nar.n}</span>
            </div>
          </div>
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.4 }}>
              <Scene />
            </motion.div>
          </AnimatePresence>
        </section>

        {/* Bottom CTA — Demo-to-Signup conversion */}
        <section className="container mx-auto px-6 pb-24">
          <div className="relative glass rounded-3xl p-10 max-w-4xl mx-auto text-center overflow-hidden">
            <div className="absolute -top-20 -right-20 h-64 w-64 rounded-full opacity-60" style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.28), transparent 70%)' }} />
            <div className="absolute -bottom-20 -left-16 h-56 w-56 rounded-full opacity-40" style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.24), transparent 70%)' }} />
            <div className="relative">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
                <Crown className="h-3 w-3" /> Founding Member Beta · Free
              </div>
              <h3 className="mt-6 font-display text-4xl md:text-5xl leading-tight">
                <span className="text-gold-gradient">What you just saw</span>{' '}
                <span className="italic text-purple-gradient">is yours.</span>
              </h3>
              <p className="mt-4 mx-auto max-w-xl text-[14px] leading-relaxed text-muted-foreground">
                That was demo data. Sign up in 30 seconds and the same OS composes itself around <em>your</em> resume, <em>your</em> goals, and <em>your</em> applications. Free during Beta. Founding Members shape the roadmap.
              </p>
              <div className="mt-8 grid gap-3 md:grid-cols-3 max-w-2xl mx-auto text-left">
                {[
                  { icon: Sparkles, l: '30-second signup', h: 'Email or Google — no card required.' },
                  { icon: Crown,    l: 'Permanent recognition', h: 'Founding Member badge on your profile forever.' },
                  { icon: ArrowRight, l: 'Instant onboarding', h: 'Cinematic Boot Sequence walks you through every capability.' },
                ].map((f, i) => (
                  <div key={i} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
                    <div className="grid h-8 w-8 place-items-center rounded-xl border border-primary/25 bg-primary/10"><f.icon className="h-3.5 w-3.5 text-primary" /></div>
                    <div className="mt-3 text-[12px] uppercase tracking-[0.22em] text-primary/80">{f.l}</div>
                    <div className="mt-1 text-[12px] text-muted-foreground leading-relaxed">{f.h}</div>
                  </div>
                ))}
              </div>
              <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
                <Link href="/sign-up"><GradientButton variant="gold" size="lg" icon={Crown}>Claim Founding Access</GradientButton></Link>
                <Link href="/pricing" className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
                  What's included <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
              <div className="mt-6 text-[10px] uppercase tracking-[0.28em] text-muted-foreground/70">
                No credit card · No spam · Delete your account anytime
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
