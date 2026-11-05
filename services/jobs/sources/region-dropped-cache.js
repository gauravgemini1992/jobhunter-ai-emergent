// Nov 2026 -- a short memory of the roles the region rule dropped AFTER their detail call.
//
// WHY. The two connectors that page a whole careers list (Workday, SmartRecruiters) pay one detail call per role, and those calls are the
// expensive part of a pull (a budget of 150 per company and 2,500 per run). A role whose LIST entry already names another country is
// skipped before its detail call (job-region-policy.js). But some list entries cannot be judged -- "2 Locations", an unreadable name
// ("Hinjewadi Phase 2") -- so the adapter has to fetch the role, and only then does the service see the real place and drop it. A role
// that is dropped is never stored, so the next pull does not know it and fetches it again, and again, every hour: the same roles eat the
// per-company and per-run budgets, the pull stays "partial" (so the closure rule never runs for that company), they use storage-guard
// reservations, and real roles listed after them are never reached.
//
// WHAT. When the service drops a role after its detail call it writes the role here (source + role id). The adapters ask before each detail
// call and treat a remembered role exactly like a role whose list entry says "another country": no detail call, no budget, not stored, not
// refreshed, still counted as listed (so the board's size, and the closure rule's sanity checks, are unchanged).
//
// HOW LONG. 24 hours, then the role is fetched once more: an employer may edit a role's place, and a name that was missing from
// job-region-places.js may have been added. A restart (every deploy) empties it, which costs one extra round of detail calls, once.
// It lives in the memory of the web process and never touches the database. At most 20,000 roles are held (about 2-3 MB); when it is full
// the oldest entries go first, which is also the order in which they expire.
//
// Pure: no I/O, no timers; the clock is injected so a test can move it.

export const DROPPED_ROLE_TTL_MS = 24 * 60 * 60 * 1000
export const DROPPED_ROLE_MAX = 20_000

const SEP = '\u0000'

export function createDroppedRoleCache({ ttlMs = DROPPED_ROLE_TTL_MS, max = DROPPED_ROLE_MAX, now = Date.now } = {}) {
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DROPPED_ROLE_TTL_MS
  const cap = Number.isFinite(max) && max >= 1 ? Math.floor(max) : DROPPED_ROLE_MAX
  const expiresAt = new Map() // `${source}\0${id}` -> ms; insertion order is expiry order, because the clock only moves forward
  const keyOf = (source, id) => `${String(source)}${SEP}${String(id)}`

  function dropExpired(at) {
    for (const [key, until] of expiresAt) {
      if (until > at) break
      expiresAt.delete(key)
    }
  }

  const cache = {
    /** Remember that this role was dropped after its detail call. A role without an id cannot be remembered (nothing to look it up by). */
    add(source, id) {
      if (source === undefined || source === null || id === undefined || id === null || String(id) === '') return false
      const at = now()
      dropExpired(at)
      const key = keyOf(source, id)
      expiresAt.delete(key) // a role seen again moves to the back of the line, with a fresh 24 hours
      while (expiresAt.size >= cap) expiresAt.delete(expiresAt.keys().next().value)
      expiresAt.set(key, at + ttl)
      return true
    },
    /** true while the role is remembered and its 24 hours are not over. */
    has(source, id) {
      if (source === undefined || source === null || id === undefined || id === null) return false
      const key = keyOf(source, id)
      const until = expiresAt.get(key)
      if (until === undefined) return false
      if (until <= now()) { expiresAt.delete(key); return false }
      return true
    },
    /** What an adapter gets in ctx: the roles of ONE company (`has(id)`), so it never needs to know the source key. */
    forSource(source) {
      return Object.freeze({ has: id => cache.has(source, id) })
    },
    get size() { return expiresAt.size },
    clear() { expiresAt.clear() },
  }
  return cache
}
