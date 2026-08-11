'use client'
import { useEffect, useState } from 'react'
import { useUser } from '@clerk/nextjs'
import Link from 'next/link'
import { Sparkles, ArrowRight, Upload, FileText, Target, Briefcase, MessageSquare, CheckCircle2, X, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'

const STEPS = [
  { title: 'Welcome to Not Cooked Jobs', icon: Sparkles, body: 'Your AI Career OS — resume, ATS, jobs, interviews, coach and roadmap in one place.', cta: 'Let’s start', href: null },
  { title: 'Upload your resume', icon: Upload, body: 'PDF or DOCX under 5MB. Text-based (not scanned images). We’ll parse it in 3 seconds.', cta: 'Upload now', href: '/resume' },
  { title: 'Review your Career Profile', icon: FileText, body: 'We auto-extract skills, experience, target roles and industries. Edit if needed.', cta: 'Review profile', href: '/settings' },
  { title: 'Understand your ATS Score', icon: Target, body: 'See how your resume stacks up against ATS filters. Below 75 = auto-rejected by most systems.', cta: 'See ATS', href: '/ats' },
  { title: 'Find matching jobs', icon: Briefcase, body: 'AI-ranked jobs from 9 free providers + deep-link into LinkedIn, Naukri and Indeed.', cta: 'Find jobs', href: '/jobs' },
  { title: 'Meet JobHunter AI', icon: MessageSquare, body: 'Ask anything about your career. It knows your resume, applications and target roles.', cta: 'Chat with coach', href: '/coach' },
  { title: 'You’re ready', icon: CheckCircle2, body: 'Every morning we’ll show you Today’s Career Brief — what to do, why and how it moves your career forward.', cta: 'Open my dashboard', href: '/dashboard' },
]
const LS_KEY = 'ncj_wizard_v1'

export function WelcomeWizard() {
  const { isSignedIn, isLoaded, user } = useUser()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  const [checked, setChecked] = useState(false)

  // Show once per user on first sign-in. Server also tracks in Clerk unsafeMetadata as backup.
  useEffect(() => {
    if (!isLoaded || !isSignedIn || checked) return
    setChecked(true)
    try {
      const localDone = localStorage.getItem(LS_KEY)
      const meta = user?.unsafeMetadata?.wizardCompleted
      if (!localDone && !meta) setOpen(true)
    } catch { setOpen(true) }
  }, [isLoaded, isSignedIn, user, checked])

  const finish = async () => {
    setOpen(false)
    try { localStorage.setItem(LS_KEY, JSON.stringify({ completed_at: new Date().toISOString() })) } catch {}
    try { await user?.update({ unsafeMetadata: { ...(user.unsafeMetadata || {}), wizardCompleted: new Date().toISOString() } }) } catch {}
  }
  const skip = finish

  if (!open) return null
  const s = STEPS[step]; const Icon = s.icon; const isLast = step === STEPS.length - 1

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) skip() }}>
      <DialogContent className="bg-background border-purple-500/30 sm:max-w-lg p-0 overflow-hidden">
        {/* Progress dots */}
        <div className="flex items-center gap-1 p-4 pb-0">
          {STEPS.map((_, i) => (
            <div key={i} className={`h-1 rounded-full flex-1 transition-all ${i < step ? 'bg-purple-500' : i === step ? 'bg-purple-400' : 'bg-white/10'}`} />
          ))}
          <button onClick={skip} className="ml-2 text-xs text-muted-foreground hover:text-foreground">Skip</button>
        </div>

        <div className="p-8 text-center">
          <div className="w-16 h-16 rounded-2xl bg-purple-500/15 grid place-items-center mx-auto mb-4"><Icon className="w-8 h-8 text-purple-400" /></div>
          <div className="text-xs uppercase tracking-wider text-purple-300 mb-1">Step {step + 1} of {STEPS.length}</div>
          <h2 className="text-2xl font-semibold tracking-tight mb-2">{s.title}</h2>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-sm mx-auto">{s.body}</p>

          <div className="flex items-center gap-2 justify-center mt-6">
            {step > 0 && <Button variant="outline" onClick={() => setStep(step - 1)} className="rounded-xl">Back</Button>}
            {isLast ? (
              <Link href={s.href || '/dashboard'} onClick={finish}><Button className="bg-purple-500 hover:bg-purple-600 rounded-xl gap-2">Open my dashboard <ArrowRight className="w-4 h-4" /></Button></Link>
            ) : s.href ? (
              <>
                <Link href={s.href} onClick={() => setStep(step + 1)}><Button className="bg-purple-500 hover:bg-purple-600 rounded-xl gap-2">{s.cta} <ArrowRight className="w-4 h-4" /></Button></Link>
                <Button variant="ghost" onClick={() => setStep(step + 1)} className="rounded-xl text-xs text-muted-foreground">Continue tour</Button>
              </>
            ) : (
              <Button onClick={() => setStep(step + 1)} className="bg-purple-500 hover:bg-purple-600 rounded-xl gap-2">{s.cta} <ArrowRight className="w-4 h-4" /></Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
