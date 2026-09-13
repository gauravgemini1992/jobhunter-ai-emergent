import { LayoutDashboard, User, Search, GraduationCap, TrendingUp, Sparkles, Shield, Settings, FileText, MessageSquare, Compass, Milestone, Trophy, Banknote } from 'lucide-react'

// Career OS metaphor: Profile / Opportunities / Preparation / Growth / Insights
export const NAV_GROUPS = [
  {
    label: 'Command Center',
    items: [{ key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' }],
  },
  {
    label: 'Profile',
    items: [
      { key: 'resume',   label: 'Resume Intelligence', icon: FileText, href: '/resume' },
      { key: 'ats',      label: 'ATS Intelligence',    icon: Shield,   href: '/ats' },
    ],
  },
  {
    label: 'Opportunities',
    items: [
      { key: 'jobs',      label: 'Smart Job Search', icon: Search,      href: '/jobs' },
      { key: 'companies', label: 'Companies',        icon: TrendingUp,  href: '/companies' },
      { key: 'applications', label: 'Applications',  icon: User,        href: '/applications' },
      // v3.1.8 Offer Intelligence — first UI ever built for this subsystem
      // (see docs/v3.1.8-offer-intelligence.md, "Backend-only sprint").
      { key: 'offers',    label: 'Offers',           icon: Banknote,    href: '/offers' },
    ],
  },
  {
    label: 'Preparation',
    items: [
      { key: 'interview', label: 'Interview Prep', icon: MessageSquare, href: '/interview' },
    ],
  },
  {
    label: 'Growth',
    items: [
      { key: 'roadmap', label: 'Career Roadmap', icon: Compass, href: '/roadmap' },
      { key: 'timeline', label: 'Success Timeline', icon: Milestone, href: '/timeline' },
      { key: 'achievements', label: 'Milestones', icon: Trophy, href: '/achievements' },
    ],
  },
  {
    label: 'Insights',
    items: [
      { key: 'reports',   label: 'Reports',   icon: FileText,   href: '/reports' },
      { key: 'analytics', label: 'Analytics', icon: TrendingUp, href: '/analytics' },
    ],
  },
  {
    label: 'Account',
    items: [
      { key: 'settings', label: 'Settings', icon: Settings, href: '/settings' },
      // Sept 2026 admin-access audit: this entry used to render for EVERY
      // signed-in user — packages/ui/layout/Sidebar.jsx and MobileNav.jsx
      // both mapped NAV_GROUPS unconditionally, with nothing anywhere
      // gating this specific item. `/admin` itself was always correctly
      // server-side gated (app/(dashboard)/admin/layout.jsx), so this was
      // "you can see the door but can't open it" rather than an access
      // bypass — but a non-admin should never see an Admin link at all.
      // `adminOnly: true` is inert on its own (NAV_GROUPS is still the
      // complete, admin-agnostic list — anything that just needs hrefs,
      // e.g. scripts/pre-deploy/03-dead-routes.sh, is unaffected). The
      // actual gating lives in getVisibleNavGroups() below, which is what
      // nav-rendering components must call instead of mapping NAV_GROUPS
      // directly.
      { key: 'admin',    label: 'Admin',    icon: Shield,   href: '/admin', adminOnly: true },
    ],
  },
]

// Flat list kept for backward compat where used
export const NAV_ITEMS = NAV_GROUPS.flatMap(g => g.items.map(i => ({ ...i, group: g.label })))

// The list actually safe to RENDER for the current viewer. Filters out any
// `adminOnly` item unless `isAdmin` is true, and drops any group left
// empty by that filter (so "Account" doesn't render as a lone "Settings"
// heading with nothing to distinguish it — it still has Settings today,
// but this keeps the helper correct if that ever changes). `isAdmin` must
// come from a server-derived check (Clerk identity + the admin allowlist /
// admin_users record — see services/admin/admin-users.service.js and
// services/billing/pricing.service.js) — NEVER a client-supplied flag.
export function getVisibleNavGroups({ isAdmin = false } = {}) {
  return NAV_GROUPS
    .map(group => ({ ...group, items: group.items.filter(item => !item.adminOnly || isAdmin) }))
    .filter(group => group.items.length > 0)
}

// Brand hierarchy:
//   Company / Platform: Not Cooked Jobs
//   AI Engine:          JobHunter AI
//   Product concept:    Career OS
// The company name is what people see in nav; the AI engine is the machinery
// under the hood; Career OS is the product metaphor for the whole experience.
export const BRAND = {
  company:  'Not Cooked Jobs',
  engine:   'JobHunter AI',
  product:  'Career OS',
  tagline:  'Your career, un-cooked.',
  long_tagline: 'The Career Operating System, powered by JobHunter AI.',
  version:  '2.3.0',
  // Kept for backward compat with any code still reading BRAND.name
  name:     'Not Cooked Jobs',
}
