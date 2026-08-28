'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// Reference-quality button. Variants: gold (primary), purple (secondary), ghost, outline.
export function GradientButton({ variant = 'gold', size = 'md', className = '', children, icon: Icon, ...props }) {
  const sizes = { sm: 'h-9 px-4 text-sm', md: 'h-11 px-6 text-sm', lg: 'h-14 px-8 text-base' }
  const base = 'relative inline-flex items-center justify-center gap-2 rounded-full font-medium tracking-tight transition-all duration-300 outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 disabled:pointer-events-none'
  const variants = {
    gold:    'bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.35)] hover:shadow-[0_0_36px_rgba(245,201,123,0.5)]',
    purple:  'bg-gradient-to-br from-[#B79CFF] via-[#A88BFA] to-[#6C4CE0] text-white shadow-[0_0_24px_rgba(168,139,250,0.35)] hover:shadow-[0_0_36px_rgba(168,139,250,0.5)]',
    ghost:   'bg-white/5 text-foreground hover:bg-white/10 border border-white/10',
    outline: 'bg-transparent text-foreground border border-primary/40 hover:bg-primary/10',
  }
  return (
    <motion.button whileHover={{ y: -1 }} whileTap={{ scale: 0.97 }} transition={{ duration: 0.2 }}
      className={cn(base, sizes[size], variants[variant], className)} {...props}>
      {Icon && <Icon className="h-4 w-4" />}
      <span>{children}</span>
    </motion.button>
  )
}
