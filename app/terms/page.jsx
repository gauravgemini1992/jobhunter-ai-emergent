import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'

export const metadata = { title: 'Terms of Service — Not Cooked Jobs', description: 'The terms that apply when you use Not Cooked Jobs.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/terms` } }

export default function Page() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader /><OrganizationJsonLd />
      <main className="max-w-3xl mx-auto px-6 md:px-10 py-10 prose prose-invert">
        <Breadcrumbs items={[{ label: 'Terms', href: '/terms' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Terms of Service</h1>
        <p className="text-muted-foreground text-sm">Last updated: June 2026</p>
        <p>By using Not Cooked Jobs (the “Service”) you agree to these terms.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Eligibility</h2>
        <p className="text-sm text-muted-foreground">You must be 16+ and legally able to enter a contract.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Accounts</h2>
        <p className="text-sm text-muted-foreground">You are responsible for maintaining the confidentiality of your credentials and for all activity under your account.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Acceptable use</h2>
        <p className="text-sm text-muted-foreground">Do not misuse the AI features to generate misleading resumes with false claims, spam recruiters, scrape our data, or attempt to disrupt the Service.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Content ownership</h2>
        <p className="text-sm text-muted-foreground">You retain ownership of your resumes and inputs. You grant us a limited licence to process them to deliver the Service.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Subscriptions & payments</h2>
        <p className="text-sm text-muted-foreground">Paid plans renew automatically at the interval selected. You can cancel any time from Settings. See <a href="/refund" className="text-purple-400">refund policy</a>.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">AI disclaimer</h2>
        <p className="text-sm text-muted-foreground">AI outputs are advisory. Salary ranges, interview questions and roadmaps are informational — verify before making career decisions.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Termination</h2>
        <p className="text-sm text-muted-foreground">We may suspend or terminate accounts that violate these terms. You can close your account any time.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Contact</h2>
        <p className="text-sm text-muted-foreground">Questions? Email <a href="mailto:legal@notcookedjobs.com" className="text-purple-400">legal@notcookedjobs.com</a>.</p>
      </main>
      <MarketingFooter />
    </div>
  )
}
