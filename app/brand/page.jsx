import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Brand Guidelines · Voice, Logo, Colour, Type · Not Cooked Jobs',
  description: 'The public brand guidelines for Not Cooked Jobs — logo usage, colour tokens, typography, voice, and downloadable brand assets.',
  alternates: { canonical: '/brand' },
  openGraph: { title: 'Brand Guidelines · Not Cooked Jobs', description: 'Public brand guidelines and downloadable assets.', url: `${BASE}/brand`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og/brand.png`, width: 1200, height: 630, alt: 'Brand Guidelines' }] },
  twitter: { card: 'summary_large_image', title: 'Brand Guidelines · Not Cooked Jobs' },
  keywords: ['brand guidelines', 'brand assets', 'logo', 'colours', 'typography', 'notcookedjobs brand'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Brand', href: '/brand' }]} />
      <MarketingPageShell eyebrow="Brand Guidelines" title="The signature" emphasis="of the Career OS." tone="gold"
        subtitle="Cinematic. Precise. Human. These guidelines exist so every touchpoint — from a tweet to a press interview to a partner integration — feels unmistakably Not Cooked Jobs.">
        <h2>Name & spelling</h2>
        <ul>
          <li><strong>Full name:</strong> Not Cooked Jobs</li>
          <li><strong>Short name:</strong> Not Cooked Jobs (never “NCJ” in public copy)</li>
          <li><strong>Domain:</strong> notcookedjobs.com</li>
          <li><strong>Product line:</strong> The AI Career Operating System</li>
        </ul>
        <h2>Voice</h2>
        <ul>
          <li><strong>Cinematic on landing pages.</strong> Think Apple Keynote, OpenAI, Linear, Stripe. Premium, minimal, confident.</li>
          <li><strong>Conversational in guides.</strong> Founder-led, educational, trustworthy. First-person plural, no corporate jargon.</li>
          <li><strong>Never:</strong> hype, fake urgency, emoji-stuffed CTAs, corporate legalese where plain English fits.</li>
        </ul>
        <h2>Colour tokens</h2>
        <ul>
          <li><strong>Gold gradient</strong> — <code>#FFE4A8 → #F5C97B → #C9962F</code> — primary CTAs and highlights.</li>
          <li><strong>Purple gradient</strong> — <code>#B79CFF → #A88BFA → #6C4CE0</code> — secondary CTAs, AI moments.</li>
          <li><strong>Ink</strong> — <code>#050308</code> and <code>#060916</code> — page and header backgrounds.</li>
          <li><strong>Glass</strong> — <code>rgba(255,255,255,0.06)</code> — card surfaces.</li>
        </ul>
        <h2>Typography</h2>
        <ul>
          <li><strong>Display:</strong> Instrument Serif (400, italic supported).</li>
          <li><strong>Text:</strong> Inter (400/500/600/700).</li>
          <li><strong>Micro-copy:</strong> Uppercase, tracked 0.22–0.32em, 10–12px.</li>
        </ul>
        <h2>Logo</h2>
        <ul>
          <li>Use the gold mandala mark at 32–64px in headers, 128px+ on hero surfaces.</li>
          <li>Always pair with the wordmark unless space is severely constrained.</li>
          <li>Never recolour the mark. Never place it on a light background without the dark surface behind it.</li>
        </ul>
        <h2>Downloads</h2>
        <p>Press-ready SVG logos, brand kit ZIP, and boilerplate copy are all on the <a href="/media-kit">Media Kit</a> and <a href="/press">Press</a> pages.</p>
        <h2>Attribution</h2>
        <p>“Powered by Not Cooked Jobs” is welcome — link to the homepage. For partnership marks and co-branding, contact <a href="/partners">Partners</a>.</p>
      </MarketingPageShell>
    </>
  )
}
