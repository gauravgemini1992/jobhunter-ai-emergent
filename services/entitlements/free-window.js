// The Free plan is two days of the resume tools from sign-up; then the tools lock.
//
// What a person sees: the Free tools work for the first two days. After that the tools say "your free days are over" and point to the
// Trial Pass and the plans. They can still sign in and see everything they saved (the dashboard stays open), and anything they paid for
// (an extra video interview) still works.
//
// The rules, written down once (everything here but accountOpenedAt() is pure, so the tests need no database):
//
//   * The rule is in force for a stored Free plan only when the plan carries BOTH `access_days` (> 0) and `access_window_from` (a date).
//     `access_window_from` is stamped by the explicit catalog upgrade (plan.registry.js: applyCatalogToStored) or when the plan is first
//     inserted. The app never stamps it by itself, so putting this code on a server locks nobody.
//   * A person's window starts at the LATER of the day their account opened and `access_window_from`. Somebody who joins after the switch
//     gets their two days from sign-up; somebody who was already here when the switch was turned on gets two days from the switch.
//   * While the window is open the Free allowances work as before, but they are counted in a bucket of their own (one per person), not in
//     a calendar month. So a window that crosses the end of a month does not hand out a second allowance, and a person who had used up
//     this month's allowance before the switch still gets their two fresh days.
//   * When the window has ended every tool is locked except what only shows what the person already saved (KEEPS_AFTER_WINDOW).
//
// "Account opened" is when the person's sign-in account was created (Clerk's createdAt). It is looked up ONCE per person and kept in the
// `account_opened` collection, so the window never moves. If Clerk cannot be asked, NOTHING is kept: for that request the window counts
// from now (nobody is locked out over a date we could not read), and Clerk is asked again 30 seconds later. A failed lookup is therefore
// never written down as if it were the truth (an old account would otherwise get a fresh two days for good). A stored row whose date
// cannot be read is treated like a missing row and repaired from Clerk.
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { accessDays } from './plan.catalog.js'

const DAY_MS = 24 * 3600 * 1000

// Features that still open after the window: they only show what the person already saved.
export const KEEPS_AFTER_WINDOW = Object.freeze(['analytics_dashboard'])

const toMs = (v) => {
  const t = typeof v === 'number' ? v : Date.parse(v || '')
  return Number.isFinite(t) ? t : null
}
const iso = (ms) => new Date(ms).toISOString()

// { days, from } when the rule is in force for this stored plan, otherwise null.
export function freeWindowRule(plan) {
  if (!plan || plan.code !== 'free') return null
  const days = accessDays(plan)
  const from = toMs(plan.access_window_from)
  return days && from !== null ? { days, from } : null
}

// The window of one person. `openedAtMs` is when their account opened; when it cannot be known, the window starts now (a person is
// never locked out because of a date we could not read).
export function freeWindowState(plan, openedAtMs, nowMs = Date.now()) {
  const rule = freeWindowRule(plan)
  if (!rule) return { enforced: false }
  const opened = Number.isFinite(openedAtMs) ? openedAtMs : nowMs
  const start = Math.max(opened, rule.from)
  const end = start + rule.days * DAY_MS
  return {
    enforced: true,
    days: rule.days,
    open: nowMs < end,
    locked: nowMs >= end,
    starts_at: iso(start),
    ends_at: iso(end),
    ms_left: Math.max(0, end - nowMs),
    // the usage bucket the Free counters use while the window runs (see usage.service.js / atomic-usage.js)
    bucket: `window:${iso(start)}`,
  }
}

// The plan a person on Free is held to: while the window runs it is the Free plan with the window attached (the counters follow
// `window.bucket`); once it has ended every feature except KEEPS_AFTER_WINDOW is off and the pool is closed.
export function planInWindow(plan, state) {
  if (!state?.enforced) return plan
  if (state.open) return { ...plan, window: state }
  const entitlements = {}
  for (const [code, e] of Object.entries(plan.entitlements || {})) {
    entitlements[code] = KEEPS_AFTER_WINDOW.includes(code) ? e : { ...e, enabled: false, quota: 0, unlimited: false }
  }
  return { ...plan, entitlements, fair_usage_monthly: 0, window: state }
}

// What the person is shown: no internals, only the dates and whether the tools are open.
export function windowSummary(state) {
  if (!state?.enforced) return null
  return { days: state.days, starts_at: state.starts_at, ends_at: state.ends_at, open: state.open, locked: state.locked }
}

// ---------------------------------------------------------------------------------------------------------------------------
// When did this person's account open? Asked once, then kept.

// Clerk's own record of when the account was created, or null when it cannot be asked (no keys, no network, unknown person). Follows
// the same hedged pattern as services/notifications/resolve-user-email.js: any problem resolves to null, never throws.
export const CLERK_ASK_TIMEOUT_MS = 3000 // this runs on the request path: a slow answer is treated as no answer

export async function resolveClerkCreatedAt(userId) {
  if (!userId || typeof userId !== 'string') return null
  let timer
  try {
    const ask = (async () => {
      const { clerkClient } = await import('@clerk/nextjs/server')
      const client = typeof clerkClient === 'function' ? await clerkClient() : clerkClient
      if (!client?.users?.getUser) return null
      const user = await client.users.getUser(userId)
      return toMs(user?.createdAt)
    })()
    ask.catch(() => {}) // if the timeout wins, a late failure must not surface as an unhandled rejection
    const patience = new Promise((resolve) => { timer = setTimeout(() => resolve(null), CLERK_ASK_TIMEOUT_MS) })
    return await Promise.race([ask, patience])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

const opened = new Map() // userId -> ms; the value never changes once it exists, so it is safe to keep for the life of the process
const MAX_REMEMBERED = 5000
const asking = new Map() // userId -> the one question to Clerk that is in flight (ten requests at once ask once)
const unknownUntil = new Map() // userId -> ms: Clerk could not answer; do not ask again before this time
export const ASK_AGAIN_AFTER_MS = 30_000

function remember(userId, ms) {
  if (opened.size >= MAX_REMEMBERED) opened.clear()
  opened.set(userId, ms)
  return ms
}

// Returns the time (ms) this person's account opened, or null when it cannot be known right now (the caller then counts from now).
// `lookup` is injectable for tests; production uses Clerk.
export async function accountOpenedAt(userId, { lookup = resolveClerkCreatedAt, nowMs = Date.now() } = {}) {
  if (!userId) return null
  if (opened.has(userId)) return opened.get(userId)
  const col = (await getDb()).collection('account_opened')
  const row = await col.findOne({ _id: userId })
  const stored = toMs(row?.opened_at)
  if (stored !== null) return remember(userId, stored)

  // No usable record (none yet, or a damaged one): ask Clerk. When Clerk cannot answer, nothing is written and we ask again later.
  if ((unknownUntil.get(userId) || 0) > nowMs) return null
  let question = asking.get(userId)
  if (!question) {
    question = Promise.resolve().then(() => lookup(userId)).catch(() => null).finally(() => { asking.delete(userId) })
    asking.set(userId, question)
  }
  const fromClerk = await question
  if (!Number.isFinite(fromClerk)) {
    unknownUntil.set(userId, nowMs + ASK_AGAIN_AFTER_MS)
    return null
  }
  unknownUntil.delete(userId)
  try {
    // $set, not $setOnInsert: a damaged row is overwritten. Every writer holds Clerk's own value, so a race writes the same date twice.
    await col.updateOne(
      { _id: userId },
      { $set: { userId, opened_at: iso(fromClerk), source: 'clerk', recorded_at: iso(nowMs) } },
      { upsert: true },
    )
  } catch { /* someone else wrote the same date a moment ago */ }
  return remember(userId, fromClerk)
}

// Tests only: forget what this process remembers.
export function _forgetAccounts() { opened.clear(); asking.clear(); unknownUntil.clear() }
