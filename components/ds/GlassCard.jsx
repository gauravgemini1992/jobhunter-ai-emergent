'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// Glassmorphism card with optional glow + entrance motion.
export function GlassCard({ as = 'div', className = '', glow = null, hover = true, delay = 0, children, ...props }) {
  const Comp = motion[as] || motion.div
  return (
    <Comp
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] }}
      whileHover={hover ? { y: -3, transition: { duration: 0.25 } } : undefined}
      className={cn(
        'glass rounded-3xl p-6',
        glow === 'gold' && 'glow-gold',
        glow === 'purple' && 'glow-purple',
        glow === 'soft' && 'glow-soft',
        className,
      )}
      {...props}
    >
      {children}
    </Comp>
  )
}
