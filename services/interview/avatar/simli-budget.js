// Spending guard for the paid Simli avatar: a monthly minute cap that the server enforces BEFORE it
// hands the browser a session token, so a runaway day, a bug or an abusive account can never turn a
// $0-$10 plan into a surprise bill.
//
// Where the numbers come from. Simli itself keeps the record of every session it streamed
// (GET https://api.simli.ai/history/sessions?startTime=&endTime=, auth header `x-simli-api-key`,
// answer { sessions: [{ sessionTotalTime /* seconds */, startTime, endTime, ... }] }; documented at
// https://docs.simli.com/api-reference/retrieve-session-history). That is the same meter Simli bills
// from, so the guard reads it instead of keeping a second count that could drift: nothing here is stored
// in our database, and a restart of the server forgets nothing that matters.
//
// The rules (all enforced in `check`, which is async because it may call Simli):
//   - the cap is SIMLI_MONTHLY_MINUTES_CAP, default 45 minutes: inside the free plan's 50. A missing,
//     empty, negative or non-numeric value means the default, never "unlimited". Raise it on purpose
//     when the plan is raised (the $10 plan includes 1,000 minutes).
//   - a session only starts when at least MIN_START_MINUTES (15, or the whole cap if it is smaller)
//     are left, and the token's own maxSessionLength is cut to what is left, so no single session can
//     run past the cap. Simli itself ends the stream at that point.
//   - if Simli's history cannot be read (network, 401, an answer in an unexpected shape) the answer is
//     "no": the page then simply shows the plain voice orb. Failing open would make the guard useless
//     exactly when something is wrong. The reason is logged, never the key.
//   - results are cached for a short time (60 s when there is room, 5 min when capped, 30 s after a
//     failure) so a busy hour does not become a storm of history calls.
//
// `blockedReason` is the synchronous, cache-only twin used when the session view is built, so the page
// can skip the avatar without even trying once a cap or a failure is already known.
const DEFAULT_BASE_URL = 'https://api.simli.ai'

export const DEFAULT_MONTHLY_MINUTES_CAP = 45
export const MIN_START_MINUTES = 15
export const CACHE_MS = Object.freeze({ room: 60_000, capped: 300_000, unknown: 30_000 })

/** @param {Record<string, string | undefined>} [env] */
export function monthlyMinutesCap(env = process.env) {
  const raw = env?.SIMLI_MONTHLY_MINUTES_CAP
  if (raw === undefined || raw === null) return DEFAULT_MONTHLY_MINUTES_CAP
  const text = String(raw).trim()
  if (text === '') return DEFAULT_MONTHLY_MINUTES_CAP
  const n = Number(text)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MONTHLY_MINUTES_CAP
}

/** First second of the UTC month that contains `nowMs`, as Unix seconds (Simli's timestamp unit). */
export function monthStartSeconds(nowMs) {
  const d = new Date(nowMs)
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000)
}

function monthKey(nowMs) {
  const d = new Date(nowMs)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Minutes used this month according to a history answer, or null when the answer is not a history at all.
 * Tolerant on purpose (Simli's published schema is loose): a bare array is accepted, a row without
 * `sessionTotalTime` falls back to endTime - startTime, junk rows count as zero, and a row that started
 * before this month is ignored in case the server did not apply the time filter.
 */
export function usedMinutesFromHistory(body, monthStartSec) {
  const rows = Array.isArray(body) ? body : Array.isArray(body?.sessions) ? body.sessions : null
  if (!rows) return null
  let seconds = 0
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const start = Number(row.startTime)
    if (Number.isFinite(start) && start > 0 && start < monthStartSec) continue
    let s = Number(row.sessionTotalTime)
    if (!Number.isFinite(s) || s < 0) {
      const end = Number(row.endTime)
      s = Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : 0
    }
    seconds += s
  }
  return seconds / 60
}

/** Can a new session start with this much used? One rule, shared by the decision and by how long it is cached. */
function canStart(usedMinutes, capMinutes) {
  const remaining = capMinutes - usedMinutes
  return capMinutes > 0 && remaining > 0 && remaining >= Math.min(MIN_START_MINUTES, capMinutes)
}

export class SimliBudget {
  /** @param {{ fetchImpl?: typeof fetch, now?: () => number, log?: Pick<Console, 'info' | 'warn'> }} [opts] */
  constructor({ fetchImpl = (...a) => fetch(...a), now = () => Date.now(), log = console } = {}) {
    this._fetch = fetchImpl
    this._now = now
    this._log = log
    this._state = new Map() // `${baseUrl}|${apiKey}` -> { month, usedMinutes, error, expiresAt }
    this._inflight = new Map()
  }

  _key(apiKey, baseUrl) { return `${baseUrl}|${apiKey}` }

  _decide(state, capMinutes) {
    if (state.error) return { ok: false, reason: 'budget_unknown', usedMinutes: null, remainingMinutes: 0, capMinutes }
    const remaining = capMinutes - state.usedMinutes
    const ok = canStart(state.usedMinutes, capMinutes)
    return {
      ok,
      ...(ok ? {} : { reason: 'monthly_cap' }),
      usedMinutes: state.usedMinutes,
      remainingMinutes: Math.max(0, remaining),
      capMinutes,
    }
  }

  async _refresh({ apiKey, baseUrl, capMinutes }) {
    const now = this._now()
    const month = monthKey(now)
    const monthStart = monthStartSeconds(now)
    let state
    try {
      const url = `${baseUrl}/history/sessions?startTime=${monthStart}&endTime=${Math.floor(now / 1000) + 60}`
      const res = await this._fetch(url, { method: 'GET', headers: { 'x-simli-api-key': apiKey } })
      if (!res.ok) throw Object.assign(new Error(`Simli history answered HTTP ${res.status}`), { status: res.status })
      const body = await res.json()
      const usedMinutes = usedMinutesFromHistory(body, monthStart)
      if (usedMinutes === null) throw new Error('Simli history answered in an unexpected shape')
      // "Capped" means no session could start (including "too little left to be worth starting"), so that
      // state is re-read less often than one where visitors are being let in.
      const capped = !canStart(usedMinutes, capMinutes)
      state = { month, usedMinutes, error: null, expiresAt: now + (capped ? CACHE_MS.capped : CACHE_MS.room) }
      this._log.info?.(`[avatar-budget] ${Math.round(usedMinutes * 10) / 10} of ${capMinutes} Simli minutes used this month (${month})`)
    } catch (e) {
      state = { month, usedMinutes: null, error: String(e?.message || e).slice(0, 200), expiresAt: now + CACHE_MS.unknown }
      this._log.warn?.(`[avatar-budget] could not read Simli usage, so new avatar sessions are paused for now: ${state.error}`)
    }
    this._state.set(this._key(apiKey, baseUrl), state)
    return state
  }

  /**
   * May a new Simli session start right now?
   * @param {{ apiKey: string, baseUrl?: string, capMinutes: number }} p
   * @returns {Promise<{ ok: boolean, reason?: 'monthly_cap' | 'budget_unknown', usedMinutes: number | null, remainingMinutes: number, capMinutes: number }>}
   */
  async check({ apiKey, baseUrl = DEFAULT_BASE_URL, capMinutes }) {
    const now = this._now()
    const key = this._key(apiKey, baseUrl)
    let state = this._state.get(key)
    if (!state || state.month !== monthKey(now) || now >= state.expiresAt) {
      let pending = this._inflight.get(key)
      if (!pending) {
        pending = this._refresh({ apiKey, baseUrl, capMinutes }).finally(() => this._inflight.delete(key))
        this._inflight.set(key, pending)
      }
      state = await pending
    }
    return this._decide(state, capMinutes)
  }

  /**
   * Cache-only answer for building the session view: the reason an avatar must not be offered, or null
   * when nothing is known to be wrong (unknown means "try"; `check` is the real gate).
   */
  blockedReason({ apiKey, baseUrl = DEFAULT_BASE_URL, capMinutes }) {
    const now = this._now()
    const state = this._state.get(this._key(apiKey, baseUrl))
    if (!state || state.month !== monthKey(now) || now >= state.expiresAt) return null
    const decision = this._decide(state, capMinutes)
    return decision.ok ? null : decision.reason
  }

  /** Test helper and admin reset: forget everything that was cached. */
  reset() { this._state.clear(); this._inflight.clear() }
}

export const simliBudget = new SimliBudget()
