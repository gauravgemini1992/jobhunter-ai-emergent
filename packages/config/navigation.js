import { LayoutDashboard, FileText, Target, Search, Building2, Sparkles, FileBarChart2, ListChecks, BarChart3, Settings } from 'lucide-react'

export const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard', enabled: true },
  { key: 'resume', label: 'Resume Intelligence', icon: FileText, href: '/resume', enabled: true },
  { key: 'ats', label: 'ATS Intelligence', icon: Target, href: '/ats', enabled: true },
  { key: 'jobs', label: 'Smart Job Search', icon: Search, href: '/jobs', enabled: true },
  { key: 'companies', label: 'Companies', icon: Building2, href: '/companies', enabled: true },
  { key: 'coach', label: 'Career Coach', icon: Sparkles, href: '/coach', enabled: true },
  { key: 'reports', label: 'Reports', icon: FileBarChart2, href: '/reports', enabled: true },
  { key: 'applications', label: 'Applications', icon: ListChecks, href: '/applications', enabled: true },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, href: '/analytics', enabled: true },
  { key: 'settings', label: 'Settings', icon: Settings, href: '/settings', enabled: true },
]

export const BRAND = { name: 'JobHunter AI', tagline: 'AI Career Copilot', version: '1.0.0' }
