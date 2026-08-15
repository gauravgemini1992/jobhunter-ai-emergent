import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { currentUser } from '@clerk/nextjs/server'
import { TodayWithNova } from '@/packages/ui/nova/TodayWithNova'
import { NovaGuidedTour, DASHBOARD_TOUR_STEPS } from '@/packages/ui/nova/GuidedTour'
import { NovaErrorBoundary } from '@/packages/ui/nova/NovaErrorBoundary'

// v4.1 Post-Beta Fix — Dashboard simplified to a SINGLE unified Nova hero.
// The old two-section layout (Today with Nova + DashboardHero "Command Center")
// caused duplication and confused users. TodayWithNova now answers all three
// core questions on the first screen:
//   • Where am I?              → Greeting + Today's Focus
//   • What should I do next?   → Primary + secondary recommendations
//   • What is my current progress? → Career Readiness / Resume / ATS / Interview stats
export default async function DashboardPage() {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  const u = await currentUser()
  const firstName = u?.firstName || (u?.emailAddresses?.[0]?.emailAddress?.split('@')[0] || '')
  const capName = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : ''
  return (
    <>
      <NovaErrorBoundary name="today_with_nova">
        <TodayWithNova firstName={capName} />
      </NovaErrorBoundary>
      <NovaErrorBoundary name="guided_tour">
        {/* v4.1 Post-Beta — Tour ID bumped to v2 so returning users see the fresh extended tour. */}
        <NovaGuidedTour tourId="dashboard-v2" steps={DASHBOARD_TOUR_STEPS} autoStart />
      </NovaErrorBoundary>
    </>
  )
}
