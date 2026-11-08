'use client'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Share2, Trophy, Users, Sparkles, ArrowRight, Crown } from 'lucide-react'
import Link from 'next/link'

// Referral rewards are not switched on: no personal link is issued, nothing is counted and nothing can be unlocked yet. So this page
// shares the plain site address and shows the rewards as planned, never as earned. (Reworded on 8 Nov 2026; the earlier page carried a
// "friends joined" counter that anyone could press, and a code shared by everybody.)
export function ReferralClient() {
  // The server draws the real site address and the browser swaps in the address it was opened on after the first paint, so both agree
  // when React first compares them (reading window during the first render made them differ on any other host, and React complained).
  const [link, setLink] = useState('https://www.notcookedjobs.com')
  useEffect(() => { setLink(window.location.origin) }, [])
  const copy = async () => { try { await navigator.clipboard.writeText(link); toast.success('Link copied.') } catch { toast.error('Copy failed — select and copy manually.') } }
  const shareEmail = `mailto:?subject=Join%20me%20on%20Not%20Cooked%20Jobs%20—%20AI%20Career%20OS&body=I'm%20using%20Not%20Cooked%20Jobs%20—%20the%20AI%20Career%20Operating%20System.%20Free%20to%20start.%20Join%20me%3A%20${encodeURIComponent(link)}`
  const shareLI = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`
  const shareX = `https://twitter.com/intent/tweet?text=${encodeURIComponent('I\'m using @notcookedjobs — the AI Career OS. Free to start. Join me:')}&url=${encodeURIComponent(link)}`
  const shareWA = `https://api.whatsapp.com/send?text=${encodeURIComponent(`Try Not Cooked Jobs — AI Career OS. Free to start: ${link}`)}`

  const PLANNED = [
    { n: 3, title: 'Move up the waitlist', desc: 'You move to the front of the waitlist.',                    icon: Sparkles },
    { n: 5, title: 'Founding+ badge',      desc: 'A permanent Founding+ mark on your profile.',               icon: Crown },
    { n: 10, title: 'Ambassador consideration', desc: 'Put forward for the quarterly Founding Ten.',          icon: Trophy },
  ]

  return (
    <div className="not-prose">
      <div className="glass rounded-3xl p-6">
        <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Tell a friend</div>
        <div className="mt-3 flex flex-col sm:flex-row items-stretch gap-3">
          <div className="flex-1 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 font-mono text-[13px] break-all">{link}</div>
          <button onClick={copy} className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] text-[#1A1200] px-5 py-3 text-[13px] font-semibold shadow-[0_0_18px_rgba(245,201,123,0.35)]">
            <Copy className="h-4 w-4" /> Copy link
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={shareEmail}  className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition"><Share2 className="inline h-3 w-3 mr-1.5" />Email</a>
          <a href={shareLI}     target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition"><Share2 className="inline h-3 w-3 mr-1.5" />LinkedIn</a>
          <a href={shareX}      target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition"><Share2 className="inline h-3 w-3 mr-1.5" />X</a>
          <a href={shareWA}     target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition"><Share2 className="inline h-3 w-3 mr-1.5" />WhatsApp</a>
        </div>
        <p className="mt-4 text-[12.5px] text-muted-foreground">This is the plain site address. Personal referral links open at public launch. Until then nothing is counted and no rewards are earned.</p>
      </div>

      <div className="mt-8 glass rounded-3xl p-6">
        <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Planned rewards · not switched on yet</div>
        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {PLANNED.map((r) => (
            <div key={r.n} className="rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4">
              <div className="flex items-center gap-2">
                <r.icon className="h-4 w-4 text-muted-foreground" />
                <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">{r.n} friends</div>
              </div>
              <div className="mt-2 font-display text-lg leading-tight">{r.title}</div>
              <p className="mt-1 text-[12.5px] text-muted-foreground">{r.desc}</p>
              <div className="mt-3 text-[10px] uppercase tracking-[0.28em] text-muted-foreground">Planned</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-8 glass rounded-3xl p-6">
        <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Founding Cohort Leaderboard · concept</div>
        <p className="mt-3 text-[13px] text-muted-foreground">Top referrers each month get called out on the Community page and receive an Ambassador auto-nomination. Leaderboard opens at public launch.</p>
        <div className="mt-4 flex items-center gap-3 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
          <Users className="h-3.5 w-3.5" /> Grows as the Cohort grows.
        </div>
        <div className="mt-6">
          <Link href="/community" className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary">See the community <ArrowRight className="h-3 w-3" /></Link>
        </div>
      </div>
    </div>
  )
}
