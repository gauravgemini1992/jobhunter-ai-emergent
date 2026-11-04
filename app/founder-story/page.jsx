import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
export const metadata = {
  title: 'Founder Story',
  description: 'Why we built an AI Career Operating System instead of another resume tool.',
  alternates: { canonical: '/founder-story' },
  openGraph: { title: 'Founder Story · Not Cooked Jobs', description: 'Why an AI Career OS, not another resume tool.', url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/founder-story`, type: 'article', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Founder Story · Not Cooked Jobs', description: 'Why an AI Career OS, not another resume tool.', images: ['/og-default.png'] },
}
export default function Page() {
  return (
    <MarketingPageShell eyebrow="Founder Story" title="Why we built" emphasis="the Career OS." tone="gold"
      subtitle="An honest, first-person account of how a small resume tool became an AI Career Operating System.">
      <p>Every job hunt I’ve run — mine, my friends’, my team’s — looked the same: a dozen tools that each saw a slice, and one exhausted human trying to hold the whole picture together. Every tool optimised its own slice. Every tool got smarter alone. The user kept getting more tired.</p>
      <p>So I built the smallest useful thing first: a resume checker that would actually tell you <strong>why</strong> your ATS score was low, not just <em>that</em> it was.</p>
      <h2>The realisation</h2>
      <p>The moment the tool started giving explainable answers, users stopped asking about the score. They asked bigger things. <em>What role should I aim at? How do I prepare for it? What do I say if the recruiter goes quiet? How do I negotiate the offer?</em></p>
      <p>The tool couldn’t answer any of that because it only saw one slice. The problem wasn’t the resume. The problem was that no software was seeing the career.</p>
      <h2>Career OS</h2>
      <p>That reframe changed everything. If a career is a system, it needs an operating system. Resume Intelligence · ATS · Career Roadmap · Interview Studio · Applications · Offers — six engines, one memory, one narrative. The AI stops being a chatbot and becomes a Copilot that sees your whole trajectory.</p>
      <h2>Why cinematic</h2>
      <p>Careers are personal. A tool that touches this much of your life shouldn’t feel like a form. Every room in the OS has its own atmosphere, its own light, its own rhythm — because entering your Career OS should feel like something. Beauty is not decoration here. It’s a signal that the system respects the stakes.</p>
      <h2>Start free, pay only if it earns it</h2>
      <p>Early Members shape the roadmap. That’s not a marketing line — it’s the operating rule. You can start free, and paid plans are for people who want the interviews, the extra tools and higher monthly limits. The <a href="/refund">Refund and Cancellation Policy</a> says exactly what we refund and when.</p>
      <p>Thank you for being here early. Let’s build the future of careers together.</p>
    </MarketingPageShell>
  )
}
