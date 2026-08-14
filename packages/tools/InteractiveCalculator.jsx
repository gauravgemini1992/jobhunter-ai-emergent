'use client'
// v4.0.0 — Reusable interactive calculator. Config-driven — one component powers every tool page.
import { useMemo, useState } from 'react'
import { GradientButton, GlassCard } from '@/components/ds'
import { Sparkles, RotateCcw, ArrowRight, Info } from 'lucide-react'
import Link from 'next/link'
import { FORMULAS } from '@/content/tools'

// Config schema: { inputs: [...], formulaKey: 'ats' | 'roi' | ... }
export function InteractiveCalculator({ config, ctaHref = '/sign-up', ctaLabel = 'Claim Founding Access', secondaryHref = '/demo', secondaryLabel = 'Try the live demo' }) {
  const formula = FORMULAS[config.formulaKey]
  const [values, setValues] = useState(() => Object.fromEntries((config.inputs || []).map(i => [i.key, i.default ?? (i.type === 'boolean' ? false : i.type === 'select' ? i.options?.[0]?.value : (i.min ?? 0))])))
  const [computed, setComputed] = useState(null)

  const result = useMemo(() => (computed && formula ? formula(computed) : null), [computed, formula])

  const reset = () => { setComputed(null); setValues(Object.fromEntries((config.inputs || []).map(i => [i.key, i.default ?? (i.type === 'boolean' ? false : i.type === 'select' ? i.options?.[0]?.value : (i.min ?? 0))]))) }
  const compute = () => setComputed({ ...values })

  return (
    <div className="not-prose grid gap-6 md:grid-cols-[1.1fr_1fr]">
      <GlassCard className="p-6">
        <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Inputs</div>
        <div className="mt-4 space-y-5">
          {(config.inputs || []).map((i) => (
            <div key={i.key}>
              <label className="block text-[12px] uppercase tracking-[0.22em] text-muted-foreground mb-2">{i.label}</label>
              {i.type === 'number' && (
                <input type="number" value={values[i.key] ?? ''} onChange={(e) => setValues({ ...values, [i.key]: e.target.value === '' ? '' : Number(e.target.value) })}
                  min={i.min} max={i.max} step={i.step || 1}
                  className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[14px] outline-none focus:border-primary/40" />
              )}
              {i.type === 'range' && (
                <div>
                  <input type="range" value={values[i.key]} onChange={(e) => setValues({ ...values, [i.key]: Number(e.target.value) })}
                    min={i.min} max={i.max} step={i.step || 1} className="w-full accent-primary" />
                  <div className="mt-1 text-[11px] text-muted-foreground">Value: <strong className="text-primary">{values[i.key]}</strong></div>
                </div>
              )}
              {i.type === 'select' && (
                <select value={values[i.key]} onChange={(e) => setValues({ ...values, [i.key]: e.target.value })}
                  className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[14px] outline-none focus:border-primary/40">
                  {(i.options || []).map(o => (<option key={o.value} value={o.value}>{o.label}</option>))}
                </select>
              )}
              {i.type === 'boolean' && (
                <button type="button" onClick={() => setValues({ ...values, [i.key]: !values[i.key] })}
                  className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[12px] uppercase tracking-[0.22em] transition ${values[i.key] ? 'border-primary/45 bg-primary/15 text-primary' : 'border-white/10 bg-white/[0.03] text-muted-foreground'}`}>
                  {values[i.key] ? 'Yes' : 'No'}
                </button>
              )}
              {i.hint && (<div className="mt-1.5 text-[11px] text-muted-foreground/80 inline-flex items-center gap-1"><Info className="h-3 w-3" /> {i.hint}</div>)}
            </div>
          ))}
        </div>
        <div className="mt-6 flex gap-2">
          <button onClick={compute} className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] text-[#1A1200] px-5 py-3 text-[13px] font-semibold tracking-tight shadow-[0_0_24px_rgba(245,201,123,0.35)]">
            <Sparkles className="h-4 w-4" /> Calculate
          </button>
          <button onClick={reset} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-3 text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Result</div>
        {!result && (
          <div className="mt-6 rounded-3xl border border-dashed border-white/10 p-8 text-center">
            <div className="font-display text-3xl text-muted-foreground/70">—</div>
            <p className="mt-3 text-[13px] text-muted-foreground">Enter your inputs and press <strong className="text-primary">Calculate</strong>.</p>
          </div>
        )}
        {result && (
          <div className="mt-6">
            <div className="grid mx-auto h-28 w-28 place-items-center rounded-full border-4 border-primary/40 bg-primary/[0.08]">
              <div className="font-display text-4xl text-gold-gradient">{Math.round(result.score)}</div>
            </div>
            <div className="mt-4 text-center text-[11px] uppercase tracking-[0.32em] text-primary">{result.band}</div>
            <div className="mt-6 text-[13px] text-muted-foreground">Why this score:</div>
            <ul className="mt-2 space-y-1.5 text-[13px] text-foreground/85 list-disc pl-5">
              {(result.why || []).map((w, i) => (<li key={i}>{w}</li>))}
            </ul>
            {(result.recommendations || []).length > 0 && (
              <>
                <div className="mt-5 text-[11px] uppercase tracking-[0.24em] text-muted-foreground">Do this next</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {result.recommendations.map((r, i) => (
                    <Link key={i} href={r.href} className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] rounded-full border border-primary/35 bg-primary/10 text-primary px-3 py-1.5 hover:bg-primary/15 transition">
                      {r.label} <ArrowRight className="h-3 w-3" />
                    </Link>
                  ))}
                </div>
              </>
            )}
            <div className="mt-6 flex flex-wrap gap-2">
              <Link href={ctaHref}><GradientButton variant="gold" size="sm">{ctaLabel}</GradientButton></Link>
              <Link href={secondaryHref} className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground px-3 py-1.5 transition">{secondaryLabel} <ArrowRight className="h-3 w-3" /></Link>
            </div>
          </div>
        )}
      </GlassCard>
    </div>
  )
}
