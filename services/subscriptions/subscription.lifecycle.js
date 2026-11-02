// Subscription lifecycle manager — the ONLY code allowed to mutate
// subscription status in response to payment events. Provider-agnostic:
// Stripe or Cashfree can call the same methods later.
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'
import { rechainPasses } from './pass-chain.js'
import { log as logger } from '@/lib/logger'

const FINAL_STATES = new Set(['completed', 'cancelled', 'expired', 'refunded', 'failed'])

function ts(s) { return s ? new Date(s * 1000).toISOString() : null }
const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null }
// The time Razorpay stamped on the message (seconds), when the caller knows it; the browser's own "payment done" check has none.
const stamp = (eventAt) => (Number.isFinite(Number(eventAt)) && Number(eventAt) > 0 ? Math.floor(Number(eventAt)) : null)

async function log(subId, userId, event, from_status, to_status, meta = {}) {
  const now = new Date().toISOString()
  try {
    await (await repos.subscriptionLog.col()).insertOne({
      id: `sublog_${Date.now()}_${event}_${Math.random().toString(36).slice(2, 6)}`,
      subscription_id: subId, userId, event, from_status, to_status, meta, created_at: now,
    })
  } catch {}
  try {
    await (await repos.auditLog.col()).insertOne({
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      event: `subscription.${event}`, userId, subscription_id: subId, from_status, to_status, created_at: now,
    })
  } catch {}
}

async function _findSubByProviderId(providerSubscriptionId) {
  const col = await repos.subscription.col()
  return col.findOne({ provider_subscription_id: providerSubscriptionId })
}

// Razorpay's messages are retried, repeated and can overtake each other, so every change is made only if it still fits:
//   eventAt      the time on the message. One older than the last message already applied to this subscription describes a past
//                that has been overtaken, and changes nothing. (Written into the same update, so two messages arriving together
//                cannot both win.)
//   unlessFinal  never touch a subscription that has ended.
//   onlyFrom     only a subscription in one of these statuses (a step that is only valid from one place, e.g. created -> authenticated).
// Returns { before, to_status, applied, reason? }; `applied: false` means nothing was written.
async function _applyPatch(providerSubscriptionId, patch, event, meta = {}, { eventAt = null, unlessFinal = false, onlyFrom = null } = {}) {
  const now = new Date().toISOString()
  const col = await repos.subscription.col()
  const before = await col.findOne({ provider_subscription_id: providerSubscriptionId })
  const from_status = before?.status || null
  if (!before) return { before: null, to_status: null, applied: false, reason: 'unknown_subscription' }
  const at = stamp(eventAt)
  const filter = { provider_subscription_id: providerSubscriptionId }
  if (at) filter.$or = [{ last_event_at: { $exists: false } }, { last_event_at: null }, { last_event_at: { $lte: at } }]
  if (Array.isArray(onlyFrom)) filter.status = { $in: onlyFrom }
  else if (unlessFinal) filter.status = { $nin: [...FINAL_STATES] }
  const res = await col.updateOne(filter, { $set: { ...patch, ...(at ? { last_event_at: at } : {}), updated_at: now } })
  if (!res.matchedCount) return { before, to_status: from_status, applied: false, reason: 'out_of_date' }
  const to_status = patch.status || from_status
  await log(before.id, before.userId, event, from_status, to_status, meta)
  return { before, to_status, applied: true }
}

// A person has ONE renewing plan. If a second goes live while another is still running, both are billing them every cycle. A
// message handler should not quietly decide which of the two to cancel and refund, so the newer one is marked for a person to
// settle (needs_attention, duplicate_of) and written to the log at error level. A Trial Pass does not renew, and a plan that is
// already set to end with its cycle is on its way out, so neither counts.
async function flagIfDuplicate(row) {
  try {
    if (!row?.userId || !row.provider_subscription_id) return null
    const col = await repos.subscription.col()
    const others = await col.find({
      userId: row.userId, provider_subscription_id: { $type: 'string', $ne: row.provider_subscription_id },
      kind: { $ne: 'one_time' }, status: 'active', cancel_at_cycle_end: { $ne: true },
    }).sort({ created_at: 1 }).limit(5).toArray()
    const live = others.filter((o) => { const end = ms(o.current_end); return end === null || end > Date.now() })
    if (!live.length) return null
    await col.updateOne({ provider_subscription_id: row.provider_subscription_id }, { $set: { needs_attention: 'duplicate_subscription', duplicate_of: live[0].provider_subscription_id, duplicate_flagged_at: new Date().toISOString() } })
    logger.error('[billing] a second renewing plan went live for one person; it needs a person to settle (cancel one, refund the other)', { subscription: String(row.provider_subscription_id).slice(0, 10), earlier: String(live[0].provider_subscription_id).slice(0, 10) })
    return live[0]
  } catch { return null }
}

// Has the whole price come back? A payment is paid back "in whole" when the refunds (and chargebacks) on it add up to what was paid.
// When what was paid is not known, any money back counts as whole: better a person looks than a pass quietly stays.
export const isWhole = (refunded, paid) => Number.isFinite(refunded) && refunded > 0 && (!Number.isFinite(paid) || paid <= 0 || refunded >= paid)
// What a subscription is marked with when one of its charges has been paid back in whole.
const PAYMENT_MARKS = ['payment_refunded', 'payment_disputed']

// Is this picture of the paid period older than the one we hold? Then the message carrying it is a stale copy.
function olderThanHeld(before, endIso) {
  const held = ms(before?.current_end), incoming = ms(endIso)
  return held !== null && incoming !== null && incoming < held
}

export const subscriptionLifecycle = {
  // Called by webhook for one-off Trial Pass (₹20 / 7d) purchases.
  async activateOneTime({ userId, planCode, providerPaymentId, providerOrderId, amountPaise, meta }) {
    if (!userId || !planCode) return { ok: false, reason: 'missing_user_or_plan' }
    const plan = await getPlanByCode(planCode)
    if (!plan) return { ok: false, reason: 'unknown_plan' }
    const now = new Date()
    const durationDays = plan.duration_days || 7
    const ends = new Date(now.getTime() + durationDays * 24 * 3600 * 1000)
    const doc = {
      id: `subot_${providerOrderId || providerPaymentId}`,
      userId, provider: 'razorpay', plan_code: planCode,
      provider_payment_id: providerPaymentId, provider_order_id: providerOrderId || null,
      provider_subscription_id: null, // one-time — no subscription id
      status: 'active', kind: 'one_time',
      current_start: now.toISOString(), current_end: ends.toISOString(),
      amount_paise: amountPaise || plan.price_paise || 0,
      created_at: now.toISOString(), updated_at: now.toISOString(),
    }
    const col = await repos.subscription.col()
    // Idempotent: prefer provider_payment_id as the natural unique key here.
    await col.updateOne({ provider_payment_id: providerPaymentId }, { $set: doc, $setOnInsert: { first_seen_at: now.toISOString() } }, { upsert: true })
    await log(doc.id, userId, 'one_time.activated', null, 'active', { providerPaymentId, planCode, durationDays })
    return { ok: true, ends_at: ends.toISOString() }
  },

  // The customer approved the payment mandate and made the first payment. Razorpay says that payment may be only a small
  // authorisation charge, so this is NOT yet a paid plan: it records the step and switches nothing on. (Only 'active' does.)
  async authenticate({ providerSubscriptionId, entity, eventAt }) {
    return _applyPatch(providerSubscriptionId, { status: 'authenticated', authenticated_at: new Date().toISOString() }, 'authenticated', { paid_count: entity?.paid_count ?? null }, { eventAt, onlyFrom: ['created'] })
  },

  // A plan is switched on only when Razorpay itself calls the subscription active AND says until when the paid period runs. A
  // picture of the period that is older than the one we hold (a retried message) changes nothing, so a period never goes backwards.
  async activate({ providerSubscriptionId, entity, eventAt }) {
    const before = await _findSubByProviderId(providerSubscriptionId)
    const end = ts(entity?.current_end)
    if (entity?.status !== 'active') return { before, to_status: before?.status || null, applied: false, reason: 'not_active' }
    if (!end) return { before, to_status: before?.status || null, applied: false, reason: 'no_period' }
    if (olderThanHeld(before, end)) return { before, to_status: before?.status || null, applied: false, reason: 'older_period' }
    const patch = {
      status: 'active',
      current_start: ts(entity.current_start), current_end: end,
      quantity: entity.quantity, remaining_count: entity.remaining_count,
      pending_since: null,
    }
    const res = await _applyPatch(providerSubscriptionId, patch, 'activated', { charge_at: entity.charge_at, end_at: entity.end_at }, { eventAt, unlessFinal: true })
    if (res.applied && res.before?.status !== 'active') await flagIfDuplicate(res.before)
    return res
  },

  // A successful charge: the plan runs on to the end of the period just paid for (never back to an older one).
  async renew({ providerSubscriptionId, entity, payment, eventAt }) {
    const before = await _findSubByProviderId(providerSubscriptionId)
    const end = ts(entity?.current_end)
    if (!end) return { before, to_status: before?.status || null, applied: false, reason: 'no_period' }
    if (olderThanHeld(before, end)) return { before, to_status: before?.status || null, applied: false, reason: 'older_period' }
    const patch = {
      status: 'active',
      current_start: ts(entity.current_start), current_end: end,
      remaining_count: entity.remaining_count,
      last_payment_id: payment?.id || null,
      pending_since: null,
    }
    const res = await _applyPatch(providerSubscriptionId, patch, 'renewed', { last_payment_id: payment?.id }, { eventAt, unlessFinal: true })
    if (res.applied && res.before?.status !== 'active') await flagIfDuplicate(res.before)
    return res
  },

  // A renewal charge failed and Razorpay is retrying. The period already paid for keeps running, so the status is left alone;
  // the failure is on the record for a person to see.
  async notePending({ providerSubscriptionId, entity, eventAt }) {
    return _applyPatch(providerSubscriptionId, { pending_since: new Date().toISOString() }, 'pending', { attempts: entity?.paid_count ?? null }, { eventAt, unlessFinal: true })
  },

  async complete({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'completed', current_end: ts(entity.current_end) }, 'completed')
  },

  async cancel({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'cancelled', ended_at: new Date().toISOString() }, 'cancelled', { ended_at: entity?.ended_at })
  },

  async pause({ providerSubscriptionId, entity, eventAt }) {
    return _applyPatch(providerSubscriptionId, { status: 'paused', paused_at: new Date().toISOString() }, 'paused', {}, { eventAt, unlessFinal: true })
  },

  async resume({ providerSubscriptionId, entity, eventAt }) {
    return _applyPatch(providerSubscriptionId, { status: 'active', resumed_at: new Date().toISOString() }, 'resumed', {}, { eventAt, unlessFinal: true })
  },

  async halt({ providerSubscriptionId, entity, eventAt }) {
    return _applyPatch(providerSubscriptionId, { status: 'halted', halted_at: new Date().toISOString() }, 'halted', {}, { eventAt, unlessFinal: true })
  },

  async recordPaymentFailure({ userId, planCode, providerPaymentId, error, providerSubscriptionId }) {
    const now = new Date().toISOString()
    try {
      await (await repos.subscriptionLog.col()).insertOne({
        id: `sublog_${Date.now()}_pay_fail`, subscription_id: providerSubscriptionId || null,
        payment_id: providerPaymentId, userId, event: 'payment.failed', to_status: null, meta: { planCode, error }, created_at: now,
      })
    } catch {}
    if (providerSubscriptionId) {
      const sub = await _findSubByProviderId(providerSubscriptionId)
      if (sub && !FINAL_STATES.has(sub.status)) await _applyPatch(providerSubscriptionId, { last_error: error, last_failure_at: now }, 'payment_failed', { error })
    }
    return { ok: true }
  },

  // Money has gone back to the customer: a refund, or a chargeback the bank took (`via: 'dispute'`). The payment row has already
  // added it up; `refundedPaise` is everything that has come back for this payment so far and `paidPaise` what it was. Only when
  // the parts add up to the whole is the payment "paid back in whole":
  //   Trial Pass    the pass is withdrawn then, and only then (a part refund is a goodwill adjustment, the pass stays);
  //   subscription  NEVER cancelled here, that is a person's decision. A charge paid back in whole puts a mark on the subscription
  //                 (needs_attention, refunded_payment_id) and an error in the log, so it is not forgotten while the plan runs on.
  async refunded({ providerPaymentId, refundedPaise, paidPaise, providerSubscriptionId, via = 'refund' }) {
    const now = new Date().toISOString()
    const whole = isWhole(refundedPaise, paidPaise)
    const disputed = via === 'dispute'
    const meta = { providerPaymentId, refunded: Number.isFinite(refundedPaise) ? refundedPaise : null, paid: Number.isFinite(paidPaise) ? paidPaise : null, whole }
    if (providerSubscriptionId) {
      const sub = await _findSubByProviderId(providerSubscriptionId)
      if (!sub) return { ok: true, whole }
      await log(sub.id, sub.userId, disputed ? 'disputed' : 'refunded', sub.status, sub.status, meta)
      if (whole) {
        const mark = disputed ? 'payment_disputed' : 'payment_refunded'
        await (await repos.subscription.col()).updateOne({ provider_subscription_id: providerSubscriptionId }, { $set: { needs_attention: mark, refunded_payment_id: providerPaymentId, needs_attention_at: now, updated_at: now } })
        logger.error(`[billing] a subscription charge was ${disputed ? 'charged back by the bank' : 'refunded'} in full; the plan keeps running until a person decides whether to cancel it`, { subscription: String(providerSubscriptionId).slice(0, 10), payment: String(providerPaymentId).slice(0, 10), mark })
      }
      return { ok: true, whole }
    }
    // A one-time pass (it has no subscription id).
    const col = await repos.subscription.col()
    const pass = await col.findOne({ provider_payment_id: providerPaymentId, kind: 'one_time' })
    if (!pass) return { ok: true, whole }
    if (!whole) {
      await log(pass.id, pass.userId, disputed ? 'disputed' : 'refunded', pass.status, pass.status, meta)
      return { ok: true, whole }
    }
    if (pass.status === 'active') {
      const res = await col.updateOne({ _id: pass._id, status: 'active' }, { $set: { status: 'refunded', ended_at: now, updated_at: now } })
      if (res.matchedCount) {
        await log(pass.id, pass.userId, 'refunded', 'active', 'refunded', meta)
        // Later periods of the same plan that have not started move up, so no gap is left that someone could still be using.
        await rechainPasses(pass.userId, pass.plan_code).catch((e) => logger.error('[billing] could not re-order the passes after a refund', { reason: String(e?.message || e).slice(0, 120) }))
      }
    }
    return { ok: true, whole }
  },

  // A refund (or a chargeback) did not stand: it failed, or the bank sided with us. What it had caused is undone, unless the other
  // refunds on the same payment still add up to the whole price. Safe to repeat: it only acts on what is still marked.
  async refundReversed({ providerPaymentId, refundedPaise, paidPaise, providerSubscriptionId }) {
    if (isWhole(refundedPaise, paidPaise)) return { ok: true, reversed: false, whole: true }
    const now = new Date().toISOString()
    const col = await repos.subscription.col()
    if (providerSubscriptionId) {
      const res = await col.updateOne(
        { provider_subscription_id: providerSubscriptionId, refunded_payment_id: providerPaymentId, needs_attention: { $in: PAYMENT_MARKS } },
        { $unset: { needs_attention: '', refunded_payment_id: '', needs_attention_at: '' }, $set: { updated_at: now } },
      )
      if (!res.matchedCount) return { ok: true, reversed: false }
      const sub = await _findSubByProviderId(providerSubscriptionId)
      if (sub) await log(sub.id, sub.userId, 'refund_reversed', sub.status, sub.status, { providerPaymentId })
      return { ok: true, reversed: true }
    }
    const pass = await col.findOne({ provider_payment_id: providerPaymentId, kind: 'one_time', status: 'refunded' })
    if (!pass) return { ok: true, reversed: false }
    // Back as it was: same end date. (If that date has gone by meanwhile, the pass is simply over, as it would have been.)
    const res = await col.updateOne({ _id: pass._id, status: 'refunded' }, { $set: { status: 'active', updated_at: now }, $unset: { ended_at: '' } })
    if (!res.matchedCount) return { ok: true, reversed: false }
    await log(pass.id, pass.userId, 'refund_reversed', 'refunded', 'active', { providerPaymentId })
    await rechainPasses(pass.userId, pass.plan_code).catch((e) => logger.error('[billing] could not re-order the passes after a refund was undone', { reason: String(e?.message || e).slice(0, 120) }))
    return { ok: true, reversed: true }
  },
}
