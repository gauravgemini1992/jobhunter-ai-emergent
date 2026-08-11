// GatedLink — server component. Renders a direct <Link> for authenticated
// users and a /sign-up?redirect_url=<target> link for anonymous visitors.
// Server-rendered so there is NO template placeholder / hydration FOUC.
// Anonymous visitors never land on a protected route unexpectedly.
//
// Usage:
//   <GatedLink href="/resume" className="...">Upload resume</GatedLink>
import Link from 'next/link'
import { auth } from '@clerk/nextjs/server'

export async function GatedLink({ href, children, ...rest }) {
  const { userId } = await auth()
  const target = userId ? href : `/sign-up?redirect_url=${encodeURIComponent(href)}`
  return <Link href={target} {...rest}>{children}</Link>
}
