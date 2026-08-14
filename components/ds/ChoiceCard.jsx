'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// Choice card — the "Choose Your Future" tile from the reference.
export function ChoiceCard({ icon: Icon, title, subtitle, selected = false, onClick, className = '' }) {
  return (
    <motion.button type="button" onClick={onClick} whileHover={{ y: -4 }} whileTap={{ scale: 0.98 }}
      className={cn('group relative flex flex-col items-start gap-3 rounded-3xl p-5 text-left transition-all',
        'glass hover:border-primary/40',
        selected && 'border-primary/60 glow-gold', className)}>
      <div className={cn('flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/25 to-secondary/25 border border-primary/25',
        selected && 'from-primary/40 to-secondary/40')}>
        {Icon && <Icon className="h-5 w-5 text-primary" />}
      </div>
      <div>
        <div className="font-medium text-foreground">{title}</div>
        {subtitle && <div className="mt-1 text-xs text-muted-foreground line-clamp-2">{subtitle}</div>}
      </div>
    </motion.button>
  )
}
