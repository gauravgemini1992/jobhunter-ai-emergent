import { NextResponse } from 'next/server'
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { PROTECTED_PREFIXES, shouldBypassClerk, robotsHeaderFor } from './lib/crawler-access.js'

// Pages that need a signed-in user. The list lives in lib/crawler-access.js (the crawler rule below needs the same list); every entry
// guards both the page itself and everything under it. v3.1.8 Offer Intelligence: app/(dashboard)/offers/* was once added to the app
// without being added here, so an unauthenticated request could reach the page shell; keeping ONE list prevents that kind of drift
// (tests/seo/crawler-access.mjs checks every app/(dashboard) folder is on it).
const isProtectedRoute = createRouteMatcher(PROTECTED_PREFIXES.flatMap((p) => [p, `${p}/:path*`]))

// Public API endpoints (health check + pricing catalog). Everything else under /api requires auth.
const isPublicApi = createRouteMatcher([
  '/api/root',
  '/api/health',
  '/api/pricing/plans',
])

const isProtectedApi = createRouteMatcher(['/api(.*)'])

const clerk = clerkMiddleware(async (auth, req) => {
  // Protect page routes (dashboard, resume, etc.)
  if (isProtectedRoute(req)) await auth.protect()

  // For API routes, don't call auth.protect() - let the route handler check auth and return 401
  // This prevents Clerk from throwing errors that Next.js interprets as 404
})

export default function middleware(req, event) {
  // Search-engine crawlers reading a public page, and files like /robots.txt and /sitemap.xml, skip Clerk. While Clerk runs as a
  // development instance it would send a crawler round its cookie handshake forever (see lib/crawler-access.js).
  // Protected pages and every /api route are never skipped, whatever the User-Agent says.
  if (shouldBypassClerk({ method: req.method, pathname: req.nextUrl.pathname, userAgent: req.headers.get('user-agent') })) {
    const res = NextResponse.next()
    const robots = robotsHeaderFor(req.nextUrl.pathname, process.env)
    if (robots) res.headers.set('X-Robots-Tag', robots)
    return res
  }
  return clerk(req, event)
}

export const config = {
  matcher: [
    // Skip Next.js internals and static files
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
}
