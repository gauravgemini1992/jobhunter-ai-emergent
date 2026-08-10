'use client'
import { useEffect, useRef, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Send, Sparkles, Loader2, MessageSquare, Plus, PenLine, Video, FileText, Wallet } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { timeAgo } from '@/packages/utils/format'
import { toast } from 'sonner'

const QUICK = [
  { icon: PenLine, label: 'Fix my resume summary', prompt: "Please review my resume summary and rewrite it to be more impactful." },
  { icon: FileText, label: 'Draft a cover letter', prompt: "Draft a concise cover letter for the target role in my latest resume." },
  { icon: Video, label: 'Interview prep', prompt: "Give me 5 likely interview questions for my target role and how to answer them." },
  { icon: Wallet, label: 'Negotiate salary', prompt: "Coach me on negotiating salary for my target role." },
]

export default function CoachPage() {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [conversations, setConversations] = useState([])
  const [activeConvId, setActiveConvId] = useState(null)
  const endRef = useRef(null)

  const loadConversations = async () => { const r = await fetch('/api/coach/conversations'); const d = await r.json(); setConversations(d.items || []) }
  useEffect(() => { loadConversations() }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  const send = async (text) => {
    const content = (text ?? input).trim(); if (!content) return
    const next = [...messages, { role: 'user', content }]
    setMessages(next); setInput(''); setLoading(true)
    try {
      const r = await fetch('/api/coach/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId: activeConvId, messages: next }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Chat failed')
      setMessages([...next, { role: 'assistant', content: d.reply }])
      setActiveConvId(d.conversation?.id)
      loadConversations()
    } catch (e) { toast.error(e.message) } finally { setLoading(false) }
  }

  const openConv = async (id) => {
    const r = await fetch(`/api/coach/conversations/${id}`); const d = await r.json()
    if (r.ok) { setMessages(d.messages || []); setActiveConvId(id) }
  }
  const newChat = () => { setMessages([]); setActiveConvId(null) }

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">AI Career Coach</div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Your <span className="gradient-text">Career Copilot</span></h1>
        <p className="text-muted-foreground mt-1">Context-aware coaching, personalized to your latest resume analysis.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4 min-h-[560px]">
        <GlassCard className="p-3 flex flex-col">
          <Button onClick={newChat} variant="outline" className="w-full rounded-2xl gap-2 mb-3"><Plus className="w-4 h-4" /> New chat</Button>
          <div className="flex-1 overflow-y-auto space-y-1 scrollbar-thin">
            {conversations.length === 0 ? <div className="text-xs text-muted-foreground p-3">No past chats yet.</div> :
              conversations.map(c => (
                <button key={c.id} onClick={() => openConv(c.id)} className={`w-full text-left p-3 rounded-2xl hover:bg-background/60 ${activeConvId === c.id ? 'bg-purple-500/10' : ''}`}>
                  <div className="text-sm font-medium truncate flex items-center gap-2"><MessageSquare className="w-3 h-3 text-purple-400" /> {c.title || 'Chat'}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">{timeAgo(c.updatedAt || c.createdAt)}</div>
                </button>
              ))
            }
          </div>
        </GlassCard>

        <GlassCard strong className="flex flex-col">
          <div className="flex-1 overflow-y-auto p-6 space-y-4 min-h-[400px]">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center gap-4">
                <div className="w-16 h-16 rounded-3xl gradient-purple grid place-items-center soft-glow"><Sparkles className="w-7 h-7 text-white" /></div>
                <div>
                  <div className="font-semibold">How can I help today?</div>
                  <div className="text-sm text-muted-foreground">I know your resume and target role.</div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-w-lg w-full mt-2">
                  {QUICK.map(q => { const Icon = q.icon; return (
                    <button key={q.label} onClick={() => send(q.prompt)} className="flex items-center gap-3 p-3 rounded-2xl bg-background/50 hover:bg-background/80 text-left">
                      <Icon className="w-4 h-4 text-purple-400" /><span className="text-sm">{q.label}</span>
                    </button>
                  )})}
                </div>
              </div>
            ) : (
              <AnimatePresence initial={false}>
                {messages.map((m, i) => (
                  <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] px-4 py-3 rounded-3xl text-sm whitespace-pre-wrap ${m.role === 'user' ? 'bg-purple-500 text-white' : 'bg-background/60 border border-border/40'}`}>{m.content}</div>
                  </motion.div>
                ))}
                {loading && <div className="flex justify-start"><div className="bg-background/60 border border-border/40 px-4 py-3 rounded-3xl text-sm flex items-center gap-2 text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" /> Thinking…</div></div>}
              </AnimatePresence>
            )}
            <div ref={endRef} />
          </div>
          <div className="p-4 border-t border-border/40 flex gap-2">
            <Input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && !loading && send()} placeholder="Ask anything about your career…" className="h-11 bg-secondary/60 border-border/60 rounded-2xl" />
            <Button onClick={() => send()} disabled={loading || !input.trim()} className="h-11 w-11 rounded-2xl bg-purple-500 hover:bg-purple-600 p-0"><Send className="w-4 h-4" /></Button>
          </div>
        </GlassCard>
      </div>
    </div>
  )
}
