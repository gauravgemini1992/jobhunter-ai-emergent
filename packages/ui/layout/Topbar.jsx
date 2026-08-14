'use client'
// v3.3.0 — Cinematic topbar. Glass, gold-purple beta chip, elegant search.
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import Link from 'next/link'
import { Search, LogOut, Sparkles, Menu } from 'lucide-react'
import { UserButton, SignOutButton } from '@clerk/nextjs'
import { NotificationBell } from './NotificationBell'

export function Topbar({ actionButton }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const submit = (e) => {
    if (e.key !== 'Enter') return
    const trimmed = q.trim(); if (!trimmed) return
    router.push(`/jobs?q=${encodeURIComponent(trimmed)}`)
  }

  return (
    <div className="sticky top-0 z-30 flex items-center gap-3 px-6 lg:px-10 py-3.5 border-b border-white/[0.06] bg-[#060916]/60 backdrop-blur-2xl">
      {/* Search — luxury glass, subtle gold ring on focus */}
      <div className="flex-1 max-w-xl relative group">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={submit}
          placeholder="Search jobs, companies, or a skill you want to master…"
          aria-label="Search"
          className="w-full h-11 pl-11 pr-4 rounded-full bg-white/[0.03] border border-white/[0.08] text-[13px] placeholder:text-muted-foreground/70 focus:outline-none focus:border-primary/50 focus:bg-white/[0.05] focus:shadow-[0_0_0_4px_rgba(245,201,123,0.08)] transition-all"
        />
      </div>

      <div className="flex items-center gap-2">
        {/* Founding Member Beta CTA \u2014 no payment during beta */}
        <Link href="/pricing" className="hidden sm:inline-flex items-center gap-2 h-11 rounded-full px-4 border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 text-primary hover:from-primary/25 hover:to-secondary/20 transition" aria-label="Founding Member Beta">
          <Sparkles className="w-4 h-4" />
          <span className="text-[11px] font-semibold uppercase tracking-[0.22em]">Founding Member</span>
        </Link>
        <Link href="/pricing" className="sm:hidden" aria-label="Beta">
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
