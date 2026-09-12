'use client'
// v4.1 Phase 8 · Batch 8.2 — Mobile Navigation Drawer.
// Provides sidebar navigation on tablet/mobile viewports (<1024px).
// Reuses NAV_GROUPS + BRAND so navigation stays in sync with the desktop Sidebar.

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Menu, X, LogOut } from 'lucide-react'
import { getVisibleNavGroups } from '@/packages/config/navigation'
import { UserButton, useUser, SignOutButton } from '@clerk/nextjs'
import { GoldMandalaLogo } from '@/components/ds'
import { BetaChip } from '@/packages/ui/os/BetaChip'
import { titleCaseName } from '@/packages/utils/format'
import { cn } from '@/packages/utils/cn'
import {
  Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle,
} from '@/components/ui/sheet'

export function MobileNav({ isAdmin = false }) {
  const pathname = usePathname()
  const { user } = useUser()
  const [open, setOpen] = useState(false)
  // Sept 2026 admin-access audit — see Sidebar.jsx's identical comment;
  // `isAdmin` is server-derived (packages/ui/layout/Shell.jsx) and is the
  // only thing that reveals the Admin item in this drawer too.
  const navGroups = getVisibleNavGroups({ isAdmin })

  return (
    <div className="lg:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            aria-label="Open navigation"
            className="w-11 h-11 rounded-full border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] grid place-items-center transition"
          >
            <Menu className="w-4 h-4 text-muted-foreground" />
          </button>
        </SheetTrigger>
        <SheetContent
          side="left"
          className="w-[85vw] max-w-[300px] p-0 bg-[#060916]/95 backdrop-blur-2xl border-r border-white/[0.08] flex flex-col"
        >
          {/* Brand header */}
          <SheetHeader className="px-5 pt-6 pb-4 text-left">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <Link
              href="/dashboard"
              onClick={() => setOpen(false)}
              className="flex items-center gap-3"
            >
              <GoldMandalaLogo size={32} animated={false} />
              <div className="min-w-0">
                <div className="font-medium text-[13px] tracking-tight leading-tight text-foreground/95">
                  Not <span className="font-display italic">Cooked</span> Jobs
                </div>
                <div className="text-[9px] text-muted-foreground uppercase tracking-[0.24em] mt-0.5">
                  Career OS
                </div>
              </div>
            </Link>
            <div className="mt-3"><BetaChip /></div>
          </SheetHeader>

          <div className="mx-5 h-px bg-gradient-to-r from-transparent via-primary/20 to-transparent" />

          {/* Nav */}
          <nav
            className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-4"
            aria-label="Main navigation"
          >
            {navGroups.map((group) => (
              <div key={group.label}>
                <div className="px-3 pb-1.5 text-[9px] uppercase tracking-[0.28em] text-primary/50 font-medium">
                  {group.label}
                </div>
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const active =
                      pathname === item.href ||
                      (item.href !== '/dashboard' && pathname?.startsWith(item.href))
                    return (
                      <Link
                        key={item.key}
                        href={item.href}
                        onClick={() => setOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'group relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-all',
                          active
                            ? 'bg-gradient-to-r from-primary/12 to-transparent text-foreground border border-primary/25'
                            : 'text-muted-foreground hover:text-foreground hover:bg-white/[0.03] border border-transparent'
                        )}
                      >
                        <Icon
                          className={cn(
                            'w-[15px] h-[15px] transition-colors',
                            active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'
                          )}
                        />
                        <span className="font-medium truncate">{item.label}</span>
                      </Link>
                    )
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="mx-5 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

          {/* User footer */}
          <div className="px-4 pb-5 pt-4">
            <div className="flex items-center gap-3 mb-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-3">
              <UserButton
                appearance={{
                  elements: { avatarBox: 'w-10 h-10 rounded-full ring-1 ring-primary/30' },
                }}
                afterSignOutUrl="/"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium truncate text-foreground/95">
                  {titleCaseName(user?.fullName) || 'Signed in'}
                </div>
                <div className="text-[10px] text-muted-foreground truncate">
                  {user?.primaryEmailAddress?.emailAddress || ''}
                </div>
                <div className="mt-1 text-[9px] uppercase tracking-[0.24em] text-primary/70">
                  Founding Member
                </div>
              </div>
            </div>
            <SignOutButton redirectUrl="/">
              <button className="w-full flex items-center justify-center gap-2 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground py-2 rounded-xl border border-white/5 hover:border-white/10 hover:bg-white/[0.03] transition-colors">
                <LogOut className="w-3 h-3" /> Sign out
              </button>
            </SignOutButton>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
