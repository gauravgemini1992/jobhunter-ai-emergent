'use client'
// Admin → Applications: how much Apply is being used, and by whom. Read-only, on purpose.
//
// It shows the answer the app itself gives (GET /api/admin/applications/activity, built by services/admin/apply-activity.js behind the
// same admin guard as every other Admin page), so there is one set of numbers and nothing is added up in the browser except bar
// widths. People are shown with part of their sign-in id hidden, exactly like the Admin Access page; no address is ever sent here.
// An "apply" is the first time a person opens Apply on a job (that is when the workspace record is made); see the footnote.
import { useCallback, useEffect, useState } from 'react'
import { Send, RefreshCw, Loader2, AlertTriangle, Users, Building2, Layers, CalendarDays, Clock } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'

const WINDOWS = [
  { key: '24h', field: 'last_24h', label: 'Last 24 hours' },
  { key: '7d', field: 'last_7d', label: 'Last 7 days' },
  { key: '30d', field: 'last_30d', label: 'Last 30 days' },
  { key: 'all', field: 'all_time', label: 'All time' },
]

function when(iso) {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

// "2026-11-04" is already the viewer's calendar day (the server was told the browser's time zone), so it is formatted as a plain date.
function dayLabel(day) {
  const d = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

function people(n) {
  if (n == null) return 'not counted'
  return `${n} ${n === 1 ? 'person' : 'people'}`
}

function Chip({ children }) {
  return <code className="rounded-lg border border-border/40 bg-background/50 px-2 py-0.5 font-mono text-[11px] text-purple-200 break-all">{children}</code>
}

// A name with a bar behind its count. The bar is decoration (aria-hidden): the number next to it carries the meaning.
function BarRow({ name, count, max, testId }) {
  const pct = max > 0 ? Math.max(count > 0 ? 3 : 0, Math.round((count / max) * 100)) : 0
  return (
    <li data-testid={testId} className="flex items-center gap-3 text-sm">
      <span className="w-32 shrink-0 truncate sm:w-44" title={name}>{name}</span>
      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-background/50" aria-hidden="true">
        <span className="block h-full rounded-full bg-purple-500/70" style={{ width: `${pct}%` }} />
      </span>
      <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{count}</span>
    </li>
  )
}

export default function AdminApplicationsPage() {
  const [report, setReport] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      // The server cuts the 14 days into calendar days; it needs the browser's offset (minutes east of UTC) to cut them where you live.
      const tz = -new Date().getTimezoneOffset()
      const r = await fetch(`/api/admin/applications/activity?tz=${tz}`, { cache: 'no-store' })
      const d = await r.json().catch(() => null)
      if (!r.ok || !d || !d.counts || !Array.isArray(d.per_day_14d)) throw new Error(d?.error || 'The Apply activity could not be loaded.')
      setReport(d)
    } catch (e) {
      setError(e.message || 'The Apply activity could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const companies = report?.top_companies_30d || []
  const sources = report?.top_sources_30d || []
  const days = report?.per_day_14d || []
  const recent = report?.recent || []
  const maxCompany = Math.max(0, ...companies.map(c => c.count))
  const maxSource = Math.max(0, ...sources.map(c => c.count))
  const maxDay = Math.max(0, ...days.map(d => d.count))
  const nothingYet = !!report && report.counts.all_time === 0 && report.counts.last_30d === 0

  return (
    <div className="space-y-6" data-testid="admin-applications-page">
      <AdminSectionHeader
        title="Applications"
        subtitle="Read-only. How often people press Apply, and on what. People are shown with part of their id hidden."
        icon={Send}
        right={(
          <Button variant="outline" size="sm" onClick={load} disabled={loading} data-testid="applies-refresh" className="rounded-2xl">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="ml-1.5">Refresh</span>
          </Button>
        )}
      />

      {error ? (
        <GlassCard className="p-4" data-testid="applies-error">
          <div role="alert" className="flex items-start gap-2 text-sm text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        </GlassCard>
      ) : null}

      {!report && loading ? (
        <GlassCard className="p-6 text-sm text-muted-foreground" data-testid="applies-loading">
          <Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden="true" /> Loading Apply activity…
        </GlassCard>
      ) : null}

      {report ? (
        <>
          {report.truncated ? (
            <GlassCard className="border border-amber-500/25 bg-amber-500/10 p-4" data-testid="applies-truncated">
              <div className="flex items-start gap-2 text-sm text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>More than {report.row_cap.toLocaleString('en-IN')} applies in the last 30 days. Only the newest {report.row_cap.toLocaleString('en-IN')} are used for the 30-day numbers, the top lists and the bars, so those are at least this much. All time is exact.</span>
              </div>
            </GlassCard>
          ) : null}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {WINDOWS.map(w => {
              const n = report.counts[w.field]
              const p = report.distinct_users[w.field]
              return (
                <GlassCard key={w.key} strong className="p-4" data-testid={`applies-tile-${w.key}`}>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{w.label}</div>
                  <div className="mt-1 text-3xl font-semibold leading-none tracking-tight" data-testid={`applies-count-${w.key}`}>{n == null ? 'n/a' : n}</div>
                  <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid={`applies-people-${w.key}`}>
                    <Users className="h-3 w-3 shrink-0" aria-hidden="true" /> {people(p)}
                  </div>
                  {n == null ? <div className="mt-1 text-[11px] text-amber-300/90">The count timed out. The other figures are fine.</div> : null}
                </GlassCard>
              )
            })}
          </div>

          {nothingYet ? (
            <div data-testid="applies-empty">
              <AdminEmptyState icon={Send} title="No applies yet" hint="When someone presses Apply on a job, it shows up here." />
            </div>
          ) : (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                <GlassCard className="p-4" data-testid="applies-top-companies">
                  <div className="flex items-center gap-2 text-sm font-semibold"><Building2 className="h-4 w-4 text-purple-400" aria-hidden="true" /> Top companies · 30 days</div>
                  {companies.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">None in the last 30 days.</p> : (
                    <ul className="mt-3 space-y-2">
                      {companies.map(c => <BarRow key={c.name} name={c.name} count={c.count} max={maxCompany} testId="applies-company-row" />)}
                    </ul>
                  )}
                </GlassCard>
                <GlassCard className="p-4" data-testid="applies-top-sources">
                  <div className="flex items-center gap-2 text-sm font-semibold"><Layers className="h-4 w-4 text-purple-400" aria-hidden="true" /> Top sources · 30 days</div>
                  {sources.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">None in the last 30 days.</p> : (
                    <ul className="mt-3 space-y-2">
                      {sources.map(c => <BarRow key={c.name} name={c.name} count={c.count} max={maxSource} testId="applies-source-row" />)}
                    </ul>
                  )}
                </GlassCard>
              </div>

              <GlassCard className="p-4" data-testid="applies-per-day">
                <div className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4 text-purple-400" aria-hidden="true" /> Applies per day · last 14 days</div>
                <ul className="mt-3 space-y-1.5">
                  {days.map((d, i) => (
                    <li key={d.day} data-testid="applies-day-row" className="flex items-center gap-3 text-xs">
                      <span className="w-28 shrink-0 text-muted-foreground">{dayLabel(d.day)}{i === days.length - 1 ? ' (today)' : ''}</span>
                      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-background/50" aria-hidden="true">
                        <span className="block h-full rounded-full bg-purple-500/70" style={{ width: `${maxDay > 0 ? Math.max(d.count > 0 ? 3 : 0, Math.round((d.count / maxDay) * 100)) : 0}%` }} />
                      </span>
                      <span className="w-8 shrink-0 text-right text-sm font-semibold tabular-nums">{d.count}</span>
                    </li>
                  ))}
                </ul>
              </GlassCard>

              <GlassCard className="p-4" data-testid="applies-recent">
                <div className="flex items-center gap-2 text-sm font-semibold"><Clock className="h-4 w-4 text-purple-400" aria-hidden="true" /> {recent.length === 1 ? 'The most recent apply' : `The ${recent.length || 20} most recent applies`}</div>
                {recent.length === 0 ? <p className="mt-3 text-sm text-muted-foreground" data-testid="applies-recent-empty">None in the last 30 days.</p> : (
                  <ul className="mt-3 space-y-2">
                    {recent.map((r, i) => (
                      <li key={`${r.at}-${i}`} data-testid="applies-recent-row" className="rounded-xl border border-border/30 bg-background/40 p-3">
                        <div className="break-words text-sm font-medium">{r.company || 'Unknown company'}</div>
                        <div className="break-words text-xs text-muted-foreground">{r.role || 'No title'}</div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{when(r.at)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{r.source}</span>
                          <span aria-hidden="true">·</span>
                          <Chip>{r.user || 'unknown person'}</Chip>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </GlassCard>
            </>
          )}

          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="applies-footnote">
            An apply is counted the first time a person opens Apply on a job. Pressing Apply on the same job again opens the same record and is not counted again.
            Applications a person added by hand are not counted, and one that a person deletes drops out of these numbers.
            Days follow this browser&apos;s time zone.
            {report.generated_at ? ` Updated ${when(report.generated_at)}.` : ''}
          </p>
        </>
      ) : null}
    </div>
  )
}
