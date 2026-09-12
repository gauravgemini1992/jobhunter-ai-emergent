'use client'
// v4.0.0 — Topbar: Spotlight trigger, Career Health chip. (Founding Member CTA moved to sidebar/pricing.)
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import Link from 'next/link'
import { LogOut } from 'lucide-react'
import { UserButton, SignOutButton } from '@clerk/nextjs'
import { NotificationBell } from './NotificationBell'
import { SpotlightTrigger } from '@/packages/ui/copilot/Spotlight'
import { CareerHealthChip } from '@/packages/ui/os/CareerHealth'
import { MobileNav } from './MobileNav'

export function Topbar({ actionButton, isAdmin = false }) {
  return (
    <div className="sticky top-0 z-30 flex items-center gap-2 sm:gap-3 px-4 sm:px-6 lg:px-10 py-3.5 border-b border-white/[0.06] bg-[#060916]/60 backdrop-blur-2xl">
      {/* v4.1 Phase 8 · Batch 8.2 — Mobile navigation (hidden on lg+) */}
      <MobileNav isAdmin={isAdmin} />
      <SpotlightTrigger />
      <div className="flex-1" />
      <div className="flex items-center gap-2">
        <CareerHealthChip className="hidden md:inline-flex" hideOnEmpty />
        <NotificationBell />
        {actionButton}
        <div className="lg:hidden flex items-center gap-2">
          <UserButton afterSignOutUrl="/" />
          <SignOutButton redirectUrl="/">
            <button className="w-11 h-11 rounded-full border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] grid place-items-center" aria-label="Sign out">
              <LogOut className="w-4 h-4 text-muted-foreground" />
            </button>
          </SignOutButton>
        </div>
      </div>
    </div>
  )
}
