'use client'
import { useEffect, useState } from 'react'
import { Settings, Info } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'

const SETTINGS = [
  { key: 'ADMIN_USER_IDS', purpose: 'Only to let someone besides the owner into /admin: their Clerk user IDs (comma-separated). The owner address is built in and always allowed. See Admin Access.' },
  { key: 'ADMIN_EMAILS', purpose: 'Only to let someone besides the owner into /admin: their addresses (comma-separated). Counts only if it is the primary address on the account and the sign-in provider has verified it.' },
  { key: 'ADMIN_ALLOW_DB_ROSTER', purpose: 'Leave unset. Only the exact value true lets saved admin records open /admin as well. See Admin Access.' },
  { key: 'ADMIN_BOOTSTRAP_ENABLED', purpose: 'Leave unset. Old first-set-up switch; it can no longer make anyone an admin. See Admin Access.' },
  { key: 'ADMIN_BUILT_IN_OWNER', purpose: 'Leave unset. Only the word off switches the built-in owner address off (break-glass). See Admin Access.' },
  { key: 'OPENAI_API_KEY', purpose: 'OpenAI direct key.' },
  { key: 'GEMINI_API_KEY', purpose: 'Gemini direct key.' },
  { key: 'EMBEDDING_MODEL', purpose: 'Embedding model used by Semantic ATS (default text-embedding-3-small).' },
  { key: 'ADZUNA_APP_ID', purpose: 'Adzuna API app id for job fetching.' },
  { key: 'ADZUNA_APP_KEY', purpose: 'Adzuna API app key.' },
  { key: 'ADZUNA_COUNTRY', purpose: 'Default country code for Adzuna search (default in).' },
  { key: 'CORS_ORIGINS', purpose: 'Explicit CORS origin (default same-origin).' },
  { key: 'MAX_RESUME_BYTES', purpose: 'Upload size cap for resumes (default 5MB).' },
  { key: 'DEFAULT_AI_PROVIDER', purpose: 'Which provider AI service defaults to (openai | gemini).' },
]

export default function SettingsPage() {
  const [envState, setEnvState] = useState({})
  useEffect(() => {
    // We do not expose env values — only whether they are set (via a public probe).
    // Read server health which surfaces configuration flags.
    (async () => {
      try {
        const r = await fetch('/api/admin/system/health')
        if (!r.ok) return
        const d = await r.json()
        const map = {}
        for (const c of (d.components || [])) map[c.component] = c.status
        setEnvState(map)
      } catch {}
    })()
  }, [])

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Settings"
        subtitle="Environment reference — read-only for safety. Edit /app/.env and redeploy to change values."
        icon={Settings}
      />

      <GlassCard strong className="p-4">
        <div className="flex items-start gap-3 mb-4 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25">
          <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs">
            <div className="font-semibold text-amber-300">Settings are managed via environment variables.</div>
            <div className="text-muted-foreground mt-1">This surface is intentionally read-only — we don&apos;t want secrets to be editable from the browser. Update <code className="bg-white/10 px-1 rounded">/app/.env</code> and redeploy.</div>
          </div>
        </div>

        <div className="space-y-1.5">
          {SETTINGS.map(s => (
            <div key={s.key} className="flex items-start gap-3 p-3 rounded-xl bg-background/40 border border-border/30">
              <code className="text-xs font-mono text-purple-300 w-56 shrink-0 break-all">{s.key}</code>
              <div className="text-xs text-muted-foreground flex-1">{s.purpose}</div>
            </div>
          ))}
        </div>
      </GlassCard>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-2">Feature status</div>
        <div className="grid md:grid-cols-2 gap-2">
          {Object.entries(envState).map(([k, v]) => (
            <div key={k} className="flex items-center justify-between p-2 rounded-xl bg-background/40 border border-border/30">
              <div className="text-xs">{k}</div>
              <Badge className={v === 'ok' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : v === 'down' ? 'bg-red-500/15 text-red-300 border-red-500/25' : 'bg-amber-500/15 text-amber-300 border-amber-500/25'}>{v}</Badge>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  )
}
