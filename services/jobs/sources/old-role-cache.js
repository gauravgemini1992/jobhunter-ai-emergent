// Nov 2026 (Release 29) -- a short memory of the roles the pull has already found to be OLDER than the window.
//
// WHY. The connector that pages a whole Workday careers list pays one detail call per role it does not know, because the list only carries
// a day-coarse label ("Posted 5 Days Ago", "Posted 30+ Days Ago") and the real date lives in the detail. A role that turns out to be older than
// the window (JOB_MAX_AGE_DAYS, 30 in production) is never stored, so the next pull does not know it and fetches it again, and again, every
// hour. Three places of a list are full of such roles: the page where the list crosses the window line (a page is planned and fetched as a whole,
// so every role on it labelled "30+" is paid for before the tracker can see that the line is behind us), any list whose order cannot be trusted
// (Cisco's and Adobe's mix new and old roles, so the pull reads the list to its end and pays for every old role up to the company's budget), and
// the few spot-check pages far down the list that confirm the order (each pays one detail call for the first role of the page, and that role is
// never returned as a job, so nothing ever learned it). In the pulls of 7 Nov 2026 that was roughly 700 to 1,100 detail calls an hour in a steady
// state in which the store did not grow (7,764 rows at 13:04 UTC, 7,619 at 19:04 UTC), and the time of those calls is what the 240 s run deadline
// is spent on.
//
// WHAT. When the Workday adapter reads a detail and its date is older than the window, it writes the role here (source, id, that date, the title the
// list showed). Before each detail call it asks. A remembered role whose title and list label still agree with the remembered date is treated
// like a stored role that has aged out: no detail call, no budget, not stored, not refreshed, and the window tracker is given its exact date, so
// the early stop at the window line works exactly as before. If the list label no longer fits the remembered date (an employer re-posted the role:
// "Posted Today" over a date from 45 days ago) or the title changed, the role is fetched again as if nothing was known. A remembered date that is
// inside the window now (JOB_MAX_AGE_DAYS was raised) is ignored, so a change of the window needs no flush. Roles we store are never touched by
// this: a stored copy is judged from the database, as before.
//
// HOW LONG. 7 days from the LAST time the role was looked up, so a role that stays on the list stays remembered and one that leaves the list
// is forgotten after a week. A restart (every deploy) empties it, which costs one extra round of detail calls, once, the same as the memory of
// dropped roles (region-dropped-cache.js). It lives in the memory of the web process and never touches the database. At most 20,000 roles are
// held (about 5 MB); when it is full the one looked up longest ago goes first.
//
// Pure: no I/O, no timers; the clock is injected so a test can move it.

export const OLD_ROLE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const OLD_ROLE_MAX = 20_000
const TITLE_MAX = 300

const SEP = '\u0000'

/** COMPANY_SOURCE_OLD_ROLE_MEMORY: on unless it says off / 0 / false / no (the way back without a deploy). */
export function resolveOldRoleMemorySwitch(env = process.env) {
  const raw = String(env?.COMPANY_SOURCE_OLD_ROLE_MEMORY ?? '').trim().toLowerCase()
  return !['off', '0', 'false', 'no'].includes(raw)
}

export function createOldRoleCache({ ttlMs = OLD_ROLE_TTL_MS, max = OLD_ROLE_MAX, now = Date.now } = {}) {
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : OLD_ROLE_TTL_MS
  const cap = Number.isFinite(max) && max >= 1 ? Math.floor(max) : OLD_ROLE_MAX
  const entries = new Map() // `${source}\0${id}` -> { ms, title, until }; insertion order is expiry order, because the clock only moves forward
  const keyOf = (source, id) => `${String(source)}${SEP}${String(id)}`

  function dropExpired(at) {
    for (const [key, entry] of entries) {
      if (entry.until > at) break
      entries.delete(key)
    }
  }

  const cache = {
    /** Remember that this role is older than the window. `ms` is its real posted date (a number); a role without an id or a date cannot be remembered. */
    add(source, id, ms, title) {
      if (source === undefined || source === null || id === undefined || id === null || String(id) === '') return false
      if (!Number.isFinite(ms)) return false
      const at = now()
      dropExpired(at)
      const key = keyOf(source, id)
      entries.delete(key) // a role seen again moves to the back of the line, with a fresh week
      while (entries.size >= cap) entries.delete(entries.keys().next().value)
      entries.set(key, { ms, title: String(title ?? '').slice(0, TITLE_MAX), until: at + ttl })
      return true
    },
    /** { ms, title } while the role is remembered and its week is not over, else undefined. A hit renews the week. */
    get(source, id) {
      if (source === undefined || source === null || id === undefined || id === null) return undefined
      const key = keyOf(source, id)
      const entry = entries.get(key)
      if (entry === undefined) return undefined
      const at = now()
      if (entry.until <= at) { entries.delete(key); return undefined }
      entries.delete(key)
      entries.set(key, { ms: entry.ms, title: entry.title, until: at + ttl })
      return { ms: entry.ms, title: entry.title }
    },
    /** What an adapter gets in ctx: the roles of ONE company (`get(id)` and `add(id, ms, title)`), so it never needs to know the source key. */
    forSource(source) {
      return Object.freeze({
        get: id => cache.get(source, id),
        add: (id, ms, title) => cache.add(source, id, ms, title),
      })
    },
    get size() { return entries.size },
    clear() { entries.clear() },
  }
  return cache
}
