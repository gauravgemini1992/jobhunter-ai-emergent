'use client'
import { Milestone } from 'lucide-react'
import { CareerSuccessTimeline } from '@/packages/ui/timeline/CareerSuccessTimeline'
import { GlassCard } from '@/packages/ui/cards/GlassCard'

export default function TimelinePage() {
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <div className="flex items-center gap-3 mb-2"><Milestone className="w-6 h-6 text-purple-400" /><h1 className="text-2xl md:text-3xl font-semibold tracking-tight">Your Career Success Timeline</h1></div>
        <p className="text-sm text-muted-foreground max-w-2xl">Every milestone you achieve on Not Cooked Jobs — resumes uploaded, ATS improvements, applications, interviews, offers, certifications. Your career story, written by you.</p>
      </div>

      <GlassCard className="p-6">
        <CareerSuccessTimeline limit={50} />
      </GlassCard>
    </div>
  )
}
