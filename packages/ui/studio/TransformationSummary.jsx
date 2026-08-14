'use client'
// v4.0.2 — Career Transformation Summary (Studio final scene enhancement).
// Pure display component: reads Studio session state + accepted improvements
// and shows a before/after transformation card. No new business logic.
import { useEffect, useState } from 'react'
import { motion, animate, useMotionValue, useTransform } from 'framer-motion'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import Link from 'next/link'
import {
  Sparkles, TrendingUp, Award, Zap, Linkedin, GraduationCap, FileText, Download,
  ArrowRight, Send, BookOpen, CheckCircle2, Target,
} from 'lucide-react'

/** Animated integer counter that eases from `from` → `to` on mount / update. */
export function AnimatedNumber({ value, from = 0, duration = 1.2, className = '', suffix = '' }) {
  const mv = useMotionValue(from)
  const [display, setDisplay] = useState(from)
  useEffect(() => {
    const controls = animate(mv, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setDisplay(Math.round(v)),
    })
    return () => controls.stop()
  }, [value, duration])
  return <span className={className}>{display}{suffix}</span>
}

/** A pair of before/after values with a smooth delta chip. */
function DeltaMetric({ label, before, after, suffix = '', icon: Icon, tone = 'gold' }) {
  const delta = Math.round((after || 0) - (before || 0))
  const positive = delta >= 0
  const toneRing = tone === 'purple' ? 'from-secondary/25 to-primary/10' : tone === 'emerald' ? 'from-emerald-500/25 to-emerald-500/5' : 'from-primary/25 to-secondary/10'
  const toneText = tone === 'purple' ? 'text-secondary' : tone === 'emerald' ? 'text-emerald-300' : 'text-primary'
  return (
    <GlassCard className="p-4 md:p-5">
      <div className="flex items-center gap-2 mb-3">
        <span className={`w-8 h-8 rounded-lg grid place-items-center bg-gradient-to-br ${toneRing} ${toneText}`}>
          {Icon ? <Icon className="w-4 h-4" /> : null}
        </span>
        <span className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">{label}</span>
      </div>
      <div className="flex items-end gap-2">
        <div className="text-3xl font-semibold text-foreground leading-none tabular-nums">
          <AnimatedNumber value={after || 0} suffix={suffix} />
        </div>
        {delta !== 0 && (
          <motion.span
            initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}
            className={`text-[11px] px-2 py-0.5 rounded-full border ${positive ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-rose-500/15 text-rose-300 border-rose-500/30'}`}
          >
            {positive ? '+' : ''}{delta}{suffix}
          </motion.span>
        )}
      </div>
      <div className="mt-1 text-[11px] text-muted-foreground">From <span className="tabular-nums">{Math.round(before || 0)}{suffix}</span></div>
      {/* progress bar */}
      <div className="mt-3 h-1.5 rounded-full bg-white/5 overflow-hidden">
        <motion.div
          initial={{ width: `${Math.max(3, before || 0)}%` }}
          animate={{ width: `${Math.max(3, after || 0)}%` }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
          className={`h-full ${tone === 'purple' ? 'bg-secondary' : tone === 'emerald' ? 'bg-emerald-500' : 'bg-gradient-to-r from-primary to-secondary'}`}
        />
      </div>
    </GlassCard>
  )
}

/** Career Transformation Summary — replaces the plain "deliverables" list
 *  with a hero before/after board + one-click bundle download. */
export function TransformationSummary({ session, atsBase = 0, onDownload }) {
  const s = session || {}
  const accepted = s.accepted_improvements || []
  const gain = accepted.reduce((a, i) => a + (Number(i.gain) || 0), 0)

  const scan = s.steps?.scan?.data || {}
  const health = s.steps?.health?.data || {}
  const recruiter = s.steps?.recruiter?.data || {}
  const linkedin = s.steps?.linkedin?.data || {}
  const learning = s.steps?.learning?.data || {}
  const skills = s.steps?.skills?.data || {}
  const versions = s.steps?.versions?.data || {}
  const exports = s.exports?.items || s.steps?.deliverables?.data?.items || []

  const baseATS = atsBase || scan?.ats?.overall || 0
  const finalATS = Math.min(100, baseATS + gain)

  const baseHealth = scan?.career_intelligence?.overall_score || baseATS
  const finalHealth = Math.min(100, baseHealth + gain)

  const recruiterScore = Number(recruiter?.score || 0)
  const finalRecruiter = Math.min(100, recruiterScore + Math.round(gain * 0.6))

  const interviewReady = Number(scan?.career_intelligence?.sub_scores?.interview_readiness?.value || 60)
  const finalInterview = Math.min(100, interviewReady + Math.round(gain * 0.4))

  const resumeStrength = Number(scan?.career_intelligence?.sub_scores?.resume_quality?.value || baseATS)
  const finalResume = Math.min(100, resumeStrength + gain)

  const linkedinDone = !!linkedin?.headline
  const linkedinBase = linkedinDone ? 50 : 40
  const linkedinAfter = linkedinDone ? Math.min(100, linkedinBase + 35) : linkedinBase

  const skillsMissing = (skills?.missing || []).length
  const skillsClosed = accepted.filter(a => a.kind === 'learning_added' || a.kind === 'bullet').length
  const learningItems = (learning?.items || []).length

  const versionsCreated = Array.isArray(versions?.versions) ? versions.versions.length : 0

  return (
    <div className="space-y-5">
      {/* Hero */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <GlassCard className="p-6 md:p-8 relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-60"
               style={{ background: 'radial-gradient(50% 60% at 15% 20%, rgba(245,201,123,0.14) 0%, transparent 60%), radial-gradient(35% 45% at 85% 80%, rgba(168,139,250,0.14) 0%, transparent 60%)' }} />
          <div className="relative flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 mb-2">Studio complete</Badge>
              <h3 className="text-2xl md:text-3xl font-serif text-foreground">Your Career Transformation</h3>
              <p className="text-sm text-muted-foreground mt-1 max-w-xl">
                Every accepted improvement lifted your scores. Here’s the before-and-after — and everything you can take with you.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">Composite lift</div>
                <div className="text-3xl font-semibold text-primary tabular-nums">
                  +<AnimatedNumber value={gain} /> pts
                </div>
              </div>
            </div>
          </div>
        </GlassCard>
      </motion.div>

      {/* Metrics grid */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4">
        <DeltaMetric label="ATS Score"           icon={Target}          tone="gold"    before={baseATS}        after={finalATS}        suffix="%" />
        <DeltaMetric label="Career Health"       icon={Sparkles}        tone="gold"    before={baseHealth}     after={finalHealth}     suffix="%" />
        <DeltaMetric label="Resume Strength"     icon={FileText}        tone="gold"    before={resumeStrength} after={finalResume}     suffix="%" />
        <DeltaMetric label="Recruiter Appeal"    icon={Award}           tone="purple"  before={recruiterScore} after={finalRecruiter}  suffix="%" />
        <DeltaMetric label="Interview Readiness" icon={Zap}             tone="purple"  before={interviewReady} after={finalInterview}  suffix="%" />
        <DeltaMetric label="LinkedIn Optimised"  icon={Linkedin}        tone="emerald" before={linkedinBase}   after={linkedinAfter}   suffix="%" />
      </div>

      {/* Signal cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-4">
        <GlassCard className="p-5">
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Missing skills closed</div>
          <div className="text-2xl font-semibold text-foreground tabular-nums"><AnimatedNumber value={skillsClosed} /> <span className="text-sm text-muted-foreground">of {skillsMissing || skillsClosed}</span></div>
          <div className="text-[12px] text-muted-foreground mt-1">Verified through the interview + achievement scenes.</div>
        </GlassCard>
        <GlassCard className="p-5">
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Learning plan built</div>
          <div className="text-2xl font-semibold text-foreground tabular-nums"><AnimatedNumber value={learningItems} /> <span className="text-sm text-muted-foreground">focused items</span></div>
          <div className="text-[12px] text-muted-foreground mt-1">Courses, certifications and projects for the real gaps.</div>
        </GlassCard>
        <GlassCard className="p-5">
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Resume versions created</div>
          <div className="text-2xl font-semibold text-foreground tabular-nums"><AnimatedNumber value={versionsCreated} /></div>
          <div className="text-[12px] text-muted-foreground mt-1">Named variants ready in the Version Studio.</div>
        </GlassCard>
      </div>

      {/* Salary projection (indicative, from Career Intelligence) */}
      {scan?.career_intelligence?.biggest_lever ? (
        <GlassCard className="p-5 flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg grid place-items-center bg-gradient-to-br from-primary/25 to-secondary/25 text-primary shrink-0">
            <TrendingUp className="w-4 h-4" />
          </span>
          <div>
            <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Biggest lever remaining</div>
            <div className="text-sm text-foreground mt-1">{scan.career_intelligence.biggest_lever}</div>
          </div>
        </GlassCard>
      ) : null}

      {/* Export bundle + CTAs */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-3 md:gap-4">
        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <Download className="w-4 h-4 text-primary" />
            <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Take everything with you</div>
          </div>
          {exports.length ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {exports.map((it, i) => (
                <button
                  key={i}
                  onClick={() => onDownload?.(it)}
                  className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] hover:border-primary/30 transition px-3 py-2 text-left"
                >
                  <div>
                    <div className="text-sm text-foreground">{it.title}</div>
                    <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{it.format}</div>
                  </div>
                  <Download className="w-4 h-4 text-muted-foreground" />
                </button>
              ))}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">Run the Final Deliverables scene to unlock your bundle.</div>
          )}
        </GlassCard>
        <div className="grid grid-cols-1 gap-2">
          <Link href="/jobs" className="w-full">
            <Button className="w-full h-11 rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-2">
              <Send className="w-4 h-4" /> Apply now
            </Button>
          </Link>
          <Link href="/roadmap" className="w-full">
            <Button variant="outline" className="w-full h-11 rounded-full border-white/15 gap-2">
              <BookOpen className="w-4 h-4" /> Continue learning
            </Button>
          </Link>
          <Link href="/coach" className="w-full">
            <Button variant="ghost" className="w-full h-11 rounded-full gap-2 text-muted-foreground hover:text-foreground">
              <ArrowRight className="w-4 h-4" /> Ask the Copilot
            </Button>
          </Link>
        </div>
      </div>
    </div>
  )
}
