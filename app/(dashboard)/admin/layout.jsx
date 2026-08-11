import { redirect } from 'next/navigation'
import { auth, currentUser } from '@clerk/nextjs/server'
import { isAdmin } from '@/services/billing/pricing.service'
import { isAdminUser } from '@/services/admin/admin-users.service'
import { AdminShell } from '@/packages/ui/admin/AdminShell'

// Layout wraps every /admin/* route. It server-side gates admin access so
// non-admins get bounced to the dashboard instead of seeing a naked shell.
export default async function AdminLayout({ children }) {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  const u = await currentUser()
  const email = u?.primaryEmailAddress?.emailAddress || u?.emailAddresses?.[0]?.emailAddress || ''
  // DB-backed check (auto-bootstraps first user as super_admin) OR env-var fallback.
  const dbAdmin = await isAdminUser({ userId, email })
  if (!dbAdmin && !isAdmin({ userId, email })) redirect('/dashboard')
  return <AdminShell userEmail={email}>{children}</AdminShell>
}
