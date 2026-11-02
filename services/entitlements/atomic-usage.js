// Atomic "take one if there is room" on the same feature_usage counters usage.service.js reads (userId + feature + bucket).
//
// usage.service.js increments blindly: fine for AI actions, where the check happens first and being one over is harmless. An
// interview is the expensive thing we sell by the piece, and a person can press Start in two tabs at once, so interview
// allowances are taken here: the counter only moves when it is still below the limit, in ONE database operation. Two requests
// racing for the last allowance cannot both get it.
//
// How, without transactions or a unique index on the counters:
//   1. bump the existing counter if it is below the limit (filter and $inc in one atomic update);
//   2. if there is no such counter, look for one at the limit: that means the allowance is used up;
//   3. otherwise this is the first use of the period: insert the counter with a fixed _id built from (user, feature, bucket).
//      Two creators collide on that _id; the loser goes back to step 1.
import { v4 as uuidv4 } from 'uuid'
import { getDb } from '@/repositories/mongo/mongo.client.js'

// Same bucket names as usage.service.js: 'YYYY-MM' (UTC) for monthly counters, 'YYYY-MM-DD' for daily, 'lifetime', and a bucket the
// caller names itself ('window:<start>': the Free plan's two days, see free-window.js).
const isWindow = (reset) => typeof reset === 'string' && reset.startsWith('window:')
export function usageBucket(reset = 'monthly', date = new Date()) {
  if (reset === 'lifetime') return 'lifetime'
  if (isWindow(reset)) return reset
  if (reset === 'daily') return date.toISOString().slice(0, 10)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

// When the counter starts again: the first moment of the next UTC month (null for lifetime and window counters, which never start again).
export function nextResetIso(reset = 'monthly', date = new Date()) {
  if (reset === 'lifetime' || isWindow(reset)) return null
  if (reset === 'daily') return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString()
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString()
}

function unwrap(r) { return r && typeof r === 'object' && 'value' in r && ('lastErrorObject' in r || 'ok' in r) ? r.value : r }

async function history(db, row) {
  try { await db.collection('usage_history').insertOne({ id: uuidv4(), created_at: new Date().toISOString(), ...row }) } catch { /* audit only */ }
}

// Returns { ok: true, count, bucket } when one was taken, { ok: false, count, bucket } when the limit is already reached.
export async function incrementWithin(userId, featureCode, limit, { reset = 'monthly', meta = {} } = {}) {
  const db = await getDb()
  const col = db.collection('feature_usage')
  const bucket = usageBucket(reset)
  const now = new Date().toISOString()
  for (let attempt = 0; attempt < 4; attempt++) {
    const bumped = unwrap(await col.findOneAndUpdate(
      { userId, feature: featureCode, bucket, count: { $lt: limit } },
      { $inc: { count: 1 }, $set: { last_used_at: now } },
      { returnDocument: 'after' },
    ))
    if (bumped) {
      await history(db, { userId, feature: featureCode, bucket, count_after: bumped.count, meta })
      return { ok: true, count: bumped.count, bucket }
    }
    const existing = await col.findOne({ userId, feature: featureCode, bucket })
    if (existing) {
      if ((existing.count || 0) >= limit) return { ok: false, count: existing.count || 0, bucket }
      continue // the counter was created (or given back to) a moment ago and has room: take it with the atomic update
    }
    try {
      await col.insertOne({ _id: `${userId}|${featureCode}|${bucket}`, id: uuidv4(), userId, feature: featureCode, bucket, count: 1, last_used_at: now, created_at: now })
      await history(db, { userId, feature: featureCode, bucket, count_after: 1, meta })
      return { ok: true, count: 1, bucket }
    } catch (e) {
      if (e?.code !== 11000) throw e
      // someone else created the counter a moment ago: try again against it
    }
  }
  return { ok: false, count: limit, bucket }
}

// Gives one back (an interview that never started). Never below zero.
//
// With a `chargeId` it is also given back AT MOST ONCE PER CHARGE: the ids already given back are kept on the counter itself and
// checked in the same atomic update. A give-back that is tried again (after a failure halfway, or by two requests at the same
// moment) is then a replay that takes nothing more off, instead of eating into the allowance of a different interview.
// Returns { ok, applied, replay?, count }: ok is true for a give-back that happened now or had happened before; applied only for the
// one that happened now.
export async function decrementSlot(userId, featureCode, bucket, { meta = {}, chargeId = null } = {}) {
  const db = await getDb()
  const col = db.collection('feature_usage')
  const filter = { userId, feature: featureCode, bucket, count: { $gt: 0 } }
  const update = { $inc: { count: -1 }, $set: { last_used_at: new Date().toISOString() } }
  if (chargeId) {
    filter.released_charges = { $ne: chargeId }
    update.$addToSet = { released_charges: chargeId }
  }
  const r = unwrap(await col.findOneAndUpdate(filter, update, { returnDocument: 'after' }))
  if (r) {
    await history(db, { userId, feature: featureCode, bucket, count_after: r.count, event: 'release', meta })
    return { ok: true, applied: true, count: r.count }
  }
  if (chargeId) {
    const done = await col.findOne({ userId, feature: featureCode, bucket, released_charges: chargeId }, { projection: { count: 1 } })
    if (done) return { ok: true, applied: false, replay: true, count: done.count ?? null }
  }
  return { ok: false, applied: false, count: null }
}
