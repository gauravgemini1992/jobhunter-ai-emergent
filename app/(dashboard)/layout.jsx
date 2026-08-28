import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { Shell } from '@/packages/ui/layout/Shell'
import { PerfBeacon } from '@/packages/ui/PerfBeacon'
import { FeedbackMessenger } from '@/packages/ui/feedback/FeedbackMessenger'
import { DashboardTourMount } from './_tour-mount'

export default async function DashboardLayout({ children }) {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  return (
    <Shell>
      <PerfBeacon />
      {children}
      <FeedbackMessenger />
      {/* v4.1 Nova V3 · Batch 1 — Tour lives at the layout level so it survives route changes. */}
      <DashboardTourMount />
    </Shell>
  )
}
