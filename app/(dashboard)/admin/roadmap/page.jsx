'use client'
import { useEffect, useState } from 'react'
import { Rocket, Plus, Loader2, Edit, Trash2, X, GripVertical } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { toast } from 'sonner'

const STATUS_OPTS = [
  { value: 'planned',      label: 'Planned' },
  { value: 'in_progress',  label: 'In Progress' },
  { value: 'beta',         label: 'Beta' },
  { value: 'released',     label: 'Released' },
  { value: 'deprecated',   label: 'Deprecated' },
]
const PRIORITY_OPTS = ['low', 'medium', 'high', 'critical']

export default function AdminRoadmapPage() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null) // null | { ... }
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/roadmap', { cache: 'no-store' }); if (r.ok) { const d = await r.json(); setItems(d.items || []) } } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const openNew = () => setEditing({ title: '', description: '', status: 'planned', priority: 'medium', category: 'feature', version: '', order: 100, visible: true })

  const save = async () => {
    if (!editing.title?.trim()) { toast.error('Title required'); return }
    setSaving(true)
    try {
      const url = editing.id ? `/api/admin/roadmap/${editing.id}` : '/api/admin/roadmap'
      const method = editing.id ? 'PATCH' : 'POST'
      const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editing) })
      if (!r.ok) throw new Error('Failed to save')
      toast.success(editing.id ? 'Updated' : 'Created')
      setEditing(null); await load()
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  const remove = async (id) => {
    if (!confirm('Delete this roadmap item?')) return
    const r = await fetch(`/api/admin/roadmap/${id}`, { method: 'DELETE' })
    if (r.ok) { toast.success('Deleted'); await load() } else toast.error('Failed')
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Public Roadmap"
        subtitle="Manage /product-roadmap without redeploying. Changes go live immediately."
        icon={Rocket}
        right={<Button size="sm" onClick={openNew} className="bg-purple-500 hover:bg-purple-600 rounded-xl gap-2"><Plus className="w-3.5 h-3.5" /> Add item</Button>}
      />

      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
      ) : items.length === 0 ? (
        <AdminEmptyState icon={Rocket} title="No roadmap items yet" hint="Add your first item — the public /product-roadmap page will update immediately." />
      ) : (
        <GlassCard className="p-4">
          <div className="space-y-2">{items.map(it => (
            <div key={it.id} className="flex items-start gap-3 p-3 rounded-xl border border-border/40 hover:border-purple-500/30 transition">
              <GripVertical className="w-4 h-4 text-muted-foreground mt-1 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className="font-medium">{it.title}</span>
                  <Badge className={statusColor(it.status)}>{it.status.replace('_',' ')}</Badge>
                  {it.priority !== 'medium' && <Badge variant="outline" className="text-[10px]">{it.priority}</Badge>}
                  {it.version && <Badge className="text-[10px] bg-purple-500/15 text-purple-300 border-purple-500/30">v{it.version}</Badge>}
                  {!it.visible && <Badge variant="outline" className="text-[10px] opacity-50">hidden</Badge>}
                </div>
                {it.description && <div className="text-xs text-muted-foreground leading-relaxed">{it.description}</div>}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button onClick={() => setEditing(it)} className="w-8 h-8 rounded-lg grid place-items-center hover:bg-white/5" aria-label="Edit"><Edit className="w-3.5 h-3.5" /></button>
                <button onClick={() => remove(it.id)} className="w-8 h-8 rounded-lg grid place-items-center hover:bg-red-500/20 hover:text-red-400" aria-label="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ))}</div>
        </GlassCard>
      )}

      <Dialog open={!!editing} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="bg-background border-border/60 sm:max-w-lg">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Rocket className="w-4 h-4 text-purple-400" /> {editing?.id ? 'Edit item' : 'New roadmap item'}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div><label className="text-xs text-muted-foreground">Title *</label><Input value={editing.title} onChange={e => setEditing({...editing, title: e.target.value})} className="mt-1 bg-secondary/60" placeholder="e.g. AI Cover Letter" /></div>
              <div><label className="text-xs text-muted-foreground">Description</label><Textarea rows={3} value={editing.description} onChange={e => setEditing({...editing, description: e.target.value})} className="mt-1 bg-secondary/60" placeholder="1-3 sentences on what this feature does" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-xs text-muted-foreground">Status</label><select value={editing.status} onChange={e => setEditing({...editing, status: e.target.value})} className="w-full mt-1 h-10 px-3 rounded-xl bg-secondary/60 border border-border/60 text-sm">{STATUS_OPTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
                <div><label className="text-xs text-muted-foreground">Priority</label><select value={editing.priority} onChange={e => setEditing({...editing, priority: e.target.value})} className="w-full mt-1 h-10 px-3 rounded-xl bg-secondary/60 border border-border/60 text-sm">{PRIORITY_OPTS.map(p => <option key={p} value={p}>{p}</option>)}</select></div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-xs text-muted-foreground">Version (optional)</label><Input value={editing.version || ''} onChange={e => setEditing({...editing, version: e.target.value})} className="mt-1 bg-secondary/60" placeholder="e.g. 3.1" /></div>
                <div><label className="text-xs text-muted-foreground">Order</label><Input type="number" value={editing.order} onChange={e => setEditing({...editing, order: Number(e.target.value)})} className="mt-1 bg-secondary/60" /></div>
              </div>
              <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={!!editing.visible} onChange={e => setEditing({...editing, visible: e.target.checked})} /> Visible on public roadmap</label>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={save} disabled={saving} className="bg-purple-500 hover:bg-purple-600">{saving ? 'Saving…' : 'Save'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function statusColor(s) {
  return {
    planned:     'bg-purple-500/15 text-purple-300 border-purple-500/30',
    in_progress: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    beta:        'bg-sky-500/15 text-sky-300 border-sky-500/30',
    released:    'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    deprecated:  'bg-secondary text-muted-foreground border-border/40',
  }[s] || 'bg-secondary'
}
