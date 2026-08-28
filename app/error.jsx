'use client'
// Root error boundary — branded. Rendered by Next.js when any page under
// the root layout throws during render or in a client effect.
import { useEffect } from 'react'
import Link from 'next/link'
import { AlertTriangle, Home, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    // Best-effort client-error log — never blocks rendering.
    try {
      fetch('/api/log/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: error?.message || 'unknown',
          digest: error?.digest || null,
          stack: (error?.stack || '').split('\n').slice(0, 6).join('\n'),
          page: typeof window !== 'undefined' ? window.location.pathname : 'unknown',
        }),
      }).catch(() => {})
    } catch {}
  }, [error])

  return (
    <div className="min-h-screen grid-bg grid place-items-center px-6">
      <div className="max-w-md w-full text-center">
        <div className="mx-auto w-16 h-16 hexagon gradient-purple grid place-items-center purple-glow mb-6">
          <AlertTriangle className="w-6 h-6 text-white" />
        </div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mb-3">
          Something went <span className="gradient-text">un-cooked</span>.
        </h1>
        <p className="text-muted-foreground text-sm mb-6">
          We hit a snag rendering this page. It has been logged automatically and we'll take a look. Try again — it usually works on the second attempt.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button onClick={() => reset()} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 h-11 px-6 purple-glow">
            <RotateCcw className="w-4 h-4" /> Retry
          </Button>
          <Link href="/">
            <Button variant="outline" className="rounded-2xl gap-2 h-11 px-6 border-border/60">
              <Home className="w-4 h-4" /> Home
            </Button>
          </Link>
        </div>
        {error?.digest && (
          <div className="mt-6 text-[10px] text-muted-foreground font-mono">ref: {error.digest}</div>
        )}
      </div>
    </div>
  )
}
