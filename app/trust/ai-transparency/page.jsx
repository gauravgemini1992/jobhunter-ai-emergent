import { TrustPageShell } from '../TrustShell'

import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'AI Transparency', description: 'What the AI in Not Cooked Jobs does and does not do, which models it uses and how people stay in control, in plain English.' })

export default function Page() {
  return (
    <TrustPageShell eyebrow="AI Transparency" title="How our AI thinks," emphasis="in plain English." tone="gold" updated="June 2025">
      <p>Every AI feature in the Career Operating System is designed so you can see <strong>what it did, why it did it, and what it did not do</strong>. This page explains the models, prompts, and safety layers behind each capability.</p>

      <h2>What the AI does</h2>
      <ul>
        <li><strong>Resume analysis</strong> — extracts skills, structure, keywords, and scores your resume against a target role.</li>
        <li><strong>ATS scoring</strong> — a fixed set of weighted checks on your resume. When you add a job description, part of the score (30 percent) is an AI meaning-match between your resume and that job. Each suggestion shows the points it could add.</li>
        <li><strong>Career roadmap</strong> — composes a 90-day / 6-month / 1-year plan from your profile and goals.</li>
        <li><strong>Interview coaching</strong> — generates questions, evaluates answers across 9 rubrics, and returns coaching feedback.</li>
        <li><strong>Application intelligence</strong> — helps track and prioritise, and suggests follow-up timing.</li>
        <li><strong>Offer comparisons</strong> — benchmarks against public market data and negotiation heuristics.</li>
      </ul>

      <h2>What the AI does not do</h2>
      <ul>
        <li>It does <strong>not</strong> apply for jobs on your behalf without explicit action.</li>
        <li>It does <strong>not</strong> impersonate you in interviews or written communications.</li>
        <li>It does <strong>not</strong> share your data with recruiters unless you explicitly opt in.</li>
        <li>It does <strong>not</strong> make hiring decisions on behalf of employers.</li>
      </ul>

      <h2>Models we use</h2>
      <p>The platform is provider-agnostic. Depending on task and cost, we route to leading commercial models (OpenAI, Anthropic, Google) via a unified adapter. You can see the model used for any AI response inside the platform under the response’s footer.</p>

      <h2>Human oversight</h2>
      <p>Every AI action is reviewable by you. Every generated document is editable. Every recommendation includes a “why” card so you can accept, edit, or dismiss it.</p>

      <h2>Reporting a problem</h2>
      <p>Found an output that feels unfair, wrong, or unsafe? Report it via <a href="/support">Support</a> or the in-app feedback widget. We aim to review every report within one business day.</p>
    </TrustPageShell>
  )
}
