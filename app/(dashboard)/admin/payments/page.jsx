'use client'
import { useEffect, useState } from 'react'
import { CreditCard, Loader2, Plus, Trash2, Save, RefreshCw } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { priceKeyOf, paiseOf, priceAndPeriod, cheapestPaidLabel, newPlanTemplate, usesLegacyInterval } from './plan-fields'

export default function PaymentsPage() {
  const [plans, setPlans] = useState([])
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/pricing'); const d = await r.json(); setPlans(d.items || []) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const save = async (plan) => {
    const r = await fetch('/api/admin/pricing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(plan) })
    if (r.ok) { toast.success('Plan saved'); setEditing(null); load() } else toast.error('Save failed')
  }
  const remove = async (code) => { if (!confirm(`Delete plan ${code}?`)) return; await fetch(`/api/admin/pricing/${code}`, { method: 'DELETE' }); load() }

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Payments"
        subtitle="Configurable pricing plans. Changes apply instantly to the /pricing page."
        icon={CreditCard}
        right={<div className="flex gap-2"><Button size="sm" onClick={() => setEditing(newPlanTemplate(plans.length))} className="gap-1 bg-purple-500 hover:bg-purple-600 rounded-xl"><Plus className="w-3 h-3" /> New plan</Button><Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={CreditCard} label="Plans total"  value={plans.length} tone="purple" />
        <AdminKpiCard icon={CreditCard} label="Active plans" value={plans.filter(p => p.active).length} tone="emerald" />
        <AdminKpiCard icon={CreditCard} label="Currencies"   value={[...new Set(plans.map(p => p.currency))].join(', ') || '—'} tone="sky" />
        <AdminKpiCard icon={CreditCard} label="Cheapest"     value={cheapestPaidLabel(plans)} sub="paid plans only" tone="amber" />
      </div>

      {editing && (
        <GlassCard strong className="p-5 border-purple-500/30">
          <div className="text-sm font-semibold mb-3">{editing._id ? 'Edit plan' : 'New plan'}</div>
          <div className="grid md:grid-cols-2 gap-3">
            <Input placeholder="code (unique, e.g. monthly)" value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            <Input placeholder="name" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            <Input placeholder={`${priceKeyOf(editing)} (2000 = ₹20)`} type="number" value={paiseOf(editing)} onChange={e => setEditing({ ...editing, [priceKeyOf(editing)]: Number(e.target.value) || 0 })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            {usesLegacyInterval(editing) ? (
              <div className="flex gap-2">
                <Input placeholder="interval" value={editing.interval} onChange={e => setEditing({ ...editing, interval: e.target.value })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
                <Input placeholder="count" type="number" value={editing.interval_count} onChange={e => setEditing({ ...editing, interval_count: Number(e.target.value) })} className="h-9 bg-secondary/60 border-border/60 rounded-xl w-20" />
              </div>
            ) : (
              <Input placeholder="duration_days (30 = a month, 365 = a year, empty = no end)" type="number" value={editing.duration_days ?? ''} onChange={e => setEditing({ ...editing, duration_days: e.target.value === '' ? null : Number(e.target.value) })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            )}
            <Textarea placeholder="features (one per line)" value={(editing.features || []).join('\n')} onChange={e => setEditing({ ...editing, features: e.target.value.split('\n').filter(Boolean) })} className="md:col-span-2 bg-secondary/60 border-border/60 rounded-xl" />
            <div className="md:col-span-2 flex gap-2">
              <Button onClick={() => save(editing)} size="sm" className="gap-1 bg-emerald-500 hover:bg-emerald-600 rounded-xl"><Save className="w-3 h-3" /> Save</Button>
              <Button onClick={() => setEditing(null)} size="sm" variant="ghost">Cancel</Button>
            </div>
          </div>
        </GlassCard>
      )}

      <GlassCard className="p-4">
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : <div className="grid md:grid-cols-2 gap-3">
            {plans.map(p => (
              <div key={p.code} className="p-4 rounded-2xl bg-background/40 border border-border/40">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium text-sm">{p.name} <Badge className="ml-2 bg-white/5 border-white/10 text-[10px]">{p.code}</Badge></div>
                    <div className="text-xs text-muted-foreground mt-1">{priceAndPeriod(p)} · {p.active ? <span className="text-emerald-400">active</span> : <span className="text-red-400">inactive</span>}</div>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(p.code)} className="text-red-400"><Trash2 className="w-3 h-3" /></Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        }
      </GlassCard>
    </div>
  )
}
