// Shared set-up for the plan-gate tests (gating-plans, gating-job-search, gating-studio). TEST ONLY.
//
//   import { suite, dbSetup } from './_helpers.mjs'
//   import { gatingKit } from './_gating-kit.mjs'
//   const db = await dbSetup()
//   const kit = await gatingKit(db)          // people on plans, usage counters, "production today" vs "after the plan update", whole-database snapshots
import { uid, giveSubscription } from './_helpers.mjs'

const DAY = 86400e3
const iso = (ms) => new Date(ms).toISOString()
const monthBucket = () => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` }

export async function gatingKit(db) {
  const { seedPlans } = await import('@/services/entitlements/plan.registry')
  const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
  const { upgradeCatalog } = await import('@/services/entitlements/catalog-upgrade')
  const { usageService } = await import('@/services/usage/usage.service')
  const { gatedFeatures } = await import('@/services/gating/route-policy')
  const win = await import('@/services/entitlements/free-window')
  const plans = () => db.collection('pricing_plans')

  const kit = {
    DAY, iso, plans, win,
    GATED: gatedFeatures(),
    // Put a person's account-opened time where the engine reads it (so nobody asks Clerk), forgetting what this process remembers.
    async openedAt(userId, ms) { win._forgetAccounts(); await db.collection('account_opened').updateOne({ _id: userId }, { $set: { userId, opened_at: iso(ms), source: 'clerk' } }, { upsert: true }) },
    // Move the start of the Free plan's two days (the stamp on the stored Free plan).
    async setFreeStamp(ms) { win._forgetAccounts(); await plans().updateOne({ code: 'free' }, { $set: { access_window_from: iso(ms) } }) },
    // A person on a plan: Free is the absence of a subscription; the Trial Pass is a one-time pass; the rest are ordinary subscriptions.
    async personOn(code, { label = code } = {}) {
      const u = uid(label)
      if (code === 'trial_pass') await giveSubscription(u, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time', provider_subscription_id: null } })
      else if (code !== 'free') await giveSubscription(u, code)
      await kit.openedAt(u, Date.now())
      return u
    },
    // Usage counters written directly, as if the person had already used the tool this many times this month.
    async setUsage(userId, feature, count, bucket = monthBucket()) {
      await db.collection('feature_usage').updateOne({ userId, feature, bucket }, { $set: { count, last_used_at: iso(Date.now()) }, $setOnInsert: { id: `u_${userId}_${feature}`, created_at: iso(Date.now()) } }, { upsert: true })
    },
    async exhaust(userId) { for (const f of [...kit.GATED, 'ai_fair_usage']) await kit.setUsage(userId, f, 9999) },
    countOf: (userId, feature, reset = 'monthly') => usageService.getCount(userId, feature, reset),
    // The decision records written by the gates (the event bus writes its own rows to the same collection for events; those are not counted here).
    auditRows: (userId) => db.collection('audit_logs').find({ userId, event: 'entitlement.decision' }).toArray(),
    // The whole database as text, one string per collection: two snapshots are equal only if nothing anywhere was written, changed or removed.
    async snapshot() {
      const out = {}
      for (const c of await db.listCollections().toArray()) out[c.name] = JSON.stringify(await db.collection(c.name).find({}).sort({ _id: 1 }).toArray())
      return out
    },
    changed: (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]),
    // "Production today": every stored plan comes from before the plan update, the Free plan has no two-day rule, nothing is stamped as current.
    async storeAsProductionToday(stamp) {
      await plans().deleteMany({})
      await seedPlans()
      await plans().updateMany({}, stamp === undefined ? { $unset: { catalog_version: '' } } : { $set: { catalog_version: stamp } })
      await plans().updateOne({ code: 'free' }, { $unset: { access_days: '', access_window_from: '' } })
      win._forgetAccounts()
    },
    // "After the plan update": the explicit catalog upgrade, exactly as the operator runs it.
    async applyPlanUpdate() { return upgradeCatalog({ dryRun: false, actor: 'gating-test' }) },
  }
  await seedFeatureRegistry()
  return kit
}
