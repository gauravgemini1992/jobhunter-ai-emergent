'use client'
// v3.9.1 — Cinematic Career OS Shell with unified Career Health + Spotlight + Feedback + BootSequence + A11y.
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { CareerHealthProvider } from '@/packages/ui/os/CareerHealth'
import { Spotlight } from '@/packages/ui/copilot/Spotlight'
import { FeedbackWidget } from '@/packages/ui/feedback/FeedbackWidget'
import { BootSequence } from '@/packages/ui/onboarding/BootSequence'
import { SkipToContent } from '@/packages/ui/a11y/SkipToContent'

export function Shell({ children }) {
  return (
    <CareerHealthProvider>
      <SkipToContent target="os-main" />
      <div className="relative min-h-screen bg-[#050813] text-foreground">
        <div className="pointer-events-none fixed inset-0 z-0">
          <div className="absolute inset-0"
               style={{ background: 'radial-gradient(45% 55% at 12% 8%, rgba(168,139,250,0.10) 0%, transparent 60%), radial-gradient(35% 45% at 95% 90%, rgba(245,201,123,0.08) 0%, transparent 60%)' }} />
        </div>
        <div className="relative z-10 flex min-h-screen">
          <Sidebar />
          <div className="flex-1 min-w-0 flex flex-col">
            <Topbar />
            <main id="os-main" className="flex-1 px-6 lg:px-10 py-8 max-w-[1500px] w-full mx-auto">{children}</main>
          </div>
        </div>
        <Spotlight />
        <FeedbackWidget />
        <BootSequence />
      </div>
    </CareerHealthProvider>
  )
}
