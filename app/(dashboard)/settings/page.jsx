'use client'
import { useUser, useClerk } from '@clerk/nextjs'
import { UserProfile } from '@clerk/nextjs'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import { Sun, Moon, Sparkles, Bell, Key, User, Compass, RotateCcw, Target, TrendingUp, TrendingDown, CreditCard } from 'lucide-react'
import BillingSection from '@/components/billing/BillingSection'
import { cn } from '@/packages/utils/cn'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { replayNovaTour } from '@/packages/ui/nova/GuidedTour'
import { YourDetailsCard } from '@/packages/ui/welcome/YourDetailsCard'

export default function SettingsPage() {
  const { user } = useUser()
  const clerk = useClerk()
  const { theme, setTheme } = useTheme()
  const [prefs, setPrefs] = useState({ default_provider: 'openai', notifications: { email: true, product: true, email_categories: { application_reminders: true, interview_reminders: true, offer_reminders: true } } })
  const [tab, setTab] = useState('profile')

  // Deep-link support — Nova and the dashboard link here with ?tab=career-profile.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab')
    if (t) setTab(t)
  }, [])

  useEffect(() => { (async () => {
    const r = await fetch('/api/settings/preferences'); const d = await r.json()
    if (r.ok && d) setPrefs(p => ({ ...p, ...d }))
  })() }, [])

  // ---- Career Profile: reuses the existing career_profile store + /api/nova/context
  // for strengths/gaps. No new profile system, no new analysis engine. ----
  const [careerProfile, setCareerProfile] = useState(null)
  const [careerCtx, setCareerCtx] = useState(null)
  const [careerLoading, setCareerLoading] = useState(true)
  const [careerSaving, setCareerSaving] = useState(false)
  const [draft, setDraft] = useState({ target_role: '', seniority: '', industries: [], career_goal: '', location: '', work_mode: '' })
  const [taxonomy, setTaxonomy] = useState({ industries: [], seniorities: [] })

  useEffect(() => {
    if (tab !== 'career-profile') return
    let cancelled = false
    ;(async () => {
      setCareerLoading(true)
      const [p, c, t] = await Promise.all([
        fetch('/api/career-profile', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/nova/context', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/resume/templates', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
      ])
      if (cancelled) return
      setCareerProfile(p || null)
      setCareerCtx(c?.context || null)
      setTaxonomy({ industries: t?.industries || [], seniorities: t?.seniorities || [] })
      setDraft({
        target_role: p?.target_role || '',
        seniority: p?.seniority || '',
        industries: p?.industries || p?.preferred_industries || [],
        career_goal: p?.career_goal || '',
        location: p?.location || '',
        work_mode: p?.work_mode || '',
      })
      setCareerLoading(false)
    })()
    return () => { cancelled = true }
  }, [tab])

  const saveCareerProfile = async () => {
    setCareerSaving(true)
    try {
      const body = { ...draft }
      if (!body.work_mode) delete body.work_mode
      const r = await fetch('/api/career-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json()
      if (!r.ok) { toast.error(d?.error || 'Could not save your career profile'); return }
      setCareerProfile(d)
      toast.success('Career profile updated — Nova will use this right away.')
    } finally { setCareerSaving(false) }
  }

  const toggleIndustry = (name) => {
    setDraft(d => {
      const has = d.industries.includes(name)
      const industries = has ? d.industries.filter(i => i !== name) : [...d.industries, name].slice(-5)
      return { ...d, industries }
    })
  }

  const savePrefs = async (patch) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    await fetch('/api/settings/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) })
    toast.success('Preferences saved')
  }

  // v3.1.9 — Notifications & Reminders Delivery. A category with no stored
  // value yet (every existing preferences document predates this field)
  // reads as enabled — matches the server-side default in
  // email-delivery.service.js so the toggle never shows "off" for
  // something that is, in fact, currently being emailed.
  const emailCategoryOn = (key) => prefs.notifications?.email_categories?.[key] !== false
  const toggleEmailCategory = (key) => savePrefs({
    notifications: {
      ...prefs.notifications,
      email_categories: { ...prefs.notifications?.email_categories, [key]: !emailCategoryOn(key) },
    },
  })

  const openSecurity = () => {
    try {
      if (typeof clerk?.openUserProfile === 'function') { clerk.openUserProfile({ __experimental_startPath: '/security' }); return }
    } catch { /* fall through to the old behaviour */ }
    setTab('profile') // Clerk's window is not available: the account box in Profile is the next best place
  }

  const tabs = [
    { key: 'profile',        label: 'Profile',        icon: User },
    { key: 'career-profile', label: 'Career Profile', icon: Target },
    { key: 'appearance',     label: 'Appearance',     icon: Sun },
    { key: 'ai',            label: 'AI Provider',   icon: Sparkles },
    { key: 'notifications', label: 'Notifications', icon: Bell },
    { key: 'billing',       label: 'Billing',       icon: CreditCard },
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

      {/* minmax(0, 1fr), not 1fr: a plain 1fr column refuses to be narrower than its widest content, and Clerk's account box is a fixed
          880px wide, so on a laptop-sized window the whole right-hand panel was pushed past the edge and clipped (the mobile number
          box, the offers switch and Clerk's "Update profile" button were out of reach). min-w-0 lets the panel shrink to fit. */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-4">
        <GlassCard className="p-3">
          <nav className="flex flex-col gap-1">
            {tabs.map(t => { const Icon = t.icon; return (
              <button key={t.key} onClick={() => setTab(t.key)} className={cn('flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm text-left', tab === t.key ? 'bg-purple-500/15 text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-white/5')}>
                <Icon className="w-4 h-4" /> {t.label}
              </button>
            )})}
          </nav>
        </GlassCard>

        <GlassCard className="p-6 min-h-[500px] min-w-0">
          {tab === 'profile' && (
            <div>
              <h3 className="font-semibold mb-4">Profile</h3>
              <YourDetailsCard />
              <h4 className="text-sm font-semibold mb-3">Sign-in and account</h4>
              {/* ncj-clerk-profile: see app/globals.css, which makes Clerk's fixed-size box fit the panel it is in. */}
              <div className="ncj-clerk-profile">
                <UserProfile appearance={{ elements: { rootBox: 'w-full', card: 'shadow-none bg-transparent border-0', navbar: 'hidden' } }} />
              </div>
            </div>
          )}
          {tab === 'career-profile' && (
            <div>
              <h3 className="font-semibold mb-1">Career Profile</h3>
              <p className="text-sm text-muted-foreground mb-5">What NotCookedJobs currently knows about you — Nova, job matching and your roadmap all read from this. Reused everywhere, stored once.</p>

              {careerLoading ? (
                <div className="text-sm text-muted-foreground">Loading your career profile…</div>
              ) : (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Target role</label>
                      <Input
                        className="mt-1.5"
                        placeholder="e.g. Product Manager"
                        value={draft.target_role}
                        onChange={(e) => setDraft(d => ({ ...d, target_role: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Career level</label>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {(taxonomy.seniorities.length ? taxonomy.seniorities : ['junior', 'mid', 'senior', 'lead', 'principal', 'executive']).map(s => (
                          <button
                            key={s} type="button"
                            onClick={() => setDraft(d => ({ ...d, seniority: d.seniority === s ? '' : s }))}
                            className={cn('px-3 py-1.5 rounded-full text-xs border capitalize', draft.seniority === s ? 'border-purple-500 bg-purple-500/15 text-foreground' : 'border-border/60 text-muted-foreground hover:border-border')}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Target industries <span className="normal-case text-muted-foreground/70">(up to 5)</span></label>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {(taxonomy.industries.length ? taxonomy.industries : ['Technology', 'Product', 'Sales', 'Finance', 'Healthcare']).map(i => (
                        <button
                          key={i} type="button"
                          onClick={() => toggleIndustry(i)}
                          className={cn('px-3 py-1.5 rounded-full text-xs border', draft.industries.includes(i) ? 'border-purple-500 bg-purple-500/15 text-foreground' : 'border-border/60 text-muted-foreground hover:border-border')}
                        >
                          {i}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Preferred location <span className="normal-case text-muted-foreground/70">(optional)</span></label>
                      <Input
                        className="mt-1.5"
                        placeholder="e.g. Bengaluru, India"
                        value={draft.location}
                        onChange={(e) => setDraft(d => ({ ...d, location: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Work mode <span className="normal-case text-muted-foreground/70">(optional)</span></label>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {['remote', 'hybrid', 'onsite'].map(m => (
                          <button
                            key={m} type="button"
                            onClick={() => setDraft(d => ({ ...d, work_mode: d.work_mode === m ? '' : m }))}
                            className={cn('px-3 py-1.5 rounded-full text-xs border capitalize', draft.work_mode === m ? 'border-purple-500 bg-purple-500/15 text-foreground' : 'border-border/60 text-muted-foreground hover:border-border')}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Career goal <span className="normal-case text-muted-foreground/70">(optional, one or two sentences)</span></label>
                    <Textarea
                      className="mt-1.5"
                      rows={3}
                      placeholder="e.g. Move from IC engineering into a Product Manager role within 12 months"
                      value={draft.career_goal}
                      onChange={(e) => setDraft(d => ({ ...d, career_goal: e.target.value }))}
                    />
                  </div>

                  <Button onClick={saveCareerProfile} disabled={careerSaving || !draft.target_role} className="bg-purple-500 hover:bg-purple-600 rounded-2xl">
                    {careerSaving ? 'Saving…' : 'Save career profile'}
                  </Button>

                  {/* Strengths / gaps — read from the existing Nova context engine, not a new analysis */}
                  <div className="pt-5 border-t border-white/[0.06]">
                    <h4 className="font-semibold text-sm mb-3">What Nova has learned so far</h4>
                    {!careerCtx?.resume ? (
                      <p className="text-sm text-muted-foreground">Upload a resume to unlock strengths and gap analysis here.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-4">
                          <div className="flex items-center gap-2 text-emerald-300 text-xs uppercase tracking-[0.18em] mb-2"><TrendingUp className="w-3.5 h-3.5" /> Strengths</div>
                          {careerCtx?.skills?.improving?.length ? (
                            <ul className="text-sm space-y-1 text-foreground/85">
                              {careerCtx.skills.improving.slice(0, 5).map(s => <li key={s}>· {s}</li>)}
                            </ul>
                          ) : <p className="text-sm text-muted-foreground">No strengths identified yet from your resume analysis.</p>}
                        </div>
                        <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4">
                          <div className="flex items-center gap-2 text-amber-300 text-xs uppercase tracking-[0.18em] mb-2"><TrendingDown className="w-3.5 h-3.5" /> Areas to improve</div>
                          {careerCtx?.skills?.missing?.length ? (
                            <ul className="text-sm space-y-1 text-foreground/85">
                              {careerCtx.skills.missing.slice(0, 5).map(s => <li key={s}>· {s}</li>)}
                            </ul>
                          ) : <p className="text-sm text-muted-foreground">No gaps identified yet — run an ATS check against a real job description for a sharper read.</p>}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {tab === 'appearance' && (
            <div>
              <h3 className="font-semibold mb-4">Appearance</h3>
              <p className="text-sm text-muted-foreground mb-4">Choose how Not Cooked Jobs looks.</p>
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

              {/* v3.1.9 — Notifications & Reminders Delivery. These control the
                  EMAIL channel only — in-app notifications for the same events
                  always still appear in the bell above. Disabled entirely
                  (grayed out, non-interactive) whenever the master "Email
                  updates" switch above is off, since email.email===false
                  already suppresses every category server-side regardless of
                  these per-category values. */}
              <div className="mt-6 pt-5 border-t border-white/[0.06]">
                <div className="text-sm font-medium mb-0.5">Reminders & alerts by email</div>
                <p className="text-xs text-muted-foreground mb-3">Sent only when there&apos;s something time-sensitive: a follow-up is due, an interview is coming up, or an offer&apos;s response window is closing.</p>
                <div className="space-y-3">
                  {[
                    { k: 'application_reminders', label: 'Application follow-ups', desc: 'Status checks, recruiter follow-ups, and other application reminders' },
                    { k: 'interview_reminders', label: 'Interview prep', desc: 'Reminders ahead of an upcoming interview stage' },
                    { k: 'offer_reminders', label: 'Offer reminders', desc: 'New offers, and offers whose response window is closing' },
                  ].map(o => {
                    const masterOff = prefs.notifications?.email === false
                    const on = emailCategoryOn(o.k)
                    return (
                      <div key={o.k} className={cn('flex items-center justify-between p-4 rounded-2xl bg-background/40 border border-border/40', masterOff && 'opacity-50')}>
                        <div><div className="font-medium text-sm">{o.label}</div><div className="text-xs text-muted-foreground">{o.desc}</div></div>
                        <button
                          disabled={masterOff}
                          onClick={() => toggleEmailCategory(o.k)}
                          className={cn('w-11 h-6 rounded-full transition-colors', on && !masterOff ? 'bg-purple-500' : 'bg-secondary', masterOff && 'cursor-not-allowed')}
                        >
                          <span className={cn('block w-5 h-5 rounded-full bg-white transition-transform', on && !masterOff ? 'translate-x-5' : 'translate-x-0.5')} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Offers and promotional email is its own, recorded choice (users.offers_consent), kept in Profile → Your details.
                  The switches above do not control it. */}
              <div className="mt-6 pt-5 border-t border-white/[0.06]" data-testid="offers-pointer">
                <div className="text-sm font-medium mb-0.5">Offers and product news by email</div>
                <p className="text-xs text-muted-foreground mb-3">This is a separate choice that you make yourself, and it is recorded with its date. The switches above do not change it. You can turn it on or off at any time under Your details in Profile.</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setTab('profile')} className="rounded-2xl">Open Your details</Button>
              </div>
            </div>
          )}
          {tab === 'billing' && <BillingSection />}
          {tab === 'security' && (
            <div>
              <h3 className="font-semibold mb-2">Security</h3>
              <p className="text-sm text-muted-foreground mb-4">Change your password and see the devices you are signed in on. This opens your sign-in settings in a small window on top of this page.</p>
              {/* Clerk's own Security page. The account box in Profile hides Clerk's menu (navbar: 'hidden'), so its Security page cannot be reached from
                  there; this opens Clerk's window straight on it. __experimental_startPath is Clerk's way to choose the page; if a Clerk version ignores it,
                  the window still opens with its own menu (Profile and Security) and one click gets there. */}
              <Button data-testid="security-open" onClick={openSecurity} className="bg-purple-500 hover:bg-purple-600 rounded-2xl">Open Security Settings</Button>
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
                <p className="text-sm text-muted-foreground mt-0.5">Take Nova&apos;s 12-step guided walkthrough of the entire platform again — anytime you want a refresher.</p>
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
