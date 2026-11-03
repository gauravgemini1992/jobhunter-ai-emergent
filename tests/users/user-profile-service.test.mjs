// The user record: written when a person signs in, completed by the welcome step, changed from Settings. Real (throwaway) MongoDB.
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/user-profile-service.test.mjs   (needs the test mongod on 27018)
import { suite, dbSetup } from './_helpers.mjs'

const db = await dbSetup()
const { userProfileService: svc, TOUCH_WRITE_EVERY_MS, VISIT_GAP_MS } = await import('@/services/users/user-profile.service.js')
const { TERMS_VERSION, OFFERS_WORDING_VERSION } = await import('@/services/users/consent-wording.js')

const t = suite('user-profile-service')
const users = db.collection('users')
const events = db.collection('user_consent_events')
const at = (iso) => new Date(iso)
const T0 = '2026-11-03T10:00:00.000Z'
const plusMin = (iso, m) => new Date(new Date(iso).getTime() + m * 60_000)

await t.test('the first sign-in makes exactly one record with the e-mail in lower case, one visit, no name and offers off', async () => {
  const doc = await svc.touch({ userId: 'user_A', email: 'Aarav.Shah@Example.COM', now: at(T0) })
  t.eq(await users.countDocuments({ clerk_id: 'user_A' }), 1)
  t.eq(doc.email, 'aarav.shah@example.com')
  t.eq(doc.clerk_id, 'user_A')
  t.eq(doc.visit_count, 1)
  t.eq(doc.first_seen_at, T0)
  t.eq(doc.last_seen_at, T0)
  t.eq(doc.createdAt, T0, 'the Operations Center reads createdAt')
  t.eq(doc.full_name, null)
  t.eq(doc.phone, null)
  t.eq(doc.terms, null)
  t.eq(doc.offers_consent.granted, false)
  t.eq(doc.offers_consent.at, null)
})

await t.test('coming back within ten minutes writes nothing', async () => {
  const before = await users.findOne({ clerk_id: 'user_A' })
  await svc.touch({ userId: 'user_A', email: 'aarav.shah@example.com', now: plusMin(T0, 9) })
  const after = await users.findOne({ clerk_id: 'user_A' })
  t.eq(after.last_seen_at, before.last_seen_at)
  t.eq(after.visit_count, 1)
  t.eq(TOUCH_WRITE_EVERY_MS, 10 * 60_000)
})

await t.test('after ten minutes the last-seen time moves but it is still the same visit; after half an hour of quiet it is a new visit', async () => {
  await svc.touch({ userId: 'user_A', email: 'aarav.shah@example.com', now: plusMin(T0, 11) })
  let d = await users.findOne({ clerk_id: 'user_A' })
  t.eq(d.last_seen_at, plusMin(T0, 11).toISOString())
  t.eq(d.visit_count, 1)
  await svc.touch({ userId: 'user_A', email: 'aarav.shah@example.com', now: plusMin(T0, 11 + 31) })
  d = await users.findOne({ clerk_id: 'user_A' })
  t.eq(d.visit_count, 2)
  t.eq(d.first_seen_at, T0, 'the first-seen time never changes')
  t.eq(VISIT_GAP_MS, 30 * 60_000)
})

await t.test('ten sign-ins at the very same moment still make one record', async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => svc.touch({ userId: 'user_RACE', email: 'race@example.com', now: at(T0) })))
  t.eq(results.length, 10)
  t.eq(await users.countDocuments({ clerk_id: 'user_RACE' }), 1)
  t.eq((await users.findOne({ clerk_id: 'user_RACE' })).visit_count, 1)
})

await t.test('the name the sign-in provider holds is kept apart; it never becomes the confirmed name', async () => {
  const doc = await svc.touch({ userId: 'user_B', email: 'b@example.com', signinName: 'Bhavna Rao', now: at(T0) })
  t.eq(doc.signin_name, 'Bhavna Rao')
  t.eq(doc.full_name, null)
  const view = svc.toView(doc)
  t.eq(view.needs_welcome, true)
  t.eq(view.name_suggestion, 'Bhavna Rao', 'the form is pre-filled with it so it is one tap to confirm')
})

await t.test('a changed e-mail address is picked up the next time', async () => {
  await svc.touch({ userId: 'user_B', email: 'NEW@example.com', now: plusMin(T0, 1) })
  t.eq((await users.findOne({ clerk_id: 'user_B' })).email, 'new@example.com')
})

await t.test('the welcome step saves the name, the number, the agreement and the offers answer, each with a time and version', async () => {
  const when = plusMin(T0, 5)
  const r = await svc.complete({ userId: 'user_B', email: 'new@example.com', input: { full_name: ' Bhavna  Rao ', phone: '98765 43210', accept_terms: true, offers_opt_in: false }, now: when })
  t.eq(r.ok, true)
  const d = await users.findOne({ clerk_id: 'user_B' })
  t.eq(d.full_name, 'Bhavna Rao')
  t.eq(d.phone, '+919876543210')
  t.eq(d.terms, { version: TERMS_VERSION, accepted_at: when.toISOString() })
  t.eq(d.offers_consent, { granted: false, at: when.toISOString(), wording_version: OFFERS_WORDING_VERSION, source: 'welcome' })
  t.eq(d.profile_completed_at, when.toISOString())
  t.eq(r.view.needs_welcome, false)
  const ev = await events.find({ clerk_id: 'user_B' }).sort({ at: 1 }).toArray()
  t.eq(ev.map((e) => [e.kind, e.granted, e.version, e.source]), [['terms', true, TERMS_VERSION, 'welcome'], ['offers', false, OFFERS_WORDING_VERSION, 'welcome']])
})

await t.test('saying yes to offers is recorded as yes, with the wording version', async () => {
  const when = plusMin(T0, 6)
  const r = await svc.complete({ userId: 'user_C', email: 'c@example.com', input: { full_name: 'Chitra Nair', phone: '', accept_terms: true, offers_opt_in: true }, now: when })
  t.eq(r.ok, true)
  const d = await users.findOne({ clerk_id: 'user_C' })
  t.eq(d.offers_consent, { granted: true, at: when.toISOString(), wording_version: OFFERS_WORDING_VERSION, source: 'welcome' })
  t.eq(d.phone, null)
})

await t.test('a form with a mistake saves nothing and says which field to fix', async () => {
  const before = await users.findOne({ clerk_id: 'user_D' })
  t.eq(before, null)
  const r = await svc.complete({ userId: 'user_D', email: 'd@example.com', input: { full_name: 'D', phone: '12', accept_terms: true }, now: at(T0) })
  t.eq(r.ok, false)
  t.eq(Object.keys(r.errors).sort(), ['full_name', 'phone'])
  const d = await users.findOne({ clerk_id: 'user_D' })
  t.eq(d?.full_name ?? null, null)
  t.eq(d?.terms ?? null, null)
  t.eq(await events.countDocuments({ clerk_id: 'user_D' }), 0)
})

await t.test('without the terms tick nothing is saved, even with a good name', async () => {
  const r = await svc.complete({ userId: 'user_D', email: 'd@example.com', input: { full_name: 'Dev Malhotra', accept_terms: false }, now: at(T0) })
  t.eq(r.ok, false)
  t.ok(r.errors.accept_terms)
  const d = await users.findOne({ clerk_id: 'user_D' })
  t.eq(d?.full_name ?? null, null)
  t.eq(d?.terms ?? null, null)
})

await t.test('pressing Continue twice does not write the agreement twice', async () => {
  const input = { full_name: 'Esha Verma', accept_terms: true, offers_opt_in: true }
  await svc.complete({ userId: 'user_E', email: 'e@example.com', input, now: at(T0) })
  await svc.complete({ userId: 'user_E', email: 'e@example.com', input, now: plusMin(T0, 1) })
  const ev = await events.find({ clerk_id: 'user_E' }).toArray()
  t.eq(ev.filter((e) => e.kind === 'terms').length, 1)
  t.eq(ev.filter((e) => e.kind === 'offers').length, 1)
  const d = await users.findOne({ clerk_id: 'user_E' })
  t.eq(d.terms.accepted_at, T0, 'the first time stays')
})

await t.test('when the Terms are updated, the person is asked again, with their name already filled in', async () => {
  await users.updateOne({ clerk_id: 'user_E' }, { $set: { 'terms.version': '2026-01-01' } })
  const doc = await svc.touch({ userId: 'user_E', email: 'e@example.com', now: plusMin(T0, 2) })
  const view = svc.toView(doc)
  t.eq(view.needs_welcome, true)
  t.eq(view.full_name, 'Esha Verma')
  t.eq(view.terms.accepted, false)
  t.eq(view.offers.granted, true, 'their offers answer is shown as it stands, not reset')
  const r = await svc.complete({ userId: 'user_E', email: 'e@example.com', input: { full_name: 'Esha Verma', accept_terms: true, offers_opt_in: true }, now: plusMin(T0, 3) })
  t.eq(r.view.needs_welcome, false)
  t.eq((await events.find({ clerk_id: 'user_E', kind: 'terms' }).toArray()).length, 2, 'the new agreement is a second entry')
  t.eq((await events.find({ clerk_id: 'user_E', kind: 'offers' }).toArray()).length, 1, 'an unchanged offers answer is not logged again')
})

await t.test('turning offers off in Settings is recorded with its own time, and the old yes stays in the history', async () => {
  const when = plusMin(T0, 20)
  const view = await svc.setOffers({ userId: 'user_C', email: 'c@example.com', granted: false, source: 'settings', now: when })
  t.eq(view.offers.granted, false)
  const d = await users.findOne({ clerk_id: 'user_C' })
  t.eq(d.offers_consent, { granted: false, at: when.toISOString(), wording_version: OFFERS_WORDING_VERSION, source: 'settings' })
  const hist = await svc.consentHistory('user_C')
  t.eq(hist.filter((h) => h.kind === 'offers').map((h) => [h.granted, h.source]), [[true, 'welcome'], [false, 'settings']])
})

await t.test('turning it off again changes nothing, and turning it back on is a new entry', async () => {
  const before = await events.countDocuments({ clerk_id: 'user_C' })
  await svc.setOffers({ userId: 'user_C', email: 'c@example.com', granted: false, now: plusMin(T0, 21) })
  t.eq(await events.countDocuments({ clerk_id: 'user_C' }), before)
  const view = await svc.setOffers({ userId: 'user_C', email: 'c@example.com', granted: true, now: plusMin(T0, 22) })
  t.eq(view.offers.granted, true)
  t.eq(await events.countDocuments({ clerk_id: 'user_C' }), before + 1)
})

await t.test('only a real true or false is accepted for the offers answer', async () => {
  for (const bad of ['true', 1, null, undefined, 'on']) await t.rejects(() => svc.setOffers({ userId: 'user_C', email: 'c@example.com', granted: bad, now: at(T0) }), `${bad} should be refused`)
})

await t.test('a person who never opened the welcome step can still switch offers off, and it is recorded', async () => {
  const view = await svc.setOffers({ userId: 'user_F', email: 'f@example.com', granted: false, now: at(T0) })
  t.eq(view.offers.granted, false)
  t.eq(await users.countDocuments({ clerk_id: 'user_F' }), 1)
})

await t.test('the Settings card changes the name and the number but never the agreement or the offers answer', async () => {
  const before = await users.findOne({ clerk_id: 'user_C' })
  const r = await svc.updateDetails({ userId: 'user_C', email: 'c@example.com', input: { full_name: 'Chitra Nair-Iyer', phone: '+44 7911 123456', accept_terms: false, offers_opt_in: false }, now: plusMin(T0, 30) })
  t.eq(r.ok, true)
  const d = await users.findOne({ clerk_id: 'user_C' })
  t.eq(d.full_name, 'Chitra Nair-Iyer')
  t.eq(d.phone, '+447911123456')
  t.eq(d.offers_consent, before.offers_consent)
  t.eq(d.terms, before.terms)
  const cleared = await svc.updateDetails({ userId: 'user_C', email: 'c@example.com', input: { full_name: 'Chitra Nair-Iyer', phone: '' }, now: plusMin(T0, 31) })
  t.eq(cleared.ok, true)
  t.eq((await users.findOne({ clerk_id: 'user_C' })).phone, null)
  const bad = await svc.updateDetails({ userId: 'user_C', email: 'c@example.com', input: { full_name: '=cmd', phone: '' }, now: plusMin(T0, 32) })
  t.eq(bad.ok, false)
  t.eq((await users.findOne({ clerk_id: 'user_C' })).full_name, 'Chitra Nair-Iyer')
})

await t.test('one person cannot change another: every call acts on the id it is given and a body cannot name someone else', async () => {
  const before = await users.findOne({ clerk_id: 'user_B' })
  await svc.complete({ userId: 'user_G', email: 'g@example.com', input: { full_name: 'Gita Sen', accept_terms: true, userId: 'user_B', clerk_id: 'user_B' }, now: plusMin(T0, 40) })
  const after = await users.findOne({ clerk_id: 'user_B' })
  t.eq(after.full_name, before.full_name)
  t.eq((await users.findOne({ clerk_id: 'user_G' })).full_name, 'Gita Sen')
})

await t.test('the view the browser receives has only what the person needs to see', async () => {
  const view = await svc.view({ userId: 'user_C', email: 'c@example.com', now: plusMin(T0, 60) })
  t.eq(Object.keys(view).sort(), ['email', 'first_seen_at', 'full_name', 'last_seen_at', 'name_suggestion', 'needs_welcome', 'offers', 'phone', 'terms'])
  t.eq(Object.keys(view.offers).sort(), ['at', 'granted', 'wording_version'])
  t.eq(Object.keys(view.terms).sort(), ['accepted', 'accepted_at', 'current_version', 'version'])
  t.ok(!JSON.stringify(view).includes('_id'))
})

await t.test('the same person is one record even when e-mails differ in case', async () => {
  await svc.touch({ userId: 'user_H', email: 'H@Example.com', now: at(T0) })
  await svc.touch({ userId: 'user_H', email: 'h@example.com', now: plusMin(T0, 15) })
  t.eq(await users.countDocuments({ clerk_id: 'user_H' }), 1)
})

await t.test('the record is found by sign-in id through a unique index', async () => {
  const idx = await users.indexes()
  const unique = idx.find((i) => i.unique && i.key && i.key.clerk_id === 1)
  t.ok(unique, 'a unique index on clerk_id')
})

await t.test('a missing id or e-mail never creates a half-empty record', async () => {
  const before = await users.countDocuments({})
  await t.rejects(() => svc.touch({ userId: '', email: 'x@example.com', now: at(T0) }), 'no id')
  await t.rejects(() => svc.touch({ userId: undefined, email: 'x@example.com', now: at(T0) }), 'no id')
  t.eq(await users.countDocuments({}), before)
  const doc = await svc.touch({ userId: 'user_NOEMAIL', email: undefined, now: at(T0) })
  t.eq(doc.email, null, 'a person without a usable e-mail is still recorded, with none')
})

await t.test('fresh() hands back the record only when it was written in the last ten minutes and has an e-mail', async () => {
  await svc.touch({ userId: 'user_FRESH', email: 'fresh@example.com', now: at(T0) })
  t.ok(await svc.fresh({ userId: 'user_FRESH', now: plusMin(T0, 9) }), 'nine minutes later it is still fresh')
  t.eq(await svc.fresh({ userId: 'user_FRESH', now: plusMin(T0, 10) }), null, 'ten minutes later it is due for a new write')
  t.eq(await svc.fresh({ userId: 'user_NEVER_SEEN', now: at(T0) }), null, 'a stranger has no record')
  t.eq(await svc.fresh({ userId: '', now: at(T0) }), null, 'no id, no record')
  await svc.touch({ userId: 'user_FRESH_NOMAIL', email: undefined, now: at(T0) })
  t.eq(await svc.fresh({ userId: 'user_FRESH_NOMAIL', now: plusMin(T0, 1) }), null, 'a record with no e-mail asks the sign-in provider again')
})

await t.done()
