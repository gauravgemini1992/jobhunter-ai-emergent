import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { currentUser } from '@clerk/nextjs/server'
import { DashboardHero } from '@/packages/ui/intelligence/DashboardHero'

export default async function DashboardPage() {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  const u = await currentUser()
  const firstName = u?.firstName || (u?.emailAddresses?.[0]?.emailAddress?.split('@')[0] || '')
  return <DashboardHero firstName={firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : ''} />
}
