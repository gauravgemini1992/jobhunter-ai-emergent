'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { Sparkles } from 'lucide-react'
// Floating AI companion orb — used as a persistent Copilot trigger. Pure CSS, no 3D.
export function AICompanion({ onClick, greeting = 'Career Copilot', pulse = true, className = '' }) {
  return (
    <motion.button type="button" onClick={onClick}
      initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.96 }}
      className={cn('group relative flex items-center gap-3 rounded-full glass px-4 py-2.5 border-primary/30 shadow-[0_0_30px_rgba(245,201,123,0.25)]', className)}
      aria-label="Open Career Copilot">
      <div className="relative flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#A88BFA] text-[#1A1200]">
        <Sparkles className="h-4 w-4" />
        {pulse && (<>
          <span className="absolute inset-0 rounded-full border border-primary/40 animate-ping" />
          <span className="absolute -inset-1 rounded-full border border-secondary/30 animate-pulse" />
        </>)}
      </div>
      <span className="text-sm font-medium text-foreground/90 group-hover:text-foreground pr-1">{greeting}</span>
    </motion.button>
  )
}
