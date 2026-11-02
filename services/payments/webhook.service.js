// The Razorpay webhook, as a function the route calls with the raw request body (it must be the exact bytes Razorpay signed).
//
//   1. the signature must match (HMAC of the raw body with the webhook secret), otherwise 400 and nothing is stored;
//   2. an event needs an id, because the id is how "have we seen this?" is answered;
//   3. an event older than STALE_AFTER_SECONDS is a replay and is ignored (Razorpay retries for about a day, so the window is
//      generous: dropping a genuine retry would throw away the safety net);
//   4. the event is claimed in payment_events (unique eventId; the id header is not signed, so the hash of the signed body is kept
//      too and a body already processed under another id is a replay). Seen and processed -> acknowledged and not run again. Seen but NOT
//      processed (the first attempt failed, or died) -> run again: every step in the handler is safe to repeat, and Razorpay
//      only retries when it is told something went wrong;
//   5. a failure answers 500 so Razorpay retries; the cause stays in our logs, never in the response.
import crypto from 'node:crypto'
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { razorpayEventHandler } from './providers/razorpay/event-handler.js'
import { ensureBillingIndexes } from '@/services/entitlements/billing-indexes'
import { log } from '@/lib/logger'

export const STALE_AFTER_SECONDS = 72 * 3600

const headerValue = (headers, name) => (typeof headers?.get === 'function' ? headers.get(name) : headers?.[name]) || null

export async function processRazorpayWebhook({ rawBody, headers, provider, handler = razorpayEventHandler } = {}) {
  const verified = await provider.verifyWebhook({ headers, rawBody })
  // Fail fast, no body echo, do not say why.
  if (!verified?.valid) return { status: 400, body: { ok: false } }

  const payload = verified.payload
  const eventId = headerValue(headers, 'x-razorpay-event-id') || payload?.id
  if (!eventId || typeof eventId !== 'string') return { status: 400, body: { ok: false, reason: 'missing_event_id' } }

  const createdSec = Number(payload?.created_at || 0)
  if (createdSec && Math.abs(Date.now() / 1000 - createdSec) > STALE_AFTER_SECONDS) {
    log.warn('[billing] webhook event outside the replay window ignored', { event: payload?.event })
    return { status: 200, body: { ok: true, stale: true } }
  }

  await ensureBillingIndexes()
  const db = await getDb()
  const events = db.collection('payment_events')
  const nowIso = new Date().toISOString()
  // The event id is a header Razorpay does not sign, so on its own it proves nothing about WHICH message this is. The signed body
  // does: the same body that was already processed, arriving under a different id, is a replay (Razorpay's own retries keep the id).
  const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex')
  const twin = await events.findOne({ body_hash: bodyHash, processed: true, eventId: { $ne: eventId } }, { projection: { eventId: 1 } })
  if (twin) {
    log.warn('[billing] a message already processed arrived again under another event id; ignored', { event: payload?.event })
    return { status: 200, body: { ok: true, duplicate: true } }
  }
  try {
    await events.insertOne({ eventId, body_hash: bodyHash, event: payload.event, provider: 'razorpay', received_at: nowIso, created_at: nowIso, processed: false, attempts: 1 })
  } catch (e) {
    if (e?.code !== 11000) throw e
    const seen = await events.findOne({ eventId }, { projection: { processed: 1 } })
    if (seen?.processed === true) return { status: 200, body: { ok: true, duplicate: true } }
    // Not finished last time: do it now. (A copy running at this very moment is harmless; the steps are idempotent.)
    await events.updateOne({ eventId, processed: { $ne: true } }, { $inc: { attempts: 1 }, $set: { retried_at: nowIso } })
  }

  try {
    const result = await handler.handle(payload.event, payload, { eventId })
    await events.updateOne({ eventId }, { $set: { processed: true, processed_at: new Date().toISOString(), result }, $unset: { error: '', error_at: '' } })
    return { status: 200, body: { ok: true, event: payload.event } }
  } catch (e) {
    log.error('[billing] webhook processing failed', { event: payload.event, reason: String(e?.message || e).slice(0, 160) })
    await events.updateOne({ eventId }, { $set: { processed: false, error: String(e?.message || e).slice(0, 300), error_at: new Date().toISOString() } }).catch(() => {})
    return { status: 500, body: { ok: false, error: 'processing_failed' } }
  }
}
