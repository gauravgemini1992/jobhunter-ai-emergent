'use client'
// Admin → Users: everyone who has signed in, with the details they gave, what they agreed to, and how they use the app.
//
// The list, the search and the three views come from GET /api/admin/users (services/users/admin-user-data.js).
// "Download CSV" is GET /api/admin/users/export: it hands over exactly the people in the current view and search, and every
// download is written to the audit log first (if that cannot be written, nothing is downloaded).
// "Add earlier sign-ups" is the one-off POST /api/admin/users/backfill: it reads the sign-in provider's list and records anyone
// who is missing here. It never changes anyone who is already in the list, and it emails nobody.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Users, Search, Loader2, RefreshCw, Download, UserCheck, Phone, Mail, ClipboardList, UserPlus, ShieldCheck, ChevronLeft, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'
import { cn } from '@/packages/utils/cn'

const PAGE_SIZE = 50
const VIEWS = [
  { key: 'all', label: 'Everyone' },
  { key: 'offers', label: 'Said yes to offers' },
  { key: 'welcome', label: 'Welcome step pending' },
]

function fullDate(iso) {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

function downloadProblem(status, body) {
  if (status === 429) return 'Downloads are limited to five a minute. Wait a moment and try again.'
  if (status === 403) return 'Only an admin can download this list.'
  if (status === 413 && body?.error) return body.error
  return 'The download did not go through, and nothing was handed over. Please try again.'
}

function backfillProblem(status, body) {
  if (status === 409) return 'This is already running. Wait for it to finish.'
  if (status === 503) return 'The sign-in provider is not set up on the server.'
  if (body?.error) return body.error
  return 'That did not go through. Nothing already in the list was changed. Please try again.'
}

function OffersBadge({ offers }) {
  if (offers?.granted) return <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/25" title={fullDate(offers.at)}>Yes</Badge>
  if (offers?.at) return <Badge variant="outline" className="text-muted-foreground" title={fullDate(offers.at)}>No</Badge>
  return <span className="text-muted-foreground/70">Not asked</span>
}

export default function UsersPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState('all')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [backfill, setBackfill] = useState({ step: 'idle', result: null, problem: null }) // idle | confirm | running | done | failed
  const latest = useRef(0)

  const load = useCallback(async () => {
    const mine = ++latest.current
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) })
      if (search) params.set('q', search)
      if (view !== 'all') params.set('filter', view)
      const r = await fetch(`/api/admin/users?${params}`, { cache: 'no-store' })
      const d = await r.json().catch(() => null)
      if (mine !== latest.current) return // a newer request is on its way; ignore this one
      if (!r.ok || !d || !Array.isArray(d.items)) throw new Error(d?.error || 'The list could not be loaded.')
      setData(d)
    } catch (e) {
      if (mine === latest.current) setError(e.message || 'The list could not be loaded.')
    } finally {
      if (mine === latest.current) setLoading(false)
    }
  }, [offset, search, view])

  useEffect(() => { load() }, [load])

  const chooseView = (key) => { setView(key); setOffset(0) }
  const onSearch = (e) => { e.preventDefault(); setOffset(0); setSearch(typed.trim()) }

  const download = async () => {
    setDownloading(true)
    try {
      const params = new URLSearchParams()
      if (view !== 'all') params.set('filter', view)
      if (search) params.set('q', search)
      const r = await fetch(`/api/admin/users/export?${params}`, { cache: 'no-store' })
      if (!r.ok) throw new Error(downloadProblem(r.status, await r.json().catch(() => null)))
      const blob = await r.blob()
      const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'ncj-users.csv'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success(`Downloaded ${name}`)
    } catch (e) {
      toast.error(e.message || downloadProblem(0, null))
    } finally {
      setDownloading(false)
    }
  }

  const runBackfill = async () => {
    setBackfill({ step: 'running', result: null, problem: null })
    try {
      const r = await fetch('/api/admin/users/backfill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) })
      const d = await r.json().catch(() => null)
      if (!r.ok || !d?.ok) {
        setBackfill({ step: 'failed', result: d, problem: backfillProblem(r.status, d) })
        if (d?.created) load()
        return
      }
      setBackfill({ step: 'done', result: d, problem: null })
      load()
    } catch {
      setBackfill({ step: 'failed', result: null, problem: backfillProblem(0, null) })
    }
  }

  const summary = data?.summary
  const items = data?.items || []
  const total = data?.total ?? 0
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(offset + items.length, total)
  const filtered = view !== 'all' || !!search

  return (
    <div className="space-y-6" data-testid="users-page">
      <AdminSectionHeader
        title="Users"
        subtitle="Everyone who has signed in: the details they gave, what they agreed to, and how they use the app."
        icon={Users}
        right={(
          <div className="flex gap-2">
            <Button size="sm" onClick={download} disabled={downloading || loading || total === 0} data-testid="users-download" className="rounded-xl gap-2 bg-purple-500 hover:bg-purple-600">
              {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Download CSV
            </Button>
            <Button size="sm" variant="outline" onClick={load} disabled={loading} className="rounded-xl gap-2"><RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} /> Refresh</Button>
          </div>
        )}
      />

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="users-summary">
        <AdminKpiCard icon={Users} label="Signed in" value={summary?.total} tone="purple" onClick={() => chooseView('all')} />
        <AdminKpiCard icon={UserCheck} label="Gave their name" value={summary?.with_name} tone="emerald" />
        <AdminKpiCard icon={Phone} label="Added a mobile" value={summary?.with_phone} tone="sky" />
        <AdminKpiCard icon={Mail} label="Said yes to offers" value={summary?.offers_yes} tone="amber" onClick={() => chooseView('offers')} />
        <AdminKpiCard icon={ClipboardList} label="Welcome step pending" value={summary?.welcome_pending} tone="slate" onClick={() => chooseView('welcome')} />
      </div>

      <GlassCard className="p-4">
        <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="View">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              onClick={() => chooseView(v.key)}
              aria-pressed={view === v.key}
              data-testid={`users-view-${v.key}`}
              className={cn('px-3 py-1.5 rounded-full text-xs border', view === v.key ? 'border-purple-500 bg-purple-500/15 text-foreground' : 'border-border/60 text-muted-foreground hover:border-border')}
            >
              {v.label}
            </button>
          ))}
        </div>

        <form onSubmit={onSearch} className="flex items-center gap-2 mb-3">
          <Search className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Search by email, name, mobile number or sign-in ID"
            aria-label="Search people"
            data-testid="users-search"
            className="h-9 rounded-xl bg-secondary/60 border-border/60"
          />
          <Button size="sm" type="submit" data-testid="users-search-go" className="h-9 rounded-xl bg-purple-500 hover:bg-purple-600">Search</Button>
        </form>

        {error ? (
          <div role="alert" className="flex flex-col items-center gap-2 py-8 text-center">
            <div className="text-sm text-muted-foreground">{error}</div>
            <Button size="sm" variant="outline" onClick={load} className="rounded-xl">Try again</Button>
          </div>
        ) : loading && !data ? (
          <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
        ) : items.length === 0 ? (
          <AdminEmptyState
            icon={Users}
            title={filtered ? 'Nobody matches this view' : 'No one has signed in yet'}
            hint={filtered ? 'Try a different search or view.' : 'People are added when they open the app. Use "Add earlier sign-ups" below to add everyone who signed up before this list existed.'}
          />
        ) : (
          <div className={cn('overflow-x-auto', loading && 'opacity-60')}>
            <table className="w-full text-xs" data-testid="users-table">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30">
                  <th className="py-2 pr-3">Email</th><th className="pr-3">Name</th><th className="pr-3">Mobile</th><th className="pr-3">Joined</th>
                  <th className="pr-3">Last seen</th><th className="pr-3 text-right">Visits</th><th className="pr-3">Offers</th><th className="pr-3">Plan</th>
                  <th className="pr-3 text-right">Resumes</th><th className="pr-3 text-right">ATS</th><th className="pr-3 text-right">Apps</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id} data-testid="users-row" className="border-b border-border/20 align-top">
                    <td className="py-2 pr-3 font-mono text-purple-300 max-w-[220px] truncate" title={u.email || ''}>{u.email || '—'}</td>
                    <td className="py-2 pr-3 max-w-[180px]">
                      {u.full_name
                        ? <span className="block truncate" title={u.full_name}>{u.full_name}</span>
                        : u.signin_name
                          ? <span className="block truncate italic text-muted-foreground" title="The name on their sign-in. They have not confirmed it.">{u.signin_name}</span>
                          : '—'}
                      {!u.welcome_done ? <span className="block text-[10px] text-muted-foreground/70">welcome step pending</span> : null}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{u.phone || '—'}</td>
                    <td className="py-2 pr-3 text-muted-foreground whitespace-nowrap" title={fullDate(u.createdAt)}>{timeAgo(u.createdAt) || '—'}</td>
                    <td className="py-2 pr-3 text-muted-foreground whitespace-nowrap" title={fullDate(u.last_seen_at)}>{timeAgo(u.last_seen_at) || '—'}</td>
                    <td className="py-2 pr-3 text-right">{u.visit_count ?? 0}</td>
                    <td className="py-2 pr-3"><OffersBadge offers={u.offers} /></td>
                    <td className="py-2 pr-3">
                      {u.plan && u.plan !== 'free'
                        ? <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/25">{String(u.plan).replace(/_/g, ' ')}</Badge>
                        : <Badge variant="outline" className="text-muted-foreground">free</Badge>}
                    </td>
                    <td className="py-2 pr-3 text-right">{u.resumes}</td>
                    <td className="py-2 pr-3 text-right">{u.ats_reports}</td>
                    <td className="py-2 pr-3 text-right">{u.applications}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!error && total > 0 ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span data-testid="users-range">Showing {from} to {to} of {total}{filtered ? ' in this view' : ''}</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="h-8 rounded-xl gap-1"><ChevronLeft className="w-3.5 h-3.5" /> Previous</Button>
              <Button size="sm" variant="outline" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => setOffset(offset + PAGE_SIZE)} className="h-8 rounded-xl gap-1">Next <ChevronRight className="w-3.5 h-3.5" /></Button>
            </div>
          </div>
        ) : null}

        <p className="mt-3 flex items-start gap-1.5 text-[11px] text-muted-foreground/80">
          <ShieldCheck className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
          <span>The Download CSV button hands over exactly what you see in this view and search. Every download is written to the audit log with who, when, the view and the number of rows. Mobile numbers are saved with their country code, so a spreadsheet may drop the plus sign.</span>
        </p>
      </GlassCard>

      <GlassCard className="p-4" data-testid="users-backfill">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-2xl grid place-items-center shrink-0 text-sky-400 bg-sky-500/15"><UserPlus className="w-4 h-4" /></div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Earlier sign-ups</div>
            <p className="text-xs text-muted-foreground mt-0.5">
              People who signed up before this list existed only appear here once they open the app again. You can add all of them now from the sign-in provider. Their name shows as not confirmed, they have no mobile number, and they will still see the welcome step. Nobody is emailed, and nobody already in the list is changed.
            </p>

            {backfill.step === 'idle' ? (
              <Button size="sm" variant="outline" onClick={() => setBackfill({ step: 'confirm', result: null, problem: null })} data-testid="users-backfill-start" className="mt-3 rounded-xl gap-2"><UserPlus className="w-3.5 h-3.5" /> Add earlier sign-ups</Button>
            ) : null}

            {backfill.step === 'confirm' ? (
              <div role="group" aria-label="Confirm" className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3">
                <p className="text-xs">This reads every person from the sign-in provider and adds anyone who is missing from this list. Go ahead?</p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={runBackfill} data-testid="users-backfill-confirm" className="rounded-xl bg-purple-500 hover:bg-purple-600">Yes, add them</Button>
                  <Button size="sm" variant="outline" onClick={() => setBackfill({ step: 'idle', result: null, problem: null })} className="rounded-xl">Cancel</Button>
                </div>
              </div>
            ) : null}

            {backfill.step === 'running' ? (
              <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground" role="status"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Adding people. This can take a minute for a long list.</div>
            ) : null}

            {backfill.step === 'done' ? (
              <div className="mt-3 text-xs" role="status" data-testid="users-backfill-result">
                <span className="font-medium">Done.</span>{' '}
                Looked at {backfill.result.seen} {backfill.result.seen === 1 ? 'person' : 'people'}: {backfill.result.created} added, {backfill.result.already_had} already in the list
                {backfill.result.no_email ? `, ${backfill.result.no_email} with no email on file` : ''}.
                {backfill.result.complete === false ? ' There are more people than one run covers; run it again to continue.' : ''}
                <button type="button" onClick={() => setBackfill({ step: 'idle', result: null, problem: null })} className="ml-2 underline underline-offset-2 text-muted-foreground hover:text-foreground">Close</button>
              </div>
            ) : null}

            {backfill.step === 'failed' ? (
              <div className="mt-3 text-xs" role="alert" data-testid="users-backfill-problem">
                <span className="text-destructive">{backfill.problem}</span>
                {backfill.result?.created ? <span className="text-muted-foreground"> {backfill.result.created} were added before it stopped; they are kept.</span> : null}
                <button type="button" onClick={() => setBackfill({ step: 'idle', result: null, problem: null })} className="ml-2 underline underline-offset-2 text-muted-foreground hover:text-foreground">Close</button>
              </div>
            ) : null}
          </div>
        </div>
      </GlassCard>
    </div>
  )
}
