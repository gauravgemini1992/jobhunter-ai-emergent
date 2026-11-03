'use client'
// v4.1 Nova V3 · Batch 1 — Layout-level mount for the Guided Tour.
// The tour now navigates between routes, so it MUST live outside individual
// pages to survive route changes. This client wrapper mounts the tour once and
// keeps its state across every dashboard route.
//
// On a first visit the order is: the welcome step (WelcomeGate: full name and Terms), then the opening animation (BootSequence), then
// this tour. The tour is told to start only once the welcome step is out of the way (it then waits for the animation itself, as before),
// so it never narrates or navigates behind the welcome screen.
import { NovaGuidedTour, DASHBOARD_TOUR_STEPS } from '@/packages/ui/nova/GuidedTour'
import { NovaErrorBoundary } from '@/packages/ui/nova/NovaErrorBoundary'
import { useWelcomeClear } from '@/packages/ui/welcome/useWelcomeClear.js'

export function DashboardTourMount() {
  const welcomeClear = useWelcomeClear()
  return (
    <NovaErrorBoundary name="guided_tour">
      <NovaGuidedTour tourId="dashboard-v3" steps={DASHBOARD_TOUR_STEPS} autoStart={welcomeClear} />
    </NovaErrorBoundary>
  )
}
