'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Plus, Trash2, Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { APPLICATION_STATUS, APPLICATION_STATUS_LABELS } from '@/packages/config/constants'
import { motion } from 'framer-motion'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { NovaEmptyState, NOVA_EMPTY_PRESETS } from '@/packages/ui/nova/NovaEmptyState'

const COLUMN_STYLES = {
  wishlist: 'from-slate-500/20 to-slate-500/0', saved: 'from-slate-400/20 to-slate-400/0',
  applied: 'from-blue-500/20 to-blue-500/0', recruiter_contacted: 'from-indigo-500/20 to-indigo-500/0',
  assessment: 'from-cyan-500/20 to-cyan-500/0', interview_r1: 'from-purple-500/20 to-purple-500/0',
  interview_r2: 'from-fuchsia-500/20 to-fuchsia-500/0', manager: 'from-violet-500/20 to-violet-500/0',
  hr: 'from-pink-500/20 to-pink-500/0', offer: 'from-emerald-500/20 to-emerald-500/0',
  accepted: 'from-green-500/20 to-green-500/0', rejected: 'from-red-500/20 to-red-500/0',
  archived: 'from-neutral-500/20 to-neutral-500/0',
}

export default function ApplicationsPage() {
  const [items, setItems] = useState([])
  const [company, setCompany] = useState(''); const [role, setRole] = useState('')

  const load = async () => { const r = await fetch('/api/applications'); const d = await r.json(); setItems(d.items || []) }
  useEffect(() => { load() }, [])

  const add = async () => {
    if (!company || !role) { toast.error('Company and role required'); return }
    const r = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company, role, status: 'wishlist' }) })
    if (r.ok) { toast.success('Added'); setCompany(''); setRole(''); load() }
  }
  const move = async (id, status) => { await fetch(`/api/applications/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); load() }
  const del = async (id) => { if (!confirm('Delete?')) return; await fetch(`/api/applications/${id}`, { method: 'DELETE' }); load() }

  const stageCount = (s) => items.filter(i => i.status === s).length
  return (
    <Room tone="applications">
      <RoomHeader
        chapterN="07"
        chapterTitle="Command Center"
        title="Every application"
        emphasis="flows through your OS."
        narrator={`${items.length} in pipeline · ${stageCount('offer') + stageCount('accepted')} offers · ${stageCount('interview_r1') + stageCount('interview_r2')} interviews live`}
        tone="cyan"
        kpis={[
          { label: 'In pipeline', value: items.length },
          { label: 'Interviewing', value: stageCount('interview_r1') + stageCount('interview_r2') + stageCount('manager') + stageCount('hr') },
          { label: 'Offers', value: stageCount('offer') + stageCount('accepted') },
          { label: 'Wishlist', value: stageCount('wishlist') + stageCount('saved') },
        ]}
      />
      <div data-nova-tour="applications-board" className="space-y-6">

      <GlassCard strong className="p-4 flex flex-col md:flex-row gap-3">
        <Input value={company} onChange={e => setCompany(e.target.value)} placeholder="Company" className="h-11 bg-secondary/60 border-border/60 rounded-2xl md:w-56" />
        <Input value={role} onChange={e => setRole(e.target.value)} placeholder="Role" className="h-11 bg-secondary/60 border-border/60 rounded-2xl flex-1" />
        <Button onClick={add} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-5"><Plus className="w-4 h-4" /> Add</Button>
      </GlassCard>

      {/* v4.1 Phase 7 — Nova empty state when the whole pipeline is empty */}
      {items.length === 0 && (
        <NovaEmptyState {...NOVA_EMPTY_PRESETS.no_applications} />
      )}

      <div className="overflow-x-auto scrollbar-thin -mx-2 px-2">
        <div className="flex gap-3 min-w-max pb-2">
          {APPLICATION_STATUS.map(status => {
            const cards = items.filter(i => i.status === status)
            return (
              <div key={status} className={`glass rounded-3xl p-4 w-[260px] min-h-[400px] bg-gradient-to-b ${COLUMN_STYLES[status]}`}>
                <div className="flex items-center justify-between mb-3">
                  <div className="text-sm font-semibold">{APPLICATION_STATUS_LABELS[status]}</div>
                  <Badge className="bg-white/5 border-white/10 text-muted-foreground">{cards.length}</Badge>
                </div>
                <div className="space-y-2">
                  {cards.map(a => (
                    <motion.div key={a.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="p-3 rounded-2xl bg-background/60 border border-white/5">
                      <div className="flex items-start gap-2">
                        <div className="w-8 h-8 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Building2 className="w-3.5 h-3.5 text-purple-400" /></div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">{a.role}</div>
                          <div className="text-xs text-muted-foreground truncate">{a.company}</div>
                        </div>
                        <button onClick={() => del(a.id)} className="text-red-400 opacity-40 hover:opacity-100"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                      <select value={a.status} onChange={e => move(a.id, e.target.value)} className="w-full mt-2 text-xs bg-background/60 border border-border/40 rounded-lg px-2 py-1.5">
                        {APPLICATION_STATUS.map(s => <option key={s} value={s}>→ {APPLICATION_STATUS_LABELS[s]}</option>)}
                      </select>
                    </motion.div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      </div>
    </Room>
  )
}
