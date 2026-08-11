import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'

export const metadata = { title: 'Privacy Policy — Not Cooked Jobs', description: 'How we collect, use, protect and share your data on Not Cooked Jobs.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/privacy` } }

export default function Page() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader /><OrganizationJsonLd />
      <main className="max-w-3xl mx-auto px-6 md:px-10 py-10 prose prose-invert">
        <Breadcrumbs items={[{ label: 'Privacy', href: '/privacy' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Privacy Policy</h1>
        <p className="text-muted-foreground text-sm">Last updated: June 2026</p>
        <p>Not Cooked Jobs (“we”, “us”) respects your privacy. This policy explains what we collect, why, and how you can control it.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Information we collect</h2>
        <ul className="list-disc pl-6 text-sm text-muted-foreground space-y-1"><li><strong>Account</strong>: name, email, profile picture via Clerk.</li><li><strong>Resumes</strong>: text you upload; stored to power ATS analysis and AI coaching.</li><li><strong>Usage</strong>: pageviews, feature adoption, error logs — anonymized where possible.</li><li><strong>Payments</strong>: processed by Razorpay. We do not store card numbers.</li></ul>
        <h2 className="text-xl font-semibold mt-6 mb-2">How we use it</h2>
        <ul className="list-disc pl-6 text-sm text-muted-foreground space-y-1"><li>Provide the Career OS features you use.</li><li>Send you notifications you’ve enabled.</li><li>Improve prompts, models and the product experience.</li><li>Detect abuse, fraud and security incidents.</li></ul>
        <h2 className="text-xl font-semibold mt-6 mb-2">How we share it</h2>
        <p className="text-sm text-muted-foreground">We share strictly with the third parties that power the product: Clerk (auth), MongoDB Atlas (storage), OpenAI/Google (LLM), Razorpay (payments), Resend (email), Sentry (errors), Google Analytics and Microsoft Clarity (usage — anonymized). We never sell your data.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Your rights</h2>
        <p className="text-sm text-muted-foreground">You can request export or deletion of your data by emailing <a href="mailto:privacy@notcookedjobs.com" className="text-purple-400">privacy@notcookedjobs.com</a>. We honour deletion within 30 days.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Cookies</h2>
        <p className="text-sm text-muted-foreground">We use essential cookies for authentication and optional cookies for analytics. You can block analytics cookies in your browser without losing product functionality.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Contact</h2>
        <p className="text-sm text-muted-foreground">Questions? Email <a href="mailto:privacy@notcookedjobs.com" className="text-purple-400">privacy@notcookedjobs.com</a>.</p>
      </main>
      <MarketingFooter />
    </div>
  )
}
