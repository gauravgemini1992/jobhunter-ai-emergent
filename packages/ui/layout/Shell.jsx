'use client'
// v3.3.0 — Cinematic Career OS Shell.
// Ambient midnight backdrop + luxury sidebar + glass topbar.
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

export function Shell({ children }) {
  return (
    <div className="relative min-h-screen bg-[#050813] text-foreground">
      {/* Global aurora glow — lives behind every room */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 12% 8%, rgba(168,139,250,0.10) 0%, transparent 60%), radial-gradient(35% 45% at 95% 90%, rgba(245,201,123,0.08) 0%, transparent 60%)' }} />
      </div>

      <div className="relative z-10 flex min-h-screen">
        <Sidebar />
        <div className="flex-1 min-w-0 flex flex-col">
          <Topbar />
          <main className="flex-1 px-6 lg:px-10 py-8 max-w-[1500px] w-full mx-auto">{children}</main>
        </div>
      </div>
    </div>
  )
}
