import { SignUp } from '@clerk/nextjs'

export default function Page() {
  return (
    <div className="min-h-screen grid-bg flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 hexagon gradient-purple grid place-items-center purple-glow">
            <span className="text-white font-bold text-sm">AI</span>
          </div>
          <div>
            <div className="font-semibold tracking-tight">JobHunter AI</div>
            <div className="text-[11px] text-muted-foreground uppercase tracking-wider">Create your account</div>
          </div>
        </div>
        <SignUp appearance={{ elements: { rootBox: 'w-full', card: 'rounded-3xl' } }} />
      </div>
    </div>
  )
}
