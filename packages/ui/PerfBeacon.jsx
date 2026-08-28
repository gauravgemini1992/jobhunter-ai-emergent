'use client'
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

// Web Vitals beacon — client-side. Fires once per route change, non-blocking.
// Backend receives at POST /api/log/perf and aggregates into /admin/performance.
export function PerfBeacon() {
  const pathname = usePathname()
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.__perfBeaconSent) return

    // Wait until the page settles.
    const timer = setTimeout(async () => {
      try {
        const nav = performance.getEntriesByType?.('navigation')?.[0]
        const paint = performance.getEntriesByType?.('paint') || []
        const lcpEntry = performance.getEntriesByType?.('largest-contentful-paint')?.slice(-1)?.[0]
        const fcp = paint.find(p => p.name === 'first-contentful-paint')?.startTime
        const sample = {
          route: pathname || window.location.pathname,
          ttfb: nav ? Math.round(nav.responseStart - nav.startTime) : null,
          lcp: lcpEntry ? Math.round(lcpEntry.startTime) : (fcp ? Math.round(fcp) : null),
          cls: null, // requires PerformanceObserver stream; kept null for MVP
          load: nav ? Math.round(nav.loadEventEnd - nav.startTime) : null,
          nav_type: nav?.type || null,
          ua: navigator.userAgent,
        }
        // Only send if we actually have any signal
        if (sample.ttfb || sample.lcp || sample.load) {
          await fetch('/api/log/perf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify(sample),
          }).catch(() => {})
          window.__perfBeaconSent = true
        }
      } catch { /* best-effort */ }
    }, 3000)
    return () => clearTimeout(timer)
  }, [pathname])
  return null
}
