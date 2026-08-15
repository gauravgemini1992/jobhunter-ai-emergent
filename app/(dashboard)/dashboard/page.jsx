import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { currentUser } from '@clerk/nextjs/server'
import { DashboardHero } from '@/packages/ui/intelligence/DashboardHero'
import { TodayWithNova } from '@/packages/ui/nova/TodayWithNova'
import { NovaGuidedTour, DASHBOARD_TOUR_STEPS } from '@/packages/ui/nova/GuidedTour'
import { NovaErrorBoundary } from '@/packages/ui/nova/NovaErrorBoundary'

export default async function DashboardPage() {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  const u = await currentUser()
  const firstName = u?.firstName || (u?.emailAddresses?.[0]?.emailAddress?.split('@')[0] || '')
  const capName = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : ''
  return (
    <>
      {/* v4.1 Phase 5 — Today with Nova is the default hero.
          v4.1 Phase 7 — Wrapped in NovaErrorBoundary so any runtime error inside
          the Nova widgets recovers gracefully instead of crashing the dashboard. */}
      <NovaErrorBoundary name="today_with_nova">
        <TodayWithNova firstName={capName} />
      </NovaErrorBoundary>
      <NovaErrorBoundary name="dashboard_hero">
        <DashboardHero firstName={capName} />
      </NovaErrorBoundary>
      <NovaErrorBoundary name="guided_tour">
        <NovaGuidedTour tourId="dashboard" steps={DASHBOARD_TOUR_STEPS} autoStart />
      </NovaErrorBoundary>
    </>
  )
}
