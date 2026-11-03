import { redirect } from 'next/navigation'
import { auth, currentUser } from '@clerk/nextjs/server'
import { canOpenAdmin } from '@/services/admin/admin-access'
import { AdminShell } from '@/packages/ui/admin/AdminShell'

// Layout wraps every /admin/* route. It server-side gates admin access so
// non-admins get bounced to the dashboard instead of seeing a naked shell.
// Who counts as an admin is decided in one place, services/admin/admin-access.js
// (the Render settings list; a VERIFIED primary e-mail address only; see docs/admin-access.md).
export default async function AdminLayout({ children }) {
  const { userId } = await auth()
  if (!userId) redirect('/sign-in')
  let u = null
  try { u = await currentUser() } catch { u = null } // a failed lookup can only deny
  if (!(await canOpenAdmin({ userId, user: u }))) redirect('/dashboard')
  const email = u?.primaryEmailAddress?.emailAddress || '' // shown in the corner of the Admin shell, never used to decide access
  return <AdminShell userEmail={email}>{children}</AdminShell>
}
