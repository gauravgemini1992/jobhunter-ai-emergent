// Indexes for the billing collections this module family owns. Created lazily, once per process, on first use.
//
// (repositories/mongo/mongo.client.js has the app-wide index bootstrap; these collections are new, so their indexes live with
// the code that owns them and creating them is a no-op when they already exist.)
//
//   voice_credits          one document per user, _id = userId            -> no index needed
//   voice_credit_ledger    append-only; `key` is unique, which is what makes every credit operation idempotent
//                          (a Razorpay payment can grant a credit once, a spend can be restored once)
//   interview_charges      one row per interview start that was charged against an allowance or a credit; a session can
//                          carry at most one charge
//   payments               (existing collection) one PAYMENT row per Razorpay payment id. The key has `provider` in it on
//                          purpose: the app-wide bootstrap already has a plain { provider_payment_id } index, and MongoDB will
//                          not hold two indexes on the same key pattern with different options.
import { getDb } from '@/repositories/mongo/mongo.client.js'

const PLANS = [
  ['voice_credit_ledger', [
    [{ key: 1 }, { unique: true, name: 'uniq_key' }],
    [{ payment_id: 1 }, { unique: true, partialFilterExpression: { type: 'grant' }, name: 'uniq_grant_payment_id' }],
    [{ userId: 1, createdAt: -1 }, { name: 'user_recent' }],
    [{ session_id: 1 }, { name: 'session' }],
  ]],
  ['interview_charges', [
    [{ id: 1 }, { unique: true, name: 'uniq_id' }],
    [{ sessionId: 1 }, { unique: true, partialFilterExpression: { sessionId: { $type: 'string' } }, name: 'uniq_sessionId' }],
    [{ userId: 1, status: 1, createdAt: 1 }, { name: 'user_status' }],
  ]],
  ['payment_events', [
    // Same spec as the app-wide bootstrap (repositories/mongo/mongo.client.js): a no-op when it exists. The webhook's "have we seen this event?" depends on it.
    [{ eventId: 1 }, { unique: true, sparse: true, name: 'uniq_eventId' }],
    // The hash of the signed body: how a message replayed under a made-up event id is recognised (webhook.service.js).
    [{ body_hash: 1 }, { sparse: true, name: 'body_hash' }],
  ]],
  ['payments', [
    [{ provider_payment_id: 1, provider: 1 }, { unique: true, partialFilterExpression: { provider_payment_id: { $type: 'string' } }, name: 'uniq_provider_payment' }],
  ]],
]

let ready = null
let retryAt = 0
// An index that could not be made (say, duplicate rows already in the collection) is tried again after a while, once someone has
// cleaned up, instead of being given up on until the next restart. Until then the code that depends on it copes without it.
export const INDEX_RETRY_MS = 10 * 60 * 1000

export function ensureBillingIndexes() {
  if (!ready || (retryAt && Date.now() >= retryAt)) {
    ready = (async () => {
      const db = await getDb()
      let failed = 0
      for (const [col, idxs] of PLANS) {
        for (const [key, opts] of idxs) {
          try { await db.collection(col).createIndex(key, opts) }
          catch (e) { failed++; console.error(`[billing] index ${col}.${opts?.name} not created (will try again): ${String(e?.message || e).slice(0, 160)}`) }
        }
      }
      retryAt = failed ? Date.now() + INDEX_RETRY_MS : 0
    })().catch((e) => { ready = null; throw e })
  }
  return ready
}
