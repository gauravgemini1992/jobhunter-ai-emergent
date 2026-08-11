// Marketing header + footer shared across public SEO pages.
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { Button } from '@/components/ui/button'

export function MarketingHeader() {
  return (
    <header className="sticky top-0 z-40 backdrop-blur-xl bg-background/70 border-b border-border/40">
      <div className="max-w-7xl mx-auto flex items-center justify-between px-6 md:px-10 py-4">
        <Link href="/" className="flex items-center gap-3">
          <div className="w-9 h-9 hexagon gradient-purple grid place-items-center purple-glow"><span className="text-white font-bold text-[10px]">NCJ</span></div>
          <div>
            <div className="font-semibold text-sm tracking-tight">Not Cooked Jobs</div>
            <div className="text-[9px] text-muted-foreground uppercase tracking-widest">Career OS · JobHunter AI</div>
          </div>
        </Link>
        <nav className="hidden md:flex items-center gap-6 text-sm text-muted-foreground">
          <Link href="/resume-examples" className="hover:text-foreground transition">Resume Examples</Link>
          <Link href="/interview-questions" className="hover:text-foreground transition">Interview Prep</Link>
          <Link href="/career-roadmap" className="hover:text-foreground transition">Roadmaps</Link>
          <Link href="/salary" className="hover:text-foreground transition">Salaries</Link>
          <Link href="/company" className="hover:text-foreground transition">Companies</Link>
          <Link href="/pricing" className="hover:text-foreground transition">Pricing</Link>
        </nav>
        <div className="flex items-center gap-2">
          <SignedOut><Link href="/sign-in"><Button variant="ghost" className="rounded-2xl h-9 text-sm">Sign in</Button></Link></SignedOut>
          <SignedIn><Link href="/dashboard"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 h-9 text-sm">Dashboard <ArrowRight className="w-3.5 h-3.5" /></Button></Link></SignedIn>
          <SignedOut><Link href="/sign-up"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 h-9 text-sm">Get Started <ArrowRight className="w-3.5 h-3.5" /></Button></Link></SignedOut>
        </div>
      </div>
    </header>
  )
}

export function MarketingFooter() {
  return (
    <footer className="border-t border-border/40 mt-16 bg-background/60">
      <div className="max-w-7xl mx-auto px-6 md:px-10 py-10 grid grid-cols-2 md:grid-cols-5 gap-8 text-sm">
        <div className="col-span-2">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-8 h-8 hexagon gradient-purple grid place-items-center"><span className="text-white font-bold text-[10px]">NCJ</span></div>
            <div className="font-semibold">Not Cooked Jobs</div>
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed max-w-xs">The AI Career Operating System — resume, ATS, jobs, interviews, coaching, roadmap. All in one place. Powered by JobHunter AI.</p>
        </div>
        <div>
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Product</div>
          {/*
            v3.0.2: protected routes never render for anonymous visitors.
            Signed-in users see the product links; signed-out users see sign-up CTAs
            with the target route preserved via ?redirect_url= (Clerk's canonical
            post-auth redirect param).
          */}
          <ul className="space-y-2 text-muted-foreground">
            <SignedIn>
              <li><Link href="/dashboard" className="hover:text-foreground">Dashboard</Link></li>
              <li><Link href="/resume" className="hover:text-foreground">Resume AI</Link></li>
              <li><Link href="/ats" className="hover:text-foreground">ATS Score</Link></li>
              <li><Link href="/coach" className="hover:text-foreground">Career Coach</Link></li>
            </SignedIn>
            <SignedOut>
              <li><Link href="/sign-up?redirect_url=%2Fdashboard" className="hover:text-foreground">Dashboard</Link></li>
              <li><Link href="/sign-up?redirect_url=%2Fresume" className="hover:text-foreground">Resume AI</Link></li>
              <li><Link href="/sign-up?redirect_url=%2Fats" className="hover:text-foreground">ATS Score</Link></li>
              <li><Link href="/sign-up?redirect_url=%2Fcoach" className="hover:text-foreground">Career Coach</Link></li>
            </SignedOut>
            <li><Link href="/pricing" className="hover:text-foreground">Pricing</Link></li>
          </ul>
        </div>
        <div>
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Explore</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><Link href="/resume-examples" className="hover:text-foreground">Resume Examples</Link></li>
            <li><Link href="/interview-questions" className="hover:text-foreground">Interview Q&amp;A</Link></li>
            <li><Link href="/career-roadmap" className="hover:text-foreground">Career Roadmaps</Link></li>
            <li><Link href="/salary" className="hover:text-foreground">Salary Guides</Link></li>
            <li><Link href="/company" className="hover:text-foreground">Company Guides</Link></li>
          </ul>
        </div>
        <div>
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Company</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><Link href="/product-roadmap" className="hover:text-foreground">Roadmap</Link></li>
            <li><Link href="/changelog" className="hover:text-foreground">Changelog</Link></li>
            <li><Link href="/contact" className="hover:text-foreground">Contact</Link></li>
            <li><Link href="/help" className="hover:text-foreground">Help</Link></li>
            <li><Link href="/privacy" className="hover:text-foreground">Privacy</Link></li>
            <li><Link href="/terms" className="hover:text-foreground">Terms</Link></li>
            <li><Link href="/refund" className="hover:text-foreground">Refund</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-border/30 py-6 px-6 md:px-10 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} Not Cooked Jobs. All rights reserved. · Career OS powered by JobHunter AI.
      </div>
    </footer>
  )
}
