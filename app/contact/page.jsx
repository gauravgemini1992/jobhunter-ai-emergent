import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { Mail, MessageSquare, Twitter, Linkedin } from 'lucide-react'

export const metadata = { title: 'Contact Not Cooked Jobs', description: 'Reach the Not Cooked Jobs team — support, feedback, partnerships and press.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/contact` } }

export default function Page() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader /><OrganizationJsonLd />
      <main className="max-w-3xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Contact', href: '/contact' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Contact us</h1>
        <p className="text-muted-foreground mt-3">We reply to every message. Pick the channel that works best for you.</p>
        <div className="mt-8 grid md:grid-cols-2 gap-4">
          <a href="mailto:hello@notcookedjobs.com" className="p-5 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 transition flex items-start gap-3"><Mail className="w-5 h-5 text-purple-400" /><div><div className="font-medium">General enquiries</div><div className="text-xs text-muted-foreground mt-1">hello@notcookedjobs.com</div></div></a>
          <a href="mailto:support@notcookedjobs.com" className="p-5 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 transition flex items-start gap-3"><MessageSquare className="w-5 h-5 text-emerald-400" /><div><div className="font-medium">Product support</div><div className="text-xs text-muted-foreground mt-1">support@notcookedjobs.com</div></div></a>
          <a href="https://twitter.com/notcookedjobs" target="_blank" rel="noopener noreferrer" className="p-5 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 transition flex items-start gap-3"><Twitter className="w-5 h-5 text-sky-400" /><div><div className="font-medium">Twitter / X</div><div className="text-xs text-muted-foreground mt-1">@notcookedjobs</div></div></a>
          <a href="https://www.linkedin.com/company/notcookedjobs" target="_blank" rel="noopener noreferrer" className="p-5 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 transition flex items-start gap-3"><Linkedin className="w-5 h-5 text-blue-400" /><div><div className="font-medium">LinkedIn</div><div className="text-xs text-muted-foreground mt-1">Not Cooked Jobs</div></div></a>
        </div>
        <div className="mt-8 p-5 rounded-2xl bg-secondary/30 border border-border/40 text-sm text-muted-foreground">
          For billing or refund questions, please include your registered email and a transaction reference. See our <a href="/refund" className="text-purple-400 hover:underline">refund policy</a>.
        </div>
      </main>
      <MarketingFooter />
    </div>
  )
}
