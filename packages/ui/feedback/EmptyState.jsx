'use client'
import { cn } from '@/packages/utils/cn'
import { Sparkles } from 'lucide-react'

export function EmptyState({ icon: Icon = Sparkles, title, description, action, className, phase }) {
  return (
    <div className={cn('glass rounded-3xl p-10 text-center flex flex-col items-center gap-4', className)}>
      <div className="w-16 h-16 rounded-3xl gradient-purple grid place-items-center soft-glow">
        <Icon className="w-7 h-7 text-white" />
      </div>
      {phase && <div className="text-[10px] uppercase tracking-wider text-purple-400 font-medium">Phase {phase} · Coming Soon</div>}
      <h2 className="text-2xl font-semibold tracking-tight max-w-md">{title}</h2>
      {description && <p className="text-sm text-muted-foreground max-w-md">{description}</p>}
      {action}
    </div>
  )
}
