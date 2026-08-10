'use client'
import { useUser } from '@clerk/nextjs'
import { motion } from 'framer-motion'
import { Heart, FileText, Briefcase, FileBarChart2, Cloud, PenLine, Search, Building2, Award, FileEdit, Files, Bookmark, Sparkles, ChevronDown } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { StatCard } from '@/packages/ui/cards/StatCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { ScoreDonut } from '@/packages/ui/data-viz/ScoreDonut'
import { SkillGapBar } from '@/packages/ui/data-viz/SkillGapBar'
import { InsightCard } from '@/packages/ui/cards/InsightCard'
import { JobMatchCard } from '@/packages/ui/cards/JobMatchCard'
import { AICopilotBar } from '@/packages/ui/copilot/AICopilotBar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { greeting, timeAgo } from '@/packages/utils/format'
import { toast } from 'sonner'

// MVP demo data — real data will hydrate from repositories once resume is uploaded (Phase 2)
const insights = [
  { icon: Cloud,     iconBg: 'bg-sky-500/15 text-sky-400',       title: 'Add Azure to your skills',           desc: 'High demand skill in 65% of top job matches' },
  { icon: PenLine,   iconBg: 'bg-purple-500/15 text-purple-400', title: 'Improve your summary',                 desc: 'Your summary can be more impactful' },
  { icon: Search,    iconBg: 'bg-emerald-500/15 text-emerald-400', title: '134 new jobs match your profile',   desc: 'Since your last visit' },
  { icon: Building2, iconBg: 'bg-amber-500/15 text-amber-400',   title: '6 companies are actively hiring',     desc: 'For roles similar to your profile' },
  { icon: Award,     iconBg: 'bg-orange-500/15 text-orange-400', title: 'Get AWS Certified',                    desc: 'Boost your profile by 28%' },
]

const breakdown = [
  { label: 'Formatting', value: 94, color: 'bg-purple-500' },
  { label: 'Keywords', value: 92, color: 'bg-fuchsia-500' },
  { label: 'Skills Match', value: 88, color: 'bg-blue-500' },
  { label: 'Experience', value: 95, color: 'bg-emerald-500' },
  { label: 'Education', value: 90, color: 'bg-amber-500' },
  { label: 'Certifications', value: 85, color: 'bg-pink-500' },
]

const activity = [
  { icon: FileEdit, tone: 'text-purple-400 bg-purple-500/15', title: 'Resume updated', desc: 'Senior Product Manager Resume.pdf', time: new Date(Date.now() - 2*3600e3).toISOString() },
  { icon: FileBarChart2, tone: 'text-emerald-400 bg-emerald-500/15', title: 'ATS report generated', desc: 'Score improved to 91%', time: new Date(Date.now() - 5*3600e3).toISOString() },
  { icon: Files, tone: 'text-blue-400 bg-blue-500/15', title: 'Applied to 3 jobs', desc: 'View your applications', time: new Date(Date.now() - 24*3600e3).toISOString() },
  { icon: Bookmark, tone: 'text-amber-400 bg-amber-500/15', title: 'Saved 12 job opportunities', desc: 'View your saved jobs', time: new Date(Date.now() - 48*3600e3).toISOString() },
]

const jobs = [
  { company: 'Microsoft', logo: '🕷️', title: 'Senior Product Manager', location: 'Bengaluru, India', type: 'Hybrid', tags: ['Full-time', 'Remote Friendly'], match: 95, highlighted: true },
  { company: 'Amazon',    logo: '📦', title: 'Product Manager',        location: 'Hyderabad, India', type: 'On-site', tags: ['Full-time', 'On-site'],       match: 93 },
  { company: 'Adobe',     logo: '🎨', title: 'Senior PM — Creative Cloud', location: 'Noida, India', type: 'Hybrid', tags: ['Full-time', 'Hybrid'],       match: 92 },
]

const skillGaps = [
  { skill: 'Azure', gap: 'high', progress: 78 },
  { skill: 'Data Analytics', gap: 'medium', progress: 62 },
  { skill: 'System Design', gap: 'low', progress: 30 },
  { skill: 'AWS', gap: 'high', progress: 82 },
  { skill: 'Docker', gap: 'medium', progress: 58 },
]

const spark = (base) => Array.from({ length: 12 }, (_, i) => base + Math.round(Math.sin(i / 2) * 8) + Math.round(Math.random() * 6))

export default function DashboardPage() {
  const { user } = useUser()
  const firstName = user?.firstName || user?.fullName?.split(' ')[0] || 'there'

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-2">
            {greeting()}, {firstName}! <span className="text-3xl">👋</span>
          </h1>
          <p className="text-muted-foreground mt-1">Your AI Career Copilot is ready to help you land your dream role.</p>
        </div>
        <Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-5 gap-2 purple-glow">
          <Sparkles className="w-4 h-4" /> AI Summary <ChevronDown className="w-4 h-4" />
        </Button>
      </div>

      {/* Stat row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Heart}         label="Career Health"     value="92%" sub="Excellent"     tone="purple" sparkline={spark(78)} />
        <StatCard icon={FileText}      label="ATS Score"         value="91%" sub="Strong Resume" tone="blue"   sparkline={spark(72)} />
        <StatCard icon={Briefcase}     label="Job Matches"       value="147" sub="Available"      tone="green"  sparkline={spark(60)} />
        <StatCard icon={FileBarChart2} label="Reports Generated" value="18"  sub="This Month"     tone="amber"  sparkline={spark(40)} />
      </div>

      {/* Middle row: Insights + Score Donut + Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <InsightCard items={insights} viewAllHref="/coach" />

        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-sm">Resume Score Breakdown</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
            <div className="grid place-items-center"><ScoreDonut score={91} /></div>
            <div className="space-y-2">
              {breakdown.map(b => (
                <div key={b.label} className="flex items-center gap-2 text-sm">
                  <span className={`w-2 h-2 rounded-full ${b.color}`} />
                  <span className="flex-1">{b.label}</span>
                  <span className="font-medium text-muted-foreground">{b.value}%</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2">
            <span className="text-lg">🚀</span>
            <div className="text-xs">
              <div className="font-medium text-emerald-400">Great job! Your resume is optimized well.</div>
              <div className="text-muted-foreground mt-0.5">Focus on adding more quantifiable achievements.</div>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-sm">Recent Activity</h3>
            <a href="#" className="text-xs text-purple-400 hover:underline">View all</a>
          </div>
          <div className="flex flex-col gap-2">
            {activity.map((a, i) => {
              const Icon = a.icon
              return (
                <div key={i} className="flex items-start gap-3 p-2.5 rounded-2xl hover:bg-background/50 transition-colors">
                  <div className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${a.tone}`}><Icon className="w-4 h-4" /></div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{a.title}</div>
                    <div className="text-xs text-muted-foreground truncate">{a.desc}</div>
                  </div>
                  <div className="text-[11px] text-muted-foreground shrink-0">{timeAgo(a.time)}</div>
                </div>
              )
            })}
          </div>
        </GlassCard>
      </div>

      {/* Bottom row: Job Matches + Skill Gap */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <GlassCard className="lg:col-span-2 p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-sm">Job Matches For You</h3>
            <a href="/jobs" className="text-xs text-purple-400 hover:underline">View all jobs →</a>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {jobs.map(j => <JobMatchCard key={j.company} job={j} highlighted={j.highlighted} />)}
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-sm">Skill Gap Analysis</h3>
            <a href="#" className="text-xs text-purple-400 hover:underline">View full report</a>
          </div>
          <div className="space-y-3.5">
            {skillGaps.map(s => <SkillGapBar key={s.skill} {...s} />)}
          </div>
          <div className="mt-5 pt-4 border-t border-border/40 flex items-center justify-between">
            <div className="text-xs text-muted-foreground">Improve these skills to increase your match rate.</div>
            <Button variant="ghost" className="text-purple-400 hover:text-purple-300 text-xs h-auto p-0 hover:bg-transparent">Get Learning Plan →</Button>
          </div>
        </GlassCard>
      </div>

      {/* Copilot bar */}
      <AICopilotBar onSend={(m) => toast('Career Copilot: activating in Phase 6', { description: m })} />
    </div>
  )
}
