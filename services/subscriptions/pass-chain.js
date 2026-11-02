// Passes of the same plan sit one after the other.
//
// A pass is one payment for a period (30 days, a year). Buying the same plan again while it still runs adds the new period AFTER the
// running one ends, so the person loses no day they paid for. This file keeps that order true:
//   nextPeriodStart()  where a new period of a plan starts for a person: now, or when the furthest pass of that plan ends;
//   rechainPasses()    after a pass was withdrawn (paid back in whole) or put back, the passes of that plan that have not started yet
//                      are placed straight after the ones that have, in the order they were bought. So a first period that is paid
//                      back does not leave a gap of days nobody is using, and the person is never left with more time than they
//                      still have paid for. (A pass that has started is never moved: the person has been using it.)
import { repos } from '@/repositories'

const DAY_FIELDS = { current_start: 1, current_end: 1 }
const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null }
const iso = (t) => new Date(t).toISOString()

export async function nextPeriodStart(userId, planCode, nowMs = Date.now()) {
  const col = await repos.subscription.col()
  const rows = await col.find({ userId, plan_code: planCode, kind: 'one_time', status: 'active' }, { projection: DAY_FIELDS }).limit(200).toArray()
  let start = nowMs
  for (const r of rows) {
    const end = ms(r.current_end)
    if (end !== null && end > start) start = end
  }
  return start
}

export async function rechainPasses(userId, planCode, nowMs = Date.now()) {
  if (!userId || !planCode) return { moved: 0 }
  const col = await repos.subscription.col()
  const rows = await col.find({ userId, plan_code: planCode, kind: 'one_time', status: 'active' }).sort({ current_start: 1, created_at: 1 }).limit(200).toArray()
  let cursor = nowMs
  let moved = 0
  for (const r of rows) {
    const start = ms(r.current_start), end = ms(r.current_end)
    if (start === null || end === null || end <= start) continue
    if (start <= nowMs) { if (end > cursor) cursor = end; continue } // under way (or over): leave it
    const length = end - start
    if (start !== cursor) {
      const when = new Date().toISOString()
      // Only if nobody else has moved it meanwhile.
      const res = await col.updateOne({ _id: r._id, status: 'active', current_start: r.current_start }, { $set: { current_start: iso(cursor), current_end: iso(cursor + length), moved_at: when, updated_at: when } })
      if (res.matchedCount) {
        moved++
        try {
          await (await repos.subscriptionLog.col()).insertOne({ id: `sublog_${Date.now()}_one_time.moved_${Math.random().toString(36).slice(2, 6)}`, subscription_id: r.id, userId, event: 'one_time.moved', from_status: 'active', to_status: 'active', meta: { from_start: r.current_start, to_start: iso(cursor) }, created_at: when })
        } catch { /* the move stands without the log line */ }
      }
    }
    cursor += length
  }
  return { moved }
}
