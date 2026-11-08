'use client'
import { useEffect, useState } from 'react'
import { BarChart3, Loader2, RefreshCw, Users, Eye, LogIn, UserPlus, Link2, Copy, Check, EyeOff } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSparkline, AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'
import { buildTaggedLink } from '@/packages/utils/visit-tags'
import { isIgnored, setIgnored } from '@/packages/ui/analytics/ignore-me'

const DAYS_OPTIONS = [1, 7, 14, 30, 90]

// The public address that tagged links point at (never the address Admin happens to be open on).
const SITE = 'https://www.notcookedjobs.com'
const PRESETS = [
  { key: 'linkedin', label: 'LinkedIn', source: 'linkedin', medium: 'social' },
  { key: 'producthunt', label: 'Product Hunt', source: 'producthunt', medium: 'launch' },
  { key: 'peerlist', label: 'Peerlist', source: 'peerlist', medium: 'social' },
  { key: 'reddit', label: 'Reddit', source: 'reddit', medium: 'social' },
  { key: 'press', label: 'Press and directories', source: 'press', medium: 'referral' },
]

const KIND_LABEL = {
  campaign: 'tagged link', search: 'search', ai: 'AI assistant', social: 'social', email: 'email', referral: 'other site',
  direct: 'typed, saved or untracked', internal: 'this site', signin: 'sign-in',
}

function countryName(code) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code } catch { return code }
}

function LinkBuilder() {
  const [campaign, setCampaign] = useState('launch')
  const [page, setPage] = useState('/')
  const [copied, setCopied] = useState('')
  const path = page.startsWith('/') ? page : `/${page}`
  const rows = PRESETS.map(p => ({ ...p, url: buildTaggedLink(`${SITE}${path}`, { source: p.source, medium: p.medium, campaign }) }))
  const copy = async (key, url) => {
    try { await navigator.clipboard.writeText(url); setCopied(key); setTimeout(() => setCopied(''), 1500) } catch { /* the address is shown, it can be selected by hand */ }
  }
  return (
    <GlassCard className="p-5">
      <div className="flex items-center gap-2 text-sm font-semibold mb-1"><Link2 className="w-4 h-4 text-purple-300" /> Tagged links</div>
      <p className="text-xs text-muted-foreground mb-3">
        Use these instead of the plain address wherever you post. A visit that arrives through one is counted under its name, even when the
        site you posted on hides where the click came from.
      </p>
      <div className="grid sm:grid-cols-2 gap-2 mb-3 text-xs">
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">Campaign name</span>
          <input value={campaign} onChange={e => setCampaign(e.target.value)} maxLength={60}
            className="rounded-xl bg-secondary/60 border border-border/60 px-3 py-1.5 outline-none focus:border-purple-400" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">Page it opens</span>
          <input value={page} onChange={e => setPage(e.target.value)} maxLength={120}
            className="rounded-xl bg-secondary/60 border border-border/60 px-3 py-1.5 outline-none focus:border-purple-400 font-mono" />
        </label>
      </div>
      <ul className="space-y-2 text-xs">
        {rows.map(r => (
          <li key={r.key} className="flex items-center gap-2 p-2 rounded-xl bg-secondary/40">
            <span className="w-32 shrink-0 font-medium">{r.label}</span>
            <span className="flex-1 min-w-0 truncate font-mono text-[11px] text-purple-300 select-all" title={r.url}>{r.url}</span>
            <Button size="sm" variant="outline" className="rounded-xl gap-1 h-7 px-2" onClick={() => copy(r.key, r.url)}>
              {copied === r.key ? <><Check className="w-3 h-3" /> Copied</> : <><Copy className="w-3 h-3" /> Copy</>}
            </Button>
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}

function Panel({ title, hint, children }) {
  return (
    <GlassCard className="p-5">
      <div className="text-sm font-semibold mb-1">{title}</div>
      {hint && <div className="text-[11px] text-muted-foreground mb-3">{hint}</div>}
      {!hint && <div className="mb-2" />}
      {children}
    </GlassCard>
  )
}

function CountList({ rows, label, tone = 'purple', empty = 'Nothing yet.' }) {
  if (!rows || rows.length === 0) return <div className="text-xs text-muted-foreground">{empty}</div>
  const toneClass = {
    purple: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    sky: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  }[tone]
  return (
    <ul className="space-y-2 text-xs">
      {rows.map((r, i) => (
        <li key={i} className="flex items-center justify-between gap-2">
          <span className="truncate">{label(r)}</span>
          <Badge className={toneClass}>{r.count}</Badge>
        </li>
      ))}
    </ul>
  )
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState(null)
  const [days, setDays] = useState(7)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [ignoreMe, setIgnoreMe] = useState(false)

  const load = async (d = days) => {
    setLoading(true)
    try {
      const r = await fetch(`/api/admin/analytics/visits?days=${d}`, { cache: 'no-store' })
      if (r.ok) { setData(await r.json()); setFailed(false) } else setFailed(true)
    } catch { setFailed(true) } finally { setLoading(false) }
  }
  useEffect(() => { load(days) }, [days])
  useEffect(() => { setIgnoreMe(isIgnored()) }, [])

  const toggleIgnore = () => { const next = !ignoreMe; if (setIgnored(next)) setIgnoreMe(next) }
  const spark = (data?.byDay || []).map(d => d.count)
  const outsideNone = !!data && data.views === 0
  const countryReported = (data?.countries || []).length > 0

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Visitor Analytics"
        subtitle="Who really comes to the site, and from where. Your own visits and automated visits are left out of the numbers. No cookies are used."
        icon={BarChart3}
        right={
          <div className="flex gap-2 items-center">
            <div className="flex rounded-xl bg-secondary/60 border border-border/60 p-0.5">
              {DAYS_OPTIONS.map(d => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={`px-3 py-1 text-xs rounded-lg transition ${days === d ? 'bg-purple-500 text-white' : 'hover:bg-white/5'}`}
                >{d}d</button>
              ))}
            </div>
            <Button size="sm" variant="outline" onClick={() => load(days)} className="rounded-xl gap-2">
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </Button>
          </div>
        }
      />

      {loading && !data ? (
        <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading visitor data…
        </div>
      ) : failed && !data ? (
        <AdminEmptyState icon={BarChart3} title="The visitor numbers could not be loaded" hint="Press Refresh. If it keeps failing, the database may be unreachable." />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <AdminKpiCard icon={Users} label={`Visitors from outside · ${days}d`} value={data?.visitors || 0} sub="counted per network" tone="emerald" />
            <AdminKpiCard icon={Eye} label="Page views" value={data?.views || 0} tone="purple" />
            <AdminKpiCard icon={LogIn} label="Arrivals" value={data?.arrivals || 0} sub="a new visit from a link, search or typed address" tone="sky" />
            <AdminKpiCard icon={UserPlus} label="Sign-ups" value={data?.signups?.window ?? 0} sub={`${data?.signups?.allTime ?? 0} outside accounts in all`} tone="amber" />
          </div>

          <GlassCard className="p-4 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 text-muted-foreground">
              <div>
                Tracker last recorded a visit {data?.lastVisitAt ? timeAgo(data.lastVisitAt) : 'never'}; last visit from outside:{' '}
                {data?.lastOutsideVisitAt ? timeAgo(data.lastOutsideVisitAt) : 'none yet'}.
              </div>
              <div>
                Left out of these numbers: {data?.hidden?.owner ?? 0} page views from your own account and networks, {data?.hidden?.automation ?? 0} automated visits.
              </div>
            </div>
            <Button size="sm" variant={ignoreMe ? 'default' : 'outline'} onClick={toggleIgnore} className="rounded-xl gap-2">
              <EyeOff className="w-3.5 h-3.5" /> {ignoreMe ? "This browser is not counted (turn off)" : "Don't count this browser"}
            </Button>
          </GlassCard>

          {outsideNone && (
            <AdminEmptyState
              icon={Users}
              title={`No visitors from outside in the last ${days} day${days === 1 ? '' : 's'}`}
              hint="Everything recorded so far is you or an automated tool. When someone arrives, they show up here within seconds."
            />
          )}

          <GlassCard className="p-5">
            <div className="text-sm font-semibold mb-2">Page views · last {days} days</div>
            {spark.length > 0 && !outsideNone ? (
              <>
                <AdminSparkline data={spark} color="#a855f7" height={100} />
                <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
                  <span>{data.byDay[0]?.day}</span>
                  <span>{data.byDay[data.byDay.length - 1]?.day}</span>
                </div>
              </>
            ) : (
              <div className="text-xs text-muted-foreground">Nothing to chart yet.</div>
            )}
          </GlassCard>

          <div className="grid md:grid-cols-2 gap-3">
            <Panel title="Where visitors come from" hint="Arrivals only. A tagged link wins over the site it was clicked on.">
              {data?.sources?.length > 0 ? (
                <ul className="space-y-2 text-xs">
                  {data.sources.map((s, i) => (
                    <li key={i} className="flex items-center justify-between gap-2">
                      <span className="truncate">{s.source} <span className="text-muted-foreground">· {KIND_LABEL[s.kind] || s.kind}</span></span>
                      <Badge className="bg-sky-500/15 text-sky-300 border-sky-500/30">{s.count}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <div className="text-xs text-muted-foreground">No arrivals recorded yet.</div>}
            </Panel>

            <Panel title="Landing pages" hint="The first page an arrival opened.">
              <CountList rows={data?.landingPages} label={r => <span className="font-mono text-purple-300">{r.path}</span>} empty="No arrivals recorded yet." />
            </Panel>

            <Panel title="Top pages" hint="All page views, not only arrivals.">
              <CountList rows={data?.topPaths} label={r => <span className="font-mono text-purple-300">{r.path}</span>} empty="No data yet." />
            </Panel>

            {countryReported ? (
              <Panel title="Countries" hint="Taken from the connection; the address itself is not kept.">
                <CountList rows={data.countries} label={r => `${countryName(r.country)} (${r.country})`} tone="emerald" />
              </Panel>
            ) : (
              <Panel title="Browser language" hint={outsideNone ? undefined : 'No country is reported by the host yet, so this is the next best hint.'}>
                <CountList rows={data?.languages} label={r => r.language} tone="emerald" empty="No data yet." />
              </Panel>
            )}

            <Panel title="Devices">
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(data?.byDevice || []).map((d, i) => (
                  <div key={i} className="flex justify-between p-2 rounded-xl bg-secondary/40">
                    <span className="capitalize">{d.device}</span>
                    <span className="font-semibold">{d.count}</span>
                  </div>
                ))}
                {(!data?.byDevice || data.byDevice.length === 0) && <div className="text-xs text-muted-foreground">No data yet.</div>}
              </div>
            </Panel>

            <Panel title="Browsers">
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(data?.byBrowser || []).map((d, i) => (
                  <div key={i} className="flex justify-between p-2 rounded-xl bg-secondary/40">
                    <span>{d.browser}</span>
                    <span className="font-semibold">{d.count}</span>
                  </div>
                ))}
                {(!data?.byBrowser || data.byBrowser.length === 0) && <div className="text-xs text-muted-foreground">No data yet.</div>}
              </div>
            </Panel>
          </div>

          <LinkBuilder />

          <GlassCard className="p-4">
            <div className="text-sm font-semibold mb-1">Latest visits</div>
            <div className="text-[11px] text-muted-foreground mb-3">The newest 30 records, including yours (shown faded).</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30">
                    <th className="py-2 pr-2">When</th>
                    <th className="pr-2">Page</th>
                    <th className="pr-2">Source</th>
                    <th className="pr-2">Country</th>
                    <th className="pr-2">Device</th>
                    <th className="pr-2">Browser</th>
                    <th className="pr-2">Visitor</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.recent || []).map((v, i) => (
                    <tr key={i} className={`border-b border-border/20 ${v.mine ? 'opacity-50' : ''}`}>
                      <td className="py-2 pr-2 whitespace-nowrap text-muted-foreground">{timeAgo(v.createdAt)}</td>
                      <td className="pr-2 max-w-[200px] truncate font-mono text-purple-300">{v.path}{v.landing ? <span className="ml-1 text-[9px] text-emerald-300">arrival</span> : null}</td>
                      <td className="pr-2 max-w-[180px] truncate">{v.source}{v.campaign ? <span className="text-muted-foreground"> · {v.campaign}</span> : null}</td>
                      <td className="pr-2">{v.country || '—'}</td>
                      <td className="pr-2 capitalize">{v.device}</td>
                      <td className="pr-2">{v.browser}</td>
                      <td className="pr-2 text-muted-foreground text-[10px] font-mono">{v.mine ? 'you' : (v.anonId || '—')}{v.signedIn && !v.mine ? ' · signed in' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(!data?.recent || data.recent.length === 0) && (
                <AdminEmptyState icon={BarChart3} title="No visits captured yet" hint="Every page load is recorded here. If you are seeing zero, the tracker may still be starting." />
              )}
            </div>
          </GlassCard>

          <div className="text-[10px] text-muted-foreground text-center space-y-1">
            <div>
              Counts are anonymous: no cookies, and the IP address is turned into a one-way code, never stored. A visitor is a network, so one person on
              two networks counts twice and two people on one network count once.
            </div>
            <div>
              Your own visits are hidden by your account and by networks your account has signed in from. If one of those networks is shared (for example a
              mobile carrier), a few real visitors may be hidden too.
            </div>
            {!countryReported && !outsideNone && <div>Country appears only when the hosting provider reports it.</div>}
          </div>
        </>
      )}
    </div>
  )
}
