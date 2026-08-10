import { LayoutDashboard, User, Search, GraduationCap, TrendingUp, Sparkles, Shield, Settings, FileText, MessageSquare, Compass } from 'lucide-react'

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
    ],
  },
  {
    label: 'Preparation',
    items: [
      { key: 'interview', label: 'Interview Prep', icon: MessageSquare, href: '/interview' },
      { key: 'coach',     label: 'Career Coach',   icon: Sparkles,      href: '/coach' },
    ],
  },
  {
    label: 'Growth',
    items: [
      { key: 'roadmap', label: 'Career Roadmap', icon: Compass, href: '/roadmap' },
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
      { key: 'admin',    label: 'Admin',    icon: Shield,   href: '/admin' },
    ],
  },
]

// Flat list kept for backward compat where used
export const NAV_ITEMS = NAV_GROUPS.flatMap(g => g.items.map(i => ({ ...i, group: g.label })))

export const BRAND = { name: 'JobHunter AI', tagline: 'AI Career Operating System', version: '2.2.0' }
