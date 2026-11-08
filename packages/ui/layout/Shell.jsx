'use client'
// v3.9.2 — Cinematic Career OS Shell. Feedback moved to right-side Messenger (in dashboard layout).
import { useEffect, useState } from 'react'
import { useUser } from '@clerk/nextjs'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { CareerHealthProvider } from '@/packages/ui/os/CareerHealth'
import { Spotlight } from '@/packages/ui/copilot/Spotlight'
import { BootSequence } from '@/packages/ui/onboarding/BootSequence'
import { SkipToContent } from '@/packages/ui/a11y/SkipToContent'
import { NovaAssistant } from '@/packages/ui/nova/NovaAssistant'

export function Shell({ children }) {
  // Sept 2026 admin-access audit — single source of truth for whether the
  // CURRENT session may see admin-only nav (the "Admin" item). Fetched once
  // per full page load and passed down to both Sidebar and Topbar/MobileNav
  // so they never each fire their own redundant request. `/api/me/is-admin`
  // (app/api/[[...path]]/route.js) derives identity entirely server-side
  // from Clerk's auth()/currentUser() and checks it against the real admin
  // allowlist/admin_users record — this component never receives or sends
  // any identity of its own, only the resulting boolean.
  //
  // Fails CLOSED by design: starts false, and an error leaves it false. A
  // real admin briefly not seeing "Admin" for the ~1 request this takes is
  // the safe direction of that gap; a non-admin ever seeing it, even for a
  // moment, is not.
  //
  // Nov 2026: the answer is asked again whenever the signed-in person changes
  // (signing out and in as somebody else, or switching account, in the same
  // browser tab), and is reset to false the moment it changes, so one person's
  // "yes" can never stay on screen for the next person. The request is never
  // cached (cache: 'no-store' here, Cache-Control: no-store on the route).
  const { user } = useUser()
  const signedInId = user?.id || ''
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    setIsAdmin(false)
    if (!signedInId) return undefined
    let cancelled = false
    fetch('/api/me/is-admin', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { is_admin: false }))
      .then((d) => { if (!cancelled) setIsAdmin(d?.is_admin === true) })
      .catch(() => { if (!cancelled) setIsAdmin(false) })
    return () => { cancelled = true }
  }, [signedInId])

  return (
    <CareerHealthProvider>
      <SkipToContent target="os-main" />
      {/* data-clarity-mask: the signed-in app shows resumes, interview answers and account details, so Microsoft Clarity (public pages only) is told to hide the text and fields in here. */}
      <div className="relative min-h-screen bg-[#050813] text-foreground" data-clarity-mask="true">
        <div className="pointer-events-none fixed inset-0 z-0">
          <div className="absolute inset-0"
               style={{ background: 'radial-gradient(45% 55% at 12% 8%, rgba(168,139,250,0.10) 0%, transparent 60%), radial-gradient(35% 45% at 95% 90%, rgba(245,201,123,0.08) 0%, transparent 60%)' }} />
        </div>
        <div className="relative z-10 flex min-h-screen">
          <Sidebar isAdmin={isAdmin} />
          <div className="flex-1 min-w-0 flex flex-col">
            <Topbar isAdmin={isAdmin} />
            <main id="os-main" className="flex-1 px-4 sm:px-6 lg:px-10 py-6 md:py-8 max-w-[1500px] w-full mx-auto">{children}</main>
          </div>
        </div>
        <Spotlight />
        <BootSequence />
        <NovaAssistant />
      </div>
    </CareerHealthProvider>
  )
}
