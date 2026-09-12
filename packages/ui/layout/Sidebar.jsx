'use client'
// v3.3.0 — Cinematic sidebar. Glass panel, gold mandala mark, luxury nav.
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { getVisibleNavGroups, BRAND } from '@/packages/config/navigation'
import { titleCaseName } from '@/packages/utils/format'
import { cn } from '@/packages/utils/cn'
import { LogOut } from 'lucide-react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { UserButton, useUser, SignOutButton } from '@clerk/nextjs'
import { GoldMandalaLogo } from '@/components/ds'
import { BetaChip } from '@/packages/ui/os/BetaChip'

export function Sidebar({ isAdmin = false }) {
  const pathname = usePathname()
  const { user } = useUser()
  // Sept 2026 admin-access audit — `isAdmin` is server-derived (see
  // packages/ui/layout/Shell.jsx) and is the ONLY thing that ever reveals
  // the Admin nav item; NAV_GROUPS itself still contains it unconditionally
  // (kept admin-agnostic for other consumers), so this filter is what
  // actually hides it from non-admins.
  const navGroups = getVisibleNavGroups({ isAdmin })
  return (
    <aside className="hidden lg:flex w-[270px] flex-col sticky top-0 h-screen bg-[#060916]/70 backdrop-blur-2xl border-r border-white/[0.06]">
      {/* Brand */}
      <div className="px-5 pt-6 pb-4">
        <Link href="/" className="flex items-center gap-3 group">
          <GoldMandalaLogo size={36} animated={false} />
          <div className="min-w-0">
            <div className="font-medium text-[13px] tracking-tight leading-tight">Not <span className="font-display italic">Cooked</span> Jobs</div>
            <div className="text-[9px] text-muted-foreground uppercase tracking-[0.24em] mt-0.5">Career OS</div>
          </div>
        </Link>
        <div className="mt-4"><BetaChip /></div>
      </div>

      <div className="mx-5 h-px bg-gradient-to-r from-transparent via-primary/20 to-transparent" />

      {/* Nav */}
      <ScrollArea className="flex-1 px-3 py-3">
        <nav className="flex flex-col gap-5">
          {navGroups.map(group => (
            <div key={group.label}>
              <div className="px-3 pb-2 text-[9px] uppercase tracking-[0.28em] text-primary/50 font-medium">{group.label}</div>
              <div className="flex flex-col gap-0.5">
                {group.items.map(item => {
                  const Icon = item.icon
                  const active = pathname === item.href || (item.href !== '/dashboard' && pathname?.startsWith(item.href))
                  // v4.1 Post-Beta — tour target keys map. Only routes that ACTUALLY exist
                  // are listed here. Broken targets (resume-health, job-match, career-readiness)
                  // were removed because those routes don't exist yet.
                  const tourKey = ({
                    '/resume':          'resume-nav',
                    '/ats':             'ats-nav',
                    '/jobs':            'jobs-nav',
                    '/applications':    'applications-nav',
                    '/interview':       'interview-nav',
                    '/mock-interview':  'mock-interview-nav',
                    '/roadmap':         'roadmap-nav',
                    '/timeline':        'timeline-nav',
                    '/reports':         'reports-nav',
                  })[item.href] || null
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      {...(tourKey ? { 'data-nova-tour': tourKey } : {})}
                      className={cn(
                        'group relative flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] transition-all',
                        active
                          ? 'bg-gradient-to-r from-primary/12 to-transparent text-foreground border border-primary/25'
                          : 'text-muted-foreground hover:text-foreground hover:bg-white/[0.03] border border-transparent'
                      )}
                    >
                      {active && <span className="absolute -left-px top-1/2 -translate-y-1/2 h-6 w-[2px] rounded-r bg-gradient-to-b from-primary to-secondary shadow-[0_0_8px_rgba(245,201,123,0.6)]" />}
                      <Icon className={cn('w-[15px] h-[15px] transition-colors', active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')} />
                      <span className="font-medium truncate">{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      </ScrollArea>

      {/* User footer — profile (Career Health now lives in the Topbar) */}
      <div className="mx-5 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
      <div className="px-4 pb-5 pt-4">
        <div className="flex items-center gap-3 mb-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-3">
          <UserButton appearance={{ elements: { avatarBox: 'w-10 h-10 rounded-full ring-1 ring-primary/30' } }} afterSignOutUrl="/" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium truncate text-foreground/95">{titleCaseName(user?.fullName) || 'Signed in'}</div>
            <div className="text-[10px] text-muted-foreground truncate">{user?.primaryEmailAddress?.emailAddress || ''}</div>
            <div className="mt-1 text-[9px] uppercase tracking-[0.24em] text-primary/70">Founding Member</div>
          </div>
        </div>
        <SignOutButton redirectUrl="/">
          <button className="w-full flex items-center justify-center gap-2 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground py-2 rounded-xl border border-white/5 hover:border-white/10 hover:bg-white/[0.03] transition-colors">
            <LogOut className="w-3 h-3" /> Sign out
          </button>
        </SignOutButton>
      </div>
    </aside>
  )
}
