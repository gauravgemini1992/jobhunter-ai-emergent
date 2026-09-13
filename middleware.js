import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'

const isProtectedRoute = createRouteMatcher([
  '/dashboard',
  '/dashboard/:path*',
  '/resume',
  '/resume/:path*',
  '/ats',
  '/ats/:path*',
  '/jobs',
  '/jobs/:path*',
  '/applications',
  '/applications/:path*',
  // v3.1.8 Offer Intelligence — app/(dashboard)/offers/* was added without
  // ever being added here, so an unauthenticated request could reach the
  // page shell (API calls underneath still 401 via isProtectedApi below,
  // but every other dashboard route redirects to sign-in before the page
  // renders at all — this closes that inconsistency).
  '/offers',
  '/offers/:path*',
  '/coach',
  '/coach/:path*',
  '/companies',
  '/companies/:path*',
  '/reports',
  '/reports/:path*',
  '/analytics',
  '/analytics/:path*',
  '/settings',
  '/settings/:path*',
  '/admin',
  '/admin/:path*',
  '/interview',
  '/interview/:path*',
  '/roadmap',
  '/roadmap/:path*',
  '/timeline',
  '/timeline/:path*',
  '/achievements',
  '/achievements/:path*',
])

// Public API endpoints (health check + pricing catalog). Everything else under /api requires auth.
const isPublicApi = createRouteMatcher([
  '/api/root',
  '/api/health',
  '/api/pricing/plans',
])

const isProtectedApi = createRouteMatcher(['/api(.*)'])

export default clerkMiddleware(async (auth, req) => {
  // Protect page routes (dashboard, resume, etc.)
  if (isProtectedRoute(req)) await auth.protect()
  
  // For API routes, don't call auth.protect() - let the route handler check auth and return 401
  // This prevents Clerk from throwing errors that Next.js interprets as 404
})

export const config = {
  matcher: [
    // Skip Next.js internals and static files
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
}
