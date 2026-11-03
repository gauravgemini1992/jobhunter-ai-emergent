// What the browser says to the server about the person's own details (services/users/me-profile-route.js is the other end).
// Every call answers one of three things, so a screen never has to guess:
//   { ok: true, profile }       it worked; `profile` is the safe view (no ids)
//   { ok: false, errors }       the server read the form and refused it; `errors` is { full_name?, phone?, accept_terms?, offers?, _form? }
//   { ok: false, failed: true } the server could not be reached, took too long, or had a problem, so a screen can fail open instead of locking anyone out
//
// A request that hangs counts as a failure after a while: the welcome step must never leave someone staring at a page that
// is waiting on a reply that is not coming.
const TIMEOUT_MS = { GET: 8_000, PUT: 15_000 }

async function request(method, url, body) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS[method] || 15_000) : null
  try {
    const res = await fetch(url, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller ? controller.signal : undefined,
    })
    let data = null
    try { data = await res.json() } catch { /* not JSON */ }
    if (res.ok && data?.ok && data.profile) return { ok: true, profile: data.profile }
    if (res.status === 400 && data?.errors && typeof data.errors === 'object') return { ok: false, errors: data.errors }
    return { ok: false, failed: true }
  } catch {
    return { ok: false, failed: true }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Open the app: records the visit (throttled on the server) and says whether the welcome step is still to do. */
export const loadProfile = () => request('GET', '/api/me/profile')
/** The welcome step: { full_name, phone, accept_terms: true, offers_opt_in } */
export const saveWelcome = (form) => request('PUT', '/api/me/profile', form)
/** Settings: { full_name, phone } */
export const saveDetails = (form) => request('PUT', '/api/me/details', form)
/** Settings: the offers switch, true or false */
export const saveOffers = (offers) => request('PUT', '/api/me/consent', { offers })
