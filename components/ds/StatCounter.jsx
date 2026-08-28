'use client'
import { motion, useMotionValue, useTransform, animate } from 'framer-motion'
import { useEffect } from 'react'
import { cn } from '@/lib/utils'
// Animated integer counter — counts up in-view.
export function StatCounter({ value = 0, prefix = '', suffix = '', duration = 1.6, className = '' }) {
  const mv = useMotionValue(0)
  const rounded = useTransform(mv, latest => `${prefix}${Math.round(latest).toLocaleString()}${suffix}`)
  useEffect(() => { const c = animate(mv, value, { duration, ease: [0.22, 1, 0.36, 1] }); return c.stop }, [value, duration, mv])
  return <motion.span className={cn('tabular-nums', className)}>{rounded}</motion.span>
}
