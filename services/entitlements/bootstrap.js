// One-shot idempotent bootstrap for the entitlement layer.
// Runs on the first getDb() call after boot; safe to run repeatedly.
// Env override: ENTITLEMENTS_AUTO_SEED=0 disables auto-seeding in production.
import { seedPlans } from './plan.registry.js'
import { seedFeatureRegistry } from './feature.registry.js'
import { systemConfigService } from '@/services/config/system.config.service'

let _booted = false
let _bootPromise = null

export async function bootstrapEntitlements({ force = false } = {}) {
  if (_booted && !force) return { skipped: true, already: true }
  if (_bootPromise) return _bootPromise
  _bootPromise = (async () => {
    const enabled = (process.env.ENTITLEMENTS_AUTO_SEED || '1') !== '0'
    if (!enabled && !force) return { skipped: true, reason: 'ENTITLEMENTS_AUTO_SEED=0' }
    let plans, features
    try { plans = await seedPlans({ force }) } catch (e) { console.error('[bootstrap] seedPlans failed:', e?.message); plans = { error: e?.message } }
    try { features = await seedFeatureRegistry({ force }) } catch (e) { console.error('[bootstrap] seedFeatureRegistry failed:', e?.message); features = { error: e?.message } }
    try { await systemConfigService.ensureDefaults() } catch (e) { console.error('[bootstrap] ensureDefaults failed:', e?.message) }
    _booted = true
    return { ok: true, plans, features, at: new Date().toISOString() }
  })()
  const r = await _bootPromise
  _bootPromise = null
  return r
}

export function isBootstrapped() { return _booted }
