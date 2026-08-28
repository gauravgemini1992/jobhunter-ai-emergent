'use client'
import { useUser } from '@clerk/nextjs'
import { UserProfile } from '@clerk/nextjs'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import { Sun, Moon, Sparkles, Bell, Key, User, Compass, RotateCcw } from 'lucide-react'
import { cn } from '@/packages/utils/cn'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { replayNovaTour } from '@/packages/ui/nova/GuidedTour'

export default function SettingsPage() {
  const { user } = useUser()
  const { theme, setTheme } = useTheme()
  const [prefs, setPrefs] = useState({ default_provider: 'openai', notifications: { email: true, product: true } })
  const [tab, setTab] = useState('profile')

  useEffect(() => { (async () => {
    const r = await fetch('/api/settings/preferences'); const d = await r.json()
    if (r.ok && d) setPrefs(p => ({ ...p, ...d }))
  })() }, [])

  const savePrefs = async (patch) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    await fetch('/api/settings/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) })
    toast.success('Preferences saved')
  }

  const tabs = [
    { key: 'profile',       label: 'Profile',       icon: User },
    { key: 'appearance',    label: 'Appearance',    icon: Sun },
    { key: 'ai',            label: 'AI Provider',   icon: Sparkles },
    { key: 'notifications', label: 'Notifications', icon: Bell },
    { key: 'security',      label: 'Security',      icon: Key },
  ]

  return (
    <Room tone="settings">
      <RoomHeader
        chapterN="10"
        chapterTitle="Settings"
        title="Tune the"
        emphasis="operating system."
        narrator="Everything about your account, appearance, AI provider and notifications."
        tone="gold"
      />

      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4">
        <GlassCard className="p-3">
          <nav className="flex flex-col gap-1">
            {tabs.map(t => { const Icon = t.icon; return (
              <button key={t.key} onClick={() => setTab(t.key)} className={cn('flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm text-left', tab === t.key ? 'bg-purple-500/15 text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-white/5')}>
                <Icon className="w-4 h-4" /> {t.label}
              </button>
            )})}
          </nav>
        </GlassCard>

        <GlassCard className="p-6 min-h-[500px]">
          {tab === 'profile' && (
            <div>
              <h3 className="font-semibold mb-4">Profile</h3>
              <UserProfile appearance={{ elements: { rootBox: 'w-full', card: 'shadow-none bg-transparent border-0', navbar: 'hidden' } }} />
            </div>
          )}
          {tab === 'appearance' && (
            <div>
              <h3 className="font-semibold mb-4">Appearance</h3>
              <p className="text-sm text-muted-foreground mb-4">Choose how JobHunter AI looks.</p>
              <div className="flex gap-3">
                {[{ v: 'dark', icon: Moon, label: 'Dark' }, { v: 'light', icon: Sun, label: 'Light' }].map(o => { const Icon = o.icon; return (
                  <button key={o.v} onClick={() => setTheme(o.v)} className={cn('flex-1 md:flex-none p-4 rounded-2xl border-2 flex items-center gap-3 min-w-[140px]', theme === o.v ? 'border-purple-500 bg-purple-500/10' : 'border-border/60 bg-background/40 hover:border-border')}>
                    <Icon className="w-5 h-5" /> <div className="font-medium">{o.label}</div>
                  </button>
                )})}
              </div>
            </div>
          )}
          {tab === 'ai' && (
            <div>
              <h3 className="font-semibold mb-2">Default AI Provider</h3>
              <p className="text-sm text-muted-foreground mb-4">Used for resume analysis, ATS scoring, coach chat and company research.</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  { v: 'openai', name: 'OpenAI', model: 'gpt-4o-mini', desc: 'Fast, cost-effective, great JSON' },
                  { v: 'gemini', name: 'Gemini', model: 'gemini-2.0-flash', desc: 'Latest Google model, huge context' },
                ].map(p => (
                  <button key={p.v} onClick={() => savePrefs({ default_provider: p.v })} className={cn('p-4 rounded-2xl border-2 text-left', prefs.default_provider === p.v ? 'border-purple-500 bg-purple-500/10' : 'border-border/60 bg-background/40 hover:border-border')}>
                    <div className="flex items-center justify-between mb-1"><div className="font-semibold">{p.name}</div>{prefs.default_provider === p.v && <Badge className="bg-purple-500 text-white border-0">Active</Badge>}</div>
                    <div className="text-xs text-muted-foreground">{p.model} · {p.desc}</div>
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground mt-4">Note: The default provider preference here is stored on your account. The environment default is currently <span className="font-mono">{process.env.NEXT_PUBLIC_DEFAULT_AI_PROVIDER || 'openai'}</span>.</p>
            </div>
          )}
          {tab === 'notifications' && (
            <div>
              <h3 className="font-semibold mb-4">Notifications</h3>
              <div className="space-y-3">
                {[
                  { k: 'email', label: 'Email updates', desc: 'Weekly digest of career insights' },
                  { k: 'product', label: 'Product news', desc: 'New features & tips' },
                ].map(o => (
                  <div key={o.k} className="flex items-center justify-between p-4 rounded-2xl bg-background/40 border border-border/40">
                    <div><div className="font-medium text-sm">{o.label}</div><div className="text-xs text-muted-foreground">{o.desc}</div></div>
                    <button onClick={() => savePrefs({ notifications: { ...prefs.notifications, [o.k]: !prefs.notifications?.[o.k] } })} className={cn('w-11 h-6 rounded-full transition-colors', prefs.notifications?.[o.k] ? 'bg-purple-500' : 'bg-secondary')}>
                      <span className={cn('block w-5 h-5 rounded-full bg-white transition-transform', prefs.notifications?.[o.k] ? 'translate-x-5' : 'translate-x-0.5')} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {tab === 'security' && (
            <div>
              <h3 className="font-semibold mb-2">Security</h3>
              <p className="text-sm text-muted-foreground mb-4">Manage your password, connected accounts and active sessions via your Clerk profile.</p>
              <Button onClick={() => setTab('profile')} className="bg-purple-500 hover:bg-purple-600 rounded-2xl">Open Security Settings</Button>
            </div>
          )}

          {/* v4.1 Nova V3 · Batch 1 — Replay Guided Tour from Settings (Help surface) */}
          <div className="mt-8 pt-6 border-t border-white/[0.06]">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
                <Compass className="w-4 h-4" />
              </div>
              <div className="flex-1">
                <div className="font-semibold">Guided tour</div>
                <p className="text-sm text-muted-foreground mt-0.5">Take Nova's 12-step guided walkthrough of the entire platform again — anytime you want a refresher.</p>
              </div>
              <Button
                onClick={() => { replayNovaTour('dashboard-v3'); toast.success('Nova is starting the tour again.') }}
                variant="outline"
                className="rounded-2xl gap-2"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Replay tour
              </Button>
            </div>
          </div>
        </GlassCard>
      </div>
    </Room>
  )
}
