'use client'
// v4.1 Post-Beta Fix — Timeline page previously stacked TWO different timelines
// (Nova's + legacy CareerSuccessTimeline). This caused visual jank, double
// fetches, and confusion about which was the source of truth. We now render
// ONLY Nova's structured 9-milestone timeline. The legacy CareerSuccessTimeline
// component is kept in the codebase for potential admin views but is no longer
// mounted here.
import { Milestone } from 'lucide-react'
import { CareerTimeline } from '@/packages/ui/nova/CareerTimeline'
import { NovaErrorBoundary } from '@/packages/ui/nova/NovaErrorBoundary'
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
      <div className="max-w-4xl mx-auto" data-nova-tour="timeline-primary">
        <NovaErrorBoundary name="career_timeline">
          <CareerTimeline />
        </NovaErrorBoundary>
      </div>
    </Room>
  )
}
