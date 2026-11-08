'use client'
import { useState } from 'react'
import { Sparkles, Loader2, CheckCircle2, Send } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

const COUNTRIES = ['India', 'USA', 'UK', 'UAE', 'Canada', 'Australia', 'Germany', 'Singapore', 'Other']
const EXP = ['0-1 yrs', '1-3 yrs', '3-5 yrs', '5-8 yrs', '8-12 yrs', '12+ yrs']

export function BetaWaitlistForm() {
  const [form, setForm] = useState({ name: '', email: '', role: '', experience: '3-5 yrs', country: 'India', job_seeking: true, resume_uploaded: false, linkedin: '' })
  const [state, setState] = useState('idle') // idle | submitting | success | error
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setState('submitting'); setError('')
    try {
      const referrer = typeof document !== 'undefined' ? document.referrer : ''
      const utm_source = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('utm_source') || ''
      const r = await fetch('/api/beta/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, referrer, utm_source }) })
      const d = await r.json()
      if (!d.ok) { setError(d.reason || 'Something went wrong'); setState('error'); return }
      setState('success')
    } catch (err) { setError('Network error. Please try again.'); setState('error') }
  }

  if (state === 'success') return (
    <div className="text-center py-6">
      <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 grid place-items-center mx-auto mb-3"><CheckCircle2 className="w-7 h-7 text-emerald-400" /></div>
      <div className="font-semibold text-lg">You’re on the list</div>
      <p className="text-sm text-muted-foreground mt-2">We’ll email you an invite at <span className="text-purple-300">{form.email}</span> within 48 hours. Watch your inbox (and spam).</p>
    </div>
  )

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="text-center mb-2"><Sparkles className="w-5 h-5 text-purple-400 mx-auto mb-1" /><div className="font-semibold">Request early access</div><div className="text-xs text-muted-foreground">2 minutes. We reply within 48 hours.</div></div>
      <Input required placeholder="Full name" value={form.name} onChange={e => setForm({...form, name: e.target.value})} className="bg-background/60" />
      <Input required type="email" placeholder="you@company.com" value={form.email} onChange={e => setForm({...form, email: e.target.value})} className="bg-background/60" />
      <Input placeholder="Current role (e.g. Product Manager)" value={form.role} onChange={e => setForm({...form, role: e.target.value})} className="bg-background/60" />
      <div className="grid grid-cols-2 gap-2">
        <select value={form.experience} onChange={e => setForm({...form, experience: e.target.value})} className="h-10 px-3 rounded-xl bg-background/60 border border-border/60 text-sm">{EXP.map(x => <option key={x} value={x}>{x}</option>)}</select>
        <select value={form.country} onChange={e => setForm({...form, country: e.target.value})} className="h-10 px-3 rounded-xl bg-background/60 border border-border/60 text-sm">{COUNTRIES.map(x => <option key={x} value={x}>{x}</option>)}</select>
      </div>
      <Input placeholder="LinkedIn URL (optional)" value={form.linkedin} onChange={e => setForm({...form, linkedin: e.target.value})} className="bg-background/60" />
      <div className="space-y-1 pt-1">
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.job_seeking} onChange={e => setForm({...form, job_seeking: e.target.checked})} /> Actively job seeking</label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.resume_uploaded} onChange={e => setForm({...form, resume_uploaded: e.target.checked})} /> I have a resume ready to upload</label>
      </div>
      {error && <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg p-2">{error}</div>}
      <Button type="submit" disabled={state === 'submitting'} className="w-full bg-purple-500 hover:bg-purple-600 rounded-xl gap-2 h-11">
        {state === 'submitting' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        Request access
      </Button>
      <div className="text-[10px] text-muted-foreground text-center">By continuing you agree to our <a href="/terms" className="underline">Terms</a> and <a href="/privacy" className="underline">Privacy Policy</a>.</div>
    </form>
  )
}
