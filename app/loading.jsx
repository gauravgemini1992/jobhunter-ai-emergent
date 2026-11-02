// v3.4.0 — Cinematic global loading skeleton.
import { GoldMandalaLogo } from '@/components/ds'

export default function GlobalLoading() {
  return (
    <div data-ncj-loading="" className="relative min-h-screen overflow-hidden bg-[#050308] flex items-center justify-center">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 50% 50%, rgba(245,201,123,0.10) 0%, transparent 60%)' }} />
      </div>
      <div className="relative z-10 flex flex-col items-center gap-6">
        <div className="animate-pulse"><GoldMandalaLogo size={64} animated={false} /></div>
        <div className="text-[10px] uppercase tracking-[0.34em] text-primary/70">Composing your experience…</div>
        <div className="h-1 w-32 overflow-hidden rounded-full bg-white/[0.05]">
          <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-primary to-secondary animate-[shimmer_1.6s_ease-in-out_infinite]" style={{ animation: 'shimmer 1.6s ease-in-out infinite' }} />
        </div>
      </div>
      <style>{`@keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(400%); } }`}</style>
    </div>
  )
}
