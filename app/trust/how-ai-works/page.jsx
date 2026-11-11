import { TrustPageShell } from '../TrustShell'

import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'How the AI Works', description: 'How the AI engines in Not Cooked Jobs work: resume, ATS, career, interview, application and offer intelligence, and how each one is evaluated.' })

export default function Page() {
  return (
    <TrustPageShell eyebrow="How the AI Works" title="The engines" emphasis="under the hood." tone="purple" updated="June 2025">
      <p>The Career OS is a modular AI system. Each capability is a distinct engine with its own inputs, prompts, and evaluation. This page is the map.</p>
      <h2>Resume Intelligence</h2>
      <p>Ingests your uploaded PDF/DOCX, extracts structure and content, and evaluates skills, format and impact language. Combines AI analysis with fixed keyword checks.</p>
      <h2>ATS Intelligence</h2>
      <p>Given your resume and a target job description, it emits a 0–100 score plus sub-scores. The score comes from a fixed set of weighted checks on your resume; part of it (30 percent) is an AI meaning-match between your resume and that job.</p>
      <h2>Career Intelligence</h2>
      <p>Given your profile and goals, composes a 5-year roadmap, next milestones, and skill gaps. Uses market data + heuristic milestone patterns for the role family.</p>
      <h2>Interview Intelligence</h2>
      <p>Question generator conditioned on your resume + target role. Answer evaluator scores across 9 rubrics (STAR, Comms, Depth, Impact, and 5 more). Every score is explainable.</p>
      <h2>Application Intelligence</h2>
      <p>Tracks the 13-stage pipeline, suggests follow-up timing, and detects state transitions from your notes.</p>
      <h2>Offer Intelligence</h2>
      <p>Compares your offer to public market data and negotiation heuristics. Produces a plain-English negotiation brief.</p>
      <h2>Evaluation</h2>
      <p>Every engine has a nightly evaluation suite against golden inputs. Regressions are surfaced in an internal dashboard before shipping.</p>
    </TrustPageShell>
  )
}
