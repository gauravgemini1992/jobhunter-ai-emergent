import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { Sparkles } from 'lucide-react'
import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'Careers', description: 'Careers at Not Cooked Jobs: we are hiring quietly for a founding full-stack and AI engineer and a founding product designer.' })
export default function Page() {
  return (
    <MarketingPageShell eyebrow="Careers" title="Help build the" emphasis="Career OS." tone="purple"
      subtitle="We’re not hiring aggressively during Beta. We are hiring quietly for two rare kinds of people.">
      <h2>Who we’re looking for</h2>
      <ul>
        <li><strong>Founding Engineer — Full-stack + AI.</strong> Comfortable owning an engine end-to-end. Ships taste. Cares about explainability.</li>
        <li><strong>Founding Product Designer.</strong> Cinematic sensibility. Systems thinker. Prototypes fast.</li>
      </ul>
      <h2>How to reach us</h2>
      <p>Send a note plus your best work to <a href="mailto:hello@notcookedjobs.com">hello@notcookedjobs.com</a>. Two lines is enough.</p>
      <h2>What it’s like</h2>
      <ul>
        <li>Remote-first. Async by default. Deep-work friendly.</li>
        <li>Small team, real ownership, meaningful equity.</li>
        <li>Product craft over process theatre.</li>
      </ul>
    </MarketingPageShell>
  )
}
