import { repos } from '@/repositories'

const DEFAULT_PLANS = [
  { code: 'intro_7d', name: 'Introductory 7-day access', description: 'Try all Pro features for 7 days', currency: 'INR', amount_paise: 2000, interval: 'day', interval_count: 7, trial_days: 0, features: ['Unlimited AI ATS analyses', 'AI Resume Optimizer', 'Real jobs from 3 providers', 'AI Career Coach', 'Application Tracker', 'PDF Reports'], active: true, order: 1, one_time: true, recurring: false },
  { code: 'monthly', name: 'Pro Monthly', description: 'Best for active job seekers', currency: 'INR', amount_paise: 49900, interval: 'month', interval_count: 1, trial_days: 0, features: ['Everything in Intro', 'Unlimited resume versions', 'Priority AI access', 'Email job alerts'], active: true, order: 2, one_time: false, recurring: true },
  { code: 'quarterly', name: 'Pro Quarterly', description: 'Save 20% — 3 months', currency: 'INR', amount_paise: 119900, interval: 'month', interval_count: 3, trial_days: 0, features: ['Everything in Monthly', '20% savings'], active: true, order: 3, one_time: false, recurring: true, savings_percent: 20 },
  { code: 'annual', name: 'Pro Annual', description: 'Save 40% — 12 months', currency: 'INR', amount_paise: 359900, interval: 'year', interval_count: 1, trial_days: 0, features: ['Everything in Monthly', '40% savings', 'Career roadmap review'], active: true, order: 4, one_time: false, recurring: true, savings_percent: 40 },
  { code: 'enterprise', name: 'Enterprise', description: 'Team plans, custom SLAs', currency: 'INR', amount_paise: 0, interval: 'custom', interval_count: 0, trial_days: 0, features: ['SSO', 'Bulk resume analysis', 'Recruiter dashboard', 'Dedicated support'], active: true, order: 5, one_time: false, recurring: false, contact_sales: true },
]

export class PricingService {
  async ensureSeeded() {
    if ((await repos.pricing.count()) > 0) return
    for (const p of DEFAULT_PLANS) await repos.pricing.upsert(p)
  }
  async list({ activeOnly = true } = {}) {
    await this.ensureSeeded()
    return activeOnly ? repos.pricing.listActive() : repos.pricing.listAll()
  }
  async get(code) { await this.ensureSeeded(); return repos.pricing.findByCode(code) }
  async upsert(plan) { return repos.pricing.upsert(plan) }
  async remove(code) { return repos.pricing.remove(code) }
}
export const pricingService = new PricingService()

export class SubscriptionService {
  async status(userId) {
    const sub = await repos.subscription.activeForUser(userId)
    if (!sub) return { active: false, plan: null, ends_at: null, trial: false }
    const now = Date.now(); const ends = sub.ends_at ? new Date(sub.ends_at).getTime() : Infinity
    if (ends < now) { await repos.subscription.update(sub.id, userId, { status: 'expired' }); return { active: false, plan: null, ends_at: null } }
    return { active: true, plan: sub.plan_code, ends_at: sub.ends_at, status: sub.status, trial: sub.status === 'trial' }
  }
  /** Create an unpaid draft subscription. Payment provider (Razorpay) confirmation flips status to 'active'. */
  async initiateCheckout(userId, planCode) {
    const plan = await pricingService.get(planCode); if (!plan) throw new Error('Plan not found')
    const start = new Date()
    const end = new Date(start)
    if (plan.interval === 'day') end.setDate(end.getDate() + plan.interval_count)
    else if (plan.interval === 'month') end.setMonth(end.getMonth() + plan.interval_count)
    else if (plan.interval === 'year') end.setFullYear(end.getFullYear() + plan.interval_count)
    const sub = await repos.subscription.create({
      userId, plan_code: plan.code, status: 'pending', starts_at: start.toISOString(), ends_at: end.toISOString(),
      amount_paise: plan.amount_paise, currency: plan.currency, provider: 'razorpay', provider_order_id: null,
    })
    return { subscription: sub, plan, next_step: 'razorpay_order_creation_pending_keys' }
  }
}
export const subscriptionService = new SubscriptionService()

// Admin allowlist — emails or Clerk userIds set via env var (comma-separated)
export function isAdmin({ userId, email }) {
  const list = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
  const emails = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean)
  return list.includes(userId) || (email && emails.includes(email))
}
