import { SignIn } from '@clerk/nextjs'

export const metadata = { title: 'Sign in' }

export default function Page() {
  return (
    <div className="min-h-screen grid-bg flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 hexagon gradient-purple grid place-items-center purple-glow"><span className="text-white font-bold text-[10px]">NCJ</span></div>
          <div>
            <div className="font-semibold tracking-tight">Not Cooked Jobs</div>
            <div className="text-[11px] text-muted-foreground uppercase tracking-wider">Career OS · JobHunter AI</div>
          </div>
        </div>
        <SignIn appearance={{ elements: { rootBox: 'w-full', card: 'rounded-3xl' } }} />
        <div className="text-[11px] text-muted-foreground text-center max-w-sm">Google, Apple, LinkedIn and Microsoft sign-in appear when enabled in your Clerk dashboard → User & Authentication → Social Connections.</div>
      </div>
    </div>
  )
}
