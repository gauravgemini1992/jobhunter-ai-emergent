// What the public Status page (app/status/page.jsx) may truthfully say.
//
// THE PROBLEM. The page used to show fourteen fixed rows ("Operational" for the web application, Clerk, MongoDB, six
// "intelligence engines" and the AI providers), a banner "All systems operational" stamped with the time the page was
// rendered, the title "Live status for every service", and "No incidents reported" for the last 90 days. Nothing checked any of
// it: during an outage the rows would still have said Operational, and a visitor (or a payment reviewer) reading a "live"
// status page has every right to believe what it says.
//
// THE RULE. The page says only what it has just checked. Two things can be checked cheaply and honestly:
//   - the web application: the page itself was rendered by it, so it answers;
//   - the database: a ping answered within DATABASE_TIMEOUT_MS.
// Everything else (sign-in, the AI providers, the individual tools) is said in words as "not monitored separately yet".
//
// COST. The check is cached for CACHE_MS and shared: a crowd opening the page costs one ping, not one each, and a hung
// database costs one wait of DATABASE_TIMEOUT_MS, not one per visitor. checkSite() never throws and never returns the
// driver's error text (a connection error can echo part of a connection string); a failure is just 'unavailable'.

export const DATABASE_TIMEOUT_MS = 2000
export const CACHE_MS = 30 * 1000

let cached = null // { at, value }
let inflight = null

/** For the tests: forget the cached answer and any check in flight. */
export function resetSiteStatusCache() {
  cached = null
  inflight = null
}

async function pingWithin(ping, timeoutMs) {
  let timer
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs) })
  try {
    await Promise.race([Promise.resolve().then(ping), timeout])
    return 'operational'
  } catch {
    return 'unavailable'
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {{ ping: () => Promise<unknown>, now?: () => number, timeoutMs?: number, cacheMs?: number }} opts
 *   ping: resolves when the database answers, rejects when it does not.
 * @returns {Promise<{ checked_at: string, web: 'operational', database: 'operational' | 'unavailable' }>}
 */
export async function checkSite({ ping, now = Date.now, timeoutMs = DATABASE_TIMEOUT_MS, cacheMs = CACHE_MS } = {}) {
  const t = now()
  if (cached && t - cached.at >= 0 && t - cached.at < cacheMs) return cached.value
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const database = typeof ping === 'function' ? await pingWithin(ping, timeoutMs) : 'unavailable'
      const at = now()
      const value = { checked_at: new Date(at).toISOString(), web: 'operational', database }
      cached = { at, value }
      return value
    } finally {
      inflight = null
    }
  })()
  return inflight
}
