'use client'
// The welcome step: asked once of everyone who signs in, before they use the app.
//
//   - Full name (required), mobile number (optional), a Terms and Privacy tick (required), and an optional offers tick that is
//     NEVER pre-ticked. What is recorded with each answer is described in services/users/user-profile.service.js.
//   - It opens only if the server says this person still owes it (a new person, someone who signed up before it existed, or
//     anyone after the Terms change). Opening the app is also what records the visit (GET /api/me/profile), so this component
//     is mounted once, in the dashboard layout.
//   - It fails OPEN. If the request fails or hangs, nothing is shown and nobody is locked out. If saving fails, the person can
//     try again or carry on for this page view; it comes back next time.
//   - Order on a first visit: this comes FIRST (the Terms are agreed to before anything else is collected or shown), then the
//     opening animation (BootSequence), then the guided tour. The shared signal in welcome-state.js is how those two know to wait.
import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { SignOutButton } from '@clerk/nextjs'
import { Loader2, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { cleanFullName, readProfileInput } from '@/services/users/profile-validation.js'
import { TERMS_WORDING, OFFERS_WORDING, OFFERS_DEFAULT_TICKED } from '@/services/users/consent-wording.js'
import { loadProfile, saveWelcome } from './profile-api.js'
import { splitForLinks } from './wording-links.js'
import { setWelcomeState } from './welcome-state.js'

const TERMS_LINKS = [
  { label: 'Terms of Service', href: '/terms' },
  { label: 'Privacy Policy', href: '/privacy' },
]

function Field({ id, label, optional, hint, error, children }) {
  return (
    <div>
      <label htmlFor={id} className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
        {label}
        {optional ? <span className="ml-1.5 normal-case tracking-normal text-muted-foreground/70">(optional)</span> : null}
      </label>
      <div className="mt-1.5">{children}</div>
      {hint && !error ? <p id={`${id}-hint`} className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
      {error ? <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs leading-relaxed text-destructive">{error}</p> : null}
    </div>
  )
}

export function WelcomeGate() {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ full_name: '', phone: '', accept_terms: false, offers_opt_in: OFFERS_DEFAULT_TICKED })
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const nameRef = useRef(null)
  const phoneRef = useRef(null)
  const termsRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const res = await loadProfile()
      if (cancelled) return
      const profile = res.ok ? res.profile : null
      if (!profile || !profile.needs_welcome) { setWelcomeState('clear'); return } // fail open: no answer, or nothing owed
      const suggestion = profile.name_suggestion && cleanFullName(profile.name_suggestion).ok ? profile.name_suggestion : ''
      setForm({
        full_name: suggestion,
        phone: profile.phone || '',
        accept_terms: false,
        // A person's own earlier answer is kept; the box is never ticked for them.
        offers_opt_in: profile.offers?.at ? profile.offers.granted === true : OFFERS_DEFAULT_TICKED,
      })
      setOpen(true)
      setWelcomeState('open')
    })()
    return () => { cancelled = true }
  }, [])

  const change = (patch) => {
    setForm((f) => ({ ...f, ...patch }))
    setSaveFailed(false)
    const touched = Object.keys(patch)
    if (touched.some((k) => errors[k])) setErrors((e) => { const next = { ...e }; for (const k of touched) delete next[k]; return next })
  }

  const focusFirstProblem = (problems) => {
    if (problems.full_name) nameRef.current?.focus()
    else if (problems.phone) phoneRef.current?.focus()
    else if (problems.accept_terms) termsRef.current?.focus()
  }

  const finish = (profile) => {
    setOpen(false)
    setWelcomeState('clear')
    try { window.dispatchEvent(new CustomEvent('ncj:profile-updated', { detail: profile })) } catch { /* not important */ }
  }

  // The "try again later" way out. It lasts for this page view only: the step comes back the next time the app opens.
  const putOff = () => {
    setOpen(false)
    setWelcomeState('clear')
  }

  const onSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    setSaveFailed(false)
    const check = readProfileInput(form)
    if (!check.ok) { setErrors(check.errors); focusFirstProblem(check.errors); return }
    setErrors({})
    setSaving(true)
    const res = await saveWelcome(form)
    setSaving(false)
    if (res.ok) { finish(res.profile); return }
    if (res.errors) { setErrors(res.errors); focusFirstProblem(res.errors); return }
    setSaveFailed(true)
  }

  if (!open) return null

  const termsParts = splitForLinks(TERMS_WORDING, TERMS_LINKS)

  return (
    // No onOpenChange: the person cannot close this by pressing Escape or clicking outside. They finish it, put it off after a
    // failure, or sign out.
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          data-testid="welcome-gate"
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-[111] max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-border bg-card p-5 text-card-foreground shadow-2xl outline-none duration-200 sm:p-7 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]"
        >
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary/15 text-primary">
              <UserRound className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold leading-tight">Before you start</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Tell us what to call you. It takes about ten seconds, and you will only see this once.
              </Dialog.Description>
            </div>
          </div>

          <form noValidate onSubmit={onSubmit} className="mt-5 space-y-4">
            <Field id="welcome-name" label="Full name" error={errors.full_name}>
              <Input
                id="welcome-name"
                ref={nameRef}
                value={form.full_name}
                onChange={(e) => change({ full_name: e.target.value })}
                autoComplete="name"
                maxLength={100}
                placeholder="Your full name"
                aria-required="true"
                aria-invalid={errors.full_name ? 'true' : undefined}
                aria-describedby={errors.full_name ? 'welcome-name-error' : undefined}
                className="h-11 rounded-2xl"
              />
            </Field>

            <Field
              id="welcome-phone"
              label="Mobile number"
              optional
              hint="With the country code, for example +91 98765 43210. We only use it to reach you about your account, or if you ask us to."
              error={errors.phone}
            >
              <Input
                id="welcome-phone"
                ref={phoneRef}
                type="tel"
                inputMode="tel"
                value={form.phone}
                onChange={(e) => change({ phone: e.target.value })}
                autoComplete="tel"
                maxLength={30}
                placeholder="+91 98765 43210"
                aria-invalid={errors.phone ? 'true' : undefined}
                aria-describedby={errors.phone ? 'welcome-phone-error' : 'welcome-phone-hint'}
                className="h-11 rounded-2xl"
              />
            </Field>

            <div className="space-y-3 pt-1">
              <div>
                <div className="flex items-start gap-3">
                  <Checkbox
                    id="welcome-terms"
                    ref={termsRef}
                    checked={form.accept_terms}
                    onCheckedChange={(v) => change({ accept_terms: v === true })}
                    aria-required="true"
                    aria-invalid={errors.accept_terms ? 'true' : undefined}
                    aria-describedby={errors.accept_terms ? 'welcome-terms-error' : undefined}
                    className="mt-0.5 h-5 w-5 rounded-[5px]"
                  />
                  <label htmlFor="welcome-terms" className="text-sm leading-snug text-foreground/90">
                    {termsParts.map((p, i) => (p.href
                      ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:opacity-90">{p.text}</a>
                      : <span key={i}>{p.text}</span>))}
                    <span className="sr-only"> Required.</span>
                  </label>
                </div>
                {errors.accept_terms ? <p id="welcome-terms-error" role="alert" className="mt-1.5 pl-8 text-xs leading-relaxed text-destructive">{errors.accept_terms}</p> : null}
              </div>

              <div className="flex items-start gap-3">
                <Checkbox
                  id="welcome-offers"
                  checked={form.offers_opt_in}
                  onCheckedChange={(v) => change({ offers_opt_in: v === true })}
                  className="mt-0.5 h-5 w-5 rounded-[5px]"
                />
                <label htmlFor="welcome-offers" className="text-sm leading-snug text-foreground/90">{OFFERS_WORDING}</label>
              </div>
            </div>

            {errors._form ? <p role="alert" className="text-xs leading-relaxed text-destructive">{errors._form}</p> : null}

            {saveFailed ? (
              <div role="alert" className="rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-sm leading-relaxed">
                <p>We could not save that just now. Please check your connection and try again.</p>
                <button type="button" onClick={putOff} className="mt-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
                  Continue without saving for now
                </button>
              </div>
            ) : null}

            <Button type="submit" disabled={saving} className="h-11 w-full rounded-2xl">
              {saving ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Saving…</> : 'Continue'}
            </Button>
          </form>

          <div className="mt-5 flex flex-col gap-1.5 border-t border-border/60 pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span>Your details stay private and are never sold.</span>
            <SignOutButton redirectUrl="/">
              <button type="button" className="self-start underline underline-offset-2 hover:text-foreground sm:self-auto">Not now? Sign out</button>
            </SignOutButton>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
