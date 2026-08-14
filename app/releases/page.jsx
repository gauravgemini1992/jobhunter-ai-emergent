// Redirect /releases → /changelog (existing release notes surface).
import { redirect } from 'next/navigation'
export const metadata = { title: 'Release Notes · Not Cooked Jobs' }
export default function Page() { redirect('/changelog') }
