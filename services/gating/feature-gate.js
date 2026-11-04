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
// THE MASTER SWITCH. Every guard of this kind (this file, the job-search guard, the Studio's step policy, the company-match probe, and the rate
// limits that only exist because of them) is INERT -- ok:true, enforced:false, nothing refused, nothing counted, nothing audited, nothing
// rate-limited, not even a database read -- unless BOTH are true:
//   1. NCJ_PLAN_GATES is `on`            (planGatesEnabled(); unset, empty or anything else is OFF, which is what a deploy gets), and
//   2. the person's plan is on the current catalog (applied by the explicit catalog upgrade, see canUseFeature's onlyCurrentCatalog).
// Condition 1 matters because condition 2 alone is not a safe default: a plan row first inserted by a server that already knew catalog version 5,
// or no stored row at all, is "current by definition", so it would have been enforced the moment this code was deployed. Putting the code on a
// server therefore changes nothing for anybody; the switch is turned on (together with the plan update) only on a clear yes. Rollback = unset it.
// A use that was never enforced is never counted either, so nobody starts the new plans with allowance already spent.
//
// Options of planGuard:  mode 'use' | 'access'   (see above)
//                        audit false             QUIET: no audit row and no bus event for this check, allowed or refused. For the soft doors, whose
//                                                refusal is not a refusal (Nova answers as the public guide, the briefing skips its polish): they
//                                                would otherwise write two rows per call for every Free, Trial Pass and Basic person.
// ---------------------------------------------------------------------------------------------------------------------------
export const PLAN_GATES_ENV = 'NCJ_PLAN_GATES'
export function planGatesEnabled(env = process.env) {
  return String(env?.[PLAN_GATES_ENV] ?? '').trim().toLowerCase() === 'on'
}

const INERT = (extra = {}) => ({ ok: true, code: 'NOT_ENFORCED', status: 200, message: 'ok', enforced: false, ...extra })

export async function planGuard(userId, featureCode, { mode = 'use', audit = true } = {}) {
  const access = mode === 'access'
  if (!planGatesEnabled()) return INERT({ mode, switch: 'off' })
  const decision = await entitlementEngine.canUseFeature(userId, featureCode, { onlyCurrentCatalog: true, access })
  const enforced = decision.enforced !== false
  // Audit what matters: every real use, and every refusal. A plain access check that passes (a note saved, a version accepted) is not worth a row.
  if (audit && enforced && (!access || !decision.ok)) await recordDecision(userId, featureCode, decision)
  return { ...decision, enforced, mode }
}

// planGuard for a door that must keep working when the guard itself cannot answer (a database error while reading the plan): it is treated as
// inert -- the door behaves as it did before the gates existed -- instead of turning into a generic 500. One warning per minute is logged. Always
// quiet (see audit above). The doors that use it are the soft ones: Nova's coach and the daily briefing.
let lastGuardWarnAt = 0
export async function softGuard(userId, featureCode, opts = {}) {
  try {
    return await planGuard(userId, featureCode, { ...opts, audit: false })
  } catch (e) {
    const now = Date.now()
    if (now - lastGuardWarnAt > 60_000) {
      lastGuardWarnAt = now
      console.warn(`[plan-gates] the ${featureCode} check failed; treating it as not enforced: ${e?.message || e}`)
    }
    return INERT({ mode: opts.mode || 'use', switch: 'error' })
  }
}

// Takes one use of the feature after the work succeeded. Does nothing for an access check, a refusal or a guard that was inert.
export async function planSettle(guard, userId, featureCode, meta = {}) {
  if (!planGatesEnabled() || !guard?.ok || !guard.enforced || guard.mode === 'access') return { ok: true, counted: false }
  const r = await consume(userId, featureCode, meta)
  return { ...r, counted: !!r?.ok }
}

// The body of a 402 for every page: the decision, plus the sentence under `error` too (pages read either `error` or `message`).
export function denialBody(decision) {
  const { enforced, mode, ...rest } = decision || {}
  return { ...rest, error: decision?.message || 'This feature is not available on your plan.' }
}
