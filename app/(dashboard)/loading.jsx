// v3.4.0 — Cinematic dashboard loading state.
export default function DashboardLoading() {
  return (
    <div className="relative -mx-6 -my-8 lg:-mx-10 min-h-[calc(100vh-72px)] overflow-hidden">
      <div className="pointer-events-none absolute inset-0"
           style={{ background: 'radial-gradient(50% 60% at 20% 0%, rgba(245,201,123,0.14) 0%, transparent 60%), radial-gradient(40% 50% at 90% 20%, rgba(168,139,250,0.10) 0%, transparent 60%)' }} />
      <div className="relative z-10 px-6 py-8 lg:px-10 max-w-[1500px] w-full mx-auto">
        {/* Chapter marker skeleton */}
        <div className="flex items-center gap-3">
          <div className="h-2.5 w-6 rounded bg-primary/30" />
          <div className="h-px w-9 bg-primary/40" />
          <div className="h-2.5 w-24 rounded bg-primary/20" />
        </div>
        {/* Title skeleton */}
        <div className="mt-6 space-y-3">
          <div className="h-10 w-3/4 rounded-2xl bg-white/[0.04] animate-pulse" />
          <div className="h-8 w-1/2 rounded-2xl bg-white/[0.04] animate-pulse" />
        </div>
        {/* KPI skeletons */}
        <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-3">
          {[0,1,2,3].map((i) => (
            <div key={i} className="glass rounded-2xl p-4 animate-pulse" style={{ animationDelay: `${i*80}ms` }}>
              <div className="h-2.5 w-16 rounded bg-white/[0.06]" />
              <div className="mt-3 h-8 w-24 rounded bg-white/[0.06]" />
            </div>
          ))}
        </div>
        {/* Content skeletons */}
        <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0,1,2,3,4,5].map((i) => (
            <div key={i} className="glass rounded-3xl p-5 animate-pulse" style={{ animationDelay: `${i*80}ms` }}>
              <div className="flex gap-3">
                <div className="h-10 w-10 rounded-2xl bg-white/[0.06]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-3/4 rounded bg-white/[0.06]" />
                  <div className="h-2.5 w-1/2 rounded bg-white/[0.04]" />
                </div>
              </div>
              <div className="mt-4 space-y-2">
                <div className="h-2.5 w-full rounded bg-white/[0.04]" />
                <div className="h-2.5 w-11/12 rounded bg-white/[0.04]" />
                <div className="h-2.5 w-3/4 rounded bg-white/[0.04]" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
