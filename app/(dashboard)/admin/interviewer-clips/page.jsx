'use client'
// Admin page: the recordings of the nine interviewers (docs/interviewer-clips.md). Each interviewer says their example line, in the voice of the live
// video interview, animated by Simli from the same face. This page starts the recordings and shows how each one is going; it does not change the
// public pages. A recording appears on the home, Video interview and Pricing pages only after it has been looked at and added to the site in a release.
//
// "Are you sure" is asked on the page itself (a second press), never with a browser pop-up: starting a recording uses the Simli account and the
// speech service, and a pop-up blocks everything else the browser is doing.
import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw, Video } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

const STATUS = {
  none: { label: 'Not made', cls: 'bg-white/5 border-white/10 text-muted-foreground' },
  making: { label: 'Being made', cls: 'bg-sky-500/10 border-sky-500/30 text-sky-300' },
  ready: { label: 'Ready', cls: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' },
  failed: { label: 'Failed', cls: 'bg-red-500/10 border-red-500/30 text-red-300' },
}

const POLL_MS = 4000

export default function InterviewerClipsPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState('')
  // What the next press would do: null, 'all', or an interviewer's number. A first press asks; a second press starts it.
  const [asking, setAsking] = useState(null)
  const [sending, setSending] = useState(false)

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true)
    try {
      const r = await fetch('/api/admin/interviewer-clips', { cache: 'no-store' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setProblem(d?.error || 'The list could not be loaded.'); return }
      setProblem('')
      setData(d)
    } catch {
      setProblem('The list could not be loaded. Check the connection and try again.')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const clips = data?.clips || []
  const anyMaking = !!data?.busy || clips.some((c) => c.status === 'making')
  useEffect(() => {
    if (!anyMaking) return undefined
    const timer = setInterval(() => load({ quiet: true }), POLL_MS)
    return () => clearInterval(timer)
  }, [anyMaking, load])

  const start = async (which) => {
    setSending(true)
    try {
      const r = await fetch('/api/admin/interviewer-clips/make', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character_ids: which === 'all' ? 'all' : [which], confirm: true }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) toast.error(d?.error || 'That did not start.')
      else if (!d.accepted?.length) toast.message('Nothing was started: those are already being made.')
      else toast.success(`Started ${d.accepted.length} recording${d.accepted.length === 1 ? '' : 's'}. Each takes about a minute.`)
    } catch {
      toast.error('That did not start. Check the connection and try again.')
    } finally {
      setSending(false)
      setAsking(null)
      load({ quiet: true })
    }
  }

  const made = clips.filter((c) => c.status === 'ready' && c.up_to_date).length
  const outOfDate = clips.filter((c) => c.status === 'ready' && c.up_to_date === false).length
  const making = clips.filter((c) => c.status === 'making').length
  const failed = clips.filter((c) => c.status === 'failed').length

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Interviewer clips"
        subtitle="Short talking videos of the nine interviewers, made from our Simli account. Each interviewer says their example line in the voice of the live video interview."
        icon={Video}
        right={
          <div className="flex flex-wrap gap-2">
            {asking === 'all' ? (
              <>
                <Button size="sm" disabled={sending || anyMaking} onClick={() => start('all')} className="gap-1 rounded-xl bg-purple-500 hover:bg-purple-600" data-testid="clips-make-all-yes">
                  {sending ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Yes, make all nine (uses our Simli account)
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setAsking(null)} data-testid="clips-make-all-no">Cancel</Button>
              </>
            ) : (
              <Button size="sm" disabled={sending || anyMaking || data?.simli_configured === false} onClick={() => setAsking('all')} className="gap-1 rounded-xl bg-purple-500 hover:bg-purple-600" data-testid="clips-make-all">
                <Video className="h-3 w-3" /> Make all nine
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => load()} className="gap-2 rounded-xl" data-testid="clips-refresh"><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
          </div>
        }
      />

      {problem && (
        <GlassCard className="border-red-500/30 p-4 text-sm text-red-300" data-testid="clips-problem"><AlertCircle className="mr-2 inline h-4 w-4" />{problem}</GlassCard>
      )}
      {data?.simli_configured === false && (
        <GlassCard className="border-amber-500/30 p-4 text-sm text-amber-200" data-testid="clips-no-key">
          <AlertCircle className="mr-2 inline h-4 w-4" />The Simli key is not set on the server, so no recording can be made. Add it in the hosting settings, then come back.
        </GlassCard>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <AdminKpiCard icon={CheckCircle2} label="Made and up to date" value={`${made} of 9`} tone="emerald" />
        <AdminKpiCard icon={Clock} label="Being made" value={making} tone="sky" />
        <AdminKpiCard icon={AlertCircle} label="Failed or out of date" value={failed + outOfDate} tone="amber" />
        <AdminKpiCard icon={Video} label="Starts in the last 24 hours" value={data ? `${data.starts_today} of ${data.max_starts_per_day}` : '-'} tone="purple" />
      </div>

      <GlassCard className="p-4 text-sm leading-relaxed text-muted-foreground">
        Each recording takes about a minute and they are made one after the other, so a full set takes about ten minutes. You can leave this page; come back and press Refresh.
        Nothing here changes the public pages by itself: a recording appears on the home, Video interview and Pricing pages only after it has been watched and added to the site in a release.
        A recording marked out of date was made from a line, voice or face that has changed since: make it again.
      </GlassCard>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="clips-list">
          {clips.map((c) => {
            const state = STATUS[c.status] || STATUS.none
            const busyNow = c.status === 'making'
            return (
              <GlassCard key={c.id} className="space-y-3 p-4" data-testid={`clip-${c.id}`}>
                <div className="flex items-start gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element -- an admin page showing one of nine small files from our own folder */}
                  <img src={c.photo} alt="" width={56} height={56} className="h-14 w-14 rounded-full border border-white/15 object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{c.name}</span>
                      <Badge className={`border text-[10px] ${state.cls}`} data-testid={`clip-${c.id}-status`}>{busyNow ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}{state.label}</Badge>
                      {c.status === 'ready' && c.up_to_date === false && <Badge className="border border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-300">Out of date</Badge>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">Face: {c.face_name || '-'} · Voice: {c.voice || '-'}</div>
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-foreground/90">“{c.line}”</p>
                {c.status === 'ready' && c.mp4_url && (
                  <div className="space-y-1">
                    <video controls playsInline preload="none" poster={c.photo} src={c.mp4_url} className="aspect-square w-full max-w-[16rem] rounded-xl bg-black" data-testid={`clip-${c.id}-video`} />
                    <div className="text-[11px] text-muted-foreground">{c.seconds ? `${c.seconds.toFixed(1)} seconds` : ''}{c.made_at ? ` · made ${new Date(c.made_at).toLocaleString()}` : ''}</div>
                  </div>
                )}
                {c.status === 'failed' && c.error && <p className="text-[11px] leading-relaxed text-red-300" data-testid={`clip-${c.id}-error`}>{c.error}</p>}
                <div className="flex flex-wrap gap-2">
                  {asking === c.id ? (
                    <>
                      <Button size="sm" disabled={sending || busyNow} onClick={() => start(c.id)} className="gap-1 rounded-xl bg-purple-500 hover:bg-purple-600">Yes, make {c.first_name}</Button>
                      <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Cancel</Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" disabled={sending || busyNow || data?.simli_configured === false} onClick={() => setAsking(c.id)} className="rounded-xl" data-testid={`clip-${c.id}-make`}>
                      {c.status === 'ready' ? 'Make again' : c.status === 'failed' ? 'Try again' : 'Make this one'}
                    </Button>
                  )}
                </div>
              </GlassCard>
            )
          })}
        </div>
      )}
    </div>
  )
}
