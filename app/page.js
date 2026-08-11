'use client'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { Sparkles, ArrowRight, FileText, Target, Search, Briefcase, Bot, BarChart3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { SignedIn, SignedOut } from '@clerk/nextjs'

const modules = [
  { icon: FileText, title: 'Resume Intelligence', desc: 'AI-powered parsing, rewriting and optimization.' },
  { icon: Target, title: 'ATS Intelligence', desc: 'Score, keyword-match and beat any ATS.' },
  { icon: Search, title: 'Smart Job Match', desc: 'Semantic search with match percentages.' },
  { icon: Briefcase, title: 'Applications', desc: 'Track every stage from wishlist to offer.' },
  { icon: Bot, title: 'AI Career Coach', desc: 'Personalized guidance, resume, interview, salary.' },
  { icon: BarChart3, title: 'Analytics', desc: 'Data-driven insights about your career.' },
]

export default function LandingPage() {
  return (
    <div className="min-h-screen grid-bg">
      <header className="px-6 md:px-10 py-5 flex items-center justify-between max-w-7xl mx-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 hexagon gradient-purple grid place-items-center purple-glow">
            <span className="text-white font-bold text-[10px]">NCJ</span>
          </div>
          <div>
            <div className="font-semibold text-sm tracking-tight">Not Cooked Jobs</div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Career OS · JobHunter AI</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <SignedOut>
            <Link href="/sign-in"><Button variant="ghost" className="rounded-2xl">Sign in</Button></Link>
            <Link href="/sign-up"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2">Get Started <ArrowRight className="w-4 h-4" /></Button></Link>
          </SignedOut>
          <SignedIn>
            <Link href="/dashboard"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2">Open Dashboard <ArrowRight className="w-4 h-4" /></Button></Link>
          </SignedIn>
        </div>
      </header>

      <section className="px-6 md:px-10 py-20 max-w-7xl mx-auto text-center">
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 mb-6 gap-1.5"><Sparkles className="w-3 h-3" /> Career OS · powered by JobHunter AI</Badge>
          <h1 className="text-4xl md:text-6xl font-semibold tracking-tight max-w-3xl mx-auto leading-tight">
            Your career, <span className="gradient-text">un-cooked</span>.
          </h1>
          <p className="mt-5 text-lg text-muted-foreground max-w-2xl mx-auto">Not Cooked Jobs is a Career Operating System — resume, ATS, job search, applications, interview prep and coaching, all in sync. Powered by JobHunter AI.</p>
          <div className="mt-8 flex items-center justify-center gap-3">
            <SignedOut>
              <Link href="/sign-up"><Button size="lg" className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-12 px-8 gap-2 purple-glow">Start free <ArrowRight className="w-4 h-4" /></Button></Link>
              <Link href="/sign-in"><Button size="lg" variant="outline" className="rounded-2xl h-12 px-8 border-border/60">Sign in</Button></Link>
            </SignedOut>
            <SignedIn>
              <Link href="/dashboard"><Button size="lg" className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-12 px-8 gap-2 purple-glow">Open Dashboard <ArrowRight className="w-4 h-4" /></Button></Link>
            </SignedIn>
          </div>
        </motion.div>
      </section>

      <section className="px-6 md:px-10 pb-20 max-w-7xl mx-auto grid md:grid-cols-3 gap-4">
        {modules.map((m, i) => {
          const Icon = m.icon
          return (
            <motion.div key={m.title} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="glass rounded-3xl p-6">
              <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center mb-4"><Icon className="w-4 h-4 text-white" /></div>
              <div className="font-semibold mb-1">{m.title}</div>
              <div className="text-sm text-muted-foreground">{m.desc}</div>
            </motion.div>
          )
        })}
      </section>

      <footer className="border-t border-border/40 py-6 text-center text-xs text-muted-foreground">
        Not Cooked Jobs · Career OS powered by JobHunter AI · v2.3
      </footer>
    </div>
  )
}
