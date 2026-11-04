// Admin -> Applications: how much Apply is being used, and by whom (people are always masked). Read-only.
//
// WHERE THE NUMBERS COME FROM. Pressing Apply on a job calls POST /api/applications/apply (applicationsService.applyToJob), which
// creates one workspace record in `applications` (stage "preparing") that carries the job's identity (job_key = "<source>:<id>").
// A manual "Add application" entry has no job_key. So an Apply-made record is exactly one with a job_key string, and the time it was
// pressed is the record's createdAt (an ISO string). What this CANNOT see, and says so on the page: a second press on the same job
// opens the same record and writes nothing, so it is not counted again; a record the person deletes disappears from the counts.
//
// WHAT IT NEVER DOES. Write anything, create an index, touch another collection, or return a full id or address. The collection
// has no index on createdAt alone ({userId, createdAt} leads with userId), so every read here is a scan; it is kept cheap and
// bounded instead: the window read is an aggregation that drops the heavy fields (job description, snapshot, notes) BEFORE it sorts,
// sorts only the last 30 days and keeps at most ROW_CAP rows; the all-time numbers are one server-side count that transfers no
// document; every call has a maxTimeMS. All the arithmetic below runs on those rows, on the server.
import { getDb } from '@/repositories/mongo/mongo.client'
import { maskId, maskEmail } from './admin-access.js'

const DAY_MS = 86_400_000

export const WINDOW_DAYS = 30
export const DAYS_BARS = 14
export const RECENT_LIMIT = 20
export const TOP_LIMIT = 10
// A safety net, not a limit anyone should meet: 30 days of applies fit in a few MB at this size. If it is ever hit, the page says so.
export const ROW_CAP = 20_000
export const QUERY_TIMEOUT_MS = 8000

// An Apply-made record: it carries the job's identity. (A manual "Add application" entry stores job_key as null.)
export const APPLY_FILTER = { job_key: { $type: 'string' } }
const PROJECTION = { _id: 0, userId: 1, company: 1, role: 1, source: 1, job_source: 1, createdAt: 1 }

const UNKNOWN = '(unknown)'

// Stored text came from a browser (the job object is posted by the client), so it is shown only after: invisible and direction-changing
// characters removed, anything shaped like an e-mail address blanked, spaces tidied, and a length cut. (The code points are built here
// rather than typed, so the source itself holds no invisible characters.)
const HIDDEN_RANGES = [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2066, 0x2069]]
const hex4 = (n) => `\\u${n.toString(16).padStart(4, '0')}`
const HIDDEN_RE = new RegExp(`[${HIDDEN_RANGES.map(([a, b]) => `${hex4(a)}-${hex4(b)}`).join('')}]`, 'g')
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g

export function scrubText(value, max) {
  if (typeof value !== 'string') return ''
  const s = value.replace(HIDDEN_RE, ' ').replace(EMAIL_RE, '***@***').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

// "direct:greenhouse:airbnb" and "direct:greenhouse:stripe" are the same kind of source: one family, "direct:greenhouse".
export function sourceFamily(value) {
  const s = scrubText(value, 80).toLowerCase()
  if (!s) return UNKNOWN
  const parts = s.split(':')
  return parts[0] === 'direct' && parts[1] ? `direct:${parts[1]}` : s
}

// A person is shown exactly the way the Admin Access page shows one: a Clerk id keeps its first 8 and last 4 characters.
function maskUser(userId) {
  if (typeof userId !== 'string' || !userId.trim()) return ''
  const s = userId.trim()
  return s.includes('@') ? maskEmail(s) : maskId(s)
}

// Minutes east of UTC (India is 330). Anything that is not a number, and anything beyond +-14 h, is cleaned up.
function cleanOffset(value) {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN)
  if (!Number.isFinite(n)) return 0
  return Math.max(-840, Math.min(840, Math.round(n)))
}
const dayKey = (ms, offsetMinutes) => new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 10)

// Group rows by a name, case and spacing ignored; each group shows the spelling of its newest row. Biggest first, ties by name.
function topBy(rowsNewestFirst, nameOf, limit) {
  const groups = new Map()
  for (const r of rowsNewestFirst) {
    const name = nameOf(r)
    const key = name.toLowerCase()
    const g = groups.get(key)
    if (g) g.count++
    else groups.set(key, { name, count: 1 })
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    .slice(0, limit)
}

/** Pure: everything the page shows, from the Apply-made rows of the last 30 days plus the all-time numbers (or null if they could not be counted). */
export function summarizeApplyActivity({ rows, now = Date.now(), allTime = null, truncated = false, rowCap = ROW_CAP, tzOffsetMinutes = 0 } = {}) {
  const offset = cleanOffset(tzOffsetMinutes)
  const t30 = now - WINDOW_DAYS * DAY_MS
  const t7 = now - 7 * DAY_MS
  const t1 = now - DAY_MS

  const parsed = []
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== 'object' || typeof r.createdAt !== 'string') continue
    const t = Date.parse(r.createdAt)
    if (!Number.isFinite(t) || t < t30) continue
    parsed.push({ t, r })
  }
  parsed.sort((a, b) => b.t - a.t) // newest first; the sort is stable, so equal times keep the order they arrived in

  const counts = { last_24h: 0, last_7d: 0, last_30d: 0, all_time: allTime && Number.isFinite(allTime.applies) ? allTime.applies : null }
  const people = { last_24h: new Set(), last_7d: new Set(), last_30d: new Set() }
  const barKeys = []
  for (let i = DAYS_BARS - 1; i >= 0; i--) barKeys.push(dayKey(now - i * DAY_MS, offset))
  const bars = new Map(barKeys.map(k => [k, 0]))

  for (const { t, r } of parsed) {
    const who = typeof r.userId === 'string' && r.userId ? r.userId : null
    counts.last_30d++; if (who) people.last_30d.add(who)
    if (t >= t7) { counts.last_7d++; if (who) people.last_7d.add(who) }
    if (t >= t1) { counts.last_24h++; if (who) people.last_24h.add(who) }
    const k = dayKey(t, offset)
    if (bars.has(k)) bars.set(k, bars.get(k) + 1)
  }

  const inWindow = parsed.map(p => p.r)
  const companyName = (r) => scrubText(r.company, 80) || UNKNOWN
  const sourceName = (r) => sourceFamily(typeof r.job_source === 'string' && r.job_source.trim() ? r.job_source : r.source)

  return {
    generated_at: new Date(now).toISOString(),
    window_days: WINDOW_DAYS,
    counts,
    distinct_users: {
      last_24h: people.last_24h.size,
      last_7d: people.last_7d.size,
      last_30d: people.last_30d.size,
      all_time: allTime && Number.isFinite(allTime.users) ? allTime.users : null,
    },
    top_companies_30d: topBy(inWindow, companyName, TOP_LIMIT),
    top_sources_30d: topBy(inWindow, sourceName, TOP_LIMIT),
    tz_offset_minutes: offset,
    per_day_14d: barKeys.map(day => ({ day, count: bars.get(day) })),
    recent: parsed.slice(0, RECENT_LIMIT).map(({ r }) => ({
      company: scrubText(r.company, 80),
      role: scrubText(r.role, 120),
      source: sourceName(r),
      at: r.createdAt,
      user: maskUser(r.userId),
    })),
    truncated: !!truncated,
    row_cap: rowCap,
  }
}

/** Reads the rows (bounded, see the header) and summarizes them. `db` is injectable so tests can pass a stand-in. */
export async function loadApplyActivity({ db = null, now = Date.now(), rowCap = ROW_CAP, tzOffsetMinutes = 0 } = {}) {
  const handle = db || await getDb()
  const col = handle.collection('applications')
  const options = { maxTimeMS: QUERY_TIMEOUT_MS }
  const since = new Date(now - WINDOW_DAYS * DAY_MS).toISOString()

  // All time: match, count the applies per person, then count the people: one answer comes back, no document does. A failure here
  // (for example the time limit on a very large collection) must not take the rest of the page down, so it becomes null.
  const allTimeRead = col.aggregate([
    { $match: APPLY_FILTER },
    { $group: { _id: '$userId', n: { $sum: 1 } } },
    { $group: { _id: null, users: { $sum: 1 }, applies: { $sum: '$n' } } },
  ], options).toArray()
    .then(r => (r[0] ? { applies: r[0].applies, users: r[0].users } : { applies: 0, users: 0 }))
    .catch(() => null)

  // The last 30 days, newest first, light rows only ($project BEFORE $sort, so the sort never holds a job description). One row more
  // than the cap is asked for so a cut is visible. A failure here is a real error: it is raised, never shown as "0 applies".
  const windowRead = col.aggregate([
    { $match: { ...APPLY_FILTER, createdAt: { $gte: since } } },
    { $project: PROJECTION },
    { $sort: { createdAt: -1 } },
    { $limit: rowCap + 1 },
  ], options).toArray()

  const [allTime, fetched] = await Promise.all([allTimeRead, windowRead])
  const truncated = fetched.length > rowCap
  return summarizeApplyActivity({ rows: truncated ? fetched.slice(0, rowCap) : fetched, now, allTime, truncated, rowCap, tzOffsetMinutes })
}

/** What GET /api/admin/applications/activity answers. The caller has already passed the one admin guard. */
export async function applyActivityReport({ tzOffsetMinutes = 0 } = {}) {
  return loadApplyActivity({ tzOffsetMinutes })
}
