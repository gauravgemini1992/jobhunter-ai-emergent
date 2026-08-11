'use client'
// Client-side analytics loader. GATED on cookie consent.
// GA4 + Clarity only load after user opts in. Server-side visitor beacon is cookieless.
import Script from 'next/script'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getConsent } from '@/packages/ui/consent/CookieConsent'

export function AnalyticsProviders() {
  const gaId = process.env.NEXT_PUBLIC_GA_ID
  const clarityId = process.env.NEXT_PUBLIC_CLARITY_ID
  const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN
  const pathname = usePathname()
  const [consent, setLocalConsent] = useState(null)

  useEffect(() => {
    setLocalConsent(getConsent())
    const handler = (e) => setLocalConsent(e.detail || getConsent())
    if (typeof window !== 'undefined') window.addEventListener('ncj:consent-updated', handler)
    return () => { if (typeof window !== 'undefined') window.removeEventListener('ncj:consent-updated', handler) }
  }, [])

  const allowAnalytics = !!consent?.analytics

  useEffect(() => {
    if (!allowAnalytics || !gaId || typeof window === 'undefined' || !window.gtag) return
    window.gtag('event', 'page_view', { page_path: pathname })
  }, [pathname, gaId, allowAnalytics])

  // Cookieless server-side visitor beacon — always active.
  useEffect(() => {
    if (typeof window === 'undefined') return
    fetch('/api/log/visit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ path: pathname, referrer: document.referrer || '', userAgent: navigator.userAgent || '', screen: `${window.screen?.width}x${window.screen?.height}`, language: navigator.language || '', timestamp: new Date().toISOString() }),
    }).catch(() => {})
  }, [pathname])

  return (
    <>
      {allowAnalytics && gaId && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
          <Script id="ga4-init" strategy="afterInteractive">{`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            window.gtag = gtag;
            gtag('js', new Date());
            gtag('config', '${gaId}', { anonymize_ip: true, send_page_view: true });
          `}</Script>
        </>
      )}
      {allowAnalytics && clarityId && (
        <Script id="clarity-init" strategy="afterInteractive">{`
          (function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${clarityId}");
        `}</Script>
      )}
      {/* Sentry loads without consent gate — operational error monitor, not marketing */}
      {sentryDsn && (
        <Script id="sentry-loader" strategy="afterInteractive">{`
          try { window.__NCJ_SENTRY_DSN = ${JSON.stringify(sentryDsn)};
            var s = document.createElement('script'); s.src = 'https://browser.sentry-cdn.com/7.119.0/bundle.tracing.min.js'; s.crossOrigin = 'anonymous';
            s.onload = function() { if (window.Sentry) window.Sentry.init({ dsn: window.__NCJ_SENTRY_DSN, tracesSampleRate: 0.1, environment: ${JSON.stringify(process.env.NODE_ENV || 'production')} }); };
            document.head.appendChild(s);
          } catch(e) {}
        `}</Script>
      )}
    </>
  )
}
