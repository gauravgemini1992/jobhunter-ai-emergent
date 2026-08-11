'use client'
// Client-side analytics loader. All IDs read from NEXT_PUBLIC_* env vars.
// Safely no-ops when a given ID is not set — deploy-safe placeholders.
import Script from 'next/script'
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

export function AnalyticsProviders() {
  const gaId = process.env.NEXT_PUBLIC_GA_ID
  const clarityId = process.env.NEXT_PUBLIC_CLARITY_ID
  const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN
  const pathname = usePathname()

  // Page-view tracking for GA4 SPA navigations.
  useEffect(() => {
    if (!gaId || typeof window === 'undefined' || !window.gtag) return
    window.gtag('event', 'page_view', { page_path: pathname })
  }, [pathname, gaId])

  // Server-side visitor beacon — captures ALL visits (even without GA).
  useEffect(() => {
    if (typeof window === 'undefined') return
    // Fire-and-forget. Do not block UI.
    fetch('/api/log/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        path: pathname,
        referrer: document.referrer || '',
        userAgent: navigator.userAgent || '',
        screen: `${window.screen?.width}x${window.screen?.height}`,
        language: navigator.language || '',
        timestamp: new Date().toISOString(),
      }),
    }).catch(() => {})
  }, [pathname])

  return (
    <>
      {gaId && (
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

      {clarityId && (
        <Script id="clarity-init" strategy="afterInteractive">{`
          (function(c,l,a,r,i,t,y){
            c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
            t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
            y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
          })(window, document, "clarity", "script", "${clarityId}");
        `}</Script>
      )}

      {sentryDsn && (
        <Script id="sentry-loader" strategy="afterInteractive">{`
          try {
            window.__NCJ_SENTRY_DSN = ${JSON.stringify(sentryDsn)};
            var s = document.createElement('script');
            s.src = 'https://browser.sentry-cdn.com/7.119.0/bundle.tracing.min.js';
            s.crossOrigin = 'anonymous';
            s.onload = function() {
              if (window.Sentry) {
                window.Sentry.init({
                  dsn: window.__NCJ_SENTRY_DSN,
                  tracesSampleRate: 0.1,
                  environment: ${JSON.stringify(process.env.NODE_ENV || 'production')},
                });
              }
            };
            document.head.appendChild(s);
          } catch(e) {}
        `}</Script>
      )}
    </>
  )
}
