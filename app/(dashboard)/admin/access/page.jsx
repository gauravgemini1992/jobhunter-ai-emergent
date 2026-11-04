'use client'
// Admin → Admin Access: who can open Admin, and why. Read-only, on purpose.
//
// It shows the answer the app itself gives (GET /api/admin/access-report, built by services/admin/admin-access.js from the same
// settings reader the gate uses), so what you read here can never disagree with who is really let in. Every address and id is
// partly hidden. Nobody can be added or removed from this page: the owner's own address is built into the code, any further names
// live in the Render settings, and the rules are written down in docs/admin-access.md.
import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, RefreshCw, Loader2, CheckCircle2, AlertTriangle, KeyRound, Database } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/packages/utils/cn'

const MODES = {
  owner_only: {
    title: 'Only you, the owner, can open Admin',
    text: 'Your own address is built in and nobody else is let in. Saved records are ignored, and nobody can be added from the browser. This is the safest setup.',
    tone: 'good',
  },
  settings_only: {
    title: 'Only the owner and the Render list can open Admin',
    text: 'Saved records are ignored, and nobody can be added from the browser. Everybody named on the Render list below can open Admin, so check that each one is meant to.',
    tone: 'good',
  },
  settings_and_list: {
    title: 'The owner, the Render list and the saved list can all open Admin',
    text: 'ADMIN_ALLOW_DB_ROSTER=true is set in the Render settings. Remove that setting to make the owner address and the Render list the only ways in.',
    tone: 'warn',
  },
  list_only_no_settings: {
    title: 'No owner address and no Render list are in force',
    text: 'The built-in owner address is switched off and no Render list is set, so saved records decide who gets in, and old ones may still work. Remove ADMIN_BUILT_IN_OWNER, or set ADMIN_EMAILS to your own address in the Render settings.',
    tone: 'bad',
  },
}

const VIA = {
  built_in_owner: 'Your verified primary e-mail address is the built-in owner address, so you are let in whatever the Render settings say.',
  settings_user_id: 'Your sign-in id is on the Render list (ADMIN_USER_IDS).',
  settings_email: 'Your verified primary e-mail address is on the Render list (ADMIN_EMAILS).',
  saved_record: 'A saved admin record names you, and the saved list is switched on.',
  none: 'Nothing lets this sign-in open Admin.',
}

const SEVERITY = {
  critical: 'bg-red-500/15 text-red-300 border-red-500/25',
  high: 'bg-orange-500/15 text-orange-300 border-orange-500/25',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
}

const TONE = {
  good: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200',
  warn: 'border-amber-500/25 bg-amber-500/10 text-amber-200',
  bad: 'border-red-500/25 bg-red-500/10 text-red-200',
}

function when(iso) {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

function Chip({ children }) {
  return <code className="rounded-lg border border-border/40 bg-background/50 px-2 py-1 font-mono text-xs text-purple-200 break-all">{children}</code>
}

export default function AdminAccessPage() {
  const [report, setReport] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await fetch('/api/admin/access-report', { cache: 'no-store' })
      const d = await r.json().catch(() => null)
      if (!r.ok || !d || !d.mode || !d.you || !d.list) throw new Error(d?.error || 'The access report could not be loaded.')
      setReport(d)
    } catch (e) {
      setError(e.message || 'The access report could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const mode = report ? (MODES[report.mode] || MODES.list_only_no_settings) : null
  const entries = report?.list?.entries || []
  const findings = report?.findings || []
  const listed = report ? report.settings.user_id_count + report.settings.email_count : 0

  return (
    <div className="space-y-6" data-testid="admin-access-page">
      <AdminSectionHeader
        title="Who can open Admin"
        subtitle="Read-only. This is the answer the app itself gives, using your Render settings and your sign-in. Addresses and ids are partly hidden."
        icon={ShieldCheck}
        right={(
          <Button variant="outline" size="sm" onClick={load} disabled={loading} data-testid="access-refresh" className="rounded-2xl">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="ml-1.5">Check again</span>
          </Button>
        )}
      />

      {error ? (
        <GlassCard className="p-4" data-testid="access-error">
          <div role="alert" className="flex items-start gap-2 text-sm text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        </GlassCard>
      ) : null}

      {!report && loading ? (
        <GlassCard className="p-6 text-sm text-muted-foreground" data-testid="access-loading">
          <Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden="true" /> Checking who can open Admin…
        </GlassCard>
      ) : null}

      {report ? (
        <>
          <GlassCard strong className="p-4" data-testid="access-you">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="h-4 w-4 text-purple-400" aria-hidden="true" />
              <div className="text-sm font-semibold">You</div>
              {report.you.can_open_admin
                ? <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/25">You can open Admin</Badge>
                : <Badge className="bg-red-500/15 text-red-300 border-red-500/25">This sign-in cannot open Admin</Badge>}
            </div>
            <p className="mt-2 text-sm text-muted-foreground" data-testid="access-via">{VIA[report.you.via] || VIA.none}</p>
            <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-xl border border-border/30 bg-background/40 p-3">
                <dt className="text-muted-foreground">Signed in as</dt>
                <dd className="mt-1"><Chip>{report.you.signed_in_as_masked || 'unknown'}</Chip></dd>
              </div>
              <div className="rounded-xl border border-border/30 bg-background/40 p-3">
                <dt className="text-muted-foreground">Primary e-mail address confirmed by the sign-in provider</dt>
                <dd className="mt-1 font-medium" data-testid="access-verified">{report.you.email_verified ? 'Yes' : 'No'}</dd>
              </div>
            </dl>
          </GlassCard>

          <GlassCard className="p-4" data-testid="access-mode">
            <div className="text-sm font-semibold">How access is decided</div>
            <div className={cn('mt-3 rounded-2xl border p-3 text-sm', TONE[mode.tone])}>
              <div className="flex items-start gap-2">
                {mode.tone === 'good' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                <div>
                  <div className="font-semibold" data-testid="access-mode-title">{mode.title}</div>
                  <div className="mt-0.5 text-xs opacity-90">{mode.text}</div>
                </div>
              </div>
            </div>

            <div className="mt-4 text-xs uppercase tracking-wider text-muted-foreground">Always allowed, built in</div>
            {report.settings.built_in_owner_on ? (
              <div className="mt-2" data-testid="access-built-in">
                <div className="flex flex-wrap gap-2">
                  {(report.settings.built_in_owner_masked || []).map((m, i) => <Chip key={`${m}-${i}`}>{m}</Chip>)}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Only this exact address, as the confirmed primary address on a sign-in, is let in whatever the Render settings say. Nobody else is.
                </p>
              </div>
            ) : (
              <p className="mt-2 text-sm text-amber-200" data-testid="access-built-in">Switched off (ADMIN_BUILT_IN_OWNER=off). Only the Render list can open Admin.</p>
            )}

            <div className="mt-4 text-xs uppercase tracking-wider text-muted-foreground">On the Render list ({listed})</div>
            {report.settings.masked.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2" data-testid="access-render-list">
                {report.settings.masked.map((m, i) => <Chip key={`${m}-${i}`}>{m}</Chip>)}
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground" data-testid="access-render-list">Nothing is set.</p>
            )}
            <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border/30 bg-background/40 p-3">
                <span className="text-muted-foreground">First-set-up switch (ADMIN_BOOTSTRAP_ENABLED)</span>
                <Badge className={report.settings.bootstrap_flag_on ? SEVERITY.high : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'}>{report.settings.bootstrap_flag_on ? 'On: remove it' : 'Off'}</Badge>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border/30 bg-background/40 p-3">
                <span className="text-muted-foreground">Saved list switched on (ADMIN_ALLOW_DB_ROSTER)</span>
                <Badge className={report.settings.saved_list_switched_on ? SEVERITY.medium : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'}>{report.settings.saved_list_switched_on ? 'On' : 'Off'}</Badge>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border/30 bg-background/40 p-3">
                <span className="text-muted-foreground">Built-in owner address (ADMIN_BUILT_IN_OWNER)</span>
                <Badge className={report.settings.built_in_owner_on ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : SEVERITY.medium} data-testid="access-built-in-badge">{report.settings.built_in_owner_on ? 'In force' : 'Switched off'}</Badge>
              </div>
            </div>
          </GlassCard>

          <GlassCard className="p-4" data-testid="access-findings">
            <div className="text-sm font-semibold">Things to check</div>
            {findings.length === 0 ? (
              <p className="mt-2 flex items-center gap-2 text-sm text-emerald-300" data-testid="access-no-findings">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Nothing to fix. Only the owner address and the people on the Render list can open Admin.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {findings.map((f, i) => (
                  <li key={i} data-testid="access-finding" className="flex items-start gap-3 rounded-xl border border-border/30 bg-background/40 p-3">
                    <Badge className={cn('shrink-0 capitalize', SEVERITY[f.severity] || SEVERITY.medium)}>{f.severity}</Badge>
                    <span className="text-sm leading-relaxed">{f.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>

          <GlassCard className="p-4" data-testid="access-records">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-purple-400" aria-hidden="true" />
              <div className="text-sm font-semibold">Saved admin records ({entries.length})</div>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              These are kept in the database. They can open Admin only while the saved list is in use; otherwise they are only a record, and they grant nothing.
            </p>
            {entries.length === 0 ? (
              <div className="mt-3"><AdminEmptyState title="No saved admin records" hint="Nothing to clean up." /></div>
            ) : (
              <ul className="mt-3 space-y-2">
                {entries.map((e, i) => (
                  <li key={`${e.user_id_masked}-${i}`} data-testid="access-record" className="rounded-xl border border-border/30 bg-background/40 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Chip>{e.user_id_masked || 'no id'}</Chip>
                      {e.email_masked ? <Chip>{e.email_masked}</Chip> : null}
                      <Badge variant="outline" className="text-muted-foreground">{String(e.role || 'no role').replace('_', ' ')}</Badge>
                      <Badge className={e.grants_access ? SEVERITY.high : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'} data-testid="access-record-grants">
                        {e.grants_access ? 'Can open Admin' : 'Grants nothing'}
                      </Badge>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">{e.note}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground/80">
                      Source: {e.source}{e.created_at ? `, created ${when(e.created_at)}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>

          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="access-footnote">
            To let someone besides you open Admin, edit ADMIN_EMAILS or ADMIN_USER_IDS in the Render settings and redeploy (about six minutes); your own address is built into the code. This page cannot add or remove anyone, on purpose.
            {report.generated_at ? ` Checked ${when(report.generated_at)}.` : ''}
          </p>
        </>
      ) : null}
    </div>
  )
}
