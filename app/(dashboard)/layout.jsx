import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { Shell } from '@/packages/ui/layout/Shell'

export default async function DashboardLayout({ children }) {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  return <Shell>{children}</Shell>
}
