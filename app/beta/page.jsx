import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { BetaWaitlistForm } from './BetaWaitlistForm'
import { Sparkles, Rocket, Users, Shield } from 'lucide-react'

export const metadata = {
  title: 'Join the Public Beta',
  description: 'Get invited to try the AI Career OS. Start free. No credit card required.',
  alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/beta` },
  openGraph: { title: 'Join the Not Cooked Jobs Public Beta', description: 'Start free. No credit card.', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Join the Not Cooked Jobs Public Beta', description: 'Start free. No credit card.', images: ['/og-default.png'] },
}

export default function BetaPage() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <main className="max-w-5xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Join Public Beta', href: '/beta' }]} />
        <div className="grid md:grid-cols-2 gap-10 items-start">
          <div>
            <div className="flex items-center gap-2 mb-3"><Rocket className="w-5 h-5 text-purple-400" /><span className="text-xs uppercase tracking-widest text-purple-300">Public Beta · v3.0</span></div>
            <h1 className="text-4xl md:text-5xl font-semibold tracking-tight leading-tight">The AI Career OS you wish you had 6 months ago.</h1>
            <p className="text-muted-foreground mt-4 leading-relaxed">Get personalised match scores for 90+ companies, 14-dimension ATS analysis, STAR-format interview prep, salary insights and daily career briefs. Start free and move to a paid plan when you need more.</p>
            <div className="mt-6 space-y-3">
              {[
                { icon: Sparkles, title: 'Start free', body: 'The Free plan needs no card. Paid plans add higher monthly limits.' },
                { icon: Users, title: 'First 500 members', body: 'Small cohort. Direct feedback loop with the team.' },
                { icon: Shield, title: 'Your data is yours', body: 'AES-256 encrypted resumes. Cancel any time and ask us to delete your data.' },
              ].map((f, i) => {
                const Icon = f.icon
                return (
                  <div key={i} className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Icon className="w-5 h-5 text-purple-400" /></div>
                    <div><div className="font-medium text-sm">{f.title}</div><div className="text-xs text-muted-foreground">{f.body}</div></div>
                  </div>
                )
              })}
            </div>
          </div>
          <div className="p-6 rounded-2xl bg-secondary/40 border border-purple-500/30 backdrop-blur">
            <BetaWaitlistForm />
          </div>
        </div>
      </main>
      <MarketingFooter />
    </div>
  )
}
