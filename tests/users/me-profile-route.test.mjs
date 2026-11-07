// The signed-in person's own routes: open the app (GET /me/profile), the welcome step (PUT /me/profile), Settings details
// (PUT /me/details) and the offers switch (PUT /me/consent). Real (throwaway) MongoDB; the sign-in provider is a stand-in.
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/me-profile-route.test.mjs   (needs the test mongod on 27018)
import { suite, dbSetup } from './_helpers.mjs'

const db = await dbSetup()
const { meProfileRoute, identityFromClerkUser } = await import('@/services/users/me-profile-route.js')
const { TERMS_VERSION } = await import('@/services/users/consent-wording.js')

const t = suite('me-profile-route')
const users = db.collection('users')
const events = db.collection('user_consent_events')
const T0 = new Date('2026-11-03T10:00:00.000Z')
const plusMin = (m) => new Date(T0.getTime() + m * 60_000)

// A stand-in for "ask the sign-in provider who this is". `calls.n` counts the questions asked.
function who(email, name) {
  const fn = async () => { fn.calls += 1; return { email, signinName: name } }
  fn.calls = 0
  return fn
}
const call = (userId, method, route, body, extra = {}) => meProfileRoute({
  route, method, userId, identity: extra.identity || who(`${userId}@example.com`, 'Sign In Name'),
  readBody: async () => { if (body === 'BROKEN') throw new SyntaxError('bad json'); return body }, now: extra.now || T0,
})

await t.test('routes that are not these are left alone', async () => {
  for (const [m, r] of [['GET', '/me/is-admin'], ['GET', '/entitlements/me'], ['PATCH', '/me/profile'], ['DELETE', '/me/profile'], ['POST', '/me/profile'], ['GET', '/me/details'], ['GET', '/me/consent'], ['GET', '/admin/users']]) {
    t.eq(await call('user_X', m, r, {}), null, `${m} ${r}`)
  }
})

await t.test('nobody signed in gets a 401 and nothing is written', async () => {
  const before = await users.countDocuments({})
  const r = await meProfileRoute({ route: '/me/profile', method: 'GET', userId: null, identity: who('x@example.com'), readBody: async () => ({}) })
  t.eq(r.status, 401)
  t.eq(await users.countDocuments({}), before)
})

await t.test('opening the app the first time makes the record and says the welcome step is still to do', async () => {
  const r = await call('user_NEW', 'GET', '/me/profile')
  t.eq(r.status, 200)
  t.eq(r.body.ok, true)
  t.eq(r.body.profile.needs_welcome, true)
  t.eq(r.body.profile.name_suggestion, 'Sign In Name', 'the form can be pre-filled with the name the sign-in provider holds')
  t.eq(r.body.profile.full_name, null, 'but it is not recorded as the person\'s confirmed name')
  t.eq(r.body.profile.email, 'user_new@example.com')
  t.eq(await users.countDocuments({ clerk_id: 'user_NEW' }), 1)
})

await t.test('what comes back is the safe view only: no ids, no internals', async () => {
  const r = await call('user_NEW', 'GET', '/me/profile')
  t.eq(Object.keys(r.body).sort(), ['ok', 'profile'])
  t.eq(Object.keys(r.body.profile).sort(), ['email', 'first_seen_at', 'full_name', 'last_seen_at', 'name_suggestion', 'needs_welcome', 'offers', 'phone', 'terms'])
  const text = JSON.stringify(r.body)
  t.ok(!text.includes('clerk_id') && !text.includes('_id') && !text.includes('visit_count') && !text.includes('source'))
})

await t.test('opening the app again soon after does not ask the sign-in provider again', async () => {
  const idn = who('user_quick@example.com', 'Quick Q')
  await call('user_QUICK', 'GET', '/me/profile', {}, { identity: idn })
  t.eq(idn.calls, 1)
  await call('user_QUICK', 'GET', '/me/profile', {}, { identity: idn, now: plusMin(5) })
  await call('user_QUICK', 'GET', '/me/profile', {}, { identity: idn, now: plusMin(9) })
  t.eq(idn.calls, 1, 'still one question after three page loads')
  await call('user_QUICK', 'GET', '/me/profile', {}, { identity: idn, now: plusMin(12) })
  t.eq(idn.calls, 2, 'after ten minutes it asks again')
})

await t.test('if the sign-in provider cannot be reached the person still gets in, with a record that has no e-mail yet', async () => {
  const broken = async () => { throw new Error('clerk is down') }
  const r = await call('user_NOPROVIDER', 'GET', '/me/profile', {}, { identity: broken })
  t.eq(r.status, 200)
  t.eq(r.body.profile.email, null)
  t.eq(await users.countDocuments({ clerk_id: 'user_NOPROVIDER' }), 1)
  // and the missing e-mail is filled in on the next visit, once the provider answers
  await call('user_NOPROVIDER', 'GET', '/me/profile', {}, { identity: who('later@example.com', null), now: plusMin(1) })
  t.eq((await users.findOne({ clerk_id: 'user_NOPROVIDER' })).email, 'later@example.com')
})

await t.test('the welcome step saves the name, the number, the agreement and the offers answer, and the person is then let through', async () => {
  await call('user_WEL', 'GET', '/me/profile')
  const r = await call('user_WEL', 'PUT', '/me/profile', { full_name: '  Aarav   Shah ', phone: '98765 43210', accept_terms: true, offers_opt_in: false })
  t.eq(r.status, 200)
  t.eq(r.body.profile.needs_welcome, false)
  t.eq(r.body.profile.full_name, 'Aarav Shah')
  t.eq(r.body.profile.phone, '+919876543210')
  t.eq(r.body.profile.terms.accepted, true)
  t.eq(r.body.profile.terms.version, TERMS_VERSION)
  t.eq(r.body.profile.offers.granted, false)
  const d = await users.findOne({ clerk_id: 'user_WEL' })
  t.eq(d.full_name, 'Aarav Shah')
  t.ok(d.profile_completed_at)
  const again = await call('user_WEL', 'GET', '/me/profile', {}, { now: plusMin(1) })
  t.eq(again.body.profile.needs_welcome, false)
})

await t.test('the offers box is only on when the form says exactly true', async () => {
  for (const [id, v, expected] of [['user_O1', true, true], ['user_O2', 'true', false], ['user_O3', 1, false], ['user_O4', 'on', false], ['user_O5', undefined, false], ['user_O6', null, false]]) {
    await call(id, 'GET', '/me/profile')
    const r = await call(id, 'PUT', '/me/profile', { full_name: 'Test Person', phone: '98765 43210', accept_terms: true, offers_opt_in: v })
    t.eq(r.status, 200)
    t.eq(r.body.profile.offers.granted, expected, `offers_opt_in ${JSON.stringify(v)}`)
  }
})

await t.test('without the Terms tick, or with a bad name or number, nothing is saved and every problem is reported together', async () => {
  await call('user_BAD', 'GET', '/me/profile')
  const r = await call('user_BAD', 'PUT', '/me/profile', { full_name: '=cmd', phone: '123', accept_terms: false })
  t.eq(r.status, 400)
  t.eq(r.body.ok, false)
  t.eq(Object.keys(r.body.errors).sort(), ['accept_terms', 'full_name', 'phone'])
  const d = await users.findOne({ clerk_id: 'user_BAD' })
  t.eq(d.full_name, null)
  t.eq(d.terms, null)
  t.eq(await events.countDocuments({ clerk_id: 'user_BAD' }), 0)
  const r2 = await call('user_BAD', 'PUT', '/me/profile', { full_name: 'Fine Name', phone: '98765 43210', accept_terms: 'yes' })
  t.eq(r2.status, 400, 'a string "yes" is not a tick')
  t.ok(r2.body.errors.accept_terms)
})

await t.test('the mobile number is required: the welcome step refuses it missing, says so under the number, and saves nothing', async () => {
  await call('user_NOPHONE', 'GET', '/me/profile')
  for (const missing of [undefined, null, '', '  ']) {
    const r = await call('user_NOPHONE', 'PUT', '/me/profile', { full_name: 'No Phone', phone: missing, accept_terms: true, offers_opt_in: true })
    t.eq(r.status, 400, JSON.stringify(missing))
    t.eq(r.body.ok, false)
    t.eq(Object.keys(r.body.errors), ['phone'], 'only the number is reported')
    t.ok(/mobile number/i.test(r.body.errors.phone), 'the message names the number')
  }
  const d = await users.findOne({ clerk_id: 'user_NOPHONE' })
  t.eq(d.full_name, null)
  t.eq(d.phone, null)
  t.eq(d.terms, null)
  t.eq(await events.countDocuments({ clerk_id: 'user_NOPHONE' }), 0)
  const view = await call('user_NOPHONE', 'GET', '/me/profile', {}, { now: plusMin(1) })
  t.eq(view.body.profile.needs_welcome, true, 'the welcome step is still owed')
})

await t.test('a person recorded before the number was required is sent back to the welcome step once, with the name filled in', async () => {
  await call('user_PRE', 'GET', '/me/profile')
  await users.updateOne({ clerk_id: 'user_PRE' }, { $set: { full_name: 'Pre Number', terms: { version: TERMS_VERSION, accepted_at: T0.toISOString() }, profile_completed_at: T0.toISOString() } })
  const seen = await call('user_PRE', 'GET', '/me/profile', {}, { now: plusMin(1) })
  t.eq(seen.body.profile.needs_welcome, true)
  t.eq(seen.body.profile.full_name, 'Pre Number')
  t.eq(seen.body.profile.phone, null)
  const done = await call('user_PRE', 'PUT', '/me/profile', { full_name: 'Pre Number', phone: '98765 43210', accept_terms: true }, { now: plusMin(2) })
  t.eq(done.status, 200)
  t.eq(done.body.profile.needs_welcome, false)
  const later = await call('user_PRE', 'GET', '/me/profile', {}, { now: plusMin(3) })
  t.eq(later.body.profile.needs_welcome, false, 'and not asked again')
})

await t.test('a body that is not valid JSON is a 400, not a crash', async () => {
  for (const [m, route] of [['PUT', '/me/profile'], ['PUT', '/me/details'], ['PUT', '/me/consent']]) {
    const r = await call('user_BAD', m, route, 'BROKEN')
    t.eq(r.status, 400, `${m} ${route}`)
    t.eq(r.body.ok, false)
  }
})

await t.test('a person can only ever change their own record, whatever ids the request carries', async () => {
  await call('user_VICTIM', 'GET', '/me/profile')
  await call('user_VICTIM', 'PUT', '/me/profile', { full_name: 'Vicky Victim', phone: '98765 43210', accept_terms: true })
  await call('user_MALLORY', 'GET', '/me/profile')
  const sneaky = { userId: 'user_VICTIM', user_id: 'user_VICTIM', clerk_id: 'user_VICTIM', id: 'user_VICTIM', is_admin: true, tier: 'premium', email: 'victim@example.com', full_name: 'Mallory', phone: '91234 56789', accept_terms: true, offers_opt_in: true }
  for (const [method, route] of [['PUT', '/me/profile'], ['PUT', '/me/details'], ['PUT', '/me/consent']]) {
    await call('user_MALLORY', method, route, { ...sneaky, offers: true })
  }
  const victim = await users.findOne({ clerk_id: 'user_VICTIM' })
  t.eq(victim.full_name, 'Vicky Victim')
  t.eq(victim.offers_consent.granted, false)
  t.eq(victim.email, 'user_victim@example.com')
  const mallory = await users.findOne({ clerk_id: 'user_MALLORY' })
  t.eq(mallory.full_name, 'Mallory')
  t.eq(mallory.email, 'user_mallory@example.com', 'the e-mail comes from the sign-in provider, not from the request')
  t.ok(!('tier' in mallory) && !('is_admin' in mallory), 'no extra fields are stored from the body')
})

await t.test('Settings can change the name and number but never clear the number, and never touch any agreement or answer', async () => {
  await call('user_SET', 'GET', '/me/profile')
  await call('user_SET', 'PUT', '/me/profile', { full_name: 'Sam Settings', phone: '+919876543210', accept_terms: true, offers_opt_in: true })
  const before = await users.findOne({ clerk_id: 'user_SET' })
  const r = await call('user_SET', 'PUT', '/me/details', { full_name: 'Samuel Settings', phone: '+44 7911 123456', accept_terms: false, offers_opt_in: false }, { now: plusMin(30) })
  t.eq(r.status, 200)
  t.eq(r.body.profile.full_name, 'Samuel Settings')
  t.eq(r.body.profile.phone, '+447911123456')
  const after = await users.findOne({ clerk_id: 'user_SET' })
  t.eq(after.terms, before.terms, 'the agreement is untouched')
  t.eq(after.offers_consent, before.offers_consent, 'the offers answer is untouched')
  for (const cleared of ['', '   ', null, undefined]) {
    const gone = await call('user_SET', 'PUT', '/me/details', { full_name: 'Samuel Settings', phone: cleared }, { now: plusMin(31) })
    t.eq(gone.status, 400, `${JSON.stringify(cleared)}: the number is required, so it cannot be cleared`)
    t.eq(Object.keys(gone.body.errors), ['phone'])
  }
  t.eq((await users.findOne({ clerk_id: 'user_SET' })).phone, '+447911123456', 'the number is still there')
  const bad = await call('user_SET', 'PUT', '/me/details', { full_name: '', phone: 'abc' })
  t.eq(bad.status, 400)
  t.eq(Object.keys(bad.body.errors).sort(), ['full_name', 'phone'])
  t.eq((await users.findOne({ clerk_id: 'user_SET' })).full_name, 'Samuel Settings', 'a refused change leaves the record as it was')
})

await t.test('the offers switch turns e-mail on and off, each change with its own time, and refuses anything that is not a real true or false', async () => {
  await call('user_SW', 'GET', '/me/profile')
  await call('user_SW', 'PUT', '/me/profile', { full_name: 'Switch Person', phone: '98765 43210', accept_terms: true, offers_opt_in: true })
  const off = await call('user_SW', 'PUT', '/me/consent', { offers: false }, { now: plusMin(60) })
  t.eq(off.status, 200)
  t.eq(off.body.profile.offers.granted, false)
  t.eq(off.body.profile.offers.at, plusMin(60).toISOString())
  const on = await call('user_SW', 'PUT', '/me/consent', { offers: true }, { now: plusMin(120) })
  t.eq(on.body.profile.offers.granted, true)
  const rows = await events.find({ clerk_id: 'user_SW', kind: 'offers' }).sort({ at: 1 }).toArray()
  t.eq(rows.map((x) => x.granted), [true, false, true], 'welcome yes, Settings off, Settings on')
  for (const bad of ['true', 'yes', 1, 0, null, undefined, {}, []]) {
    const r = await call('user_SW', 'PUT', '/me/consent', { offers: bad })
    t.eq(r.status, 400, JSON.stringify(bad))
    t.ok(r.body.errors.offers)
  }
  t.eq((await users.findOne({ clerk_id: 'user_SW' })).offers_consent.granted, true, 'refused answers change nothing')
})

await t.test('pressing the offers switch to the state it is already in does not log a second change', async () => {
  await call('user_SW2', 'GET', '/me/profile')
  await call('user_SW2', 'PUT', '/me/consent', { offers: true }, { now: plusMin(1) })
  await call('user_SW2', 'PUT', '/me/consent', { offers: true }, { now: plusMin(2) })
  t.eq(await events.countDocuments({ clerk_id: 'user_SW2', kind: 'offers' }), 1)
})

await t.test('identityFromClerkUser reads the primary e-mail and the name from the sign-in provider\'s user', () => {
  t.eq(identityFromClerkUser(null), { email: null, signinName: null })
  t.eq(identityFromClerkUser({ firstName: 'Test', lastName: 'User', emailAddresses: [{ emailAddress: 'test@example.com' }] }), { email: 'test@example.com', signinName: 'Test User' })
  t.eq(identityFromClerkUser({ fullName: 'Full Name', primaryEmailAddress: { emailAddress: 'p@example.com' }, emailAddresses: [{ emailAddress: 'other@example.com' }] }), { email: 'p@example.com', signinName: 'Full Name' })
  t.eq(identityFromClerkUser({ primaryEmailAddressId: 'e2', emailAddresses: [{ id: 'e1', emailAddress: 'one@example.com' }, { id: 'e2', emailAddress: 'two@example.com' }] }).email, 'two@example.com')
  t.eq(identityFromClerkUser({ firstName: 'Solo', lastName: null, emailAddresses: [] }), { email: null, signinName: 'Solo' })
  t.eq(identityFromClerkUser({ username: 'someone', emailAddresses: [] }).signinName, 'someone')
})

await t.done()
