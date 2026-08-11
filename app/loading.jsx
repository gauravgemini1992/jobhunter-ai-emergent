// Root loading state — branded shimmer. Shown by Next.js during route
// transitions or when a page/layout is streaming.
export default function Loading() {
  return (
    <div className="min-h-screen grid-bg grid place-items-center px-6" aria-live="polite" aria-busy="true">
      <div className="flex flex-col items-center gap-4">
        <div className="relative w-14 h-14">
          <div className="absolute inset-0 hexagon gradient-purple purple-glow animate-pulse" />
          <div className="absolute inset-0 grid place-items-center text-white text-[10px] font-bold tracking-wider">NCJ</div>
        </div>
        <div className="text-xs uppercase tracking-widest text-muted-foreground">Loading</div>
      </div>
    </div>
  )
}
