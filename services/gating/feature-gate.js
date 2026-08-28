// Feature Gate — the ONE decorator every premium endpoint uses.
//
// Usage inside a route handler:
//   const gate = await featureGate(userId, 'ats_analysis')
//   if (!gate.ok) return cors(NextResponse.json(gate, { status: gate.status }))
//   const result = await doExpensiveWork()
//   await consume(userId, 'ats_analysis', { resource_id: result.id })
//   return cors(NextResponse.json(result))
//
// Never scatter subscription checks anywhere else.
import { entitlementEngine } from '@/services/entitlements/entitlement.engine'
import { eventBus } from '@/services/events/event.bus'
import { repos } from '@/repositories'

export async function featureGate(userId, featureCode) {
  const decision = await entitlementEngine.canUseFeature(userId, featureCode)
  // Audit every decision — allowed AND denied.
  eventBus.emit(decision.ok ? 'quota.allowed' : 'quota.rejected', {
    userId, feature: featureCode,
    reason: decision.code, plan: decision.plan,
    correlation_id: decision.correlation_id,
  }).catch(() => {})
  // Persist a queryable row in audit_logs for customer-support debugging.
  try {
    await repos.auditLog.col().then(c => c.insertOne({
      id: decision.correlation_id, event: 'entitlement.decision',
      userId, feature: featureCode, plan: decision.plan,
      allowed: !!decision.ok, reason: decision.code,
      remaining: decision.remaining ?? null, limit: decision.limit ?? null, used: decision.used ?? null,
      created_at: new Date().toISOString(),
    })).catch(() => {})
  } catch {}
  return decision
}

export async function consume(userId, featureCode, meta = {}) {
  const r = await entitlementEngine.consumeUsage(userId, featureCode, meta)
  return r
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
