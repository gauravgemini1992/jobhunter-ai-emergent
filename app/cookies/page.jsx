import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
export const metadata = { title: 'Cookie Policy · Not Cooked Jobs' }
export default function Page() {
  return (
    <MarketingPageShell eyebrow="Cookie Policy" title="How we use" emphasis="cookies." tone="gold" updated="June 2025"
      subtitle="We use a minimal set of cookies to run the platform and understand what to build next. You control the rest.">
      <h2>Strictly necessary</h2>
      <p>Session cookies from Clerk keep you signed in. Preference cookies remember your consent choice. Without these, the platform will not work.</p>
      <h2>Analytics</h2>
      <p>If you accept analytics, we may load a privacy-respecting analytics provider (e.g. Plausible or PostHog) to see which rooms are used and where users struggle. Disable via the cookie banner or your browser.</p>
      <h2>Marketing</h2>
      <p>None today. If we ever add them, we’ll ask first.</p>
      <h2>Change your choice</h2>
      <p>Click the small shield icon at the bottom of the site, or manage cookies from <a href="/settings">Settings</a>.</p>
    </MarketingPageShell>
  )
}
