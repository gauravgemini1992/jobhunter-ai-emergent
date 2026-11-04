// Feature Gate — the ONE decorator every premium endpoint uses.
//
// Usage inside a route handler:
//   const gate = await featureGate(userId, 'ats_analysis')
//   if (!gate.ok) return cors(NextResponse.json(gate, { status: gate.status }))
//   const result = await doExpensiveWork()
//   await consume(userId, 'ats_analysis', { resource_id: result.id })
//   return cors(NextResponse.json(result))
//
// Interviews (text_interviews, voice_interviews) cost real money per start, so they use the reserve pattern instead: take the
// allowance (or an extra-voice-interview credit) atomically BEFORE the work, and give it back if the work fails.
//   const charge = await reserveFeature(userId, 'voice_interviews')
//   if (!charge.ok) return cors(NextResponse.json(charge.decision, { status: charge.decision.status }))
//   try { doTheWork() } catch (e) { await releaseFeature(userId, 'voice_interviews', charge); throw e }
// (services/entitlements/interview-limits.js wraps exactly that for the two interview start routes.)
//
// Never scatter subscription checks anywhere else.
import { entitlementEngine } from '@/services/entitlements/entitlement.engine'
import { eventBus } from '@/services/events/event.bus'
import { repos } from '@/repositories'

// Every decision — allowed AND denied — is announced on the event bus and written to audit_logs for customer-support debugging.
async function recordDecision(userId, featureCode, decision) {
  eventBus.emit(decision.ok ? 'quota.allowed' : 'quota.rejected', {
    userId, feature: featureCode,
    reason: decision.code, plan: decision.plan,
    correlation_id: decision.correlation_id,
  }).catch(() => {})
  try {
    await repos.auditLog.col().then(c => c.insertOne({
      id: decision.correlation_id, event: 'entitlement.decision',
      userId, feature: featureCode, plan: decision.plan,
      allowed: !!decision.ok, reason: decision.code,
      remaining: decision.remaining ?? null, limit: decision.limit ?? null, used: decision.used ?? null,
      created_at: new Date().toISOString(),
    })).catch(() => {})
  } catch {}
}

export async function featureGate(userId, featureCode) {
  const decision = await entitlementEngine.canUseFeature(userId, featureCode)
  await recordDecision(userId, featureCode, decision)
  return decision
}

export async function consume(userId, featureCode, meta = {}) {
  const r = await entitlementEngine.consumeUsage(userId, featureCode, meta)
  return r
}

// Check AND take in one atomic step. { ok:true, source:'plan'|'credit', chargeId, ... } or { ok:false, decision } (the 402).
export async function reserveFeature(userId, featureCode, opts = {}) {
  const r = await entitlementEngine.reserveUsage(userId, featureCode, opts)
  if (r.ok) {
    eventBus.emit('quota.allowed', { userId, feature: featureCode, reason: 'RESERVED', source: r.source, charge_id: r.chargeId }).catch(() => {})
  } else {
    await recordDecision(userId, featureCode, r.decision)
  }
  return r
}

// Undo a reservation whose work did not happen.
export async function releaseFeature(userId, featureCode, charge, opts = {}) {
  return entitlementEngine.releaseUsage(userId, featureCode, charge, opts)
}

// Convenience wrapper for endpoints that want a one-liner:
//   return withFeatureGate({ userId, feature: 'ats_analysis' }, async (ctx) => { ... })
export async function withFeatureGate({ userId, feature, meta }, fn) {
  const decision = await featureGate(userId, feature)
  if (!decision.ok) return { gated: true, decision }
  const result = await fn({ decision })
  await consume(userId, feature, meta || {})
  return { gated: false, decision, result }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Plan guards for the tools that had no plan check before catalog version 4 (the table of every door is route-policy.js).
//
//   const g = await planGuard(userId, 'resume_rewrite')                    // 'use': in the plan, free days open, allowance left
//   if (!g.ok) return denied(g)                                            // 402 with a plain sentence (and `error`, for every page)
//   const out = await doTheWork()
//   await planSettle(g, userId, 'resume_rewrite', { kind: 'bullet' })      // takes ONE use, only now that the work succeeded
//
//   const g = await planGuard(userId, 'resume_builder', { mode: 'access' })  // 'access': in the plan and open; allowance not looked at
//
// Both are INERT (ok:true, enforced:false, nothing counted, nothing audited) for a plan that has not been through the catalog
// upgrade: the upgrade is the single switch (see canUseFeature's onlyCurrentCatalog). A use that was never enforced is never counted
// either, so nobody starts the new plans with allowance already spent.
// ---------------------------------------------------------------------------------------------------------------------------
export async function planGuard(userId, featureCode, { mode = 'use' } = {}) {
  const access = mode === 'access'
  const decision = await entitlementEngine.canUseFeature(userId, featureCode, { onlyCurrentCatalog: true, access })
  const enforced = decision.enforced !== false
  // Audit what matters: every real use, and every refusal. A plain access check that passes (a note saved, a version accepted) is not worth a row.
  if (enforced && (!access || !decision.ok)) await recordDecision(userId, featureCode, decision)
  return { ...decision, enforced, mode }
}

// Takes one use of the feature after the work succeeded. Does nothing for an access check, a refusal or a guard that was inert.
export async function planSettle(guard, userId, featureCode, meta = {}) {
  if (!guard?.ok || !guard.enforced || guard.mode === 'access') return { ok: true, counted: false }
  const r = await consume(userId, featureCode, meta)
  return { ...r, counted: !!r?.ok }
}

// The body of a 402 for every page: the decision, plus the sentence under `error` too (pages read either `error` or `message`).
export function denialBody(decision) {
  const { enforced, mode, ...rest } = decision || {}
  return { ...rest, error: decision?.message || 'This feature is not available on your plan.' }
}
