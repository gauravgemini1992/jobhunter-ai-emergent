'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { FileBarChart2, Download, ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { timeAgo } from '@/packages/utils/format'
import { AnalysisResults } from '@/packages/ui/resume/AnalysisResults'
import { Room, RoomHeader } from '@/packages/ui/os/Room'

export default function ReportsPage() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState(null)

  useEffect(() => { (async () => { const r = await fetch('/api/reports/list'); const d = await r.json(); setItems(d.items || []); setLoading(false) })() }, [])

  const open = async (id) => { const r = await fetch(`/api/reports/${id}`); const d = await r.json(); if (r.ok) setDetail(d) }

  if (detail) return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Button variant="ghost" onClick={() => setDetail(null)} className="gap-2"><ArrowLeft className="w-4 h-4" /> Back to reports</Button>
        <Button onClick={() => window.print()} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Download className="w-4 h-4" /> Print / Save as PDF</Button>
      </div>
      <AnalysisResults resume={detail} />
    </div>
  )

  return (
    <Room tone="dashboard">
      <RoomHeader
        chapterN="12"
        chapterTitle="Reports"
        title="Every analysis,"
        emphasis="a shareable story."
        narrator={items.length ? `${items.length} report${items.length > 1 ? 's' : ''} on file. Open any to review, print or share.` : 'Every resume analysis becomes a shareable, printable report.'}
        tone="gold"
      />
      <div className="space-y-6">

      {loading ? <LoadingSkeleton count={3} height="h-24" /> :
        items.length === 0 ? (
          <GlassCard className="p-10 text-center">
            <div className="w-14 h-14 mx-auto rounded-3xl gradient-purple grid place-items-center mb-4 soft-glow"><FileBarChart2 className="w-6 h-6 text-white" /></div>
            <div className="text-lg font-medium">No reports yet</div>
            <div className="text-sm text-muted-foreground mt-1 mb-4">Upload a resume to generate your first report.</div>
            <Link href="/resume"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl">Analyze Resume</Button></Link>
          </GlassCard>
        ) : (
          <GlassCard className="p-4">
            <div className="flex flex-col gap-2">
              {items.map(r => (
                <div key={r.id} className="flex items-center gap-4 p-3 rounded-2xl hover:bg-background/60 transition-colors">
                  <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-400 grid place-items-center shrink-0"><FileBarChart2 className="w-4 h-4" /></div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{r.title}</div>
                    <div className="text-xs text-muted-foreground">{timeAgo(r.created_at)}</div>
                  </div>
                  {r.ats_score != null && <Badge className="bg-emerald-500/12 text-emerald-300 border-emerald-500/30">ATS {r.ats_score}%</Badge>}
                  <Button size="sm" onClick={() => open(r.id)} variant="ghost">Open</Button>
                </div>
              ))}
            </div>
          </GlassCard>
        )
      }
      </div>
    </Room>
  )
}
