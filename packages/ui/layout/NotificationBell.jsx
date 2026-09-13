'use client'
import { useEffect, useState, useCallback } from 'react'
import { Bell, Check, ExternalLink, Loader2 } from 'lucide-react'
import Link from 'next/link'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'

const TYPE_ACCENT = {
  job_match: 'text-purple-300',
  ats_ready: 'text-sky-300',
  resume_optimized: 'text-emerald-300',
  interview_reminder: 'text-amber-300',
  roadmap_ready: 'text-blue-300',
  weekly_summary: 'text-purple-300',
  subscription: 'text-amber-300',
  announcement: 'text-pink-300',
  system: 'text-muted-foreground',
  // v3.1.9 — Notifications & Reminders Delivery
  application_reminder: 'text-cyan-300',
  offer_update: 'text-amber-200',
  offer_expiry: 'text-amber-200',
}

const TYPE_EMOJI = {
  job_match: '💼', ats_ready: '📄', resume_optimized: '✨', interview_reminder: '🎯',
  roadmap_ready: '🗺️', weekly_summary: '📊', subscription: '⏰', announcement: '📣',
  application_reminder: '📌', offer_update: '🎉', offer_expiry: '⏳',
}

export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/notifications', { cache: 'no-store' })
      if (r.ok) { const d = await r.json(); setItems(d.items || []); setUnread(d.unread || 0) }
    } catch {} finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  // Poll every 60s
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])

  const markAll = async () => {
    await fetch('/api/notifications/mark-all-read', { method: 'POST' })
    setItems(items.map(x => ({ ...x, read: true })))
    setUnread(0)
  }
  const markOne = async (id) => {
    await fetch(`/api/notifications/${id}/read`, { method: 'POST' })
    setItems(items.map(x => x.id === id ? { ...x, read: true } : x))
    setUnread(Math.max(0, unread - 1))
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="relative w-11 h-11 rounded-2xl grid place-items-center bg-secondary/60 hover:bg-secondary transition"
          aria-label={unread ? `${unread} unread notifications` : 'Notifications'}
        >
          <Bell className="w-4 h-4" />
          {unread > 0 && (
            <span className="absolute top-2 right-2 min-w-4 h-4 px-1 rounded-full bg-purple-500 text-[9px] font-bold text-white grid place-items-center">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[380px] p-0 rounded-2xl border-border/60 bg-background/95 backdrop-blur">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/40">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-purple-400" />
            <div className="text-sm font-semibold">Notifications</div>
            {unread > 0 && <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 h-5 text-[10px]">{unread} new</Badge>}
          </div>
          {items.some(x => !x.read) && (
            <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1" onClick={markAll}>
              <Check className="w-3 h-3" /> Mark all read
            </Button>
          )}
        </div>
        <div className="max-h-[380px] overflow-y-auto">
          {loading && items.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground p-6 justify-center"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…</div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center">
              <Bell className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <div className="text-xs text-muted-foreground">You're all caught up.</div>
            </div>
          ) : (
            <ul className="divide-y divide-border/30">
              {items.map(n => (
                <li key={n.id} className={`px-4 py-3 hover:bg-white/5 transition ${!n.read ? 'bg-purple-500/5' : ''}`}>
                  <div className="flex items-start gap-3">
                    <div className={`w-8 h-8 rounded-xl bg-secondary/60 grid place-items-center shrink-0 text-sm ${TYPE_ACCENT[n.type] || 'text-muted-foreground'}`}>
                      {TYPE_EMOJI[n.type] || '🔔'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className="text-[13px] font-medium leading-tight truncate">{n.title}</div>
                          {n.priority === 'urgent' && <Badge className="bg-red-500/15 text-red-300 border-red-500/30 h-4 px-1.5 text-[9px] shrink-0">Urgent</Badge>}
                        </div>
                        {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-purple-500 mt-1.5 shrink-0" />}
                      </div>
                      {n.body && <div className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{n.body}</div>}
                      <div className="flex items-center gap-3 mt-1.5">
                        <div className="text-[10px] text-muted-foreground">{timeAgo(n.createdAt)}</div>
                        {n.url && (
                          <Link href={n.url} onClick={() => { markOne(n.id); setOpen(false) }} className="text-[10px] text-purple-400 hover:underline flex items-center gap-1">
                            Open <ExternalLink className="w-2.5 h-2.5" />
                          </Link>
                        )}
                        {!n.read && (
                          <button onClick={() => markOne(n.id)} className="text-[10px] text-muted-foreground hover:text-foreground">Mark read</button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="px-4 py-2 border-t border-border/40 text-[10px] text-muted-foreground text-center">
          Not Cooked Jobs · Career OS
        </div>
      </PopoverContent>
    </Popover>
  )
}
