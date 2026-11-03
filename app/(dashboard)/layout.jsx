import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { Shell } from '@/packages/ui/layout/Shell'
import { PerfBeacon } from '@/packages/ui/PerfBeacon'
import { FeedbackMessenger } from '@/packages/ui/feedback/FeedbackMessenger'
import { WelcomeGate } from '@/packages/ui/welcome/WelcomeGate'
import { DashboardTourMount } from './_tour-mount'

export default async function DashboardLayout({ children }) {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  return (
    <Shell>
      <PerfBeacon />
      {children}
      <FeedbackMessenger />
      {/* Opening the app records the visit and, for anyone who still owes it, shows the one-time welcome step (full name, optional mobile, Terms tick). */}
      <WelcomeGate />
      {/* v4.1 Nova V3 · Batch 1 — Tour lives at the layout level so it survives route changes. It waits for the welcome step. */}
      <DashboardTourMount />
    </Shell>
  )
}
