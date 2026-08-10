'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, RotateCcw, ChevronLeft, Copy, Check } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'

// Route-segment error boundary for the entire (dashboard) group.
// Anything that throws inside dashboard/*, /jobs, /interview, /roadmap, /resume,
// /ats, /coach, /companies, /reports, /analytics, /settings, /admin gets
// caught here — users see a graceful recovery UI + one-click details copy.
export default function DashboardError({ error, reset }) {
  const [copied, setCopied] = useState(false)
  const [reported, setReported] = useState(false)

  useEffect(() => {
    // eslint-disable-next-line no-console
    console.error('[dashboard.error]', error)

    // Best-effort ship to server so we notice crashes before users report them.
    // Non-blocking, ignores all errors.
    ;(async () => {
      try {
        await fetch('/api/log/client-error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            message: error?.message || String(error) || 'Unknown error',
            stack: (error?.stack || '').slice(0, 4000),
            digest: error?.digest || null,
            url: typeof window !== 'undefined' ? window.location.href : null,
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
            timestamp: new Date().toISOString(),
            severity: 'error',
            source: 'dashboard.error_boundary',
          }),
        })
        setReported(true)
      } catch { /* logging is best-effort */ }
    })()
  }, [error])

  const message = error?.message || 'Something unexpected happened'
  const digest = error?.digest || 'no-digest'

  const copyDetails = async () => {
    const details = [
      `Error: ${message}`,
      `Digest: ${digest}`,
      `URL: ${typeof window !== 'undefined' ? window.location.href : '(unknown)'}`,
      `Time: ${new Date().toISOString()}`,
      `Agent: ${typeof navigator !== 'undefined' ? navigator.userAgent : '(unknown)'}`,
      '',
      `Stack:`,
      (error?.stack || '(no stack)').slice(0, 2000),
    ].join('\n')
    try {
      await navigator.clipboard.writeText(details)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      // Fallback for browsers that block clipboard on error pages
      const t = document.createElement('textarea')
      t.value = details
      document.body.appendChild(t); t.select()
      document.execCommand('copy'); document.body.removeChild(t)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    }
  }

  return (
    <div className="min-h-[70vh] grid place-items-center p-4">
      <GlassCard strong className="max-w-lg w-full p-8 text-center">
        <div className="w-14 h-14 rounded-3xl bg-red-500/15 grid place-items-center mx-auto mb-4">
          <AlertTriangle className="w-7 h-7 text-red-400" />
        </div>
        <h2 className="text-xl font-semibold mb-1">Something broke on this page</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Your data is safe. Try reloading — if the issue keeps happening,
          go back to the dashboard and copy the details so we can dig in.
        </p>
        <div className="text-[11px] text-muted-foreground bg-background/40 rounded-xl p-2 mb-5 break-all text-left">
          <div><span className="text-red-400">Error:</span> {message}</div>
          <div><span className="text-purple-400">Digest:</span> {digest}</div>
          {reported && <div className="text-emerald-400 text-[10px] mt-1">✓ We’ve logged this on our side</div>}
        </div>
        <div className="flex gap-2 justify-center flex-wrap">
          <Button onClick={() => reset()} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2">
            <RotateCcw className="w-4 h-4" /> Try again
          </Button>
          <Button onClick={copyDetails} variant="outline" className="rounded-2xl gap-2">
            {copied ? <><Check className="w-4 h-4 text-emerald-400" /> Copied</> : <><Copy className="w-4 h-4" /> Copy details</>}
          </Button>
          <Link href="/dashboard"><Button variant="outline" className="rounded-2xl gap-2"><ChevronLeft className="w-4 h-4" /> Dashboard</Button></Link>
        </div>
      </GlassCard>
    </div>
  )
}
