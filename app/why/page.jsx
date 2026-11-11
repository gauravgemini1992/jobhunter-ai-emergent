import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { FROM_PRICE } from '@/packages/seo/pricing-copy'
export const metadata = {
  title: { absolute: 'Why Not Cooked Jobs · The Career OS' },
  description: 'Six intelligence engines, one narrative. Explainable where it matters, and cinematic on purpose.',
  alternates: { canonical: '/why' },
  openGraph: { title: 'Why Not Cooked Jobs', description: 'One AI Career Operating System that sees the whole career.', url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/why`, type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Why Not Cooked Jobs', description: 'One AI Career Operating System that sees the whole career.', images: ['/og-default.png'] },
}
export default function Page() {
  return (
    <MarketingPageShell eyebrow="Why the OS" title="Six engines," emphasis="one narrative." tone="purple"
      subtitle="Every career decision touches multiple systems. Every existing tool sees one. We built the one that sees them all.">
      <h2>What sets it apart</h2>
      <ul>
        <li><strong>Explainable AI.</strong> Each ATS suggestion shows the points it could add, so you can see what is worth fixing first.</li>
        <li><strong>Cinematic on purpose.</strong> The Career OS is where you’ll spend hours making career decisions. Beauty is a signal that the system respects the stakes.</li>
        <li><strong>Fixed checks first.</strong> The ATS score comes from weighted checks on your resume, with an AI meaning-match added when you give a job description.</li>
        <li><strong>Unified memory.</strong> The Copilot sees your resume, applications, interviews, offers — all of them, together.</li>
        <li><strong>Start free.</strong> Paid plans from {FROM_PRICE} a month. Early Members shape the roadmap.</li>
      </ul>
      <h2>What it isn’t</h2>
      <ul>
        <li>Not a job board.</li>
        <li>Not a one-trick resume checker.</li>
        <li>Not an autopilot that applies for you without permission.</li>
        <li>Not a black box — every AI response is explainable and editable.</li>
      </ul>
      <h2>How to try it</h2>
      <p>Take the <a href="/demo">live demo</a> — no signup, no card. If it clicks, <a href="/sign-up">start free</a>.</p>
    </MarketingPageShell>
  )
}
