'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// The signature gold N mandala from the reference. Pure SVG, animates on mount.
export function GoldMandalaLogo({ size = 96, className = '', animated = true, subtitle = null }) {
  const ring = 'stroke-[url(#mandalaStroke)]'
  const N = (
    <path d="M32 68 L32 32 L50 60 L50 32 L68 32 L68 68 L50 40 L50 68 Z" fill="url(#nFill)" />
  )
  return (
    <div className={cn('inline-flex flex-col items-center gap-2', className)}>
      <motion.svg
        width={size} height={size} viewBox="0 0 100 100"
        initial={animated ? { opacity: 0, rotate: -6, scale: 0.9 } : false}
        animate={animated ? { opacity: 1, rotate: 0, scale: 1 } : {}}
        transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
        className="drop-shadow-[0_0_28px_rgba(245,201,123,0.35)]"
      >
        <defs>
          <linearGradient id="mandalaStroke" x1="0" x2="100" y1="0" y2="100">
            <stop offset="0%" stopColor="#FFE4A8" />
            <stop offset="55%" stopColor="#F5C97B" />
            <stop offset="100%" stopColor="#C9962F" />
          </linearGradient>
          <linearGradient id="nFill" x1="0" x2="100" y1="0" y2="100">
            <stop offset="0%" stopColor="#FFE9B8" />
            <stop offset="100%" stopColor="#E5B65E" />
          </linearGradient>
        </defs>
        {/* Outer rings */}
        <circle cx="50" cy="50" r="46" fill="none" className={ring} strokeWidth="0.6" opacity="0.7" />
        <circle cx="50" cy="50" r="40" fill="none" className={ring} strokeWidth="0.5" opacity="0.5" />
        {/* 12 spokes */}
        {Array.from({ length: 12 }).map((_, i) => (
          <line key={i} x1="50" y1="8" x2="50" y2="18" className={ring} strokeWidth="0.7" opacity="0.55"
            transform={`rotate(${i * 30} 50 50)`} />
        ))}
        {/* Petals */}
        {Array.from({ length: 8 }).map((_, i) => (
          <ellipse key={i} cx="50" cy="22" rx="3" ry="7" fill="url(#nFill)" opacity="0.4"
            transform={`rotate(${i * 45} 50 50)`} />
        ))}
        {/* Inner disc + N */}
        <circle cx="50" cy="50" r="26" fill="none" className={ring} strokeWidth="0.8" opacity="0.85" />
        <g>{N}</g>
      </motion.svg>
      {subtitle && <div className="font-display italic text-sm text-primary/80">{subtitle}</div>}
    </div>
  )
}
