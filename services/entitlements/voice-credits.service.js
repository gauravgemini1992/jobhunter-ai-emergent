// Voice credits — the "extra voice interview" a person buys for Rs 99 (or an operator gives them).
//
// A credit is one voice or video interview on top of whatever the plan allows. It never expires and has no cash value. The
// engine (entitlement.engine.js) spends the plan's monthly allowance first and only then a credit.
//
// Storage, with no database transactions:
//
//   voice_credits        ONE document per user ({ _id: userId, balance, ...totals, applied: [...], flags: [...] }).
//                        Every change is a single atomic update of that document, guarded by the operation's idempotency key
//                        (`applied.key $ne key`) and, for a spend, by `balance >= n`. So a retry, a second webhook or two
//                        requests racing each other can never change the balance twice, and it can never go below zero.
//   voice_credit_ledger  append-only history, one row per operation, with a UNIQUE `key`. The key space is global and
//                        permanent (the embedded `applied` list only keeps the last 200), so a Razorpay payment id can grant
//                        a credit once, ever, and one spend can be restored once, ever.
//
// The balance update comes first, the ledger row second. If the process dies in between, the balance is right and the row is
// missing; the same call made again finds its key in `applied` and writes the missing row (and reconcile() reports the gap).
//
// Keys (all global):  payment:<paymentId>   grant for a captured payment      use:<chargeId>       a spend
//                     restore:<useKey>      the matching restore              revoke:<paymentId>:<refundId>  refund of a grant
//                     unrevoke:<paymentId>:<refundId>  refund failed, undone              admin:<idempotency>  operator actions
import { v4 as uuidv4 } from 'uuid'
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { log } from '@/lib/logger'
import { ensureBillingIndexes } from './billing-indexes.js'

export const APPLIED_WINDOW = 200
export const MAX_ADMIN_CREDITS = 20

const TOTAL_FIELD = {
  grant: 'granted_total', admin_grant: 'granted_total',
  use: 'used_total',
  restore: 'restored_total', admin_restore: 'restored_total', unrevoke: 'restored_total',
  revoke: 'revoked_total',
  admin_remove: 'removed_total',
}

function fail(code, message) { return Object.assign(new Error(message || code), { code }) }
const isText = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200
const short = (id) => String(id || '').slice(0, 10)

function unwrap(r) { return r && typeof r === 'object' && 'value' in r && ('lastErrorObject' in r || 'ok' in r) ? r.value : r }

function defined(o) { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) }

async function cols() {
  await ensureBillingIndexes()
  const db = await getDb()
  return { credits: db.collection('voice_credits'), ledger: db.collection('voice_credit_ledger') }
}

async function writeLedger(ledger, row) {
  try { await ledger.insertOne(row) }
  catch (e) { if (e?.code !== 11000) throw e }
}

function ledgerRow({ userId, key, type, delta, balanceAfter, reason, actor, paymentId, orderId, sessionId, reservationId, meta, healed }) {
  return defined({
    id: `vcl_${uuidv4()}`, key, userId, type, delta, balance_after: balanceAfter,
    reason, actor, payment_id: paymentId, order_id: orderId, session_id: sessionId, reservation_id: reservationId,
    meta, healed: healed || undefined, createdAt: new Date().toISOString(),
  })
}

// The one place a balance changes.
async function apply(op) {
  const { userId, key, type, delta } = op
  if (!isText(userId)) throw fail('BAD_USER', 'A user id is required.')
  if (!isText(key)) throw fail('BAD_KEY', 'An idempotency key is required.')
  const { credits, ledger } = await cols()

  // 1. Done already? The ledger holds every key ever applied.
  const prior = await ledger.findOne({ key })
  if (prior) {
    if (prior.userId !== userId) {
      log.warn('[billing] credit key already used for another user', { op: type, key_kind: key.split(':')[0] })
      return { ok: false, reason: 'KEY_CONFLICT' }
    }
    const cur = await credits.findOne({ _id: userId })
    return { ok: true, applied: false, replay: true, balance: cur?.balance || 0, ledger_id: prior.id, type: prior.type }
  }

  // 2. One atomic update of the user's single credit document.
  const now = new Date().toISOString()
  const filter = { _id: userId, 'applied.key': { $ne: key } }
  if (delta < 0) filter.balance = { $gte: -delta }
  const inc = { balance: delta }
  if (TOTAL_FIELD[type] && delta !== 0) inc[TOTAL_FIELD[type]] = Math.abs(delta)
  const push = { applied: { $each: [{ key, type, delta, at: now }], $slice: -APPLIED_WINDOW } }
  if (op.flag) push.flags = op.flag
  const update = { $inc: inc, $set: { updatedAt: now }, $push: push, $setOnInsert: { createdAt: now } }
  let doc = null
  try {
    doc = unwrap(await credits.findOneAndUpdate(filter, update, { upsert: delta >= 0, returnDocument: 'after' }))
  } catch (e) {
    // The upsert collided with the existing document: it exists but the key is already in `applied`.
    if (e?.code !== 11000) throw e
  }

  if (!doc) {
    const cur = await credits.findOne({ _id: userId })
    if (cur?.applied?.some((a) => a.key === key)) {
      // Applied before, but its ledger row never got written. Write it now.
      await writeLedger(ledger, ledgerRow({ ...op, balanceAfter: cur.balance || 0, healed: true }))
      return { ok: true, applied: false, replay: true, balance: cur.balance || 0 }
    }
    if (delta < 0) return { ok: false, reason: 'NO_CREDIT', balance: cur?.balance || 0 }
    return { ok: false, reason: 'NOT_APPLIED', balance: cur?.balance || 0 }
  }

  await writeLedger(ledger, ledgerRow({ ...op, balanceAfter: doc.balance }))
  log.info('[billing] voice credit', { op: type, delta, balance: doc.balance, user: short(userId), payment: op.paymentId, session: op.sessionId })
  return { ok: true, applied: true, replay: false, balance: doc.balance, flags: doc.flags }
}

function wholeCredits(n, max = MAX_ADMIN_CREDITS) {
  if (!Number.isInteger(n) || n < 1 || n > max) throw fail('BAD_AMOUNT', `Credits must be a whole number from 1 to ${max}.`)
  return n
}

export const voiceCredits = {
  async getBalance(userId) {
    const { credits } = await cols()
    const d = userId ? await credits.findOne({ _id: userId }) : null
    return {
      userId: userId || null,
      balance: d?.balance || 0,
      granted_total: d?.granted_total || 0, used_total: d?.used_total || 0, restored_total: d?.restored_total || 0,
      revoked_total: d?.revoked_total || 0, removed_total: d?.removed_total || 0,
      flags: d?.flags || [],
      updatedAt: d?.updatedAt || null,
    }
  },

  // A captured Razorpay payment for the voice pack. Idempotent on the payment id: verify, the webhook and every retry of
  // either can all call this; the credit is granted once.
  async grantForPayment(userId, { paymentId, orderId, amountPaise, credits = 1, source = 'razorpay' }) {
    if (!isText(paymentId)) throw fail('BAD_PAYMENT', 'A payment id is required.')
    return apply({
      userId, key: `payment:${paymentId}`, type: 'grant', delta: wholeCredits(credits, 100), paymentId, orderId,
      meta: { amount_paise: amountPaise, source },
    })
  },

  // Spend credits for one interview start. `key` is the charge's own key, so the same charge never spends twice.
  async use(userId, { key, sessionId, reservationId, reason, credits = 1 }) {
    return apply({ userId, key, type: 'use', delta: -wholeCredits(credits, 100), sessionId, reservationId, reason })
  },

  // Give a spend back (the interview never really started, or failed through our fault). Once per spend.
  async restoreUse(userId, { useKey, reason, actor, sessionId }) {
    if (!isText(useKey)) throw fail('BAD_KEY', 'The spend to restore is required.')
    const { ledger } = await cols()
    const spent = await ledger.findOne({ key: useKey, userId, type: 'use' })
    if (!spent) return { ok: false, reason: 'NOT_SPENT' }
    return apply({
      userId, key: `restore:${useKey}`, type: actor ? 'admin_restore' : 'restore', delta: -spent.delta,
      reason, actor, sessionId: sessionId || spent.session_id, reservationId: spent.reservation_id,
    })
  },

  // Who was credited for this payment? (Refund events carry only the payment id.)
  async findGrantByPayment(paymentId) {
    if (!isText(paymentId)) return null
    const { ledger } = await cols()
    return ledger.findOne({ key: `payment:${paymentId}`, type: 'grant' }, { projection: { _id: 0 } })
  },

  // Every refund that took a credit back (or tried to) for this payment. A payment can be refunded in parts, so the refund that
  // completed the total is not always the one that fails later.
  async findRevokesByPayment(paymentId) {
    if (!isText(paymentId)) return []
    const { ledger } = await cols()
    const prefix = `revoke:${paymentId}:`
    const rows = await ledger.find({ key: { $gte: prefix, $lt: `${prefix}￿` }, type: { $in: ['revoke', 'revoke_flagged'] } }, { projection: { _id: 0, key: 1, userId: 1, type: 1 } }).toArray()
    return rows.map((r) => ({ refund_id: r.key.slice(prefix.length), userId: r.userId, type: r.type }))
  },

  // The payment was refunded in full: take the credit back if it is still unspent; otherwise flag it for a person to look at.
  // Keyed on the refund as well as the payment, so a refund that fails and is later retried can revoke again.
  async revokeForRefund(userId, { paymentId, refundId, refundedPaise }) {
    if (!isText(paymentId)) throw fail('BAD_PAYMENT', 'A payment id is required.')
    const { ledger } = await cols()
    const grant = await ledger.findOne({ key: `payment:${paymentId}`, userId, type: 'grant' })
    if (!grant) return { ok: true, applied: false, reason: 'NO_GRANT', balance: (await this.getBalance(userId)).balance }
    const refund = String(refundId || 'unknown')
    const paid = grant.meta?.amount_paise
    if (Number.isFinite(paid) && Number.isFinite(refundedPaise) && refundedPaise < paid) {
      log.warn('[billing] partial refund of a voice pack: credit left in place, needs a person', { payment: paymentId, refund })
      const flag = { id: `flag_${uuidv4()}`, type: 'partial_refund', payment_id: paymentId, refund_id: refund, at: new Date().toISOString(), resolved: false }
      await apply({ userId, key: `partial:${paymentId}:${refund}`, type: 'refund_note', delta: 0, paymentId, reason: `partial refund ${refund}`, flag })
      return { ok: true, applied: false, reason: 'PARTIAL_REFUND', balance: (await this.getBalance(userId)).balance }
    }
    const key = `revoke:${paymentId}:${refund}`
    const revoked = await apply({ userId, key, type: 'revoke', delta: -grant.delta, paymentId, reason: `refund ${refund}`, meta: { refund_id: refund } })
    if (revoked.ok) return { ...revoked, revoked: revoked.applied, flagged: false }
    if (revoked.reason !== 'NO_CREDIT') return revoked
    const flag = { id: `flag_${uuidv4()}`, type: 'refund_after_spend', payment_id: paymentId, refund_id: refund, at: new Date().toISOString(), resolved: false }
    const flagged = await apply({ userId, key, type: 'revoke_flagged', delta: 0, paymentId, reason: `refund ${refund}`, meta: { refund_id: refund }, flag })
    if (flagged.applied) log.warn('[billing] refund after the voice credit was spent: needs a person to look at it', { payment: paymentId, refund, user: short(userId) })
    return { ...flagged, revoked: false, flagged: flagged.ok }
  },

  // The refund failed: give the revoked credit back, or close the flag if nothing had been taken.
  async unrevokeForRefund(userId, { paymentId, refundId }) {
    if (!isText(paymentId)) throw fail('BAD_PAYMENT', 'A payment id is required.')
    const { ledger, credits } = await cols()
    const refund = String(refundId || 'unknown')
    const revoke = await ledger.findOne({ key: `revoke:${paymentId}:${refund}`, userId })
    if (!revoke) return { ok: true, applied: false, reason: 'NOTHING_REVOKED', balance: (await this.getBalance(userId)).balance }
    if (revoke.type === 'revoke_flagged') {
      await credits.updateOne(
        { _id: userId, flags: { $elemMatch: { payment_id: paymentId, refund_id: refund, resolved: false } } },
        { $set: { 'flags.$.resolved': true, 'flags.$.resolved_at': new Date().toISOString(), 'flags.$.note': `refund ${refund} failed` } },
      )
      return { ok: true, applied: true, flagCleared: true, balance: (await this.getBalance(userId)).balance }
    }
    return apply({ userId, key: `unrevoke:${paymentId}:${refund}`, type: 'unrevoke', delta: -revoke.delta, paymentId, reason: `refund ${refund} failed` })
  },

  // ---- Operator actions: always with a reason and the operator's id ----
  async adminGrant(userId, { credits, reason, actor, idempotencyKey }) {
    if (!isText(reason)) throw fail('REASON_REQUIRED', 'A reason is required.')
    return apply({ userId, key: `admin:${idempotencyKey || uuidv4()}`, type: 'admin_grant', delta: wholeCredits(credits), reason, actor })
  },
  async adminRemove(userId, { credits, reason, actor, idempotencyKey }) {
    if (!isText(reason)) throw fail('REASON_REQUIRED', 'A reason is required.')
    return apply({ userId, key: `admin:${idempotencyKey || uuidv4()}`, type: 'admin_remove', delta: -wholeCredits(credits), reason, actor })
  },
  async adminRestore(userId, { useKey, reason, actor }) {
    if (!isText(reason)) throw fail('REASON_REQUIRED', 'A reason is required.')
    return this.restoreUse(userId, { useKey, reason, actor: actor || 'operator' })
  },
  async resolveFlag(userId, flagId, { actor, note }) {
    const { credits } = await cols()
    const r = await credits.updateOne(
      { _id: userId, 'flags.id': flagId },
      { $set: { 'flags.$.resolved': true, 'flags.$.resolved_at': new Date().toISOString(), 'flags.$.resolved_by': actor || null, 'flags.$.note': String(note || '').slice(0, 300) } },
    )
    return { ok: r.matchedCount > 0 }
  },

  async listLedger(userId, { limit = 50 } = {}) {
    const { ledger } = await cols()
    const n = Math.max(1, Math.min(500, Number(limit) || 50))
    // _id breaks ties between rows written in the same millisecond (ObjectIds from one process increase).
    const recent = await ledger.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(n).toArray()
    return recent.reverse().map(({ _id, ...row }) => row)
  },

  // Does the ledger add up to the balance, and does every recent balance change have its ledger row?
  async reconcile(userId, { heal = false } = {}) {
    const { credits, ledger } = await cols()
    const doc = await credits.findOne({ _id: userId })
    const rows = await ledger.find({ userId }, { projection: { delta: 1, key: 1 } }).toArray()
    const have = new Set(rows.map((r) => r.key))
    const missing = (doc?.applied || []).filter((a) => !have.has(a.key))
    if (heal) {
      for (const a of missing) await writeLedger(ledger, ledgerRow({ userId, key: a.key, type: a.type, delta: a.delta, balanceAfter: doc.balance, healed: true }))
    }
    const ledgerSum = rows.reduce((s, r) => s + (r.delta || 0), 0)
    const balance = doc?.balance || 0
    // Rows for the missing operations are not summed yet; account for them so the check is about the balance itself.
    const missingSum = missing.reduce((s, a) => s + (a.delta || 0), 0)
    return { ok: missing.length === 0 && ledgerSum === balance, balance, ledger_sum: ledgerSum, missing_rows: missing.length, would_add: missingSum }
  },
}
