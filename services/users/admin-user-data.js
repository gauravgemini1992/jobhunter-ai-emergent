// What an admin sees and takes away about the people who have signed in, behind the admin guard in app/api/[[...path]]/route.js (a signed-in
// admin, rate limited). This module never decides WHO may call it: the route does, and passes the signed-in admin's id as `actor`. It is the
// same shape as services/payments/admin-billing.js and services/interview/avatar/clip-admin.js.
//
//   listUsers()                      the searchable list on the Operations Center "Users" page (also served by adminService.users)
//   GET  /admin/users/export         the spreadsheet (CSV) of a view or a search. It is audited, and it is refused when the audit entry cannot be written.
//   POST /admin/users/backfill       { confirm: true }  records everyone the sign-in provider (Clerk) knows who has no record yet
//
// What the export holds is what people gave us (name, mobile number, their answers to the Terms and offers questions) and what the
// app knows about their use (first and last seen, visits, plan). The audit entry holds who, when, from where and what was asked for, and the
// number of rows, never the data itself. Spreadsheet formulas are neutralised by services/users/csv.js.
import crypto from 'node:crypto'
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { log } from '@/lib/logger'
import { ensureUserIndexes, needsWelcome, newUserDoc } from './user-profile.service.js'
import { identityFromClerkUser } from './me-profile-route.js'
import { TERMS_VERSION } from './consent-wording.js'
import { toCsv } from './csv.js'

export const FILTERS = ['all', 'offers', 'welcome']
export const EXPORT_MAX_ROWS = 20_000
export const BACKFILL_MAX_USERS = 20_000
const BACKFILL_PAGE = 100

export const USER_EXPORT_COLUMNS = [
  { key: 'email', label: 'Email' },
  { key: 'full_name', label: 'Full name' },
  { key: 'signin_name', label: 'Name from sign-in' },
  { key: 'phone', label: 'Mobile', phone: true },
  { key: 'first_seen_at', label: 'First seen (UTC)' },
  { key: 'last_seen_at', label: 'Last seen (UTC)' },
  { key: 'visit_count', label: 'Visits' },
  { key: 'plan', label: 'Plan' },
  { key: 'welcome_done', label: 'Welcome step done' },
  { key: 'terms_version', label: 'Terms version agreed' },
  { key: 'terms_accepted_at', label: 'Terms agreed at (UTC)' },
  { key: 'offers', label: 'Offers e-mail consent' },
  { key: 'offers_at', label: 'Offers answered at (UTC)' },
  { key: 'offers_wording_version', label: 'Offers wording version' },
  { key: 'source', label: 'How first seen' },
  { key: 'user_id', label: 'User id' },
]

const answer = (status, body, extra = {}) => ({ status, body, ...extra })
const refuse = (status, code, error, extra = {}) => answer(status, { ok: false, error, code, ...extra })

// ------------------------------------------------------------ the search
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// The same rule as needsWelcome() in user-profile.service.js: no confirmed name, no mobile number, or no agreement to the current Terms.
const WELCOME_PENDING = { $or: [{ full_name: null }, { phone: null }, { 'terms.version': { $ne: TERMS_VERSION } }] }

function searchClause(q) {
  const text = typeof q === 'string' ? q.trim().slice(0, 60) : ''
  if (!text) return null
  // Everything typed is text to look for, never a pattern: characters such as . * ( [ are escaped first.
  const rx = { $regex: escapeRegex(text), $options: 'i' }
  const any = [{ email: rx }, { full_name: rx }, { signin_name: rx }, { clerk_id: text }]
  const digits = text.replace(/\D/g, '')
  if (digits.length >= 4) any.push({ phone: { $regex: escapeRegex(digits) } })
  return { $or: any }
}

function viewClause(filter) {
  if (filter === 'offers') return { 'offers_consent.granted': true }
  if (filter === 'welcome') return WELCOME_PENDING
  return null
}

/** The database query for a search box and a view. An unknown view means everybody. */
export function buildUserQuery({ q = '', filter = 'all' } = {}) {
  const parts = [searchClause(q), viewClause(filter)].filter(Boolean)
  return parts.length === 0 ? {} : parts.length === 1 ? parts[0] : { $and: parts }
}

function clampInt(v, min, max, fallback) {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

// ------------------------------------------------------------ plans and counts for a page of people
// The plan on file for the list and the export. The real gate is still the entitlement engine; this mirrors its idea of "live"
// (active or trial and not ended, or cancelled but paid to the end of the cycle) so the page agrees with what the person can use.
function endMs(sub) {
  const end = sub?.current_end || sub?.ends_at || null
  if (!end) return Infinity
  const t = Date.parse(end)
  return Number.isFinite(t) ? t : Infinity
}
function isLive(sub, nowMs) {
  const end = endMs(sub)
  if (end <= nowMs) return false
  if (sub?.status === 'cancelled') return sub.cancel_at_cycle_end === true && Number.isFinite(end)
  return sub?.status === 'active' || sub?.status === 'trial'
}

/** Map of person id to plan code for everyone with a live subscription (limited to `userIds` when given). */
async function livePlans(db, { userIds = null, now = new Date() } = {}) {
  const filter = { status: { $in: ['active', 'trial', 'cancelled'] } }
  if (userIds) filter.userId = { $in: userIds }
  const subs = await db.collection('subscriptions').find(filter, { projection: { userId: 1, plan_code: 1, status: 1, current_end: 1, ends_at: 1, cancel_at_cycle_end: 1 } }).toArray().catch(() => [])
  const best = new Map()
  const nowMs = now.getTime()
  for (const s of subs) {
    if (!s.userId || !s.plan_code || !isLive(s, nowMs)) continue
    const cur = best.get(s.userId)
    if (!cur || endMs(s) > endMs(cur)) best.set(s.userId, s)
  }
  return new Map([...best].map(([id, s]) => [id, s.plan_code]))
}

async function countsBy(db, collection, ids) {
  if (!ids.length) return new Map()
  const rows = await db.collection(collection).aggregate([{ $match: { userId: { $in: ids } } }, { $group: { _id: '$userId', n: { $sum: 1 } } }]).toArray().catch(() => [])
  return new Map(rows.map((r) => [r._id, r.n]))
}

async function summaryCounts(db) {
  const col = db.collection('users')
  const [total, withName, withPhone, offersYes, welcomePending] = await Promise.all([
    col.countDocuments({}),
    col.countDocuments({ full_name: { $type: 'string' } }),
    col.countDocuments({ phone: { $type: 'string' } }),
    col.countDocuments({ 'offers_consent.granted': true }),
    col.countDocuments(WELCOME_PENDING),
  ])
  return { total, with_name: withName, with_phone: withPhone, offers_yes: offersYes, welcome_pending: welcomePending }
}

/** The Users page: a view and a search, a page of people with what the admin needs beside each, and counts for everyone. */
export async function listUsers({ q = '', filter = 'all', limit, offset, now = new Date() } = {}) {
  const db = await getDb()
  await ensureUserIndexes(db)
  const lim = clampInt(limit, 1, 200, 50)
  const off = clampInt(offset, 0, 1_000_000, 0)
  const query = buildUserQuery({ q, filter })
  const col = db.collection('users')
  const [rows, total, summary] = await Promise.all([
    col.find(query).sort({ createdAt: -1, _id: -1 }).skip(off).limit(lim).toArray(),
    col.countDocuments(query),
    summaryCounts(db),
  ])
  const idOf = (u) => u.clerk_id || u.userId || u.id
  const ids = rows.map(idOf).filter(Boolean)
  const [plans, resumes, ats, apps] = await Promise.all([
    livePlans(db, { userIds: ids, now }),
    countsBy(db, 'resumes', ids),
    countsBy(db, 'ats_reports', ids),
    countsBy(db, 'applications', ids),
  ])
  const items = rows.map((u) => {
    const id = idOf(u)
    return {
      id: u.id || id,
      clerk_id: id,
      email: u.email || null,
      full_name: u.full_name || null,
      signin_name: u.signin_name || null,
      phone: u.phone || null,
      createdAt: u.createdAt || null,
      first_seen_at: u.first_seen_at || u.createdAt || null,
      last_seen_at: u.last_seen_at || null,
      visit_count: u.visit_count ?? 0,
      offers: { granted: !!u.offers_consent?.granted, at: u.offers_consent?.at || null },
      welcome_done: !needsWelcome(u),
      plan: plans.get(id) || 'free',
      resumes: resumes.get(id) || 0,
      ats_reports: ats.get(id) || 0,
      applications: apps.get(id) || 0,
    }
  })
  return { items, total, limit: lim, offset: off, summary }
}

// ------------------------------------------------------------ the export
function offersWord(doc) {
  const o = doc.offers_consent
  if (!o?.at) return 'not asked'
  return o.granted ? 'yes' : 'no'
}

function exportRow(doc, plans) {
  const id = doc.clerk_id || doc.userId || doc.id || null
  return {
    email: doc.email || null,
    full_name: doc.full_name || null,
    signin_name: doc.signin_name || null,
    phone: doc.phone || null,
    first_seen_at: doc.first_seen_at || doc.createdAt || null,
    last_seen_at: doc.last_seen_at || null,
    visit_count: doc.visit_count ?? 0,
    plan: plans.get(id) || 'free',
    welcome_done: !needsWelcome(doc),
    terms_version: doc.terms?.version || null,
    terms_accepted_at: doc.terms?.accepted_at || null,
    offers: offersWord(doc),
    offers_at: doc.offers_consent?.at || null,
    offers_wording_version: doc.offers_consent?.wording_version || null,
    source: doc.source || null,
    user_id: id,
  }
}

/** One audit row, written strictly: unlike the route's own audit helper, a failure here is an error, because an export without a record must not happen. */
async function writeAuditStrict({ userId, action, resource, details, ip, userAgent }) {
  const db = await getDb()
  await db.collection('admin_audit_log').insertOne({
    id: crypto.randomUUID(),
    userId, action, resource,
    details: JSON.parse(JSON.stringify(details).slice(0, 4000)),
    ip: ip ? String(ip).slice(0, 45) : null,
    userAgent: userAgent ? String(userAgent).slice(0, 500) : null,
    createdAt: new Date().toISOString(),
  })
}

async function exportUsers({ url, actor, ip, userAgent, now, writeAudit, maxRows }) {
  const params = new URL(url || 'http://localhost/', 'http://localhost').searchParams
  const q = (params.get('q') || '').trim().slice(0, 60)
  const filter = params.get('filter') || 'all'
  if (!FILTERS.includes(filter)) return refuse(400, 'BAD_FILTER', 'The view must be all, offers or welcome.')
  const db = await getDb()
  await ensureUserIndexes(db)
  const query = buildUserQuery({ q, filter })
  const col = db.collection('users')
  const total = await col.countDocuments(query)
  if (total > maxRows) {
    return refuse(413, 'TOO_MANY', `There are ${total} people in this view, which is more than one file can hold (${maxRows}). Narrow it with the search or a view, then export again.`)
  }
  const docs = await col.find(query).sort({ createdAt: 1, _id: 1 }).toArray()
  const plans = await livePlans(db, { userIds: null, now })
  const rows = docs.map((d) => exportRow(d, plans))
  const csv = toCsv(USER_EXPORT_COLUMNS, rows)
  // The record comes first: if it cannot be written, nothing is handed over.
  await writeAudit({ userId: actor, action: 'users.export', resource: 'users', details: { filter, q, rows: rows.length }, ip, userAgent })
  const day = now.toISOString().slice(0, 10)
  return { status: 200, csv, rows: rows.length, filename: `ncj-users${filter === 'all' ? '' : `-${filter}`}-${day}.csv` }
}

// ------------------------------------------------------------ the backfill
let backfillRunning = false

const isoOf = (ms) => (typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null)

/** Record one person from the sign-in provider unless they already have a record. Returns 'created', 'existing' or 'skipped'. */
async function recordFromClerk(col, clerkUser, nowIso) {
  const id = typeof clerkUser?.id === 'string' && clerkUser.id ? clerkUser.id : null
  if (!id) return { result: 'skipped', email: null }
  const { email, signinName } = identityFromClerkUser(clerkUser)
  const createdIso = isoOf(clerkUser.createdAt) || nowIso
  const lastIso = isoOf(clerkUser.lastSignInAt) || isoOf(clerkUser.lastActiveAt) || createdIso
  const doc = newUserDoc({ id, email: email ? email.trim().toLowerCase() : null, signinName, iso: nowIso, source: 'clerk_backfill', createdAt: createdIso, lastSeen: lastIso })
  doc.visit_count = 0 // a visit is only counted when the person actually opens the app, not for being in the provider's list
  const { clerk_id: _same, ...onInsert } = doc // the filter already carries it
  try {
    const r = await col.updateOne({ clerk_id: id }, { $setOnInsert: onInsert }, { upsert: true })
    if (r.upsertedCount) return { result: 'created', email: doc.email }
  } catch (e) {
    if (e?.code !== 11000) throw e // a sign-in at the very same moment made the record first
  }
  if (doc.email) await col.updateOne({ clerk_id: id, email: null }, { $set: { email: doc.email, updatedAt: nowIso } })
  return { result: 'existing', email: doc.email }
}

async function backfillUsers({ readBody, getClerk, now, maxUsers }) {
  const body = await bodyOf(readBody)
  if (body?.confirm !== true) {
    return refuse(400, 'CONFIRM_REQUIRED', 'This reads every person from the sign-in provider and records any who are missing. Confirm in so many words (confirm: true).')
  }
  if (backfillRunning) return refuse(409, 'ALREADY_RUNNING', 'A backfill is already running. Wait for it to finish.')
  backfillRunning = true
  try {
    if (typeof getClerk !== 'function') return refuse(503, 'CLERK_NOT_CONFIGURED', 'The sign-in provider is not set up on the server.')
    const db = await getDb()
    await ensureUserIndexes(db)
    const col = db.collection('users')
    const nowIso = now.toISOString()
    const tally = { seen: 0, created: 0, already_had: 0, no_email: 0 }
    const audit = (extra = {}) => ({ action: 'users.backfill', resource: 'users', details: { ...tally, ...extra } })
    let complete = false
    try {
      const clerk = await getClerk()
      let offset = 0
      while (tally.seen < maxUsers) {
        const limit = Math.min(BACKFILL_PAGE, maxUsers - tally.seen)
        const res = await clerk.users.getUserList({ limit, offset, orderBy: '+created_at' })
        const list = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : []
        const total = !Array.isArray(res) && Number.isFinite(res?.totalCount) ? res.totalCount : null
        for (const u of list) {
          const r = await recordFromClerk(col, u, nowIso)
          if (r.result === 'skipped') continue
          tally.seen += 1
          if (!r.email) tally.no_email += 1
          if (r.result === 'created') tally.created += 1
          else tally.already_had += 1
        }
        offset += list.length
        if (list.length < limit || (total !== null && offset >= total)) { complete = true; break }
      }
    } catch (e) {
      const correlationId = crypto.randomUUID().slice(0, 8)
      log.error('[users] backfill from the sign-in provider failed', { correlation_id: correlationId, error: String(e?.message || e).slice(0, 160) })
      return answer(502, { ok: false, code: 'CLERK_FAILED', error: 'The sign-in provider could not be reached part of the way through. What was recorded is kept; run it again to finish.', ...tally, correlation_id: correlationId }, { audit: audit({ failed: true }) })
    }
    return answer(200, { ok: true, ...tally, complete }, { audit: audit({ complete }) })
  } finally {
    backfillRunning = false
  }
}

async function bodyOf(readBody) {
  try {
    const b = await readBody()
    return b && typeof b === 'object' && !Array.isArray(b) ? b : {}
  } catch {
    return {}
  }
}

/**
 * Returns null when this is not one of these routes, so the caller carries on with the rest of the admin routes.
 * An export answers `{ status: 200, csv, filename, rows }`; everything else answers `{ status, body, audit? }`.
 * `getClerk` returns the sign-in provider's backend client; `writeAudit`, `maxRows` and `maxUsers` are there for the tests.
 */
export async function adminUserDataRoute({ route, method, url, readBody, actor, ip = null, userAgent = null, getClerk, now = new Date(), writeAudit = writeAuditStrict, maxRows = EXPORT_MAX_ROWS, maxUsers = BACKFILL_MAX_USERS } = {}) {
  const key = `${method} ${route}`
  if (key !== 'GET /admin/users/export' && key !== 'POST /admin/users/backfill') return null
  if (!actor) return refuse(403, 'FORBIDDEN', 'Only a signed-in admin can do this.')
  try {
    if (method === 'GET') return await exportUsers({ url, actor, ip, userAgent, now, writeAudit, maxRows })
    return await backfillUsers({ readBody, getClerk, now, maxUsers })
  } catch (e) {
    const correlationId = crypto.randomUUID().slice(0, 8)
    log.error('[users] admin action failed', { route, correlation_id: correlationId, error: String(e?.message || e).slice(0, 160) })
    return refuse(500, 'ADMIN_ACTION_FAILED', 'That did not go through. Look at the server log for the correlation id.', { correlation_id: correlationId })
  }
}
