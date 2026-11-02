// Interview limits — the gate in front of "start an interview".
//
//   POST /interview/start        text  -> text_interviews     audio and video -> voice_interviews
//   POST /voice/interview/start  always voice_interviews
//
// One charge per START (never per turn, never when a session is resumed or read back): the plan's monthly allowance first,
// then (voice only) an extra-voice-interview credit. The charge is taken BEFORE the expensive work, atomically, so two starts
// racing for the last allowance cannot both get it. If creating the session then fails, the charge is given back. If it
// succeeds, the charge is tied to the session id, so an interview lost to a technical fault can be restored by session id.
//
//   const out = await runInterviewStart({ userId, mode, via: 'interview/start' }, () => service.startSession(...))
//   if (out.denied) return NextResponse.json(out.body, { status: out.status })   // the 402
//   return NextResponse.json(out.result)
//
// SWITCH: NCJ_INTERVIEW_LIMITS=on turns this gate on. Anything else, including unset, leaves it OFF (nothing checked, nothing
// charged), so putting this code on the server changes nothing until the owner decides to start the limits; setting it back to
// off stops them again in a hurry. It affects only these two start routes.
//
// Every charge is a row in `interview_charges`: held (taken, session not created yet) -> committed (tied to a session) or
// released (the start failed) -> restored (given back after a fault). A "held" row older than HELD_TTL_MS with no session means
// the process died mid-start; the person's next start releases it, so nobody pays for nothing.
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { log } from '@/lib/logger'
import { v4 as uuidv4 } from 'uuid'
import { reserveFeature, releaseFeature } from '@/services/gating/feature-gate'
import { VOICE_FEATURE, TEXT_INTERVIEW_FEATURE } from './entitlement.engine.js'
import { ensureBillingIndexes } from './billing-indexes.js'

export const INTERVIEW_LIMITS_ENV = 'NCJ_INTERVIEW_LIMITS'
export const HELD_TTL_MS = 10 * 60 * 1000

const ON_VALUES = new Set(['on', '1', 'true', 'yes', 'enabled'])

// Opt-in: only an explicit "on" starts the limits.
export function interviewLimitsEnabled(env = process.env) {
  const v = String(env?.[INTERVIEW_LIMITS_ENV] ?? '').trim().toLowerCase()
  return ON_VALUES.has(v)
}

// Typed interviews are text interviews. Audio AND video are voice interviews (they are the expensive ones). A missing or
// unrecognised mode is audio, exactly as the interview service itself reads it (normalizeInterviewMode).
export function featureForMode(mode) {
  return mode === 'text' ? TEXT_INTERVIEW_FEATURE : VOICE_FEATURE
}

function unwrap(r) { return r && typeof r === 'object' && 'value' in r && ('lastErrorObject' in r || 'ok' in r) ? r.value : r }

async function chargesCol() {
  await ensureBillingIndexes()
  return (await getDb()).collection('interview_charges')
}

const engineCharge = (c) => ({ ok: true, feature: c.feature, source: c.source, chargeId: c.id, creditKey: c.credit_key || null, bucket: c.bucket || null })
const defaultSessionIdOf = (r) => r?.id || r?.session_id || r?.sessionId || null

// The body of the 402 the interview start routes return. The page-side reader is lib/billing/limit-error.js.
export function limitErrorBody(decision, { feature, mode } = {}) {
  return {
    error: decision.message,
    code: decision.code,
    status: decision.status || 402,
    limit_reached: true,
    feature: decision.feature || feature || null,
    mode: mode || null,
    plan: decision.plan || null,
    limit: decision.limit ?? null,
    used: decision.used ?? null,
    remaining: decision.remaining ?? 0,
    resets_at: decision.resets_at || null,
    credits: decision.credits ?? 0,
    // FREE_WINDOW_ENDED only: the two free days and when they ended (the page reads it from lib/billing/limit-error.js)
    ...(decision.free_window ? { free_window: decision.free_window } : {}),
    can_buy_voice_pack: decision.can_buy_voice_pack === true,
    ...(decision.voice_pack ? { voice_pack: decision.voice_pack } : {}),
    upgrade_url: decision.upgrade_url || '/pricing',
    correlation_id: decision.correlation_id || null,
  }
}

// Take the charge. { ok:true, charge } or { ok:false, status, body } (the 402).
export async function reserveInterview(userId, { mode, via } = {}) {
  const feature = featureForMode(mode)
  await sweepStaleCharges(userId)
  const chargeId = `ivc_${uuidv4()}`
  const r = await reserveFeature(userId, feature, { chargeId, meta: { via: via || null, mode: mode || null } })
  if (!r.ok) {
    const d = r.decision
    log.info('[billing] interview start refused', { feature, code: d?.code, plan: d?.plan, mode })
    return { ok: false, status: d?.status || 402, body: limitErrorBody(d, { feature, mode }) }
  }
  const charge = {
    id: chargeId, userId, feature, mode: mode || null, via: via || null,
    source: r.source, bucket: r.bucket || null, credit_key: r.creditKey || null,
    status: 'held', sessionId: null, createdAt: new Date().toISOString(),
  }
  try {
    await (await chargesCol()).insertOne({ ...charge })
  } catch (e) {
    // We cannot track it, so do not keep it.
    await releaseFeature(userId, feature, r, { reason: 'charge row not written' }).catch(() => {})
    throw e
  }
  log.info('[billing] interview start charged', { feature, source: r.source, mode })
  return { ok: true, charge }
}

// The session exists: tie the charge to it.
export async function commitInterview(chargeId, sessionId) {
  const col = await chargesCol()
  try {
    await col.updateOne({ id: chargeId, status: 'held' }, { $set: { status: 'committed', ...(sessionId ? { sessionId } : {}), committedAt: new Date().toISOString() } })
  } catch (e) {
    if (e?.code === 11000) { log.warn('[billing] session already carries an interview charge', { charge: chargeId }); return { ok: true, duplicate: true } }
    throw e
  }
  return { ok: true }
}

// The start failed: give the charge back (once).
//
// ORDER MATTERS. The allowance (or credit) goes back FIRST, and the charge row is closed only after that worked. Closing the row first
// would leave a "released" row beside an allowance that never came back whenever the give-back failed in between, and nothing would
// ever try again. Giving back is safe to repeat (it is done once per charge, see decrementSlot / voiceCredits.restoreUse), so a
// failure leaves the charge open: the next start's sweep, or this call run again, finishes the job.
export async function releaseInterview(chargeId, { reason = 'released' } = {}) {
  const col = await chargesCol()
  const c = await col.findOne({ id: chargeId, status: 'held' })
  if (!c) return { released: false }
  try {
    await releaseFeature(c.userId, c.feature, engineCharge(c), { reason })
  } catch (e) {
    log.error('[billing] charge not given back yet; it stays open and the next start retries it', { charge: chargeId, feature: c.feature, error: String(e?.message || e).slice(0, 120) })
    return { released: false, failed: true }
  }
  const closed = unwrap(await col.findOneAndUpdate({ id: chargeId, status: 'held' }, { $set: { status: 'released', releasedAt: new Date().toISOString(), reason: String(reason).slice(0, 200) } }, { returnDocument: 'after' }))
  if (!closed) return { released: false } // another request closed it a moment ago; the give-back above was then a replay
  return { released: true, source: c.source, feature: c.feature }
}

// The interview was lost to a technical fault: give its allowance or credit back. By session id, once. Same order as above: the
// allowance goes back first, then the row is marked restored. If the give-back fails the error reaches the caller and the charge
// stays "committed", so running this again does the job.
export async function restoreInterviewForSession(sessionId, { reason = 'technical fault', actor = null } = {}) {
  if (!sessionId) return { ok: false, reason: 'NO_SESSION' }
  const col = await chargesCol()
  const c = await col.findOne({ sessionId, status: 'committed' })
  if (!c) {
    const prior = await col.findOne({ sessionId })
    if (!prior) return { ok: false, reason: 'NO_CHARGE' }
    if (prior.status === 'restored') return { ok: true, applied: false, replay: true, source: prior.source, feature: prior.feature, userId: prior.userId }
    return { ok: false, reason: 'NOT_RESTORABLE', status: prior.status }
  }
  const back = await releaseFeature(c.userId, c.feature, engineCharge(c), { reason })
  const closed = unwrap(await col.findOneAndUpdate(
    { id: c.id, status: 'committed' },
    { $set: { status: 'restored', restoredAt: new Date().toISOString(), restore_reason: String(reason).slice(0, 200), restored_by: actor } },
    { returnDocument: 'after' },
  ))
  if (!closed) return { ok: true, applied: false, replay: true, source: c.source, feature: c.feature, userId: c.userId } // a request at the same moment did it
  log.info('[billing] interview given back', { feature: c.feature, source: c.source, ok: back?.ok })
  return { ok: true, applied: true, source: c.source, feature: c.feature, userId: c.userId }
}

export async function getInterviewCharge(sessionId) {
  const col = await chargesCol()
  const c = await col.findOne({ sessionId }, { projection: { _id: 0 } })
  return c || null
}

// Release charges whose start never finished (the process died between taking the charge and creating the session).
export async function sweepStaleCharges(userId) {
  const col = await chargesCol()
  const cutoff = new Date(Date.now() - HELD_TTL_MS).toISOString()
  const stale = await col.find({ userId, status: 'held', sessionId: null, createdAt: { $lt: cutoff } }).limit(20).toArray()
  for (const c of stale) await releaseInterview(c.id, { reason: 'stale: the start never finished' })
  return stale.length
}

// Charge -> create the session -> tie the charge to it. A refusal is returned (not thrown); a failure of createFn releases the
// charge and is rethrown unchanged, so the route's existing error handling keeps working.
export async function runInterviewStart({ userId, mode, via }, createFn, { sessionIdOf = defaultSessionIdOf } = {}) {
  if (!interviewLimitsEnabled()) return { denied: false, bypassed: true, result: await createFn(), charge: null }
  const r = await reserveInterview(userId, { mode, via })
  if (!r.ok) return { denied: true, status: r.status, body: r.body }
  let result
  try {
    result = await createFn()
  } catch (e) {
    await releaseInterview(r.charge.id, { reason: `start failed: ${e?.code || String(e?.message || 'error').slice(0, 80)}` })
    throw e
  }
  try {
    await commitInterview(r.charge.id, sessionIdOf(result))
  } catch (e) {
    // The interview exists; failing it now would be worse than the charge staying open. The next start sweeps it.
    log.error('[billing] could not tie an interview charge to its session', { charge: r.charge.id, error: String(e?.message || e).slice(0, 120) })
  }
  return { denied: false, result, charge: r.charge }
}
