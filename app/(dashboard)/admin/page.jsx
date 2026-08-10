'use client'
import { useEffect, useState } from 'react'
import { useUser } from '@clerk/nextjs'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Shield, Coins, Users, Activity, Trash2, Plus, Save } from 'lucide-react'
import { toast } from 'sonner'

export default function AdminPage() {
  const { user } = useUser()
  const [status, setStatus] = useState('loading')  // loading | forbidden | ok
  const [plans, setPlans] = useState([])
  const [usage, setUsage] = useState([])
  const [editing, setEditing] = useState(null)

  useEffect(() => { (async () => {
    const r = await fetch('/api/admin/pricing')
    if (r.status === 403 || r.status === 401) { setStatus('forbidden'); return }
    const d = await r.json(); setPlans(d.items || [])
    const u = await fetch('/api/admin/usage'); if (u.ok) { const ud = await u.json(); setUsage(ud.items || []) }
    setStatus('ok')
  })() }, [])

  const save = async (plan) => {
    const r = await fetch('/api/admin/pricing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(plan) })
    if (r.ok) { toast.success('Plan saved'); const d = await fetch('/api/admin/pricing').then(x => x.json()); setPlans(d.items || []); setEditing(null) }
    else toast.error('Save failed')
  }
  const remove = async (code) => { if (!confirm(`Delete plan ${code}?`)) return; await fetch(`/api/admin/pricing/${code}`, { method: 'DELETE' }); const d = await fetch('/api/admin/pricing').then(x => x.json()); setPlans(d.items || []) }

  if (status === 'loading') return <LoadingSkeleton count={3} height="h-32" />
  if (status === 'forbidden') return (
    <div className="space-y-4">
      <GlassCard className="p-10 text-center">
        <Shield className="w-10 h-10 text-red-400 mx-auto mb-3" />
        <div className="font-semibold">Admin access required</div>
        <div className="text-sm text-muted-foreground mt-1">Add your Clerk user ID or email to <code className="bg-white/10 px-1 rounded">ADMIN_USER_IDS</code> or <code className="bg-white/10 px-1 rounded">ADMIN_EMAILS</code> in .env then restart the server.</div>
        <div className="text-xs text-muted-foreground mt-3">Your userId: <code className="bg-white/10 px-1 rounded">{user?.id || 'sign in'}</code></div>
      </GlassCard>
    </div>
  )

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wider text-purple-400 mb-2 flex items-center gap-2"><Shield className="w-3 h-3" /> Admin</div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Internal <span className="gradient-text">dashboard</span></h1>
        <p className="text-muted-foreground mt-1">Pricing, subscriptions, AI usage. All changes take effect immediately.</p>
      </div>

      <GlassCard strong className="p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2"><Coins className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Pricing Plans</h3></div>
          <Button onClick={() => setEditing({ code: '', name: '', currency: 'INR', amount_paise: 0, interval: 'month', interval_count: 1, features: [], active: true, order: (plans.length + 1) })} size="sm" className="gap-1 bg-purple-500 hover:bg-purple-600 rounded-xl"><Plus className="w-3 h-3" /> New Plan</Button>
        </div>

        {editing && (
          <div className="p-4 rounded-2xl bg-purple-500/5 border border-purple-500/30 mb-4 grid md:grid-cols-2 gap-3">
            <Input placeholder="code (unique, e.g. monthly)" value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            <Input placeholder="name" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            <Input placeholder="amount_paise (2000 = ₹20)" type="number" value={editing.amount_paise} onChange={e => setEditing({ ...editing, amount_paise: Number(e.target.value) })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
            <div className="flex gap-2">
              <Input placeholder="interval" value={editing.interval} onChange={e => setEditing({ ...editing, interval: e.target.value })} className="h-9 bg-secondary/60 border-border/60 rounded-xl" />
              <Input placeholder="count" type="number" value={editing.interval_count} onChange={e => setEditing({ ...editing, interval_count: Number(e.target.value) })} className="h-9 bg-secondary/60 border-border/60 rounded-xl w-20" />
            </div>
            <Textarea placeholder="features (one per line)" value={(editing.features || []).join('\n')} onChange={e => setEditing({ ...editing, features: e.target.value.split('\n').filter(Boolean) })} className="md:col-span-2 bg-secondary/60 border-border/60 rounded-xl" />
            <div className="md:col-span-2 flex gap-2">
              <Button onClick={() => save(editing)} size="sm" className="gap-1 bg-emerald-500 hover:bg-emerald-600 rounded-xl"><Save className="w-3 h-3" /> Save</Button>
              <Button onClick={() => setEditing(null)} size="sm" variant="ghost">Cancel</Button>
            </div>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-3">
          {plans.map(p => (
            <div key={p.code} className="p-4 rounded-2xl bg-background/40 border border-border/40">
              <div className="flex items-center justify-between"><div><div className="font-medium text-sm">{p.name} <Badge className="ml-2 bg-white/5 border-white/10 text-[10px]">{p.code}</Badge></div><div className="text-xs text-muted-foreground mt-1">₹{(p.amount_paise / 100).toLocaleString('en-IN')} / {p.interval_count > 1 ? p.interval_count + ' ' : ''}{p.interval}{p.interval_count > 1 ? 's' : ''} · {p.active ? <span className="text-emerald-400">active</span> : <span className="text-red-400">inactive</span>}</div></div><div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setEditing(p)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => remove(p.code)} className="text-red-400"><Trash2 className="w-3 h-3" /></Button></div></div>
            </div>
          ))}
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="flex items-center gap-2 mb-4"><Activity className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">AI Usage (last 7 days)</h3></div>
        {usage.length === 0 ? <div className="text-sm text-muted-foreground py-8 text-center">No LLM calls recorded yet.</div> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground uppercase tracking-wider"><th className="py-2">Provider</th><th>Operation</th><th>Calls</th><th>Prompt chars</th><th>Response chars</th><th>Avg latency</th><th>Errors</th></tr></thead>
            <tbody>{usage.map((u, i) => (
              <tr key={i} className="border-t border-border/30">
                <td className="py-2"><Badge className="bg-purple-500/12 text-purple-300 border-purple-500/30">{u._id.provider}</Badge></td>
                <td>{u._id.operation}</td>
                <td className="font-medium">{u.count}</td>
                <td>{u.total_prompt_chars?.toLocaleString()}</td>
                <td>{u.total_response_chars?.toLocaleString()}</td>
                <td>{Math.round(u.avg_latency || 0)}ms</td>
                <td className={u.errors ? 'text-red-400' : 'text-emerald-400'}>{u.errors}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </GlassCard>
    </div>
  )
}
