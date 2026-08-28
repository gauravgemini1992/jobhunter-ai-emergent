// Public re-exports so callers don't have to know internal file layout.
export { entitlementEngine, ERR } from './entitlement.engine.js'
export { featureGate, consume, withFeatureGate } from '@/services/gating/feature-gate'
export { getPlanByCode, getActivePlans, planFeatureLimit, planIsPremium, SEED_PLANS, UNLIMITED } from './plan.registry.js'
export { FEATURES, FEATURE_BY_CODE, isKnownFeature, listFeatures, AI_FAIR_USAGE_CODE } from './feature.registry.js'
export { bootstrapEntitlements, isBootstrapped } from './bootstrap.js'
export { entitlementError } from './errors.js'
