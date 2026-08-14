// v3.6.0 — Trust Center hub.
import Link from 'next/link'
import { GoldMandalaLogo } from '@/components/ds'
import { Shield, Sparkles, Lock, Eye, BookOpen, HelpCircle, ChevronRight, ArrowLeft } from 'lucide-react'

export const metadata = {
  title: 'Trust Center · Not Cooked Jobs',
  description: 'How the AI Career Operating System handles your data, how the AI works, and our security posture.',
  alternates: { canonical: '/trust' },
}

const TILES = [
  { icon: Sparkles, label: 'AI Transparency',     hint: 'What the AI does, and does not do',           href: '/trust/ai-transparency', tone: 'gold' },
  { icon: Shield,   label: 'Responsible AI',      hint: 'Our commitments on fairness, safety, and human oversight', href: '/trust/responsible-ai', tone: 'purple' },
  { icon: Lock,     label: 'Security',            hint: 'Infrastructure, encryption, and access controls', href: '/trust/security', tone: 'gold' },
  { icon: Eye,      label: 'Privacy',             hint: 'What we collect, why, and how to erase it',   href: '/privacy', tone: 'cyan' },
  { icon: BookOpen, label: 'How the AI Works',    hint: 'The models, prompts and evaluation stack',    href: '/trust/how-ai-works', tone: 'purple' },
  { icon: HelpCircle, label: 'FAQ',               hint: 'Common questions about the OS',                href: '/help', tone: 'gold' },
]

export default function TrustCenter() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050308] text-foreground">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 20% 10%, rgba(245,201,123,0.14) 0%, transparent 60%), radial-gradient(35% 45% at 85% 90%, rgba(168,139,250,0.12) 0%, transparent 60%)' }} />
      </div>
      <div className="relative z-10">
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#060916]/60 backdrop-blur-2xl">
          <div className="container mx-auto flex items-center justify-between px-6 py-3">
            <Link href="/" className="flex items-center gap-3">
              <GoldMandalaLogo size={32} animated={false} />
              <div className="text-[13px] font-medium">Not <span className="font-display italic">Cooked</span> Jobs</div>
            </Link>
            <Link href="/dashboard" className="text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">Open OS →</Link>
          </div>
        </header>

        <section className="container mx-auto px-6 pt-24 pb-16 max-w-4xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
            <Shield className="h-3 w-3" /> Trust Center
          </div>
          <h1 className="mt-8 font-display text-5xl leading-[0.98] md:text-7xl">
            <span className="text-gold-gradient">Built on trust.</span><br />
            <span className="italic text-purple-gradient">Explained by design.</span>
          </h1>
          <p className="mt-8 mx-auto max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
            An AI Career Operating System touches the most sensitive parts of your career. We built every module to be explainable, safe, and reversible. Everything here is written by humans, not marketing.
          </p>
        </section>

        <section className="container mx-auto px-6 pb-24">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {TILES.map((t) => (
              <Link key={t.href} href={t.href} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
                <div className={`grid h-11 w-11 place-items-center rounded-2xl border ${t.tone === 'purple' ? 'border-secondary/25 bg-secondary/10' : t.tone === 'cyan' ? 'border-cyan-300/25 bg-cyan-300/10' : 'border-primary/25 bg-primary/10'}`}>
                  <t.icon className={`h-5 w-5 ${t.tone === 'purple' ? 'text-secondary' : t.tone === 'cyan' ? 'text-cyan-300' : 'text-primary'}`} />
                </div>
                <div className="mt-5 font-display text-xl leading-tight">{t.label}</div>
                <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground min-h-[42px]">{t.hint}</p>
                <div className="mt-5 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">
                  Open <ChevronRight className="h-3 w-3" />
                </div>
              </Link>
            ))}
          </div>
        </section>

        <section className="container mx-auto px-6 pb-32 text-center">
          <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">Also documented</div>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {[
              ['Terms', '/terms'], ['Privacy', '/privacy'], ['Refund', '/refund'], ['Cookies', '/cookies'],
              ['Data Retention', '/trust/data-retention'], ['Status', '/status'], ['Release Notes', '/changelog'], ['Contact', '/contact'],
            ].map(([l, h]) => (
              <Link key={h} href={h} className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.02] px-3.5 py-1.5 text-[11px] hover:border-primary/35 hover:text-primary transition">{l}</Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
