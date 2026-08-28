'use client'
// v4.1 Phase 7 — Branded Nova Error.
//
// Every error should include a helpful recovery suggestion. This component
// takes ANY error/message and renders a Nova-voiced, actionable state.
//
// Usage:
//   <NovaError error={err} onRetry={reload} />
//   <NovaError title="Studio didn’t start" recovery="Please try again in a moment." />

import Link from 'next/link'
import { motion } from 'framer-motion'
import { AlertTriangle, RotateCcw, ArrowRight, Sparkles } from 'lucide-react'
import { nova } from '@/packages/config/nova.js'

function inferRecovery(err) {
  const s = String(err?.message || err || '').toLowerCase()
  if (s.includes('rate') || s.includes('429') || s.includes('too many')) return { title: 'You’re moving fast!', recovery: 'Please pause for a moment and try again in about a minute. Rate limits protect your account.' }
  if (s.includes('network') || s.includes('failed to fetch') || s.includes('offline')) return { title: 'Connection blipped.', recovery: 'Check your internet connection and try again. Nothing was lost — your data is safe.' }
  if (s.includes('401') || s.includes('unauth')) return { title: 'Your session expired.', recovery: 'Please sign in again to continue. Nothing you did was lost.', cta: { label: 'Sign in', href: '/sign-in' } }
  if (s.includes('402') || s.includes('payment') || s.includes('plan')) return { title: 'Upgrade required.', recovery: 'This feature is on a higher plan. Upgrade to unlock it — or continue with what you have.', cta: { label: 'See plans', href: '/pricing' } }
  if (s.includes('not found') || s.includes('404')) return { title: 'We couldn’t find that.', recovery: 'The item may have been deleted or moved. Head back and try a fresh action.' }
  if (s.includes('pdf')) return { title: 'PDF generation failed.', recovery: 'This usually resolves on retry. If it keeps failing, try re-uploading the source resume.' }
  return { title: 'Something didn’t go through.', recovery: 'This looks temporary. Please try again in a moment.' }
}

export function NovaError({
  error, title, recovery, onRetry, cta, className = '',
  tone = 'default', // default | subtle
}) {
  const inferred = inferRecovery(error)
  const shownTitle = title || inferred.title
  const shownRecovery = recovery || inferred.recovery
  const shownCta = cta || inferred.cta

  if (tone === 'subtle') {
    return (
      <div role="alert" className={`rounded-2xl border border-red-500/25 bg-red-500/5 px-4 py-3 flex items-start gap-3 ${className}`}>
        <AlertTriangle className="w-4 h-4 text-red-300 mt-0.5" />
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-foreground/95">{shownTitle}</div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">{shownRecovery}</div>
          <div className="mt-2 flex items-center gap-3">
            {onRetry && (
              <button onClick={onRetry} className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-primary hover:brightness-125">
                <RotateCcw className="w-3 h-3" /> Try again
              </button>
            )}
            {shownCta?.href && (
              <Link href={shownCta.href} className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground">
                {shownCta.label} <ArrowRight className="w-3 h-3" />
              </Link>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}
      className={`glass rounded-3xl p-6 md:p-8 max-w-2xl mx-auto text-center ${className}`}
    >
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-red-500/30 bg-red-500/10">
        <AlertTriangle className="w-6 h-6 text-red-300" />
      </div>
      <div className="mt-4 text-[10px] uppercase tracking-[0.28em] text-primary/80 inline-flex items-center gap-1.5">
        <Sparkles className="w-3 h-3" /> {nova.name} says
      </div>
      <h3 className="mt-2 font-display text-2xl md:text-3xl text-foreground/95">{shownTitle}</h3>
      <p className="mt-2 text-[14px] text-muted-foreground leading-relaxed max-w-xl mx-auto">{shownRecovery}</p>
      <div className="mt-5 flex items-center justify-center gap-3 flex-wrap">
        {onRetry && (
          <button
            onClick={onRetry}
            className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-4 py-2 text-[12px] uppercase tracking-[0.22em] text-primary hover:bg-primary/20 transition"
          >
            <RotateCcw className="w-3 h-3" /> Try again
          </button>
        )}
        {shownCta?.href && (
          <Link
            href={shownCta.href}
            className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] px-4 py-2 text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition"
          >
            {shownCta.label} <ArrowRight className="w-3 h-3" />
          </Link>
        )}
      </div>
      {error?.message && (
        <div className="mt-4 text-[10px] uppercase tracking-[0.22em] text-muted-foreground/60">Ref: {String(error.message).slice(0, 120)}</div>
      )}
    </motion.div>
  )
}
