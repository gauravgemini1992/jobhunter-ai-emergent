'use client'
// Settings → Profile → "Your details": the same details the welcome step asks for, kept up to date by the person themselves.
//
//   - The profile photo is chosen, changed or removed here (ProfilePhotoField: it is kept by Clerk, not in our own database).
//   - Full name and mobile number can be changed here (the server checks them with the same rules as the welcome step).
//   - The offers switch can be turned on or off at any time. Each change is recorded with its date, so "I turned it off" is honoured
//     and provable. Turning it on here is the person's own choice; nothing about it is ticked for them.
//   - The email is the sign-in email and is shown, not edited here (the account section below it handles that).
//   - Terms agreement: shown with its date. It is only ever recorded by the welcome step, never by this card.
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cleanFullName, readProfileInput } from '@/services/users/profile-validation.js'
import { loadProfile, saveDetails, saveOffers } from './profile-api.js'
import { ProfilePhotoField } from './ProfilePhotoField'

function longDate(iso) {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return null
  try { return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) } catch { return d.toDateString() }
}

function formFrom(profile) {
  const hint = profile?.name_suggestion && cleanFullName(profile.name_suggestion).ok ? profile.name_suggestion : ''
  return { full_name: profile?.full_name || hint, phone: profile?.phone || '' }
}

const labelClass = 'text-xs uppercase tracking-[0.18em] text-muted-foreground'

export function YourDetailsCard() {
  const [profile, setProfile] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [form, setForm] = useState({ full_name: '', phone: '' })
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [offersBusy, setOffersBusy] = useState(false)

  const apply = useCallback((next) => {
    setProfile(next)
    setForm(formFrom(next))
    setErrors({})
  }, [])

  const load = useCallback(async () => {
    setLoadFailed(false)
    const res = await loadProfile()
    if (res.ok) apply(res.profile)
    else setLoadFailed(true)
  }, [apply])

  useEffect(() => { load() }, [load])

  // If the welcome step is completed while this card is on screen, show what it saved.
  useEffect(() => {
    const onUpdated = (e) => { if (e?.detail) apply(e.detail) }
    window.addEventListener('ncj:profile-updated', onUpdated)
    return () => window.removeEventListener('ncj:profile-updated', onUpdated)
  }, [apply])

  if (loadFailed) {
    return (
      <section data-testid="your-details" className="mb-8 rounded-2xl border border-border/40 bg-background/40 p-5">
        <h4 className="text-sm font-semibold">Your details</h4>
        <p role="alert" className="mt-1 text-sm text-muted-foreground">We could not load your details just now.</p>
        <Button type="button" variant="outline" size="sm" onClick={load} className="mt-3 rounded-2xl">Try again</Button>
      </section>
    )
  }

  if (!profile) {
    return (
      <section data-testid="your-details" aria-busy="true" className="mb-8 rounded-2xl border border-border/40 bg-background/40 p-5">
        <h4 className="text-sm font-semibold">Your details</h4>
        <div className="mt-4 space-y-3" aria-hidden="true">
          <div className="h-9 w-full animate-pulse rounded-2xl bg-muted/40" />
          <div className="h-9 w-full animate-pulse rounded-2xl bg-muted/40" />
        </div>
      </section>
    )
  }

  const check = readProfileInput(form, { detailsOnly: true })
  const dirty = !check.ok || check.value.full_name !== profile.full_name || check.value.phone !== profile.phone
  const offersOn = profile.offers?.granted === true
  const offersDate = longDate(profile.offers?.at)
  const termsDate = longDate(profile.terms?.accepted_at)

  const change = (patch) => {
    setForm((f) => ({ ...f, ...patch }))
    const touched = Object.keys(patch)
    if (touched.some((k) => errors[k])) setErrors((e) => { const next = { ...e }; for (const k of touched) delete next[k]; return next })
  }

  const onSave = async (e) => {
    e.preventDefault()
    if (saving) return
    const result = readProfileInput(form, { detailsOnly: true })
    if (!result.ok) { setErrors(result.errors); return }
    setErrors({})
    setSaving(true)
    const res = await saveDetails(form)
    setSaving(false)
    if (res.ok) { apply(res.profile); toast.success('Your details are saved.'); return }
    if (res.errors) { setErrors(res.errors); return }
    toast.error('We could not save your details just now. Please try again.')
  }

  const onToggleOffers = async (next) => {
    if (offersBusy) return
    const before = profile
    setProfile((p) => ({ ...p, offers: { ...p.offers, granted: next } })) // shown at once; put back if saving fails
    setOffersBusy(true)
    const res = await saveOffers(next)
    setOffersBusy(false)
    if (res.ok) {
      setProfile((p) => ({ ...p, offers: res.profile.offers }))
      toast.success(next ? 'You will get occasional offers and product news by email.' : 'Offers and product news by email are switched off.')
      return
    }
    setProfile(before)
    toast.error('We could not save that just now. Please try again.')
  }

  return (
    <section data-testid="your-details" aria-labelledby="your-details-heading" className="mb-8 rounded-2xl border border-border/40 bg-background/40 p-5">
      <h4 id="your-details-heading" className="text-sm font-semibold">Your details</h4>
      <p className="mt-1 text-sm text-muted-foreground">What we keep about you. You can change your photo, name and mobile number here.</p>

      <div className="mt-4">
        <ProfilePhotoField name={profile.full_name || form.full_name} />
      </div>

      <form noValidate onSubmit={onSave} className="mt-5 space-y-4">
        <div>
          <div className={labelClass}>Email</div>
          <div data-testid="your-details-email" className="mt-1.5 text-sm text-foreground/90 break-all">{profile.email || 'Not available'}</div>
          <p className="mt-1 text-xs text-muted-foreground">This is the email you sign in with. You can change it in the account section below.</p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="details-name" className={labelClass}>Full name</label>
            <Input
              id="details-name"
              value={form.full_name}
              onChange={(e) => change({ full_name: e.target.value })}
              autoComplete="name"
              maxLength={100}
              aria-invalid={errors.full_name ? 'true' : undefined}
              aria-describedby={errors.full_name ? 'details-name-error' : undefined}
              className="mt-1.5 h-10 rounded-2xl"
            />
            {errors.full_name ? <p id="details-name-error" role="alert" className="mt-1.5 text-xs leading-relaxed text-destructive">{errors.full_name}</p> : null}
          </div>
          <div>
            <label htmlFor="details-phone" className={labelClass}>Mobile number</label>
            <Input
              id="details-phone"
              type="tel"
              inputMode="tel"
              value={form.phone}
              onChange={(e) => change({ phone: e.target.value })}
              autoComplete="tel"
              maxLength={30}
              placeholder="+91 98765 43210"
              aria-required="true"
              aria-invalid={errors.phone ? 'true' : undefined}
              aria-describedby={errors.phone ? 'details-phone-error' : 'details-phone-hint'}
              className="mt-1.5 h-10 rounded-2xl"
            />
            {errors.phone
              ? <p id="details-phone-error" role="alert" className="mt-1.5 text-xs leading-relaxed text-destructive">{errors.phone}</p>
              : <p id="details-phone-hint" className="mt-1.5 text-xs leading-relaxed text-muted-foreground">With the country code. Only used to reach you about your account, or if you ask us to.</p>}
          </div>
        </div>
        {errors._form ? <p role="alert" className="text-xs text-destructive">{errors._form}</p> : null}

        <Button type="submit" disabled={saving || !dirty} className="rounded-2xl bg-purple-500 hover:bg-purple-600">
          {saving ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Saving…</> : 'Save details'}
        </Button>
      </form>

      <div className="mt-5 flex items-start justify-between gap-4 border-t border-white/[0.06] pt-4">
        <div className="min-w-0">
          <label htmlFor="details-offers" className="text-sm font-medium">Offers and product news by email</label>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Occasional offers and product news. It is optional, and you can turn it off at any time. Reminders and account emails are separate and are not affected.
          </p>
          <p data-testid="your-details-offers-note" className="mt-1 text-xs text-muted-foreground">
            {profile.offers?.at ? `You said ${offersOn ? 'yes' : 'no'} on ${offersDate}.` : 'You have not answered this yet.'}
          </p>
        </div>
        <Switch
          id="details-offers"
          checked={offersOn}
          disabled={offersBusy}
          onCheckedChange={onToggleOffers}
          aria-label="Send me offers and product news by email"
          className="mt-0.5 data-[state=checked]:bg-purple-500"
        />
      </div>

      <p data-testid="your-details-terms" className="mt-4 border-t border-white/[0.06] pt-4 text-xs leading-relaxed text-muted-foreground">
        {profile.terms?.accepted && termsDate
          ? <>You agreed to the <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">Privacy Policy</a> on {termsDate}.</>
          : <>You have not yet agreed to the current <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">Privacy Policy</a>. We will ask you the next time you open the app.</>}
      </p>
    </section>
  )
}
