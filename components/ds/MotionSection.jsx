'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
export function MotionSection({ children, className = '', delay = 0, y = 20 }) {
  return (
    <motion.section initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }} className={className}>
      {children}
    </motion.section>
  )
}
