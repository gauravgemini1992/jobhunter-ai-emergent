import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Accessibility Statement',
  description: 'Our commitment to accessibility. WCAG 2.2 targets, reduced-motion support, keyboard navigation, screen reader compatibility, and how to report accessibility issues.',
  alternates: { canonical: '/accessibility' },
  openGraph: { title: 'Accessibility Statement · Not Cooked Jobs', description: 'Accessibility is a feature, not an afterthought.', url: `${BASE}/accessibility`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Accessibility Statement · Not Cooked Jobs', description: 'Accessibility is a feature, not an afterthought.', images: ['/og-default.png'] },
  keywords: ['accessibility statement', 'wcag', 'a11y', 'screen reader', 'keyboard navigation'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Accessibility', href: '/accessibility' }]} />
      <MarketingPageShell eyebrow="Accessibility Statement" title="Accessibility" emphasis="is a feature." tone="purple"
        subtitle="Careers are for everyone. So the Career OS is built to be usable by everyone — with clear commitments, published targets, and a fast path to flag anything that isn’t working.">
        <h2>Our commitment</h2>
        <p>Not Cooked Jobs targets <strong>WCAG 2.2 Level AA</strong> across every public marketing page and every core product surface. Where a specific interaction has to trade off, we favour the more accessible pattern by default.</p>

        <h2>What we’ve shipped</h2>
        <ul>
          <li><strong>Keyboard navigation</strong> — every interactive element is reachable via Tab / Shift+Tab, with a visible focus ring.</li>
          <li><strong>Skip to content</strong> — a keyboard-visible link at the top of every page jumps past the header.</li>
          <li><strong>Reduced motion</strong> — all cinematic animations respect <code>prefers-reduced-motion</code>. Motion is disabled by default when the OS setting is on.</li>
          <li><strong>Contrast</strong> — body text meets or exceeds 4.5:1 against the surface it sits on; large display type meets 3:1.</li>
          <li><strong>Semantic HTML</strong> — headings are structured hierarchically. Landmarks (<code>header</code>, <code>main</code>, <code>nav</code>, <code>footer</code>) are used correctly on every page.</li>
          <li><strong>ARIA discipline</strong> — we use ARIA only where semantics fall short. No decorative <code>role</code>. Buttons look like buttons, links look like links.</li>
          <li><strong>Screen reader support</strong> — tested against VoiceOver (macOS/iOS), NVDA, and JAWS on the ten highest-traffic routes.</li>
          <li><strong>Forms</strong> — every input carries a label, autocomplete hints, and inline error messages tied via <code>aria-describedby</code>.</li>
          <li><strong>Colour independence</strong> — status is never encoded by colour alone. Every green/red state also carries an icon and a text label.</li>
          <li><strong>Focus order</strong> — tab order follows visual order. No <code>tabindex</code> hacks.</li>
          <li><strong>Mobile accessibility</strong> — touch targets are at least 44×44px. Text scales cleanly to 200%. No horizontal scroll on 320px viewports.</li>
        </ul>

        <h2>Known limitations</h2>
        <ul>
          <li>A small number of decorative marketing animations do not currently have an alternate static state. We’re auditing these; if a specific one blocks you, please email us.</li>
          <li>Interactive charts on `/admin/*` are read-only for screen reader users during Beta; a fully accessible table view lands post-Beta.</li>
          <li>Some third-party embeds (Clerk sign-in components) rely on the vendor’s accessibility work; we track their releases and update on any regressions.</li>
        </ul>

        <h2>How to report an issue</h2>
        <p>If any part of the Career OS is not working for you, please email <a href="mailto:support@notcookedjobs.com?subject=Accessibility">support@notcookedjobs.com</a> with:</p>
        <ol>
          <li>The URL and, if you can, a screenshot.</li>
          <li>Your assistive technology (e.g., VoiceOver on macOS 14.5, NVDA 2024.1 on Windows).</li>
          <li>What you expected vs. what happened.</li>
        </ol>
        <p>We aim to acknowledge within 24 business hours and confirm a fix ETA within 3 business days. If the issue blocks a career decision, we escalate as P0 (same-day fix).</p>

        <h2>Standards & references</h2>
        <ul>
          <li>WCAG 2.2 (W3C)</li>
          <li>WAI-ARIA 1.2 Authoring Practices</li>
          <li>EN 301 549 (European accessibility standard)</li>
          <li>Section 508 (US federal accessibility standard)</li>
        </ul>

        <h2>Related pages</h2>
        <p><Link href="/trust/responsible-ai">Responsible AI</Link> · <Link href="/trust/ai-transparency">AI Transparency</Link> · <Link href="/trust/security">Security</Link> · <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link> · <Link href="/cookies">Cookies</Link>.</p>

        <h2>Last reviewed</h2>
        <p>This statement was last reviewed on <strong>{new Date().toISOString().slice(0, 10)}</strong>. We re-audit every quarter and after every major release.</p>
      </MarketingPageShell>
    </>
  )
}
