'use client'
import { cn } from '@/packages/utils/cn'

export function LoadingSkeleton({ className, count = 1, height = 'h-24' }) {
  return (
    <div className={cn('grid gap-4', className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={cn('glass rounded-3xl animate-pulse', height)} />
      ))}
    </div>
  )
}
