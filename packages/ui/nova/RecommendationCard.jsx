'use client'
// v4.1.0 Phase 5 — Unified Recommendation Card.
// One component. Every Nova recommendation everywhere renders through this.
// Contract matches recommendation.engine.js output.

import { motion, AnimatePresence } from 'framer-motion'
import Link from 'next/link'
import { useState } from 'react'
import {
  ArrowRight, X, Clock, Sparkles, Zap, Shield, FileText, GraduationCap,
  MessageSquare, Rocket, Award, Send, Trophy,
} from 'lucide-react'
import { RecommendationSource } from './RecommendationSource.jsx'

const KIND_ICON = {
  resume:    FileText,
  ats:       Shield,
  interview: MessageSquare,
  skill:     GraduationCap,
  cert:      Award,
  apply:     Send,
  journey:   Rocket,
}

const KIND_TONE = {
  resume:    { ring: 'border-primary/25 bg-primary/10',       text: 'text-primary' },
  ats:       { ring: 'border-emerald-300/25 bg-emerald-400/10', text: 'text-emerald-300' },
  interview: { ring: 'border-secondary/25 bg-secondary/10',   text: 'text-secondary' },
  skill:     { ring: 'border-cyan-300/25 bg-cyan-400/10',     text: 'text-cyan-300' },
  cert:      { ring: 'border-primary/25 bg-primary/10',       text: 'text-primary' },
  apply:     { ring: 'border-secondary/25 bg-secondary/10',   text: 'text-secondary' },
  journey:   { ring: 'border-primary/25 bg-primary/10',       text: 'text-primary' },
}

async function trackEvent(event, meta = {}) {
  try {
    await fetch('/api/nova/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, meta }),
    })
  } catch {}
}

async function actOnRec(id, action, body = {}) {
  try {
    await fetch(`/api/nova/recommendations/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {}
}

export function RecommendationCard({ rec, size = 'md', onDismiss }) {
  const [visible, setVisible] = useState(true)
  if (!rec) return null
  const Icon = KIND_ICON[rec.kind] || Sparkles
  const tone = KIND_TONE[rec.kind] || KIND_TONE.resume
  const isLarge = size === 'lg'

  const handleDismiss = async (e) => {
    e?.preventDefault?.()
    setVisible(false)
    await actOnRec(rec.id, 'dismiss')
    await trackEvent('nova_rec_dismiss', { id: rec.id, kind: rec.kind })
    onDismiss?.(rec.id)
  }

  const handleClick = async () => {
    await actOnRec(rec.id, 'complete')
    await trackEvent('nova_rec_click', { id: rec.id, kind: rec.kind, href: rec.cta?.href })
  }

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.98 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          className={`glass rounded-3xl p-5 relative overflow-hidden flex flex-col ${isLarge ? 'md:p-6' : ''}`}
        >
          <div className={`absolute -top-16 -right-16 h-40 w-40 rounded-full opacity-60`}
               style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.16), transparent 70%)' }} />
          {rec.dismissable && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss recommendation"
              className="absolute top-3 right-3 grid h-7 w-7 place-items-center rounded-full border border-white/[0.08] bg-white/[0.02] text-muted-foreground hover:text-foreground hover:border-primary/40 transition"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <div className="relative flex items-start gap-3 pr-8">
            <div className={`grid h-10 w-10 place-items-center rounded-2xl border ${tone.ring} flex-shrink-0`}>
              <Icon className={`w-4 h-4 ${tone.text}`} />
            </div>
            <div className="flex-1 min-w-0">
              <div className={`font-display leading-tight text-foreground/95 ${isLarge ? 'text-xl' : 'text-[15px]'}`}>
                {rec.title}
              </div>
              {rec.reason && (
                <p className="mt-1 text-[12px] text-muted-foreground/85 leading-relaxed">{rec.reason}</p>
              )}
            </div>
          </div>
          {rec.benefit && (
            <div className="mt-3 flex items-start gap-2">
              <Zap className={`w-3 h-3 mt-1 ${tone.text} flex-shrink-0`} />
              <span className="text-[12px] text-foreground/80 leading-relaxed">{rec.benefit}</span>
            </div>
          )}
          {/* v4.1 Phase 7 — Trust & Transparency: source attribution */}
          {rec.sources?.length ? (
            <div className="mt-3">
              <RecommendationSource sources={rec.sources} />
            </div>
          ) : null}
          <div className="mt-4 flex items-center gap-3 flex-wrap">
            {rec.cta?.href && (
              <Link
                href={rec.cta.href}
                onClick={handleClick}
                className={`inline-flex items-center gap-1.5 text-[12px] uppercase tracking-[0.22em] rounded-full border px-4 py-2 transition ${tone.ring} ${tone.text} hover:brightness-125`}
              >
                {rec.cta.label} <ArrowRight className="w-3 h-3" />
              </Link>
            )}
            {rec.secondary_cta?.href && (
              <Link
                href={rec.secondary_cta.href}
                className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition"
              >
                {rec.secondary_cta.label} <ArrowRight className="w-3 h-3" />
              </Link>
            )}
            {rec.estimated_time && (
              <span className="ml-auto inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
                <Clock className="w-3 h-3" /> {rec.estimated_time}
              </span>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function RecommendationCardCompact({ rec }) {
  if (!rec) return null
  const Icon = KIND_ICON[rec.kind] || Sparkles
  const tone = KIND_TONE[rec.kind] || KIND_TONE.resume
  return (
    <Link
      href={rec.cta?.href || '#'}
      onClick={() => {
        actOnRec(rec.id, 'complete')
        trackEvent('nova_rec_compact_click', { id: rec.id, kind: rec.kind })
      }}
      className="group rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3 flex items-start gap-3 hover:border-primary/40 transition"
    >
      <div className={`grid h-8 w-8 place-items-center rounded-xl border ${tone.ring} flex-shrink-0`}>
        <Icon className={`w-3.5 h-3.5 ${tone.text}`} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-foreground/90 truncate">{rec.title}</div>
        {rec.reason && (
          <div className="mt-0.5 text-[11px] text-muted-foreground/85 line-clamp-2">{rec.reason}</div>
        )}
      </div>
      <ArrowRight className="w-3 h-3 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition flex-shrink-0 mt-1" />
    </Link>
  )
}
