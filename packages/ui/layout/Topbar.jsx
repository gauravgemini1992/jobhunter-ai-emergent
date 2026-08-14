'use client'
// v3.6.0 — Topbar: Spotlight trigger, Career Health chip, Founding Member CTA.
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import Link from 'next/link'
import { LogOut, Sparkles } from 'lucide-react'
import { UserButton, SignOutButton } from '@clerk/nextjs'
import { NotificationBell } from './NotificationBell'
import { SpotlightTrigger } from '@/packages/ui/copilot/Spotlight'
import { CareerHealthChip } from '@/packages/ui/os/CareerHealth'

export function Topbar({ actionButton }) {
  return (
    <div className="sticky top-0 z-30 flex items-center gap-3 px-6 lg:px-10 py-3.5 border-b border-white/[0.06] bg-[#060916]/60 backdrop-blur-2xl">
      <SpotlightTrigger />
      <div className="flex-1" />
      <div className="flex items-center gap-2">
        <CareerHealthChip className="hidden md:inline-flex" hideOnEmpty />
        <Link href="/pricing" className="hidden sm:inline-flex items-center gap-2 h-11 rounded-full px-4 border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 text-primary hover:from-primary/25 hover:to-secondary/20 transition" aria-label="Founding Member">
          <Sparkles className="w-4 h-4" />
          <span className="text-[11px] font-semibold uppercase tracking-[0.22em]">Founding Member</span>
        </Link>
        <Link href="/pricing" className="sm:hidden" aria-label="Founding Member">
          <span className="inline-flex w-11 h-11 rounded-full border border-primary/30 bg-primary/10 grid place-items-center">
            <Sparkles className="w-4 h-4 text-primary" />
          </span>
        </Link>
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
