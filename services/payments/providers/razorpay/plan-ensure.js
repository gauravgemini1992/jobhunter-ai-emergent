// Razorpay Plans, made lazily and safely.
//
// A Razorpay Plan is immutable: the id made for 19,900 paise can never charge 20,000. The catalog (plan.catalog.js) is where
// our prices live, so a stored razorpay_plan_id is only good while the price, currency and period it was made for are still
// the plan's. This file is the one place that decides "can this plan id be used for a checkout right now?" and, when it
// cannot, makes a new Razorpay plan:
//
//   * ensureRazorpayPlan(code) is called on every subscription checkout. It is cheap when the stored id is current;
//   * it creates a plan at most once even when several checkouts arrive together (a claim on the plan row, then a wait);
//   * an id that predates this record-keeping (nothing recorded what it charges) is checked against Razorpay once, and a
//     mismatch is replaced. If Razorpay cannot be asked, the checkout fails: a wrong amount is never charged "just in case";
//   * the replaced ids are kept in previous_razorpay_plan_ids (existing subscriptions on them keep billing the old amount,
//     which is how Razorpay works; nothing here touches them).
//
// plan.registry.js's seedPlans() clears the stored id when a catalog upgrade changes the price or period; this file also
// protects against the other ways it can go stale (a price edited in the admin, an id synced by the old code).
import { repos } from '@/repositories'
import { catalogPlan, billingMode } from '@/services/entitlements/plan.catalog'
import { log } from '@/lib/logger'
import { v4 as uuidv4 } from 'uuid'

// Which of our plans are RECURRING and need a Razorpay Plan record? Trial Pass is one-time: no Razorpay Plan required. And when the
// paid plans are sold as passes (the default billing mode, see plan.catalog.js) none of them renews, so none needs one.
export function isRecurring(plan, mode = billingMode()) {
  if (mode !== 'subscriptions') return false
  if (!plan?.duration_days) return false
  if (plan.trial) return false
  if (plan.code === 'free') return false
  if (plan.renewable === false) return false
  return true
}

export function periodForPlan(plan) {
  // Razorpay periods: daily, weekly, monthly, yearly.
  if (plan.duration_days >= 300) return 'yearly'
  if (plan.duration_days >= 25)  return 'monthly'
  if (plan.duration_days >= 6)   return 'weekly'
  return 'daily'
}

const LOCK_MS = 60_000
const WAIT_MS = 15_000

function fail(code, message, cause) { return Object.assign(new Error(message), { code, ...(cause ? { cause } : {}) }) }

export function wantedRazorpayPlan(plan) {
  return { amount: plan.price_paise, currency: plan.currency || 'INR', period: periodForPlan(plan) }
}

// True when the stored id was made for exactly what the plan charges today.
export function razorpayPlanIsCurrent(stored, want) {
  return !!stored?.razorpay_plan_id
    && stored.razorpay_plan_amount_paise === want.amount
    && (stored.razorpay_plan_currency || 'INR') === want.currency
    && stored.razorpay_plan_period === want.period
}

export async function ensureRazorpayPlan(planCode, { provider, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waitMs = WAIT_MS, mode = (process.env.RAZORPAY_MODE || 'test') } = {}) {
  if (!provider) throw fail('NO_PROVIDER', 'A payment provider is required.')
  const col = await repos.pricing.col()
  let stored = await col.findOne({ code: planCode })
  if (!stored) {
    const fromCatalog = catalogPlan(planCode)
    if (!fromCatalog) throw fail('UNKNOWN_PLAN', `Unknown plan: ${planCode}`)
    await repos.pricing.upsert(fromCatalog)
    stored = await col.findOne({ code: planCode })
  }
  // "Is this the kind of plan that has a Razorpay Plan" does not depend on how plans are sold right now (checkout decides that).
  if (!isRecurring(stored, 'subscriptions')) throw fail('PLAN_NOT_RECURRING', `Plan ${planCode} is not a subscription plan`)
  if (!Number.isInteger(stored.price_paise) || stored.price_paise <= 0) throw fail('INVALID_AMOUNT', `Plan ${planCode} has no valid price`)
  const want = wantedRazorpayPlan(stored)

  const deadline = Date.now() + waitMs
  for (;;) {
    const cur = await col.findOne({ code: planCode })
    if (razorpayPlanIsCurrent(cur, want)) return { razorpay_plan_id: cur.razorpay_plan_id, created: false }

    // An id nobody recorded the price of (made by the earlier sync): ask Razorpay once what it charges.
    if (cur.razorpay_plan_id && cur.razorpay_plan_amount_paise == null) {
      let remote
      try { remote = await provider.fetchPlan(cur.razorpay_plan_id) }
      catch (e) { throw fail('RZP_PLAN_UNVERIFIED', `Could not check Razorpay plan ${cur.razorpay_plan_id} for ${planCode}; not charging until it can be checked.`, e) }
      const matches = remote?.item?.amount === want.amount && (remote?.item?.currency || 'INR') === want.currency && remote?.period === want.period && (remote?.interval || 1) === 1
      if (matches) {
        await col.updateOne({ code: planCode, razorpay_plan_id: cur.razorpay_plan_id }, { $set: { razorpay_plan_amount_paise: want.amount, razorpay_plan_currency: want.currency, razorpay_plan_period: want.period, razorpay_plan_verified_at: new Date().toISOString() } })
        return { razorpay_plan_id: cur.razorpay_plan_id, created: false, verified: true }
      }
      log.warn('[billing] stored Razorpay plan id does not match the plan price, making a new one', { plan: planCode })
    }

    // Need a new plan. Claim the right to make it (one creator at a time per plan).
    const token = uuidv4()
    const nowIso = new Date().toISOString()
    const claim = await col.updateOne(
      { code: planCode, razorpay_plan_id: cur.razorpay_plan_id ?? null, $or: [{ razorpay_plan_lock_until: null }, { razorpay_plan_lock_until: { $lt: nowIso } }] },
      { $set: { razorpay_plan_lock_until: new Date(Date.now() + LOCK_MS).toISOString(), razorpay_plan_lock_token: token } },
    )
    if (claim.modifiedCount === 1) {
      try {
        const remote = await provider.createPlan({
          planCode, period: want.period, interval: 1, amountPaise: want.amount, currency: want.currency, name: stored.name,
          notes: { catalog_version: String(stored.catalog_version || '') },
        })
        await col.updateOne(
          { code: planCode, razorpay_plan_lock_token: token },
          {
            $set: {
              razorpay_plan_id: remote.id, razorpay_plan_amount_paise: want.amount, razorpay_plan_currency: want.currency, razorpay_plan_period: want.period,
              razorpay_plan_synced_at: new Date().toISOString(), razorpay_plan_mode: mode, razorpay_plan_lock_until: null, razorpay_plan_lock_token: null,
            },
            ...(cur.razorpay_plan_id ? { $addToSet: { previous_razorpay_plan_ids: cur.razorpay_plan_id } } : {}),
          },
        )
        log.info('[billing] Razorpay plan created', { plan: planCode, amount_paise: want.amount, period: want.period })
        return { razorpay_plan_id: remote.id, created: true, replaced: cur.razorpay_plan_id || null }
      } catch (e) {
        await col.updateOne({ code: planCode, razorpay_plan_lock_token: token }, { $set: { razorpay_plan_lock_until: null, razorpay_plan_lock_token: null } }).catch(() => {})
        throw fail('RZP_PLAN_CREATE_FAILED', `Could not create the Razorpay plan for ${planCode}: ${String(e?.message || e).slice(0, 160)}`, e)
      }
    }

    // Someone else is making it. Wait for them.
    if (Date.now() > deadline) throw fail('RZP_PLAN_BUSY', `The Razorpay plan for ${planCode} is being created; try again in a moment.`)
    await sleep(120)
  }
}
