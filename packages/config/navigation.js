import { LayoutDashboard, FileText, Target, Search, Building2, Sparkles, FileBarChart2, ListChecks, BarChart3, Settings } from 'lucide-react'

export const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard', enabled: true },
  { key: 'resume', label: 'Resume Intelligence', icon: FileText, href: '/resume', enabled: false, phase: 2 },
  { key: 'ats', label: 'ATS Intelligence', icon: Target, href: '/ats', enabled: false, phase: 3 },
  { key: 'jobs', label: 'Smart Job Search', icon: Search, href: '/jobs', enabled: false, phase: 4 },
  { key: 'companies', label: 'Companies', icon: Building2, href: '/companies', enabled: false, phase: 7 },
  { key: 'coach', label: 'Career Coach', icon: Sparkles, href: '/coach', enabled: false, phase: 6 },
  { key: 'reports', label: 'Reports', icon: FileBarChart2, href: '/reports', enabled: false, phase: 8 },
  { key: 'applications', label: 'Applications', icon: ListChecks, href: '/applications', enabled: false, phase: 5 },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, href: '/analytics', enabled: false, phase: 8 },
  { key: 'settings', label: 'Settings', icon: Settings, href: '/settings', enabled: false, phase: 9 },
]

export const BRAND = {
  name: 'JobHunter AI',
  tagline: 'AI Career Copilot',
  version: '1.0.0',
}
