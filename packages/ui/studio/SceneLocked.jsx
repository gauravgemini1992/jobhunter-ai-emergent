'use client'
// What the Studio shows for a scene whose tool is not part of the person's plan (or whose allowance is used up), and the sentence for a download
// the plan refused. The server stores a "locked marker" in place of the scene's result (services/gating/studio-policy.js: lockedMarker) so the
// guided walk goes on to the scenes after it; running the scene again after an upgrade replaces this card with the real result.
import Link from 'next/link'
import { Lock } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { planRefusalMessage, planUpgradeUrl } from '@/lib/billing/limit-error'

export function SceneLocked({ data }) {
  const message = typeof data?.message === 'string' && data.message ? data.message : 'This scene is not part of your plan.'
  return (
    <GlassCard className="p-5" data-testid="studio-scene-locked">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-lg grid place-items-center bg-amber-500/15 text-amber-400 shrink-0"><Lock className="w-4 h-4" /></span>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-foreground">This scene is not part of your plan</div>
          <p className="text-sm text-muted-foreground mt-1">{message}</p>
          <p className="text-xs text-muted-foreground mt-2">The other scenes still work. Run this scene again after you upgrade and this card is replaced by the real result.</p>
          <Link href={planUpgradeUrl(data)}><Button size="sm" className="mt-3 rounded-full">See plans</Button></Link>
        </div>
      </div>
    </GlassCard>
  )
}

// Why a download did not happen: the plan's own sentence when the plan refused it, otherwise the plain "failed" line.
export async function exportFailureMessage(res, title) {
  if (res?.status === 402) {
    const d = await res.json().catch(() => null)
    return planRefusalMessage(d, 402) || `${title} is not part of your plan.`
  }
  return `${title} failed`
}
