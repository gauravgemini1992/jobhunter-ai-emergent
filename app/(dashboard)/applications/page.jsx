'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Plus, Trash2, Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { APPLICATION_STATUS } from '@/packages/config/constants'
import { motion } from 'framer-motion'

const COLS = [
  { key: 'wishlist',  label: 'Wishlist',  color: 'from-slate-500/20 to-slate-500/0' },
  { key: 'applied',   label: 'Applied',   color: 'from-blue-500/20 to-blue-500/0' },
  { key: 'interview', label: 'Interview', color: 'from-purple-500/20 to-purple-500/0' },
  { key: 'offer',     label: 'Offer',     color: 'from-emerald-500/20 to-emerald-500/0' },
  { key: 'rejected',  label: 'Rejected',  color: 'from-red-500/20 to-red-500/0' },
]

export default function ApplicationsPage() {
  const [items, setItems] = useState([])
  const [company, setCompany] = useState('')
  const [role, setRole] = useState('')

  const load = async () => { const r = await fetch('/api/applications'); const d = await r.json(); setItems(d.items || []) }
  useEffect(() => { load() }, [])

  const add = async () => {
    if (!company || !role) { toast.error('Company and role required'); return }
    const r = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company, role, status: 'wishlist' }) })
    if (r.ok) { toast.success('Added'); setCompany(''); setRole(''); load() }
  }
  const move = async (id, status) => { await fetch(`/api/applications/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); load() }
  const del = async (id) => { if (!confirm('Delete?')) return; await fetch(`/api/applications/${id}`, { method: 'DELETE' }); load() }

  const grouped = Object.fromEntries(APPLICATION_STATUS.map(s => [s, items.filter(i => i.status === s)]))

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">Applications</div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Your <span className="gradient-text">pipeline</span></h1>
        <p className="text-muted-foreground mt-1">Track every application from wishlist to offer.</p>
      </div>

      <GlassCard strong className="p-4 flex flex-col md:flex-row gap-3">
        <Input value={company} onChange={e => setCompany(e.target.value)} placeholder="Company" className="h-11 bg-secondary/60 border-border/60 rounded-2xl md:w-56" />
        <Input value={role} onChange={e => setRole(e.target.value)} placeholder="Role" className="h-11 bg-secondary/60 border-border/60 rounded-2xl flex-1" />
        <Button onClick={add} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-5"><Plus className="w-4 h-4" /> Add</Button>
      </GlassCard>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
        {COLS.map(col => (
          <div key={col.key} className={`glass rounded-3xl p-4 min-h-[300px] bg-gradient-to-b ${col.color}`}>
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm font-semibold">{col.label}</div>
              <Badge className="bg-white/5 border-white/10 text-muted-foreground">{grouped[col.key]?.length || 0}</Badge>
            </div>
            <div className="space-y-2">
              {(grouped[col.key] || []).map(a => (
                <motion.div key={a.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="p-3 rounded-2xl bg-background/60 border border-white/5">
                  <div className="flex items-start gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Building2 className="w-3.5 h-3.5 text-purple-400" /></div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{a.role}</div>
                      <div className="text-xs text-muted-foreground truncate">{a.company}</div>
                    </div>
                    <button onClick={() => del(a.id)} className="text-red-400 opacity-40 hover:opacity-100"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-2">
                    {APPLICATION_STATUS.filter(s => s !== a.status).map(s => (
                      <button key={s} onClick={() => move(a.id, s)} className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/5 hover:bg-purple-500/20 hover:text-purple-300 capitalize text-muted-foreground">→{s}</button>
                    ))}
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
