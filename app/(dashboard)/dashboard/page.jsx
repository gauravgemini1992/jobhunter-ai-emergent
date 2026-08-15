import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { currentUser } from '@clerk/nextjs/server'
import { TodayWithNova } from '@/packages/ui/nova/TodayWithNova'
import { NovaErrorBoundary } from '@/packages/ui/nova/NovaErrorBoundary'

// v4.1 Nova V3 · Batch 1 — Dashboard is the SINGLE unified Today with Nova hero.
// The Guided Tour now lives at the layout level (see `_tour-mount.jsx`) so it
// survives cross-route navigation as it walks the user through every module.
export default async function DashboardPage() {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  const u = await currentUser()
  const firstName = u?.firstName || (u?.emailAddresses?.[0]?.emailAddress?.split('@')[0] || '')
  const capName = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : ''
  return (
    <NovaErrorBoundary name="today_with_nova">
      <TodayWithNova firstName={capName} />
    </NovaErrorBoundary>
  )
}
