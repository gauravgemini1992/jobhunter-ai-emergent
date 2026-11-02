'use client'
// "Which plan fits me?" on /pricing: two questions, one suggestion.
//
// The server (finder.js) works out the suggestion for every pair of answers from the plan catalog and hands the whole table to this
// component as plain data. All this component does is remember the two answers, show the matching suggestion and mark that plan's card
// further down the page. It never works anything out itself, and it never hides a plan: every plan stays on the page whatever is chosen.
//
// The result sits in an aria-live region and has no status role of its own: the only status message on /pricing is the payments notice.
import { useEffect, useState } from 'react'
import { ArrowRight, Check, RotateCcw, Sparkles } from 'lucide-react'
import { scrollToId } from '@/packages/seo/PageChrome'

function Choice({ name, value, checked, onChange, label, hint }) {
  return (
    <label className="relative block cursor-pointer">
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange(value)} className="peer sr-only" />
      <span className="flex h-full flex-col rounded-2xl border border-white/12 bg-white/[0.03] px-4 py-3 pr-10 text-left transition duration-200 hover:border-primary/40 hover:bg-white/[0.06] peer-checked:border-primary/60 peer-checked:bg-primary/10 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/60">
        <span className="text-[13.5px] font-medium leading-snug text-foreground">{label}</span>
        <span className="mt-0.5 hidden text-[12px] leading-snug text-muted-foreground sm:block">{hint}</span>
      </span>
      <Check className="pointer-events-none absolute right-3.5 top-3.5 h-4 w-4 scale-50 text-primary opacity-0 transition duration-200 peer-checked:scale-100 peer-checked:opacity-100" aria-hidden="true" />
    </label>
  )
}

const BUTTON = 'inline-flex w-full items-center justify-center gap-2 rounded-full border px-4 py-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.18em] transition'

export function PlanFinder({ durations, needs, results }) {
  const [duration, setDuration] = useState('')
  const [need, setNeed] = useState('')
  const key = duration && need ? `${duration}:${need}` : ''
  const result = key ? results[key] || null : null

  // Mark the suggested plan's card on the page with a ring and a small tag (see globals.css). Only an attribute that React does not
  // manage is touched, so the card itself is never redrawn, moved or resized.
  useEffect(() => {
    const cards = Array.from(document.querySelectorAll('article[data-plan]'))
    for (const card of cards) {
      if (result && card.getAttribute('data-plan') === result.planCode) card.setAttribute('data-pick', '1')
      else card.removeAttribute('data-pick')
    }
    return () => cards.forEach((card) => card.removeAttribute('data-pick'))
  }, [result])

  const reset = () => { setDuration(''); setNeed('') }

  return (
    <div role="group" aria-labelledby="finder-heading" className="glass relative overflow-hidden rounded-[2rem] p-6 md:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(50% 80% at 0% 0%, rgba(245,201,123,0.10) 0%, transparent 70%), radial-gradient(40% 70% at 100% 100%, rgba(168,139,250,0.10) 0%, transparent 70%)' }}
      />
      <div className="relative">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
            <Sparkles className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
          </span>
          <div>
            <h3 id="finder-heading" className="font-display text-2xl leading-tight text-foreground/95 md:text-3xl">Not sure which plan? Let us suggest one.</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">Two quick questions. It is only a suggestion: every plan is listed below, and you can change your mind at any time.</p>
          </div>
        </div>

        <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <fieldset>
            <legend className="mb-3 text-[10px] font-medium uppercase tracking-[0.28em] text-primary/80">1 · How long will you use it?</legend>
            <div className="grid gap-2">
              {durations.map((d) => (
                <Choice key={d.key} name="finder-duration" value={d.key} checked={duration === d.key} onChange={setDuration} label={d.label} hint={d.hint} />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-3 text-[10px] font-medium uppercase tracking-[0.28em] text-primary/80">2 · What matters most?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {needs.map((n) => (
                <Choice key={n.key} name="finder-need" value={n.key} checked={need === n.key} onChange={setNeed} label={n.label} hint={n.hint} />
              ))}
            </div>
          </fieldset>
        </div>

        <div aria-live="polite" className="mt-6">
          {!key ? (
            <p className="rounded-2xl border border-dashed border-white/15 px-5 py-4 text-[13px] leading-relaxed text-muted-foreground">
              Pick one answer in each row and the plan we would start with appears here.
            </p>
          ) : !result ? (
            <p className="rounded-2xl border border-dashed border-white/15 px-5 py-4 text-[13px] leading-relaxed text-muted-foreground">
              We could not match those two answers to one plan. Every plan is listed below, with what it includes.
            </p>
          ) : (
            <div key={key} className="ncj-rise rounded-3xl border border-primary/35 bg-gradient-to-br from-primary/[0.09] via-transparent to-secondary/[0.08] p-6 md:p-8">
              <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_14rem] md:items-start">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.3em] text-primary/85">
                    <Sparkles className="h-3 w-3" aria-hidden="true" /> Where we would start
                  </div>
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="font-display text-3xl leading-none text-foreground/95 md:text-4xl">{result.planName}</span>
                    <span className="font-display text-3xl leading-none text-gold-gradient md:text-4xl">{result.priceText}</span>
                    <span className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{result.periodText}</span>
                  </div>
                  {result.extraText ? (
                    <p className="mt-2 text-[13px] text-foreground/85">{result.extraText} <span className="text-muted-foreground">· {result.totalText}</span></p>
                  ) : null}
                  <ul className="mt-5 grid gap-x-8 gap-y-2 text-[13.5px] leading-snug sm:grid-cols-2">
                    {result.reasons.map((reason) => (
                      <li key={reason} className="flex items-start gap-2 text-foreground/90">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 space-y-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                    {result.notes.map((note) => <p key={note}>{note}</p>)}
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => scrollToId(`plan-card-${result.planCode}`)}
                    className={`${BUTTON} border-primary/40 bg-primary/15 text-primary hover:bg-primary/25`}
                  >
                    See {result.planName} below <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={reset} className={`${BUTTON} border-white/15 bg-white/[0.04] text-foreground hover:border-primary/40`}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Start again
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
