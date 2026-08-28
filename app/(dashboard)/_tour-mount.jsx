'use client'
// v4.1 Nova V3 · Batch 1 — Layout-level mount for the Guided Tour.
// The tour now navigates between routes, so it MUST live outside individual
// pages to survive route changes. This client wrapper mounts the tour once and
// keeps its state across every dashboard route.
import { NovaGuidedTour, DASHBOARD_TOUR_STEPS } from '@/packages/ui/nova/GuidedTour'
import { NovaErrorBoundary } from '@/packages/ui/nova/NovaErrorBoundary'

export function DashboardTourMount() {
  return (
    <NovaErrorBoundary name="guided_tour">
      <NovaGuidedTour tourId="dashboard-v3" steps={DASHBOARD_TOUR_STEPS} autoStart />
    </NovaErrorBoundary>
  )
}
