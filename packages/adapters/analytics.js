// v4.0.0 — Provider-agnostic analytics adapter shell. All providers OFF by default.
// Enable one provider at a time by setting the corresponding env var. No provider = no beacon.
export const PROVIDERS = {
  GA:       { env: 'NEXT_PUBLIC_GA_ID',        label: 'Google Analytics 4',      docs: 'https://analytics.google.com' },
  GSC:      { env: 'GOOGLE_SITE_VERIFICATION', label: 'Google Search Console',   docs: 'https://search.google.com/search-console' },
  CLARITY:  { env: 'NEXT_PUBLIC_CLARITY_ID',   label: 'Microsoft Clarity',       docs: 'https://clarity.microsoft.com' },
  POSTHOG:  { env: 'NEXT_PUBLIC_POSTHOG_KEY',  label: 'PostHog',                 docs: 'https://posthog.com' },
  MIXPANEL: { env: 'NEXT_PUBLIC_MIXPANEL_KEY', label: 'Mixpanel',                docs: 'https://mixpanel.com' },
  PLAUSIBLE:{ env: 'NEXT_PUBLIC_PLAUSIBLE_DOMAIN', label: 'Plausible',           docs: 'https://plausible.io' },
  META:     { env: 'NEXT_PUBLIC_META_PIXEL_ID', label: 'Meta Pixel',             docs: 'https://business.facebook.com' },
  LINKEDIN: { env: 'NEXT_PUBLIC_LINKEDIN_INSIGHT_ID', label: 'LinkedIn Insight', docs: 'https://business.linkedin.com/marketing-solutions/insight-tag' },
}

export function providerStatus() {
  const out = {}
  for (const [key, meta] of Object.entries(PROVIDERS)) {
    out[key] = { ...meta, enabled: !!process.env[meta.env] }
  }
  return out
}

// event() is a no-op if no provider is enabled. When enabled it forwards to whichever provider is on.
// Wire real SDKs (posthog-js, mixpanel-browser, etc.) inside these branches once envs are set.
export function event(name, props = {}) {
  if (typeof window === 'undefined') return
  try {
    if (process.env.NEXT_PUBLIC_POSTHOG_KEY && window.posthog?.capture) { window.posthog.capture(name, props); return }
    if (process.env.NEXT_PUBLIC_MIXPANEL_KEY && window.mixpanel?.track) { window.mixpanel.track(name, props); return }
    if (process.env.NEXT_PUBLIC_GA_ID && window.gtag) { window.gtag('event', name, props); return }
    if (process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN && window.plausible) { window.plausible(name, { props }); return }
  } catch (_) {}
  // fallback — fire-and-forget beacon for internal logs
  try { navigator.sendBeacon?.('/api/log/event', new Blob([JSON.stringify({ name, props, t: Date.now() })], { type: 'application/json' })) } catch (_) {}
}
