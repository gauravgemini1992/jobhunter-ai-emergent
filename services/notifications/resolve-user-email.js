// v3.1.9 — Notifications & Reminders Delivery.
//
// Isolated on purpose: this is the ONE place that calls Clerk's backend API
// to look up an arbitrary user's email address OUTSIDE of a live request.
// Every other Clerk touch-point in this repo (currentUser(), auth()) reads
// from the current request's session — the reminder processor runs as a
// CRON_SECRET-gated background job with no incoming Clerk-authenticated
// request to read from, so it needs a genuine backend user lookup instead.
//
// Kept separate from email-delivery.service.js so that service's retry /
// state-machine logic can be unit-tested with a fake resolver, independent
// of real Clerk connectivity. This sandbox's own .env has empty Clerk keys
// (same as every other phase in this engagement) so the SUCCESS path here
// cannot be live-verified against a real Clerk backend — but the FAILURE
// path (no keys / lookup fails) can be, and is exactly what this function
// is designed to degrade through safely: see smoke-test-resolve-user-
// email.mjs, which runs for real against this sandbox's empty Clerk config.
//
// Fails closed: ANY problem here (missing keys, network error, unknown
// user, an unexpected response shape, a future Clerk SDK shape change)
// resolves to null — never throws. The caller treats null exactly like "no
// address on file" and honestly records the notification's email state as
// not_configured, never a fabricated send.
export async function resolveUserEmail(userId) {
  if (!userId || typeof userId !== 'string' || userId === '*') return null
  try {
    const { clerkClient } = await import('@clerk/nextjs/server')
    // Clerk v6's clerkClient is an async function; hedge defensively in
    // case a future/older SDK shape exports it as a plain client object.
    const client = typeof clerkClient === 'function' ? await clerkClient() : clerkClient
    if (!client?.users?.getUser) return null
    const user = await client.users.getUser(userId)
    const primary = user?.emailAddresses?.find(e => e.id === user.primaryEmailAddressId)
    return primary?.emailAddress || user?.emailAddresses?.[0]?.emailAddress || null
  } catch {
    return null
  }
}
