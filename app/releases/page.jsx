// Redirect /releases → /changelog (existing release notes surface).
import { redirect } from 'next/navigation'
export const metadata = { title: 'Release Notes' }
export default function Page() { redirect('/changelog') }
