'use client'
import { useEffect } from 'react'
import Link from 'next/link'
import { AlertTriangle, RotateCcw, ChevronLeft } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'

// Route-segment error boundary for the entire (dashboard) group.
// Any client-side exception inside dashboard/*, /jobs, /interview, /roadmap,
// /resume, /ats, /coach, /companies, /reports, /analytics, /settings, /admin
// is caught here and rendered gracefully instead of showing a white screen.
export default function DashboardError({ error, reset }) {
  useEffect(() => {
    // eslint-disable-next-line no-console
    console.error('[dashboard.error]', error)
  }, [error])

  const message = error?.message || 'Something unexpected happened'
  const digest = error?.digest ? `#${error.digest}` : ''

  return (
    <div className="min-h-[70vh] grid place-items-center p-4">
      <GlassCard strong className="max-w-lg w-full p-8 text-center">
        <div className="w-14 h-14 rounded-3xl bg-red-500/15 grid place-items-center mx-auto mb-4">
          <AlertTriangle className="w-7 h-7 text-red-400" />
        </div>
        <h2 className="text-xl font-semibold mb-1">Something broke on this page</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Your data is safe. Try reloading — if the issue keeps happening,
          go back to the dashboard and the app will pick up from where you left off.
        </p>
        <div className="text-[11px] text-muted-foreground bg-background/40 rounded-xl p-2 mb-5 break-all">
          {message} <span className="text-purple-400">{digest}</span>
        </div>
        <div className="flex gap-2 justify-center">
          <Button onClick={() => reset()} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><RotateCcw className="w-4 h-4" /> Try again</Button>
          <Link href="/dashboard"><Button variant="outline" className="rounded-2xl gap-2"><ChevronLeft className="w-4 h-4" /> Back to Dashboard</Button></Link>
        </div>
      </GlassCard>
    </div>
  )
}
