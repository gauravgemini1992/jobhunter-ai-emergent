'use client'
// Client-side analytics loader.
//
//  * The visit record is a first-party beacon to our own server (/api/log/visit). It sets no cookie and is always on, except in a
//    browser where the owner has turned on "Don't count this browser" (Admin > Visitor Analytics).
//  * Google Analytics 4 and Microsoft Clarity load ONLY after the visitor accepts analytics cookies, and only when their IDs are set
//    (NEXT_PUBLIC_GA_ID, NEXT_PUBLIC_CLARITY_ID). Turning analytics off in Cookie settings tells them to stop at once.
//  * Clarity starts only on public pages (private-paths.js). The signed-in app is also marked so that Clarity hides its text and fields
//    if a visit carries on from a public page into the app.
import Script from 'next/script'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getConsent } from '@/packages/ui/consent/CookieConsent'
import { readCampaign } from '@/packages/utils/visit-tags'
import { isPrivatePath } from './private-paths'
import { isIgnored } from './ignore-me'

// An ID from the environment is used only if it looks like an ID (letters, digits, - and _); a stray space, quote or newline pasted
// into the setting is trimmed or the ID is ignored, so it can never end up inside the page's script.
const safeId = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(v.trim()) ? v.trim() : '')

// What this page load looked like when it began, read once. Only the first record of a page load is an "arrival" (it carries the
// referrer and the campaign tags of the link); the pages after it are moves inside the site. A reload is not an arrival either.
let recordsSent = 0
let arrival = null
function readArrival() {
  if (arrival) return arrival
  let reload = false
  try { reload = performance.getEntriesByType('navigation')[0]?.type === 'reload' } catch { /* not supported */ }
  arrival = { campaign: readCampaign(window.location.search), referrer: document.referrer || '', reload }
  return arrival
}

export function AnalyticsProviders() {
  const gaId = safeId(process.env.NEXT_PUBLIC_GA_ID)
  const clarityId = safeId(process.env.NEXT_PUBLIC_CLARITY_ID)
  const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN
  const pathname = usePathname()
  const [consent, setLocalConsent] = useState(null)
  const [ignored, setIgnoredFlag] = useState(false)

  useEffect(() => {
    setLocalConsent(getConsent())
    setIgnoredFlag(isIgnored())
    const handler = (e) => setLocalConsent(e.detail || getConsent())
    if (typeof window !== 'undefined') window.addEventListener('ncj:consent-updated', handler)
    return () => { if (typeof window !== 'undefined') window.removeEventListener('ncj:consent-updated', handler) }
  }, [])

  // A browser the owner has switched off never loads the tools either.
  const allowAnalytics = !!consent?.analytics && !ignored

  // Cookie settings: tell the tools the new choice at once. (From the next page load an unaccepted tool is not loaded at all.)
  useEffect(() => {
    if (typeof window === 'undefined' || consent === null) return
    try {
      if (gaId) window[`ga-disable-${gaId}`] = !allowAnalytics
      if (typeof window.gtag === 'function') window.gtag('consent', 'update', { analytics_storage: allowAnalytics ? 'granted' : 'denied' })
      if (typeof window.clarity === 'function') window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: allowAnalytics ? 'granted' : 'denied' })
    } catch { /* a blocked tool must never break the page */ }
  }, [allowAnalytics, consent, gaId])

  // The signed-in app is marked for Clarity ("data-clarity-mask" hides the text and form fields inside it, portals such as dialogs included).
  useEffect(() => {
    if (typeof document === 'undefined') return
    if (isPrivatePath(pathname)) document.body.setAttribute('data-clarity-mask', 'true')
    else document.body.removeAttribute('data-clarity-mask')
  }, [pathname])

  // Cookieless server-side visit record.
  useEffect(() => {
    if (typeof window === 'undefined' || !pathname) return
    if (isIgnored()) return
    const first = recordsSent === 0
    recordsSent += 1
    const start = first ? readArrival() : null
    fetch('/api/log/visit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({
        path: pathname,
        referrer: start ? start.referrer : '',
        landing: !!start && !start.reload,
        userAgent: navigator.userAgent || '',
        screen: `${window.screen?.width}x${window.screen?.height}`,
        language: navigator.language || '',
        wd: navigator.webdriver === true ? 1 : 0,
        ...(start ? start.campaign : {}),
      }),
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
            window['ga-disable-${gaId}'] = false;
            gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
            gtag('js', new Date());
            gtag('config', '${gaId}', { allow_google_signals: false, allow_ad_personalization_signals: false });
          `}</Script>
        </>
      )}
      {allowAnalytics && clarityId && !isPrivatePath(pathname) && (
        <Script id="clarity-init" strategy="afterInteractive">{`
          (function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${clarityId}");
          try { window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' }); } catch (e) {}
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
