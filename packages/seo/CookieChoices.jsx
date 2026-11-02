'use client'
// "Your choices right now" on the Cookie Policy page: what the visitor has chosen in the cookie banner, read from the same place the
// banner saves it (packages/ui/consent/CookieConsent.jsx), and a button that opens the same choices. It follows changes while the
// page is open. The words of the policy itself are drawn by the server; this card only shows the visitor's own state.
import { useEffect, useState } from 'react'
import { Check, Cookie, Minus } from 'lucide-react'
import { getConsent, openCookieSettings } from '@/packages/ui/consent/CookieConsent'

function Row({ label, state, note }) {
  const on = state === 'on'
  return (
    <li className="flex items-start justify-between gap-4 rounded-2xl border border-white/10 bg-black/25 px-4 py-3">
      <div>
        <div className="text-[13.5px] font-medium text-foreground/95">{label}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{note}</div>
      </div>
      <span className={`mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em] ${on ? 'border-primary/40 bg-primary/10 text-primary' : 'border-white/12 bg-white/[0.03] text-muted-foreground'}`}>
        {on ? <Check className="h-3 w-3" aria-hidden="true" /> : <Minus className="h-3 w-3" aria-hidden="true" />}
        {state === 'on' ? 'On' : state === 'off' ? 'Off' : 'Not chosen'}
      </span>
    </li>
  )
}

export function CookieChoices() {
  // undefined: not read yet. null: the visitor has not chosen. Otherwise { essential, analytics, marketing }.
  const [choice, setChoice] = useState(undefined)
  useEffect(() => {
    const read = () => setChoice(getConsent())
    read()
    window.addEventListener('ncj:consent-updated', read)
    window.addEventListener('storage', read)
    return () => {
      window.removeEventListener('ncj:consent-updated', read)
      window.removeEventListener('storage', read)
    }
  }, [])

  const analytics = choice === undefined ? 'unknown' : choice === null ? 'unset' : choice.analytics ? 'on' : 'off'
  return (
    <aside aria-label="Your cookie choices" className="spot glass relative overflow-hidden rounded-3xl p-6 md:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(60% 100% at 100% 0%, rgba(245,201,123,0.10) 0%, transparent 70%)' }} />
      <div className="relative">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">Right now</div>
            <div className="mt-1.5 font-display text-2xl leading-tight text-foreground/95 md:text-[1.75rem]">Your choices on this device</div>
          </div>
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><Cookie className="h-5 w-5 text-primary" aria-hidden="true" /></span>
        </div>
        <ul className="mt-5 space-y-2.5">
          <Row label="Essential" state="on" note="Sign-in and your cookie choice. Always on." />
          <Row
            label="Analytics"
            state={analytics === 'on' ? 'on' : analytics === 'off' ? 'off' : 'unset'}
            note={analytics === 'unset' ? 'You have not chosen yet, so analytics is off until you do.' : 'Google Analytics and Microsoft Clarity. Only when you accept.'}
          />
          <Row label="Advertising" state="off" note="We do not use advertising cookies." />
        </ul>
        <button
          type="button"
          onClick={openCookieSettings}
          data-testid="cookie-choices-open"
          className="mt-5 inline-flex items-center justify-center rounded-full border border-primary/40 bg-primary/10 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary transition hover:bg-primary/20"
        >
          Change my choice
        </button>
      </div>
    </aside>
  )
}
