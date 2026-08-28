import { BaseMongoRepository } from './base.mongo.repo.js'

// Thin repos for v3.1.1a new collections. Business logic lives in services;
// these are pure data access. Add methods only when justified by a caller.
export class FeatureRegistryRepo   extends BaseMongoRepository { constructor() { super('feature_registry') } }
export class FeatureUsageRepo      extends BaseMongoRepository { constructor() { super('feature_usage') } }
export class UsageHistoryRepo      extends BaseMongoRepository { constructor() { super('usage_history') } }
export class PaymentRepo           extends BaseMongoRepository { constructor() { super('payments') } }
export class PaymentEventRepo      extends BaseMongoRepository { constructor() { super('payment_events') } }
export class SubscriptionLogRepo   extends BaseMongoRepository { constructor() { super('subscription_logs') } }
export class CouponRepo            extends BaseMongoRepository { constructor() { super('coupons') } }
export class ReferralRepo          extends BaseMongoRepository { constructor() { super('referrals') } }
export class ReferralRewardRepo    extends BaseMongoRepository { constructor() { super('referral_rewards') } }
export class AuditLogRepo          extends BaseMongoRepository { constructor() { super('audit_logs') } }
