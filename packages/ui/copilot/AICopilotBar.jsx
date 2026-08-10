'use client'
import { motion } from 'framer-motion'
import { Send, PenLine, FileText, Video, Grid3x3 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const quickActions = [
  { icon: PenLine, label: 'Optimize Resume' },
  { icon: FileText, label: 'AI Cover Letter' },
  { icon: Video, label: 'Interview Prep' },
  { icon: Grid3x3, label: 'More Tools' },
]

export function AICopilotBar({ onSend }) {
  const [msg, setMsg] = useState('')
  const submit = () => { if (!msg.trim()) return; onSend?.(msg); setMsg('') }

  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
      className="glass-strong rounded-[28px] p-4 md:p-5 flex flex-col lg:flex-row items-stretch lg:items-center gap-4">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div className="relative shrink-0">
          <div className="w-12 h-12 md:w-14 md:h-14 rounded-2xl gradient-purple grid place-items-center soft-glow relative overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,white,transparent_50%)] opacity-40" />
            <span className="relative text-xl">🤖</span>
          </div>
          <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-background" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-sm md:text-base">Ask AI Career Copilot</div>
          <div className="text-xs text-muted-foreground truncate">Get personalized career advice, resume tips, job recommendations and more…</div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Input value={msg} onChange={e => setMsg(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()}
          placeholder="Type your question…" className="h-11 bg-background/60 border-border/60 rounded-2xl md:w-64" />
        <Button onClick={submit} size="icon" className="h-11 w-11 rounded-2xl bg-purple-500 hover:bg-purple-600"><Send className="w-4 h-4" /></Button>
      </div>
      <div className="hidden lg:flex items-center gap-2">
        {quickActions.map(a => {
          const Icon = a.icon
          return (
            <button key={a.label} className="flex flex-col items-center gap-1 px-3 py-2 rounded-2xl hover:bg-background/40 transition-colors">
              <Icon className="w-4 h-4 text-muted-foreground" />
              <span className="text-[10px] text-muted-foreground">{a.label}</span>
            </button>
          )
        })}
      </div>
    </motion.div>
  )
}
