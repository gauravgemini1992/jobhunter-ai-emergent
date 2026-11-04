import { TrustPageShell } from '../TrustShell'

import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'Responsible AI', description: 'Our commitments for the AI in Not Cooked Jobs: fairness, transparency, human agency, safety, data minimalism and accountability.' })

export default function Page() {
  return (
    <TrustPageShell eyebrow="Responsible AI" title="Our commitments," emphasis="not just our policies." tone="purple" updated="June 2025">
      <p>We build for one user: you. Every decision that touches AI in the Career OS is judged against the following commitments.</p>

      <h2>Fairness</h2>
      <p>We do not use protected characteristics (age, gender, race, disability) as inputs to scoring. Our resume and ATS engines score against skills, structure, and target-role keywords — nothing else. We audit outputs for demographic drift and publish results on the Trust Center.</p>

      <h2>Transparency</h2>
      <p>Every AI response includes a <strong>why</strong> footer with the model used and the primary signals. Deterministic scoring engines expose full sub-scores. See our <a href="/trust/ai-transparency">AI Transparency</a> page for the full model list.</p>

      <h2>Human agency</h2>
      <p>Every AI action is opt-in. Every generated artefact is editable. You can override any score, dismiss any recommendation, and ask us to export or erase your data by email; the <a href="/privacy#your-rights">Privacy Policy</a> explains how.</p>

      <h2>Safety</h2>
      <p>We layer content and safety filters on every generated response. If an output could reasonably harm you or a third party, the platform declines and offers a safer alternative.</p>

      <h2>Data minimalism</h2>
      <p>We collect only what the AI genuinely needs to help. We do not sell data. We do not train third-party models on your data. See <a href="/privacy">Privacy</a> for specifics.</p>

      <h2>Accountability</h2>
      <p>Every model, prompt, and evaluation lives in version control. We keep a changelog on the <a href="/changelog">Release Notes</a> page. Bug reports about AI behaviour are triaged with the same rigour as security reports.</p>
    </TrustPageShell>
  )
}
