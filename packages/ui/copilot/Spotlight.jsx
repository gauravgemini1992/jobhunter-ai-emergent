'use client'
// v3.6.0 — Spotlight command palette (Cmd/Ctrl+K).
// Global, keyboard-first, intelligent routing across every room.
// No backend calls — pure client search over static route index.
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Search, LayoutDashboard, FileText, Shield, Compass, MessageSquare, Send, MapPin,
  Building2, LineChart, Settings, Trophy, Milestone, Sparkles, ArrowRight, X, Briefcase,
  BookOpen, LifeBuoy, Scale, Rocket, Users, Heart, Command, Banknote,
} from 'lucide-react'

const ROUTES = [
  { grp: 'My Career',   label: 'Command Center',      hint: 'Career Health + daily brief',        href: '/dashboard',    icon: LayoutDashboard, keys: ['dashboard','home','my dashboard','command'] },
  { grp: 'My Career',   label: 'Resume',              hint: 'Upload, analyse, improve',           href: '/resume',       icon: FileText,        keys: ['resume','cv','my resume'] },
  { grp: 'My Career',   label: 'ATS Intelligence',    hint: 'ATS score and job-specific gaps',     href: '/ats',          icon: Shield,          keys: ['ats','my ats','ats score','optimize'] },
  { grp: 'My Career',   label: 'Ask Nova',            hint: 'Your AI career OS',                  href: '/dashboard?open=nova',  icon: Sparkles,        keys: ['nova','ask nova','copilot','coach','ai coach','my coach','assistant'] },
  { grp: 'My Career',   label: 'Career Roadmap',      hint: 'Your 90-day / 6-mo / 1-yr plan',     href: '/roadmap',      icon: Compass,         keys: ['roadmap','my roadmap','career path','plan'] },
  { grp: 'My Career',   label: 'Interview Studio',    hint: 'Rehearse with the AI panel',         href: '/interview',    icon: MessageSquare,   keys: ['interview','mock','my interviews','practice'] },
  { grp: 'My Career',   label: 'Applications',        hint: '13-stage pipeline',                  href: '/applications', icon: Send,            keys: ['applications','apps','my applications','pipeline'] },
  // v3.1.8 Offer Intelligence — was a dead-link workaround pointing at
  // /applications (BUG-UAT-09, testing/deployment-safety-bug-log.md) since
  // /offers never existed. Real page now exists; the fix is a real entry,
  // not a redirect to the nearest working page.
  { grp: 'My Career',   label: 'Offers',              hint: 'Compensation, readiness, negotiation', href: '/offers',       icon: Banknote,        keys: ['offers','my offers','negotiate','salary','compensation','offer letter'] },
  { grp: 'Discover',    label: 'Opportunities',       hint: 'Live job matches',                   href: '/jobs',         icon: Briefcase,       keys: ['jobs','opportunities','matches','openings'] },
  { grp: 'Discover',    label: 'Companies',           hint: 'AI research briefs',                 href: '/companies',    icon: Building2,       keys: ['companies','company','research'] },
  { grp: 'Insights',    label: 'Analytics',           hint: 'Your career metrics',                href: '/analytics',    icon: LineChart,       keys: ['analytics','metrics','stats'] },
  { grp: 'Insights',    label: 'Reports',             hint: 'Shareable resume analyses',          href: '/reports',      icon: FileText,        keys: ['reports','report','my reports'] },
  { grp: 'Insights',    label: 'Timeline',            hint: 'Your career story',                  href: '/timeline',     icon: Milestone,       keys: ['timeline','story','history'] },
  { grp: 'Insights',    label: 'Milestones',          hint: 'Career-defining moments',            href: '/achievements', icon: Trophy,          keys: ['achievements','milestones','trophies'] },
  { grp: 'Account',     label: 'Settings',            hint: 'Preferences + AI provider',          href: '/settings',     icon: Settings,        keys: ['settings','preferences','account'] },
  { grp: 'Marketing',   label: 'Live Demo',           hint: 'Public product tour',                href: '/demo',         icon: Rocket,          keys: ['demo','tour','preview'] },
  { grp: 'Marketing',   label: 'Early Member',        hint: 'Plans and pricing',                  href: '/pricing',      icon: Heart,           keys: ['pricing','plans','early','member','founding','beta'] },
  { grp: 'Trust',       label: 'Help Center',         hint: 'Guides + FAQ',                       href: '/help',         icon: LifeBuoy,        keys: ['help','support','faq'] },
  { grp: 'Trust',       label: 'Trust Center',        hint: 'AI transparency, security, privacy', href: '/trust',        icon: Scale,           keys: ['trust','privacy','security','ai transparency','responsible ai','how ai works'] },
]

function score(item, q) {
  if (!q) return 100
  const s = q.toLowerCase().trim()
  const hay = [item.label, item.grp, item.hint, ...(item.keys || [])].join(' ').toLowerCase()
  if (hay.includes(s)) return 100 + (item.label.toLowerCase().startsWith(s) ? 50 : 0)
  // token match
  const tokens = s.split(/\s+/).filter(Boolean)
  const hits = tokens.filter(t => hay.includes(t)).length
  return hits > 0 ? 20 + hits * 10 : 0
}

export function Spotlight() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const inputRef = useRef(null)
  const router = useRouter()

  const results = useMemo(() => {
    return ROUTES.map(r => ({ r, s: score(r, q) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 12)
      .map(x => x.r)
  }, [q])

  useEffect(() => { setIdx(0) }, [q])

  useEffect(() => {
    function onKey(e) {
      const mod = e.ctrlKey || e.metaKey
      if (mod && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setOpen(v => !v) }
      else if (e.key === 'Escape' && open) { setOpen(false) }
      else if (open && e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.min(i + 1, results.length - 1)) }
      else if (open && e.key === 'ArrowUp')   { e.preventDefault(); setIdx(i => Math.max(i - 1, 0)) }
      else if (open && e.key === 'Enter')     {
        const r = results[idx]
        if (r) { setOpen(false); setQ(''); router.push(r.href) }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, results, idx, router])

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30)
  }, [open])

  return (
    <>
      {/* Trigger — subtle keyboard hint. Mount into Topbar via `SpotlightTrigger`. */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-start justify-center pt-[10vh] px-4 bg-black/70 backdrop-blur-md"
            onClick={() => setOpen(false)}
          >
            <motion.div
              initial={{ y: -12, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: -8, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-3xl border border-white/[0.08] bg-[#0A0F1F]/95 shadow-[0_40px_120px_rgba(0,0,0,0.6)] overflow-hidden"
              style={{ boxShadow: '0 0 0 1px rgba(245,201,123,0.15), 0 40px 120px rgba(0,0,0,0.6)' }}
            >
              <div className="flex items-center gap-3 px-5 py-4 border-b border-white/[0.05]">
                <Search className="h-4 w-4 text-primary" />
                <input
                  ref={inputRef}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Go anywhere… try “my resume”, “ats”, “interview”, “offers”…"
                  className="flex-1 bg-transparent border-0 outline-none text-[14px] placeholder:text-muted-foreground/70 text-foreground"
                />
                <span className="hidden sm:inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Esc</span>
                <button onClick={() => setOpen(false)} className="sm:hidden text-muted-foreground"><X className="h-4 w-4" /></button>
              </div>
              <div className="max-h-[52vh] overflow-y-auto py-2">
                {results.length === 0 && (
                  <div className="px-5 py-10 text-center text-[13px] text-muted-foreground">Nothing matched. Try a keyword like “resume”, “ats”, or “offers”.</div>
                )}
                {(() => {
                  const groups = results.reduce((acc, r) => ((acc[r.grp] = acc[r.grp] || []).push(r), acc), {})
                  let i = 0
                  return Object.entries(groups).map(([grp, items]) => (
                    <div key={grp} className="py-1">
                      <div className="px-5 py-1 text-[9px] uppercase tracking-[0.28em] text-primary/60">{grp}</div>
                      {items.map((r) => {
                        const active = i === idx; const myI = i; i += 1
                        return (
                          <button
                            key={r.href}
                            onMouseEnter={() => setIdx(myI)}
                            onClick={() => { setOpen(false); setQ(''); router.push(r.href) }}
                            className={`w-full text-left px-5 py-2.5 flex items-center gap-3 transition ${active ? 'bg-primary/10' : 'hover:bg-white/[0.03]'}`}
                          >
                            <div className={`grid h-8 w-8 place-items-center rounded-xl border ${active ? 'border-primary/50 bg-primary/15' : 'border-white/[0.08] bg-white/[0.02]'}`}>
                              <r.icon className="h-4 w-4 text-primary" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-medium text-foreground/95 truncate">{r.label}</div>
                              <div className="text-[11px] text-muted-foreground truncate">{r.hint}</div>
                            </div>
                            {active && <ArrowRight className="h-3.5 w-3.5 text-primary flex-shrink-0" />}
                          </button>
                        )
                      })}
                    </div>
                  ))
                })()}
              </div>
              <div className="px-5 py-2.5 flex items-center justify-between text-[10px] uppercase tracking-[0.22em] text-muted-foreground border-t border-white/[0.05] bg-white/[0.02]">
                <span className="inline-flex items-center gap-2"><Command className="h-3 w-3" /> Spotlight</span>
                <span className="inline-flex items-center gap-2">↑↓ navigate · ↵ open · esc close</span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

// Trigger button for the Topbar. Renders a keyboard hint pill.
export function SpotlightTrigger() {
  const [mac, setMac] = useState(false)
  useEffect(() => { setMac(typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform || '')) }, [])
  return (
    <button
      onClick={() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))}
      className="hidden md:inline-flex items-center gap-2 h-11 rounded-full px-4 border border-white/[0.08] bg-white/[0.02] hover:border-primary/35 hover:bg-white/[0.04] transition"
      aria-label="Spotlight search"
    >
      <Search className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="text-[11px] text-muted-foreground">Search anywhere</span>
      <span className="inline-flex items-center rounded-md border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-[9px] uppercase tracking-[0.2em] text-muted-foreground">{mac ? '⌘' : 'Ctrl'} K</span>
    </button>
  )
}
