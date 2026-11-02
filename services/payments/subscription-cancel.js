// Cancelling a renewing plan.
//
//   cancelOwnSubscription(userId, { providerSubscriptionId? })
//       "Cancel renewal" in Settings -> Billing. Stops EVERY renewal the person has (an unnoticed second subscription must not keep
//       billing them because the button happened to find the other one), and a renewal that is running always stops at the end of
//       the cycle the person has already paid for: they keep the plan until then, and nothing is taken after it. The browser has no
//       say in that (there is no "cancel now" option here). Naming one subscription cancels only that one.
//   adminCancelSubscription({ providerSubscriptionId, actor, reason, immediate = false })
//       An operator's cancel, which may end the plan at once (a chargeback, a fraud case, a mistake) when `immediate: true` is said in
//       so many words. Admin routes only.
//
// Razorpay's `cancel_at_cycle_end` only means something while a billing cycle is running. A subscription that has not been charged
// yet (created / authenticated), or whose charges are failing or have stopped (pending / halted), has no cycle to run to the end of,
// so Razorpay is asked to cancel it straight away; whatever period had been paid for and not yet run out is still honoured on our side.
import { repos } from '@/repositories'
import { subscriptionLifecycle } from '@/services/subscriptions/subscription.lifecycle'
import { getPaymentProvider } from './provider.factory.js'
import { findSubscriptionRow, short } from './payment-records.js'
import { PaymentError } from './payment-errors.js'
import { log } from '@/lib/logger'

// A subscription can be told to stop while it is in one of these states.
const CANCELLABLE = new Set(['active', 'authenticated', 'trial', 'paused', 'halted', 'pending'])
// ...and in these there is no billing cycle running to wait for the end of.
const NO_CYCLE_RUNNING = new Set(['created', 'authenticated', 'pending', 'halted'])
const recurring = (r) => !!r?.provider_subscription_id && r.kind !== 'one_time'
const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null }

// The subscription an id names (a person's own, unless an operator is asking).
async function resolveRow(userId, providerSubscriptionId, { anyUser = false } = {}) {
  if (typeof providerSubscriptionId !== 'string' || !providerSubscriptionId || providerSubscriptionId.length > 80) throw new PaymentError('NOT_FOUND')
  const row = await findSubscriptionRow(providerSubscriptionId)
  if (!row || (!anyUser && row.userId !== userId)) throw new PaymentError('NOT_FOUND')
  return row
}

function assertRecurring(row) {
  if (!recurring(row)) throw new PaymentError('NO_SUBSCRIPTION', { message: 'Your Trial Pass does not renew, so there is nothing to cancel. It simply ends.' })
}

function cancelFailure(e, { partly = false } = {}) {
  log.error('[billing] cancel at the provider failed', { provider_status: e?.statusCode || null, reason: String(e?.error?.description || e?.message || '').slice(0, 160) })
  return partly
    ? new PaymentError('CANCEL_FAILED', { message: 'We stopped some of your renewals but could not stop all of them just now. Please try again, or write to billing@notcookedjobs.com.' })
    : new PaymentError('CANCEL_FAILED')
}

// Razorpay refuses a second cancel ("already scheduled"). That is the answer to a request that DID go through but whose result we
// failed to write down, so before calling it a failure, ask Razorpay what state the subscription is in.
async function alreadyStopping(rzp, id) {
  try {
    const remote = await rzp.getSubscription(id)
    if (remote?.status === 'cancelled' || remote?.has_scheduled_changes === true) return remote
  } catch { /* cannot tell: it stays a failure */ }
  return null
}

// Cancels one renewal. Returns the end of the period that stays paid for (or null).
async function cancelRow(row, rzp, col) {
  const id = row.provider_subscription_id
  const stopNow = NO_CYCLE_RUNNING.has(row.status)
  let remote
  try { remote = await rzp.cancelSubscription({ providerSubscriptionId: id, cancel_at_cycle_end: !stopNow }) }
  catch (e) {
    remote = await alreadyStopping(rzp, id)
    if (!remote) throw e
  }
  const now = new Date().toISOString()
  const paidUntil = ms(row.current_end)
  const stillPaid = paidUntil !== null && paidUntil > Date.now()
  if (stopNow) {
    await subscriptionLifecycle.cancel({ providerSubscriptionId: id, entity: { ended_at: Math.floor(Date.now() / 1000) } })
    // Not billed any more, but a period that was already paid for and has not run out is the person's to use.
    await col.updateOne({ provider_subscription_id: id, userId: row.userId }, { $set: { cancel_at_cycle_end: stillPaid, cancel_requested_at: now, cancel_requested_by: 'user', ...(stillPaid ? { cancel_effective_at: row.current_end } : {}), updated_at: now } })
  } else {
    const patch = { cancel_at_cycle_end: true, cancel_requested_at: now, cancel_requested_by: 'user', updated_at: now }
    if (row.current_end) patch.cancel_effective_at = row.current_end
    await col.updateOne({ provider_subscription_id: id, userId: row.userId }, { $set: patch })
  }
  try { await (await repos.subscriptionLog.col()).insertOne({ id: `sublog_${Date.now()}_cancel_requested_${Math.random().toString(36).slice(2, 6)}`, subscription_id: row.id, userId: row.userId, event: 'cancel_requested', from_status: row.status, to_status: stopNow ? 'cancelled' : row.status, meta: { cycle_end: !stopNow, provider_status: remote?.status || null }, created_at: now }) } catch {}
  log.info('[billing] renewal cancelled', { subscription: short(id), at_cycle_end: !stopNow })
  return stillPaid || !stopNow ? (row.current_end || null) : null
}

const laterOf = (a, b) => (ms(a) !== null && (ms(b) === null || ms(a) > ms(b)) ? a : b)

export async function cancelOwnSubscription(userId, input = {}, { provider } = {}) {
  const wanted = input?.providerSubscriptionId ?? input?.provider_subscription_id
  const explicit = wanted !== undefined && wanted !== null && wanted !== ''
  let rows
  if (explicit) {
    const row = await resolveRow(userId, wanted)
    assertRecurring(row)
    rows = [row]
  } else {
    const col = await repos.subscription.col()
    rows = await col.find({ userId, provider_subscription_id: { $type: 'string' }, kind: { $ne: 'one_time' }, status: { $in: [...CANCELLABLE] } }).sort({ updated_at: -1 }).limit(10).toArray()
    if (!rows.length) throw new PaymentError('NO_SUBSCRIPTION')
  }

  const col = await repos.subscription.col()
  const rzp = provider || getPaymentProvider()
  let endsAt = null
  let count = 0
  let failure = null
  for (const row of rows) {
    // Already asked to stop at the end of the cycle: nothing more to do (and Razorpay would refuse a second request).
    if (row.cancel_at_cycle_end === true && (CANCELLABLE.has(row.status) || row.status === 'cancelled')) { endsAt = laterOf(row.current_end || null, endsAt); continue }
    if (!CANCELLABLE.has(row.status)) {
      if (explicit) throw new PaymentError('NOT_CANCELLABLE', { message: 'This plan has already ended, so there is nothing to cancel.' })
      continue
    }
    try { endsAt = laterOf(await cancelRow(row, rzp, col), endsAt); count++ }
    catch (e) { failure = failure || e }
  }
  if (failure) throw cancelFailure(failure, { partly: count > 0 })
  return { ok: true, already: count === 0, cancel_at_cycle_end: true, ends_at: endsAt, count }
}

export async function adminCancelSubscription({ providerSubscriptionId, userId, actor, reason, immediate = false } = {}, { provider } = {}) {
  const row = await resolveRow(userId, providerSubscriptionId, { anyUser: true })
  assertRecurring(row)
  const id = row.provider_subscription_id
  const rzp = provider || getPaymentProvider()
  let remote
  try { remote = await rzp.cancelSubscription({ providerSubscriptionId: id, cancel_at_cycle_end: !immediate }) }
  catch (e) { throw cancelFailure(e) }

  const col = await repos.subscription.col()
  const now = new Date().toISOString()
  if (immediate) {
    await subscriptionLifecycle.cancel({ providerSubscriptionId: id, entity: { ended_at: Math.floor(Date.now() / 1000) } })
    await col.updateOne({ provider_subscription_id: id }, { $set: { cancel_at_cycle_end: false, cancelled_immediately: true, cancelled_by: actor || 'operator', cancel_reason: String(reason || '').slice(0, 300), updated_at: now } })
  } else {
    await col.updateOne({ provider_subscription_id: id }, { $set: { cancel_at_cycle_end: true, cancel_requested_at: now, cancel_requested_by: actor || 'operator', cancel_reason: String(reason || '').slice(0, 300), updated_at: now } })
  }
  return { ok: true, immediate: !!immediate, user_id: row.userId, provider_status: remote?.status || null }
}
