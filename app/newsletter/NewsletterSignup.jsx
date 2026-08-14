'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { Mail, ArrowRight } from 'lucide-react'

export function NewsletterSignup() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (!email || !email.includes('@')) { toast.error('Please enter a valid email.'); return }
    setBusy(true)
    try {
      // Reuse the waitlist endpoint with a source tag — provider-agnostic.
      const r = await fetch('/api/beta/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, source: 'newsletter', role: null }) })
      if (!r.ok && r.status !== 409) throw new Error('Signup failed')
      setOk(true); toast.success('You\'re on the list. First edition drops Sunday.')
    } catch (_) { toast.error('Something went wrong. Please try again.') }
    finally { setBusy(false) }
  }

  if (ok) {
    return (
      <div className="rounded-3xl border border-primary/25 bg-primary/[0.06] p-6 mt-2">
        <div className="text-[13px] uppercase tracking-[0.22em] text-primary">Subscribed</div>
        <p className="mt-2 text-[14px] text-foreground/90">Welcome to <em>The Career Signal</em>. First edition arrives Sunday.</p>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="mt-2 flex flex-col sm:flex-row gap-3 rounded-3xl border border-white/[0.06] bg-white/[0.03] p-4">
      <div className="flex-1 flex items-center gap-3 px-4">
        <Mail className="h-4 w-4 text-muted-foreground" />
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com" autoComplete="email"
          className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-muted-foreground py-3" required />
      </div>
      <button disabled={busy} type="submit"
        className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] text-[#1A1200] px-5 py-3 text-[13px] font-semibold tracking-tight shadow-[0_0_18px_rgba(245,201,123,0.35)] disabled:opacity-60">
        {busy ? 'Subscribing…' : 'Subscribe'} <ArrowRight className="h-4 w-4" />
      </button>
    </form>
  )
}
