// The signed-in person's own details, behind the sign-in gate in app/api/[[...path]]/route.js (a verified session, rate limited).
// This module never decides WHO is calling: the route passes the id from the verified session as `userId`, and nothing in a request body
// is ever read as an id, an e-mail address, a plan or an admin flag. It has the same shape as services/payments/admin-billing.js.
//
//   GET /me/profile    record that the person is here (a small throttled write) and say whether the welcome step is still to do
//   PUT /me/profile    the welcome step: { full_name, phone, accept_terms: true, offers_opt_in?: true }. The number is required.
//   PUT /me/details    Settings: { full_name, phone }. The number is required, so it cannot be cleared. It never changes an agreement or the offers answer.
//   PUT /me/consent    Settings: { offers: true | false }. The offers switch, both ways, each change recorded with its time.
//
// Every answer is `{ status, body }`; the browser only ever receives the safe view (services/users/user-profile.service.js toView).
// Returns null for any other route, so the caller carries on with the rest.
import { userProfileService } from './user-profile.service.js'

const answer = (status, body) => ({ status, body })
const ROUTES = new Set(['GET /me/profile', 'PUT /me/profile', 'PUT /me/details', 'PUT /me/consent'])
const TRY_AGAIN = 'Something went wrong. Please try again.'

/** The parsed JSON body when it is a plain object; anything else (bad JSON, an array, a string) is null. */
async function bodyOf(readBody) {
  try {
    const b = await readBody()
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null
  } catch {
    return null
  }
}

/** Ask the sign-in provider who this is. Never throws: if it cannot be reached the person still gets in. */
async function whoIs(identity) {
  try {
    const i = await identity()
    return { email: i?.email ?? null, signinName: i?.signinName ?? null }
  } catch {
    return { email: null, signinName: null }
  }
}

/** The e-mail address and the name held by the sign-in provider (Clerk's user object), as far as they exist. */
export function identityFromClerkUser(user) {
  if (!user || typeof user !== 'object') return { email: null, signinName: null }
  const list = Array.isArray(user.emailAddresses) ? user.emailAddresses : []
  const email = user.primaryEmailAddress?.emailAddress
    || (user.primaryEmailAddressId ? list.find((e) => e?.id === user.primaryEmailAddressId)?.emailAddress : null)
    || list[0]?.emailAddress
    || null
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '')
  const joined = [text(user.firstName), text(user.lastName)].filter(Boolean).join(' ')
  const signinName = text(user.fullName) || joined || text(user.username) || null
  return { email: email || null, signinName }
}

export async function meProfileRoute({ route, method, readBody, userId, identity, now = new Date(), service = userProfileService } = {}) {
  const key = `${method} ${route}`
  if (!ROUTES.has(key)) return null
  if (typeof userId !== 'string' || !userId) return answer(401, { ok: false, error: 'Please sign in.' })

  if (key === 'GET /me/profile') {
    // Most page loads end here: a recent record needs no call to the sign-in provider and no write.
    const recent = await service.fresh({ userId, now })
    if (recent) return answer(200, { ok: true, profile: service.toView(recent) })
    const who = await whoIs(identity)
    return answer(200, { ok: true, profile: await service.view({ userId, email: who.email, signinName: who.signinName, now }) })
  }

  const body = await bodyOf(readBody)
  const who = await whoIs(identity)

  if (key === 'PUT /me/profile') {
    const r = await service.complete({ userId, email: who.email, signinName: who.signinName, input: body, now })
    return r.ok ? answer(200, { ok: true, profile: r.view }) : answer(400, { ok: false, errors: r.errors })
  }

  if (key === 'PUT /me/details') {
    const r = await service.updateDetails({ userId, email: who.email, signinName: who.signinName, input: body, now })
    return r.ok ? answer(200, { ok: true, profile: r.view }) : answer(400, { ok: false, errors: r.errors })
  }

  // PUT /me/consent: only a real true or false is an answer ("yes", 1 and "true" are not).
  if (!body) return answer(400, { ok: false, errors: { _form: TRY_AGAIN } })
  if (typeof body.offers !== 'boolean') return answer(400, { ok: false, errors: { offers: 'Please choose yes or no.' } })
  const profile = await service.setOffers({ userId, email: who.email, signinName: who.signinName, granted: body.offers, source: 'settings', now })
  return answer(200, { ok: true, profile })
}
