'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion } from 'framer-motion'
import { LayoutDashboard, Bug, Brain, ThumbsUp, Gauge, Users, CreditCard, Plug, HeartPulse, ScrollText, Settings, Shield, ShieldCheck, Command, BarChart3, Rocket, Search, TrendingUp, Briefcase, DollarSign, Video, Send } from 'lucide-react'
import { cn } from '@/packages/utils/cn'
import { isAdminNavActive } from './nav-active'

export const ADMIN_NAV = [
  { key: 'overview',    label: 'Overview',        icon: LayoutDashboard, href: '/admin' },
  { key: 'analytics',   label: 'Visitor Analytics', icon: BarChart3,      href: '/admin/analytics' },
  { key: 'ai-feedback', label: 'AI Feedback',     icon: ThumbsUp,        href: '/admin/ai-feedback' },
  { key: 'business',    label: 'Business Intel',  icon: TrendingUp,      href: '/admin/business' },
  { key: 'applications', label: 'Applications',   icon: Send,            href: '/admin/applications' },
  { key: 'launch-audit',label: 'Launch Audit',    icon: Command,         href: '/admin/launch-audit' },
  { key: 'beta-readiness', label: 'Beta Readiness', icon: Gauge,        href: '/admin/beta-readiness' },
  { key: 'waitlist',    label: 'Beta Waitlist',   icon: Users,           href: '/admin/waitlist' },
  { key: 'security-audit', label: 'Security Audit', icon: Shield,       href: '/admin/security-audit' },
  { key: 'access',      label: 'Admin Access',    icon: ShieldCheck,     href: '/admin/access' },
  { key: 'seo',         label: 'SEO Content',     icon: Search,          href: '/admin/seo' },
  { key: 'roadmap',     label: 'Public Roadmap',  icon: Rocket,          href: '/admin/roadmap' },
  // P0-10 — Admin Config Pages (Interview / Applications / Offers). Read via
  // each module's own GET /:module/config, write via the existing
  // POST /api/admin/config KV endpoint — see packages/ui/admin/primitives.jsx.
  { key: 'interview-config',    label: 'Interview Config',    icon: Brain,              href: '/admin/interview-config' },
  { key: 'interviewer-clips',   label: 'Interviewer Clips',   icon: Video,              href: '/admin/interviewer-clips' },
  { key: 'applications-config', label: 'Applications Config', icon: Briefcase,          href: '/admin/applications-config' },
  { key: 'offers-config',       label: 'Offers Config',       icon: DollarSign,         href: '/admin/offers-config' },
  { key: 'errors',      label: 'Errors',          icon: Bug,             href: '/admin/errors' },
  { key: 'ai-usage',    label: 'AI Usage',        icon: Brain,           href: '/admin/ai-usage' },
  { key: 'feedback',    label: 'User Feedback',   icon: ThumbsUp,        href: '/admin/feedback' },
  { key: 'performance', label: 'Performance',     icon: Gauge,           href: '/admin/performance' },
  { key: 'users',       label: 'Users',           icon: Users,           href: '/admin/users' },
  { key: 'payments',    label: 'Payments',        icon: CreditCard,      href: '/admin/payments' },
  { key: 'providers',   label: 'Job Providers',   icon: Plug,            href: '/admin/providers' },
  { key: 'system',      label: 'System Health',   icon: HeartPulse,      href: '/admin/system' },
  { key: 'logs',        label: 'Logs',            icon: ScrollText,      href: '/admin/logs' },
  { key: 'settings',    label: 'Settings',        icon: Settings,        href: '/admin/settings' },
]

// No prefetch on the menu links (prefetch={false} below). Every admin section is its own page that the server draws per request, behind the admin
// check, and Next prefetches each link as soon as the menu is on screen: one visit to /admin/analytics on 13 Nov asked for 21 other admin sections
// within four seconds. Each one loads that section into the server (about 1 MB of memory it never gives back, which is what lifted the server's
// memory between the 07:00 and 08:00 job pulls) and runs the admin check again. The sections are opened one at a time, so they load on click.
// Every other link in the admin area says the same; tests/admin/nav-no-prefetch.mjs checks all of them.
export function AdminShell({ children, userEmail }) {
  const pathname = usePathname() || ''
  return (
    <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6">
      <aside className="hidden md:block sticky top-4 self-start">
        <div className="glass rounded-3xl p-3">
          <div className="px-3 py-2 mb-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl gradient-purple grid place-items-center soft-glow"><Command className="w-4 h-4 text-white" /></div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-purple-400">Operations</div>
                <div className="text-sm font-semibold">Control Center</div>
              </div>
            </div>
            {userEmail && <div className="text-[10px] text-muted-foreground mt-2 truncate">{userEmail}</div>}
          </div>
          <nav className="flex flex-col gap-0.5">
            {ADMIN_NAV.map(item => {
              const Icon = item.icon
              const active = isAdminNavActive(pathname, item.href)
              return (
                <Link key={item.key} href={item.href} prefetch={false}>
                  <div className={cn('relative flex items-center gap-2 px-3 py-2 rounded-2xl text-sm transition-colors',
                    active ? 'bg-purple-500/15 text-purple-200' : 'text-muted-foreground hover:text-foreground hover:bg-white/5')}>
                    {active && <motion.div layoutId="admin-nav-pill" className="absolute inset-0 rounded-2xl bg-purple-500/10 border border-purple-500/30" />}
                    <Icon className="w-4 h-4 relative shrink-0" />
                    <span className="relative">{item.label}</span>
                  </div>
                </Link>
              )
            })}
          </nav>
        </div>
      </aside>
      <main className="min-w-0">{children}</main>
    </div>
  )
}
