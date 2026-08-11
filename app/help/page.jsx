import Link from 'next/link'
import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { GatedLink } from '@/packages/ui/nav/GatedLink'
import { LifeBuoy, FileText, Upload, Shield, CreditCard, MessageSquare, Compass } from 'lucide-react'

export const metadata = { title: 'Help & Knowledge Base — Not Cooked Jobs', description: 'Guides for uploading resumes, understanding ATS scores, using the AI Career Coach, managing subscriptions and interview prep.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/help` } }

const TOPICS = [
  { icon: Upload,        title: 'Uploading your resume',    body: 'Support for PDF and DOCX. 5 MB max. Text-based (not scanned images).', href: '/resume' },
  { icon: Shield,        title: 'Understanding ATS scores', body: 'Learn how our Semantic ATS Engine analyzes your resume in 11 dimensions.', href: '/ats' },
  { icon: FileText,      title: 'Applying to jobs',         body: 'Search across 9 providers, deep-link to LinkedIn/Naukri/Indeed, or track your own pipeline.', href: '/jobs' },
  { icon: MessageSquare, title: 'Interview preparation',    body: 'Practice with AI-generated behavioral + technical questions with STAR evaluation.', href: '/interview' },
  { icon: Compass,       title: 'Career roadmap',           body: 'Generate a personalized 30/90/365-day roadmap for your target role.', href: '/roadmap' },
  { icon: CreditCard,    title: 'Managing subscriptions',   body: 'Start on the 7-day full-access trial. Cancel any time from Settings.', href: '/settings' },
]

export default function Page() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Help', href: '/help' }]} />
        <div className="flex items-center gap-3 mb-3"><LifeBuoy className="w-6 h-6 text-purple-400" /><h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Help & Knowledge Base</h1></div>
        <p className="text-muted-foreground max-w-2xl">Get answers fast — or reach out to the team at <a href="/contact" className="text-purple-400 hover:underline">Contact</a>.</p>
        <div className="grid md:grid-cols-2 gap-4 mt-8">{TOPICS.map(t => {
          const Icon = t.icon
          return (
            <GatedLink key={t.title} href={t.href} className="p-5 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 hover:bg-purple-500/5 transition flex items-start gap-3">
              <Icon className="w-5 h-5 text-purple-400 mt-0.5" />
              <div><div className="font-medium">{t.title}</div><div className="text-xs text-muted-foreground mt-1 leading-relaxed">{t.body}</div></div>
            </GatedLink>
          )
        })}</div>
      </main>
      <MarketingFooter />
    </div>
  )
}
