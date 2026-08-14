'use client'
// v4.1.0 — Reading experience shell: sticky TOC, progress bar, copy-link, print.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Printer, ChevronRight } from 'lucide-react'

export function ReadingProgressBar() {
  const [pct, setPct] = useState(0)
  useEffect(() => {
    const onScroll = () => {
      const h = document.documentElement
      const total = h.scrollHeight - h.clientHeight
      setPct(total > 0 ? (h.scrollTop / total) * 100 : 0)
    }
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <div className="fixed top-0 left-0 right-0 z-50 h-[3px] bg-transparent pointer-events-none">
      <div className="h-full bg-gradient-to-r from-[#F5C97B] via-[#FFE4A8] to-[#A88BFA] transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  )
}

export function ArticleToolbar({ url, title }) {
  const copy = async () => { try { await navigator.clipboard.writeText(url); toast.success('Link copied to clipboard.') } catch { toast.error('Copy failed') } }
  const print = () => { try { window.print() } catch (_) {} }
  return (
    <div className="not-prose flex flex-wrap items-center gap-2">
      <button onClick={copy}  className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition inline-flex items-center gap-1.5"><Copy className="h-3 w-3" />Copy link</button>
      <button onClick={print} className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition inline-flex items-center gap-1.5"><Printer className="h-3 w-3" />Print</button>
    </div>
  )
}

export function StickyTOC({ sections = [] }) {
  const [active, setActive] = useState(0)
  useEffect(() => {
    const onScroll = () => {
      const els = sections.map((_, i) => document.getElementById(`s-${i}`)).filter(Boolean)
      let idx = 0
      for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (r.top < 160) idx = i }
      setActive(idx)
    }
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [sections])
  if (!sections?.length) return null
  return (
    <nav aria-label="On this page" className="not-prose hidden lg:block fixed right-6 top-32 w-56">
      <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80 mb-3">On this page</div>
      <ul className="space-y-1.5">
        {sections.map((s, i) => (
          <li key={i}>
            <a href={`#s-${i}`} className={`group flex items-center gap-1.5 text-[12px] leading-snug transition ${i === active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}>
              <ChevronRight className={`h-3 w-3 transition ${i === active ? 'text-primary' : 'text-muted-foreground/50'}`} />
              <span className="truncate">{s}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
