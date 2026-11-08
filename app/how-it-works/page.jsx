import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { FREE_DAYS_TEXT, FROM_PRICE } from '@/packages/seo/pricing-copy'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

const FAQ = [
  { q: 'Do I need to upload my resume to try Not Cooked Jobs?', a: 'No. The live demo requires no signup and no upload. Once you sign in, you can upload a resume or start from a template.' },
  { q: 'Is my data used to train AI models?', a: 'No. Your data is never used to train third-party models. See our AI Transparency page for full details.' },
  { q: 'How is ATS scoring calculated?', a: 'The score comes from a fixed set of weighted checks on your resume: keywords, skills, experience, formatting, grammar and achievements. When you add a job description, part of the score (30 percent) is an AI meaning-match between your resume and that job. Each suggestion shows the points it could add, and the projected score is worked out by running the same checks again on your edited text.' },
  { q: 'Is Not Cooked Jobs free?', a: `You can start free, with no card needed${FREE_DAYS_TEXT ? `: the Free plan gives you ${FREE_DAYS_TEXT} to try the tools` : ''}. Paid plans start at ${FROM_PRICE} a month and raise the limits. The Pricing page lists what each plan includes.` },
]

export const metadata = {
  title: 'How the AI Career OS Works',
  description: 'A step-by-step walkthrough of the AI Career Operating System — resume intelligence, ATS scoring, jobs, interviews, applications, and offers, all in one unified memory.',
  alternates: { canonical: '/how-it-works' },
  openGraph: { title: 'How It Works · Not Cooked Jobs', description: 'Six intelligence engines. One shared memory. Explainable AI end-to-end.', url: `${BASE}/how-it-works`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'How the AI Career OS works' }] },
  twitter: { card: 'summary_large_image', title: 'How It Works · Not Cooked Jobs', description: 'The 6-engine Career OS, explained end-to-end.', images: ['/og-default.png'] },
  keywords: ['how it works', 'career os walkthrough', 'ai resume', 'ats scoring', 'interview coach', 'career intelligence'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'How It Works', href: '/how-it-works' }]} />
      <FAQJsonLd faqs={FAQ} />
      <MarketingPageShell eyebrow="How It Works" title="Six engines." emphasis="One shared memory." tone="gold"
        subtitle="The Career OS unifies six intelligence engines into a single narrative. Here's how each one works — and how they talk to each other.">
        <h2>1. Resume Intelligence</h2>
        <p>Upload a resume or start blank. The engine parses structure, extracts skills, and identifies gaps. AI-suggested edits arrive with a “why” attached — you accept, edit, or reject with one click. Every version is saved.</p>
        <h2>2. ATS Scoring</h2>
        <p>Paste a job description and get an ATS score. The score comes from fixed, weighted checks on your resume, and with a job description part of it is an AI meaning-match to that job. Each suggestion shows the points it could add, so you can see what is worth fixing first.</p>
        <h2>3. Career Intelligence</h2>
        <p>Set a target role and horizon. The engine builds a roadmap of skills, projects, and milestones. It learns your context from your resume and interviews — no cold starts.</p>
        <h2>4. Interview Studio</h2>
        <p>Practise mock interviews on a live video call with an AI interviewer, tailored to your role, company, and stack, or by voice or typing if you prefer. Get scoring on structure, specificity, and clarity. Video interviews come with the Trial Pass and the paid plans.</p>
        <h2>5. Application Intelligence</h2>
        <p>Every application you track becomes context. Stages, reminders, notes, documents. Timeline analytics show where you stall and why.</p>
        <h2>6. Offer Intelligence</h2>
        <p>Compare offers side-by-side. Get negotiation scripts, decision frameworks, and readiness scoring. Never accept blind.</p>
        <h2>The unifier: Copilot Memory</h2>
        <p>All six engines write to a shared memory. When you open the Copilot, it already knows your resume, your target role, your interview history, and your active offers. No re-context. No repetition.</p>
        <h2>Try it now</h2>
        <p>Take the <a href="/demo">live demo</a> — no signup, no card required. Or <a href="/sign-up">start free</a>.</p>
        <h2>Frequently asked</h2>
        <ul>
          {FAQ.map((f) => (<li key={f.q}><strong>{f.q}</strong> {f.a}</li>))}
        </ul>
      </MarketingPageShell>
    </>
  )
}
