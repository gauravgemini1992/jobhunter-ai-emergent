'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { NAV_GROUPS, BRAND } from '@/packages/config/navigation'
import { titleCaseName } from '@/packages/utils/format'
import { cn } from '@/packages/utils/cn'
import { Crown, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { UserButton, useUser, SignOutButton } from '@clerk/nextjs'

export function Sidebar() {
  const pathname = usePathname()
  const { user } = useUser()
  return (
    <aside className="hidden lg:flex w-[260px] flex-col bg-[hsl(var(--sidebar))] border-r border-border/60 sticky top-0 h-screen">
      <div className="px-5 pt-6 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 hexagon gradient-purple grid place-items-center purple-glow"><span className="text-white font-bold text-[10px]">NCJ</span></div>
          <div>
            <div className="font-semibold text-sm tracking-tight">{BRAND.company}</div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{BRAND.product} · {BRAND.engine}</div>
          </div>
        </div>
      </div>

      <ScrollArea className="flex-1 px-3">
        <nav className="flex flex-col gap-4 py-2">
          {NAV_GROUPS.map(group => (
            <div key={group.label}>
              <div className="px-3 pb-1.5 text-[10px] uppercase tracking-wider text-muted-foreground/70 font-semibold">{group.label}</div>
              <div className="flex flex-col gap-0.5">
                {group.items.map(item => {
                  const Icon = item.icon
                  const active = pathname === item.href || (item.href !== '/dashboard' && pathname?.startsWith(item.href))
                  return (
                    <Link key={item.key} href={item.href} className={cn('group relative flex items-center gap-3 px-3 py-2 rounded-2xl text-sm transition-all',
                      active ? 'bg-purple-500/15 text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--sidebar-hover))]')}>
                      {active && <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-purple-500 rounded-r-full" />}
                      <Icon className={cn('w-4 h-4', active && 'text-purple-400')} />
                      <span className="font-medium">{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      </ScrollArea>

      <div className="p-4">
        <div className="rounded-3xl p-4 gradient-purple relative overflow-hidden soft-glow">
          <div className="absolute inset-0 opacity-30 bg-[radial-gradient(circle_at_top_right,white,transparent_50%)]" />
          <div className="relative">
            <div className="flex items-center gap-2 mb-1"><Crown className="w-4 h-4 text-yellow-300" /><span className="text-xs font-semibold text-white">Upgrade to Pro</span></div>
            <p className="text-[11px] text-white/85 leading-relaxed mb-3">Unlock unlimited AI, advanced ATS, priority support.</p>
            <Link href="/pricing"><Button size="sm" className="w-full h-8 bg-white text-purple-700 hover:bg-white/90 rounded-xl text-xs font-semibold">See plans</Button></Link>
          </div>
        </div>
      </div>

      <div className="px-4 pb-5 pt-3 border-t border-border/40">
        <div className="flex items-center gap-3 mb-3">
          <UserButton appearance={{ elements: { avatarBox: 'w-10 h-10 rounded-2xl' } }} afterSignOutUrl="/" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium truncate">{titleCaseName(user?.fullName) || 'Signed in'}</div>
            <div className="text-[11px] text-muted-foreground truncate">{user?.primaryEmailAddress?.emailAddress || ''}</div>
          </div>
        </div>
        <SignOutButton redirectUrl="/">
          <button className="w-full flex items-center justify-center gap-2 text-xs text-muted-foreground hover:text-foreground py-2 rounded-xl hover:bg-white/5 transition-colors">
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </SignOutButton>
      </div>
    </aside>
  )
}
