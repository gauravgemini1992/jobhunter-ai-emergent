// GatedLink — server component. Renders a direct <Link> for authenticated
// users and a /sign-up?redirect_url=<target> link for anonymous visitors.
// Server-rendered so there is NO template placeholder / hydration FOUC.
// Anonymous visitors never land on a protected route unexpectedly.
//
// Usage:
//   <GatedLink href="/resume" className="...">Upload resume</GatedLink>
//
// A search-engine crawler reads public pages without Clerk's middleware (middleware.js), and then Clerk's auth() has nothing to read and
// throws. A crawler is not signed in, so that case gets the sign-up link, the same as any anonymous visitor.
import Link from 'next/link'
import { auth } from '@clerk/nextjs/server'

export async function GatedLink({ href, children, ...rest }) {
  let userId = null
  try {
    ({ userId } = await auth())
  } catch (_) {
    userId = null
  }
  const target = userId ? href : `/sign-up?redirect_url=${encodeURIComponent(href)}`
  return <Link href={target} {...rest}>{children}</Link>
}
