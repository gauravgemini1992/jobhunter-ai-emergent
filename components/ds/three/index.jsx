'use client'
// Cinematic Career Orbit — pure CSS + SVG. Zero library dependencies, zero SSR issues.
// Gives us the same "AI OS at the centre" energy as the storyboard without the R3F fragility.
import { motion } from 'framer-motion'

const NODES = [
  { label: 'Resume',       color: '#F5C97B', orbit: 1, phase: 0.00 },
  { label: 'ATS',          color: '#A88BFA', orbit: 2, phase: 0.16 },
  { label: 'Career',       color: '#F5C97B', orbit: 3, phase: 0.32 },
  { label: 'Interview',    color: '#A88BFA', orbit: 1, phase: 0.50 },
  { label: 'Applications', color: '#F5C97B', orbit: 2, phase: 0.66 },
  { label: 'Offers',       color: '#A88BFA', orbit: 3, phase: 0.82 },
]

export function CareerOrbit({ className = '', showLabels = true, coreLabel = null }) {
  return (
    <div className={`relative ${className}`}>
      {/* Radial glow backdrop */}
      <div className="absolute inset-0 rounded-full bg-[radial-gradient(closest-side,rgba(168,139,250,0.28),rgba(245,201,123,0.10)_45%,transparent_70%)]" />

      {/* Star field */}
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 400" aria-hidden>
        {Array.from({ length: 60 }).map((_, i) => {
          const x = (Math.sin(i * 7.3) * 0.5 + 0.5) * 400
          const y = (Math.cos(i * 5.7) * 0.5 + 0.5) * 400
          const r = 0.4 + (i % 5) * 0.25
          const dur = 3 + (i % 5)
          return (
            <circle key={i} cx={x} cy={y} r={r} fill={i % 3 === 0 ? '#F5C97B' : '#A88BFA'} opacity={0.4}>
              <animate attributeName="opacity" values="0.15;0.9;0.15" dur={`${dur}s`} repeatCount="indefinite" />
            </circle>
          )
        })}
      </svg>

      {/* Orbit rings */}
      <div className="absolute inset-[14%] rounded-full border border-primary/15" />
      <div className="absolute inset-[26%] rounded-full border border-secondary/12" />
      <div className="absolute inset-[38%] rounded-full border border-primary/10" />

      {/* Rotating orbit shells (each shell rotates at a different speed) */}
      {[1, 2, 3].map(orbit => {
        const size = ['86%', '74%', '62%'][orbit - 1]
        const duration = [40, 32, 24][orbit - 1]
        const shellNodes = NODES.filter(n => n.orbit === orbit)
        return (
          <div key={orbit}
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ width: size, height: size, animation: `spin-orbit ${duration}s linear infinite ${orbit % 2 === 0 ? 'reverse' : 'normal'}` }}>
            {shellNodes.map((n, idx) => {
              const angle = (n.phase * 360) + (idx * (360 / shellNodes.length))
              return (
                <div key={n.label}
                  className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{ transform: `translate(-50%, -50%) rotate(${angle}deg) translateY(-50%)` }}>
                  {/* Counter-rotate the label so it stays upright */}
                  <div style={{ animation: `spin-counter ${duration}s linear infinite ${orbit % 2 === 0 ? 'normal' : 'reverse'}` }}
                    className="flex flex-col items-center gap-1.5">
                    <div className="h-3 w-3 rounded-full shadow-[0_0_16px_currentColor]" style={{ color: n.color, background: n.color }} />
                    {showLabels && (
                      <div className="glass rounded-full px-2.5 py-0.5 text-[10px] uppercase tracking-[0.2em] whitespace-nowrap"
                        style={{ borderColor: n.color + '40' }}>{n.label}</div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )
      })}

      {/* Core sphere */}
      <motion.div
        initial={{ scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 aspect-square w-[36%] rounded-full"
        style={{
          background: 'radial-gradient(circle at 30% 30%, #FFE4A8 0%, #F5C97B 30%, #7A4CB0 70%, #2A1650 100%)',
          boxShadow: '0 0 60px rgba(245,201,123,0.55), 0 0 160px rgba(168,139,250,0.35), inset 0 0 40px rgba(255,228,168,0.35)',
        }}>
        <div className="absolute inset-[8%] rounded-full mix-blend-overlay opacity-40"
          style={{ background: 'radial-gradient(circle at 70% 70%, transparent 0%, #4A2E9A 60%, transparent 100%)' }} />
        {coreLabel && (
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="font-display italic text-2xl md:text-4xl text-white drop-shadow-lg">{coreLabel}</div>
          </div>
        )}
      </motion.div>

      {/* Local keyframes */}
      <style jsx global>{`
        @keyframes spin-orbit { from { transform: translate(-50%,-50%) rotate(0deg); } to { transform: translate(-50%,-50%) rotate(360deg); } }
        @keyframes spin-counter { from { transform: rotate(0deg); } to { transform: rotate(-360deg); } }
      `}</style>
    </div>
  )
}

// Lightweight particle field (pure SVG). Used behind hero + final CTA.
export function ParticleField({ className = '', density = 90 }) {
  return (
    <svg className={className} viewBox="0 0 1000 800" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {Array.from({ length: density }).map((_, i) => {
        const x = (Math.sin(i * 12.3) * 0.5 + 0.5) * 1000
        const y = (Math.cos(i * 8.7) * 0.5 + 0.5) * 800
        const r = 0.6 + (i % 6) * 0.35
        const dur = 3 + (i % 6)
        const color = i % 3 === 0 ? '#F5C97B' : '#A88BFA'
        return (
          <circle key={i} cx={x} cy={y} r={r} fill={color} opacity={0.5}>
            <animate attributeName="opacity" values="0.1;0.9;0.1" dur={`${dur}s`} repeatCount="indefinite" />
            <animate attributeName="cy" values={`${y};${y - 10};${y}`} dur={`${dur * 2}s`} repeatCount="indefinite" />
          </circle>
        )
      })}
    </svg>
  )
}
