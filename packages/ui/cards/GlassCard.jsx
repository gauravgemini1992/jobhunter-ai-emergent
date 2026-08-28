'use client'
import { cn } from '@/packages/utils/cn'
import { motion } from 'framer-motion'

export function GlassCard({ children, className, strong = false, animate = true, ...rest }) {
  const El = animate ? motion.div : 'div'
  const animProps = animate ? { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35 } } : {}
  return (
    <El className={cn(strong ? 'glass-strong' : 'glass', 'rounded-3xl', className)} {...animProps} {...rest}>
      {children}
    </El>
  )
}
