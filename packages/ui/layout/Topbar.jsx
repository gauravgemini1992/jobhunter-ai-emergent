'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import Link from 'next/link'
import { Search, LogOut, Crown } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '../ThemeToggle'
import { UserButton, SignOutButton } from '@clerk/nextjs'
import { NotificationBell } from './NotificationBell'

export function Topbar({ actionButton }) {
  const router = useRouter()
  const [q, setQ] = useState('')

  // Minimum viable behavior (v3.0.2): Enter routes to /jobs?q=<text>.
  const submitSearch = (e) => {
    if (e.key !== 'Enter') return
    const trimmed = q.trim()
    if (!trimmed) return
    router.push(`/jobs?q=${encodeURIComponent(trimmed)}`)
  }

  return (
    <div className="sticky top-0 z-30 flex items-center gap-4 px-6 lg:px-10 py-4 border-b border-border/40 bg-[hsl(var(--topbar))]/85 backdrop-blur-xl">
      <div className="flex-1 max-w-xl relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={submitSearch}
          placeholder="Search jobs, companies or skills…"
          aria-label="Search jobs"
          className="pl-11 h-11 bg-secondary/60 border-border/60 rounded-2xl"
        />
      </div>
      <div className="flex items-center gap-2">
        {/* Upgrade CTA — sits next to the notification bell so it's visible on every dashboard page. */}
        <Link href="/pricing" className="hidden sm:inline-flex" aria-label="Upgrade to Pro">
          <Button size="sm" className="h-11 rounded-2xl gap-2 gradient-purple text-white hover:opacity-90 shadow-sm px-4">
            <Crown className="w-4 h-4 text-yellow-300" />
            <span className="text-xs font-semibold">Upgrade</span>
          </Button>
        </Link>
        {/* Mobile: icon-only version so the topbar doesn't crowd. */}
        <Link href="/pricing" className="sm:hidden" aria-label="Upgrade to Pro">
          <Button size="icon" className="w-11 h-11 rounded-2xl gradient-purple text-white hover:opacity-90 shadow-sm">
            <Crown className="w-4 h-4 text-yellow-300" />
          </Button>
        </Link>
        <ThemeToggle />
        <NotificationBell />
        {actionButton}
        <div className="lg:hidden flex items-center gap-2">
          <UserButton afterSignOutUrl="/" />
          <SignOutButton redirectUrl="/"><button className="w-11 h-11 rounded-2xl bg-secondary/60 hover:bg-red-500/20 hover:text-red-400 grid place-items-center" aria-label="Sign out"><LogOut className="w-4 h-4" /></button></SignOutButton>
        </div>
      </div>
    </div>
  )
}
