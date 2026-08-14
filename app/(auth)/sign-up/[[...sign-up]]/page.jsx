// v3.3.0 — Cinematic auth entry portal (Sign Up).
import { SignUp } from '@clerk/nextjs'
import Link from 'next/link'
import { GoldMandalaLogo } from '@/components/ds'
import { CheckCircle2 } from 'lucide-react'

export const metadata = { title: 'Create your account · Not Cooked Jobs' }

const PROMISES = [
  'Deterministic ATS scoring — explainable, not guessed',
  'Personalised 5-year roadmap built by AI, refined by you',
  'Voice-mock interviews scored across 9 rubrics',
  'Applications, offers, salary intelligence — in one OS',
  'Free during Beta — no card required',
]

export default function Page() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050308]">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 60% at 85% 20%, rgba(168,139,250,0.16) 0%, transparent 60%), radial-gradient(35% 45% at 15% 80%, rgba(245,201,123,0.18) 0%, transparent 60%)' }} />
        <svg className="absolute inset-0 w-full h-full opacity-40" viewBox="0 0 1600 900" aria-hidden>
          {Array.from({ length: 40 }).map((_, i) => {
            const x = (Math.sin(i * 7.1) * 0.5 + 0.5) * 1600
            const y = (Math.cos(i * 4.2) * 0.5 + 0.5) * 900
            return (
              <circle key={i} cx={x} cy={y} r={0.6 + (i % 4) * 0.3} fill="#F5C97B" opacity={0.4}>
                <animate attributeName="opacity" values="0.05;0.65;0.05" dur={`${5 + (i % 5)}s`} repeatCount="indefinite" />
              </circle>
            )
          })}
        </svg>
      </div>

      <div className="relative z-10 min-h-screen grid lg:grid-cols-2">
        <div className="hidden lg:flex flex-col justify-between p-12">
          <Link href="/" className="inline-flex items-center gap-3 w-fit">
            <GoldMandalaLogo size={38} animated={false} />
            <div>
              <div className="text-[13px] font-medium">Not <span className="font-display italic">Cooked</span> Jobs</div>
              <div className="text-[9px] uppercase tracking-[0.28em] text-muted-foreground mt-0.5">Career Operating System</div>
            </div>
          </Link>
          <div className="max-w-md">
            <div className="text-[10px] uppercase tracking-[0.32em] text-primary/75 mb-4">Create your OS</div>
            <h1 className="font-display text-5xl leading-[1.02] xl:text-6xl">
              <span className="text-gold-gradient">Your career</span><br />
              <span className="italic text-purple-gradient">is not a lottery.</span>
            </h1>
            <p className="mt-6 max-w-sm text-[13px] leading-relaxed text-muted-foreground">
              It’s a system. Ours is designed for real humans, real recruiters, and one very quiet AI that never sleeps.
            </p>
            <ul className="mt-8 space-y-2.5">
              {PROMISES.map((p, i) => (
                <li key={i} className="flex items-start gap-2.5 text-[13px] text-foreground/90">
                  <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="text-[10px] uppercase tracking-[0.32em] text-muted-foreground/60">© Not Cooked Jobs · Beta</div>
        </div>

        <div className="flex items-center justify-center p-6 lg:p-12">
          <div className="w-full max-w-md flex flex-col items-center gap-6">
            <div className="lg:hidden flex flex-col items-center gap-3">
              <GoldMandalaLogo size={44} animated={false} />
              <div className="text-center">
                <div className="font-display text-2xl">Create your <span className="italic text-gold-gradient">OS</span></div>
                <div className="mt-1 text-[10px] uppercase tracking-[0.28em] text-muted-foreground">Free during Beta</div>
              </div>
            </div>
            <div className="w-full glass rounded-3xl p-1">
              <SignUp
                appearance={{
                  variables: { colorPrimary: '#F5C97B', colorBackground: 'transparent', colorText: '#F7F1E4', colorInputBackground: 'rgba(255,255,255,0.04)', colorInputText: '#F7F1E4', borderRadius: '18px' },
                  elements: {
                    rootBox: 'w-full',
                    card: 'bg-transparent shadow-none border-0 p-6',
                    headerTitle: 'font-display text-2xl',
                    headerSubtitle: 'text-muted-foreground text-sm',
                    socialButtonsBlockButton: 'border-white/10 hover:border-primary/40 rounded-2xl',
                    formButtonPrimary: 'bg-gradient-to-r from-primary to-secondary hover:opacity-90 text-black font-medium rounded-2xl',
                    footerAction__signUp: 'text-primary hover:opacity-80',
                  },
                }}
              />
            </div>
            <div className="text-[11px] text-muted-foreground text-center max-w-sm">
              By continuing you agree to our <Link href="/terms" className="underline hover:text-foreground">Terms</Link> and <Link href="/privacy" className="underline hover:text-foreground">Privacy Policy</Link>.
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
