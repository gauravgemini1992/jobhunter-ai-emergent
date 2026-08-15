'use client'
import { Milestone } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { CareerSuccessTimeline } from '@/packages/ui/timeline/CareerSuccessTimeline'
import { CareerTimeline } from '@/packages/ui/nova/CareerTimeline'
import { Room, RoomHeader } from '@/packages/ui/os/Room'

export default function TimelinePage() {
  return (
    <Room tone="roadmap">
      <RoomHeader
        chapterN="13"
        chapterTitle="Career Timeline"
        title="Your career,"
        emphasis="written by you."
        narrator="Every milestone — resumes, ATS wins, applications, interviews, offers, certifications — composes your story."
        tone="purple"
      />
      <div className="max-w-4xl mx-auto space-y-6">
        {/* v4.1 Phase 5 — Nova's structured 9-milestone career arc */}
        <CareerTimeline />
        <GlassCard className="p-6">
          <CareerSuccessTimeline limit={50} />
        </GlassCard>
      </div>
    </Room>
  )
}
