import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { currentUser } from '@clerk/nextjs/server'
import { DashboardHero } from '@/packages/ui/intelligence/DashboardHero'
import { TodayWithNova } from '@/packages/ui/nova/TodayWithNova'
import { NovaGuidedTour, DASHBOARD_TOUR_STEPS } from '@/packages/ui/nova/GuidedTour'

export default async function DashboardPage() {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  const u = await currentUser()
  const firstName = u?.firstName || (u?.emailAddresses?.[0]?.emailAddress?.split('@')[0] || '')
  const capName = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : ''
  return (
    <>
      {/* v4.1 Phase 5 — Today with Nova is the default hero. Renders above the existing Command Center. */}
      <TodayWithNova firstName={capName} />
      <DashboardHero firstName={capName} />
      {/* Reusable guided tour — respects localStorage completion + pause state */}
      <NovaGuidedTour tourId="dashboard" steps={DASHBOARD_TOUR_STEPS} autoStart />
    </>
  )
}
