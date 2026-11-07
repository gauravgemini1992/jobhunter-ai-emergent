// What an admin sees and takes away: the searchable list of everyone who has signed in, the audited spreadsheet export, and the
// one-off backfill that records people who signed up before this existed. Real (throwaway) MongoDB; the sign-in provider is a stand-in.
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/admin-user-data.test.mjs   (needs the test mongod on 27018)
import { suite, dbSetup, giveSubscription } from './_helpers.mjs'

const db = await dbSetup()
const { userProfileService: svc } = await import('@/services/users/user-profile.service.js')
const { TERMS_VERSION } = await import('@/services/users/consent-wording.js')
const data = await import('@/services/users/admin-user-data.js')
const { listUsers, adminUserDataRoute, USER_EXPORT_COLUMNS, EXPORT_MAX_ROWS } = data

const t = suite('admin-user-data')
const users = db.collection('users')
const auditLog = db.collection('admin_audit_log')
const NOW = new Date()
const T0 = new Date('2026-10-20T10:00:00.000Z')
const plusDays = (d) => new Date(T0.getTime() + d * 86_400_000)

// ---- a small crowd, made the way the real app makes it (the welcome step needs the number, so every finished person has one) ----
async function person(id, email, { name = null, phone = null, offers = null, terms = false, signinName = null, day = 0 } = {}) {
  await svc.touch({ userId: id, email, signinName, now: plusDays(day) })
  if (name && terms) await svc.complete({ userId: id, email, signinName, input: { full_name: name, phone, accept_terms: true, offers_opt_in: offers === true }, now: plusDays(day) })
  else if (offers !== null) await svc.setOffers({ userId: id, email, granted: offers, now: plusDays(day) })
}
await person('u_aarav', 'Aarav.Shah@example.com', { name: 'Aarav Shah', phone: '9876543210', offers: true, terms: true, signinName: 'Aarav S', day: 0 })
await person('u_bina', 'bina@example.com', { name: 'Bina Rao', phone: '9123456789', offers: false, terms: true, day: 1 })
await person('u_chen', 'chen.wei@example.com', { name: 'Chen Wei', phone: '+14155552671', offers: true, terms: true, day: 2 })
await person('u_dev', 'dev@example.com', { signinName: 'Dev Patel', day: 3 })       // signed in, never did the welcome step
await person('u_esha', 'esha@example.com', { offers: false, day: 4 })               // signed in, answered only the offers switch
await db.collection('resumes').insertMany([{ userId: 'u_aarav', id: 'r1' }, { userId: 'u_aarav', id: 'r2' }, { userId: 'u_bina', id: 'r3' }])
await db.collection('ats_reports').insertOne({ userId: 'u_aarav', id: 'a1' })
await db.collection('applications').insertMany([{ userId: 'u_aarav', id: 'p1', job_key: 'k1' }, { userId: 'u_aarav', id: 'p2', job_key: 'k2' }, { userId: 'u_aarav', id: 'p3', job_key: 'k3' }])
await giveSubscription('u_bina', 'basic_monthly')
await giveSubscription('u_chen', 'trial_pass', { daysLeft: -2, status: 'active' })   // ended two days ago: back to free
const ADMIN_REQ = { actor: 'admin_1', ip: '203.0.113.9', userAgent: 'test-agent/1.0', now: NOW }
const exportCall = (query = '', extra = {}) => adminUserDataRoute({ route: '/admin/users/export', method: 'GET', url: `http://x/api/admin/users/export${query}`, readBody: async () => ({}), ...ADMIN_REQ, ...extra })

// =========================== the list ===========================
await t.test('the list shows everyone, newest first, with what the admin needs beside each name', async () => {
  const r = await listUsers({ now: NOW })
  t.eq(r.total, 5)
  t.eq(r.items.map((u) => u.clerk_id), ['u_esha', 'u_dev', 'u_chen', 'u_bina', 'u_aarav'])
  const a = r.items.find((u) => u.clerk_id === 'u_aarav')
  t.eq(a.email, 'aarav.shah@example.com')
  t.eq(a.full_name, 'Aarav Shah')
  t.eq(a.signin_name, 'Aarav S')
  t.eq(a.phone, '+919876543210')
  t.eq(a.first_seen_at, T0.toISOString())
  t.eq(a.visit_count, 1)
  t.eq(a.offers.granted, true)
  t.eq(a.welcome_done, true)
  t.eq([a.resumes, a.ats_reports, a.applications], [2, 1, 3])
  t.eq(a.plan, 'free')
  const dev = r.items.find((u) => u.clerk_id === 'u_dev')
  t.eq([dev.full_name, dev.signin_name, dev.welcome_done], [null, 'Dev Patel', false])
  t.ok(!JSON.stringify(r).includes('"_id"'), 'no database internals')
})

await t.test('the plan is the live one on the person\'s subscription; an ended one is back to free', async () => {
  const r = await listUsers({ now: NOW })
  t.eq(r.items.find((u) => u.clerk_id === 'u_bina').plan, 'basic_monthly')
  t.eq(r.items.find((u) => u.clerk_id === 'u_chen').plan, 'free')
  t.eq(r.items.find((u) => u.clerk_id === 'u_aarav').plan, 'free')
})

await t.test('search finds people by part of an e-mail, a name, a number, the sign-in name or the exact id, in any letter case', async () => {
  const ids = async (q) => (await listUsers({ q, now: NOW })).items.map((u) => u.clerk_id).sort()
  t.eq(await ids('AARAV'), ['u_aarav'])
  t.eq(await ids('chen.wei'), ['u_chen'])
  t.eq(await ids('bina rao'), ['u_bina'])
  t.eq(await ids('98765'), ['u_aarav'], 'part of a mobile number')
  t.eq(await ids('+91 98765 43210'), ['u_aarav'], 'a number typed with spaces')
  t.eq(await ids('dev patel'), ['u_dev'], 'the name the sign-in provider holds')
  t.eq(await ids('u_esha'), ['u_esha'], 'the exact id')
  t.eq(await ids('u_esh'), [], 'a part of an id is not an id')
  t.eq(await ids('@example.com'), ['u_aarav', 'u_bina', 'u_chen', 'u_dev', 'u_esha'])
})

await t.test('what is typed in the search box is text, never a pattern', async () => {
  const total = async (q) => (await listUsers({ q, now: NOW })).total
  t.eq(await total('.*'), 0, 'a wildcard matches nothing, not everybody')
  t.eq(await total('('), 0, 'a stray bracket is not an error')
  t.eq(await total('[a-z]+'), 0)
  t.eq(await total('a|b'), 0)
  t.eq(await total('^'), 0)
  t.eq(await total('x'.repeat(500)), 0, 'a very long search is cut down, not passed on')
  t.eq(await total('1'), 0, 'a single digit is too short to search numbers, so only e-mails and names are looked at (all three of the people with a number have a 1 in it)')
})

await t.test('the three views: everybody, people who said yes to offers, people who still owe the welcome step', async () => {
  const ids = async (filter) => (await listUsers({ filter, now: NOW })).items.map((u) => u.clerk_id).sort()
  t.eq(await ids('all'), ['u_aarav', 'u_bina', 'u_chen', 'u_dev', 'u_esha'])
  t.eq(await ids('offers'), ['u_aarav', 'u_chen'])
  t.eq(await ids('welcome'), ['u_dev', 'u_esha'])
  t.eq(await ids('nonsense'), ['u_aarav', 'u_bina', 'u_chen', 'u_dev', 'u_esha'], 'an unknown view shows everybody')
  t.eq(await ids(undefined), ['u_aarav', 'u_bina', 'u_chen', 'u_dev', 'u_esha'])
  const both = await listUsers({ filter: 'offers', q: 'chen', now: NOW })
  t.eq(both.items.map((u) => u.clerk_id), ['u_chen'], 'a view and a search together')
})

await t.test('a person with a name and the current Terms but no mobile number still owes the welcome step, in the list and in the app alike', async () => {
  // A record as the earlier version left it, before the number was required.
  const iso = '2026-10-01T00:00:00.000Z'
  await users.insertOne({ id: 'u_old', clerk_id: 'u_old', email: 'old.timer@example.com', full_name: 'Old Timer', signin_name: null, phone: null, createdAt: iso, first_seen_at: iso, last_seen_at: iso, visit_count: 1, terms: { version: TERMS_VERSION, accepted_at: iso }, profile_completed_at: iso, offers_consent: { granted: false, at: null, wording_version: null, source: null } })
  const ids = async (filter) => (await listUsers({ filter, now: NOW })).items.map((u) => u.clerk_id).sort()
  t.eq(await ids('welcome'), ['u_dev', 'u_esha', 'u_old'])
  t.eq((await listUsers({ limit: 1, now: NOW })).summary.welcome_pending, 3)
  const row = (await listUsers({ q: 'old.timer', now: NOW })).items[0]
  t.eq(row.welcome_done, false, 'the list shows the welcome step as not done')
  t.eq(svc.toView(await users.findOne({ clerk_id: 'u_old' })).needs_welcome, true, 'and the app agrees')
  // once the number is given they drop out of the view, with no new agreement logged (the Terms were already current)
  await svc.complete({ userId: 'u_old', email: 'old.timer@example.com', input: { full_name: 'Old Timer', phone: '98765 43211', accept_terms: true }, now: plusDays(40) })
  t.eq(await ids('welcome'), ['u_dev', 'u_esha'])
  await users.deleteOne({ clerk_id: 'u_old' })
  await db.collection('user_consent_events').deleteMany({ clerk_id: 'u_old' })
})

await t.test('pages: the total is for the whole search, and the page size is held between 1 and 200', async () => {
  const p1 = await listUsers({ limit: 2, offset: 0, now: NOW })
  const p2 = await listUsers({ limit: 2, offset: 2, now: NOW })
  const p3 = await listUsers({ limit: 2, offset: 4, now: NOW })
  t.eq([p1.items.length, p2.items.length, p3.items.length], [2, 2, 1])
  t.eq(p1.total, 5)
  t.eq([...p1.items, ...p2.items, ...p3.items].map((u) => u.clerk_id), ['u_esha', 'u_dev', 'u_chen', 'u_bina', 'u_aarav'])
  t.eq((await listUsers({ limit: 0, now: NOW })).limit, 1)
  t.eq((await listUsers({ limit: 99999, now: NOW })).limit, 200)
  t.eq((await listUsers({ limit: 'abc', now: NOW })).limit, 50)
  t.eq((await listUsers({ offset: -5, now: NOW })).offset, 0)
})

await t.test('the summary counts everyone, not just the page on show', async () => {
  const r = await listUsers({ limit: 1, now: NOW })
  t.eq(r.summary, { total: 5, with_name: 3, with_phone: 3, offers_yes: 2, welcome_pending: 2 })
})

// =========================== the export ===========================
await t.test('the export is a spreadsheet file: header, one row per person, the plus sign kept on numbers, offers as yes / no / not asked', async () => {
  const r = await exportCall()
  t.eq(r.status, 200)
  t.ok(r.csv.startsWith('﻿'))
  const lines = r.csv.slice(1).split('\r\n').filter(Boolean)
  t.eq(lines.length, 6, 'header and five people')
  t.eq(lines[0], USER_EXPORT_COLUMNS.map((c) => c.label).join(','))
  const aarav = lines.find((l) => l.includes('aarav.shah@example.com'))
  t.ok(aarav.includes(',Aarav Shah,Aarav S,+919876543210,'), aarav)
  t.ok(aarav.includes(`,yes,${T0.toISOString()},offers-2026-11-03,`), 'offers yes, when it was answered and which words were shown')
  const dev = lines.find((l) => l.includes('dev@example.com'))
  t.ok(dev.includes(',,Dev Patel,,'), 'no confirmed name, the sign-in name beside it, no number')
  t.ok(dev.includes(',not asked,'), 'never answered the offers question')
  const bina = lines.find((l) => l.includes('bina@example.com'))
  t.ok(bina.includes(',basic_monthly,'), 'plan')
  t.ok(bina.includes(`,no,${plusDays(1).toISOString()},offers-2026-11-03,`), 'offers no, with its own time')
})

await t.test('the export carries exactly the columns that are listed, and the person\'s id is one of them', async () => {
  t.eq(USER_EXPORT_COLUMNS.map((c) => c.key), ['email', 'full_name', 'signin_name', 'phone', 'first_seen_at', 'last_seen_at', 'visit_count', 'plan', 'welcome_done', 'terms_version', 'terms_accepted_at', 'offers', 'offers_at', 'offers_wording_version', 'source', 'user_id'])
  t.ok(USER_EXPORT_COLUMNS.find((c) => c.key === 'phone').phone === true, 'the number column keeps its plus')
})

await t.test('the export follows the view and the search it was asked with, and says so in its file name', async () => {
  const offers = await exportCall('?filter=offers')
  t.eq(offers.csv.slice(1).split('\r\n').filter(Boolean).length, 3, 'header and the two who said yes')
  t.ok(offers.csv.includes('aarav.shah@example.com') && offers.csv.includes('chen.wei@example.com') && !offers.csv.includes('bina@example.com'))
  t.eq(offers.filename, `ncj-users-offers-${NOW.toISOString().slice(0, 10)}.csv`)
  t.eq((await exportCall()).filename, `ncj-users-${NOW.toISOString().slice(0, 10)}.csv`)
  const searched = await exportCall('?q=bina')
  t.eq(searched.csv.slice(1).split('\r\n').filter(Boolean).length, 2)
  const welcome = await exportCall('?filter=welcome')
  t.ok(welcome.csv.includes('dev@example.com') && welcome.csv.includes('esha@example.com') && !welcome.csv.includes('aarav'))
})

await t.test('a name or an e-mail that starts like a spreadsheet formula is written as text', async () => {
  await users.insertOne({ id: 'evil', clerk_id: 'u_evil', email: '+cmd@example.com', full_name: '=HYPERLINK("http://evil.example","click")', signin_name: '@SUM(1+1)', phone: '+919999999999', createdAt: '2026-11-01T00:00:00.000Z', first_seen_at: '2026-11-01T00:00:00.000Z', last_seen_at: '2026-11-01T00:00:00.000Z', visit_count: 1, terms: null, offers_consent: { granted: false, at: null } })
  const r = await exportCall()
  const row = r.csv.slice(1).split('\r\n').find((l) => l.includes('u_evil'))
  t.ok(row.startsWith("'+cmd@example.com,"), row)
  t.ok(row.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`), row)
  t.ok(row.includes(",'@SUM(1+1),"), row)
  t.ok(row.includes(',+919999999999,'), 'a real stored number keeps its plus')
  await users.deleteOne({ clerk_id: 'u_evil' })
})

await t.test('every export is written to the audit log with who, when, from where and what was asked, never the data itself', async () => {
  await auditLog.deleteMany({})
  const r = await exportCall('?filter=offers&q=example')
  t.eq(r.status, 200)
  const rows = await auditLog.find({}).toArray()
  t.eq(rows.length, 1)
  const a = rows[0]
  t.eq([a.action, a.resource, a.userId], ['users.export', 'users', 'admin_1'])
  t.eq(a.ip, '203.0.113.9')
  t.eq(a.userAgent, 'test-agent/1.0')
  t.eq(a.details, { filter: 'offers', q: 'example', rows: 2 })
  t.ok(a.createdAt)
  const text = JSON.stringify(a)
  t.ok(!text.includes('@example.com') && !text.includes('9876') && !text.includes('Aarav'), 'no e-mail, number or name in the log')
})

await t.test('no audit entry, no file: if the entry cannot be written the export is refused', async () => {
  const r = await exportCall('', { writeAudit: async () => { throw new Error('database down') } })
  t.eq(r.status, 500)
  t.eq(r.body.ok, false)
  t.ok(!('csv' in r) && !JSON.stringify(r).includes('example.com'), 'nothing was handed over')
})

await t.test('an export that is too big for one file is refused with a plain message, not cut short', async () => {
  t.ok(EXPORT_MAX_ROWS >= 10_000)
  const r = await exportCall('', { maxRows: 3 })
  t.eq(r.status, 413)
  t.eq(r.body.code, 'TOO_MANY')
  t.ok(!('csv' in r))
})

await t.test('an unknown view is refused, a missing admin is refused, other routes are left alone', async () => {
  t.eq((await exportCall('?filter=everything')).status, 400)
  const nobody = await exportCall('', { actor: null })
  t.eq(nobody.status, 403)
  t.ok(!('csv' in nobody))
  for (const [m, r] of [['POST', '/admin/users/export'], ['GET', '/admin/users'], ['GET', '/admin/users/list'], ['DELETE', '/admin/users/export'], ['GET', '/admin/users/backfill'], ['GET', '/admin/overview']]) {
    t.eq(await adminUserDataRoute({ route: r, method: m, url: `http://x${r}`, readBody: async () => ({}), ...ADMIN_REQ }), null, `${m} ${r}`)
  }
})

// =========================== the backfill ===========================
let seq = 0
function clerkUser(n, over = {}) {
  const id = `user_c${String(n).padStart(4, '0')}`
  return { id, firstName: `First${n}`, lastName: `Last${n}`, username: null, emailAddresses: [{ id: `e${n}`, emailAddress: `Person${n}@Example.com` }], primaryEmailAddressId: `e${n}`, createdAt: Date.parse('2026-09-01T08:00:00.000Z') + n * 60_000, lastSignInAt: Date.parse('2026-10-15T09:00:00.000Z') + n * 60_000, ...over }
}
function fakeClerk(list, { shape = 'v6', failOn = null, latch = null } = {}) {
  const calls = []
  return {
    calls,
    users: {
      async getUserList({ limit = 10, offset = 0 } = {}) {
        calls.push({ limit, offset })
        if (latch) await latch
        if (failOn !== null && offset >= failOn) throw new Error('clerk is down')
        const slice = list.slice(offset, offset + limit)
        return shape === 'v6' ? { data: slice, totalCount: list.length } : slice
      },
    },
  }
}
const backfill = (clerk, body = { confirm: true }, extra = {}) => adminUserDataRoute({ route: '/admin/users/backfill', method: 'POST', url: 'http://x/api/admin/users/backfill', readBody: async () => body, getClerk: async () => clerk, ...ADMIN_REQ, ...extra })

await t.test('the backfill does nothing unless it is confirmed in so many words', async () => {
  const before = await users.countDocuments({})
  const clerk = fakeClerk([clerkUser(1)])
  for (const body of [{}, { confirm: 'yes' }, { confirm: 1 }, { confirm: false }, null]) {
    const r = await backfill(clerk, body)
    t.eq(r.status, 400, JSON.stringify(body))
    t.eq(r.body.code, 'CONFIRM_REQUIRED')
  }
  t.eq(clerk.calls.length, 0, 'the sign-in provider was not even asked')
  t.eq(await users.countDocuments({}), before)
})

await t.test('it records every person the sign-in provider knows who has no record yet, across several pages, with what is known and nothing more', async () => {
  const crowd = Array.from({ length: 250 }, (_, i) => clerkUser(i + 1))
  const clerk = fakeClerk(crowd)
  const before = await users.countDocuments({})
  const r = await backfill(clerk)
  t.eq(r.status, 200)
  t.eq([r.body.ok, r.body.seen, r.body.created, r.body.already_had, r.body.no_email, r.body.complete], [true, 250, 250, 0, 0, true])
  t.eq(await users.countDocuments({}), before + 250)
  t.ok(clerk.calls.length >= 3, 'asked page by page')
  const d = await users.findOne({ clerk_id: 'user_c0007' })
  t.eq(d.email, 'person7@example.com')
  t.eq(d.signin_name, 'First7 Last7')
  t.eq(d.full_name, null, 'a name from sign-in is never recorded as a confirmed name')
  t.eq(d.phone, null)
  t.eq(d.createdAt, new Date(Date.parse('2026-09-01T08:00:00.000Z') + 7 * 60_000).toISOString(), 'the real sign-up time')
  t.eq(d.first_seen_at, d.createdAt)
  t.eq(d.last_seen_at, new Date(Date.parse('2026-10-15T09:00:00.000Z') + 7 * 60_000).toISOString())
  t.eq(d.visit_count, 0)
  t.eq(d.source, 'clerk_backfill')
  t.eq(d.terms, null)
  t.eq(d.offers_consent.granted, false)
  const view = svc.toView(d)
  t.eq(view.needs_welcome, true, 'they will be asked for the welcome step the next time they come')
})

await t.test('running it again adds nothing, and never overwrites a record a person has already completed', async () => {
  const clerk = fakeClerk([clerkUser(1), clerkUser(5000)])
  // user_c5000 signs in for real and finishes the welcome step before the second backfill
  await svc.touch({ userId: 'user_c5000', email: 'person5000@example.com', now: plusDays(30) })
  await svc.complete({ userId: 'user_c5000', email: 'person5000@example.com', input: { full_name: 'Real Name', phone: '9123456789', accept_terms: true, offers_opt_in: true }, now: plusDays(30) })
  const before = await users.findOne({ clerk_id: 'user_c5000' })
  const r = await backfill(clerk)
  t.eq([r.body.seen, r.body.created, r.body.already_had], [2, 0, 2])
  t.eq(await users.findOne({ clerk_id: 'user_c5000' }), before, 'untouched, field for field')
  const again = await backfill(clerk)
  t.eq(again.body.created, 0)
})

await t.test('a person with no e-mail address is still recorded, and counted', async () => {
  const noMail = clerkUser(9001, { emailAddresses: [], primaryEmailAddressId: null })
  const r = await backfill(fakeClerk([noMail]))
  t.eq([r.body.created, r.body.no_email], [1, 1])
  t.eq((await users.findOne({ clerk_id: 'user_c9001' })).email, null)
})

await t.test('an e-mail that was missing on a record is filled in by a later backfill', async () => {
  const withMail = clerkUser(9001)
  const r = await backfill(fakeClerk([withMail]))
  t.eq(r.body.created, 0)
  t.eq((await users.findOne({ clerk_id: 'user_c9001' })).email, 'person9001@example.com')
})

await t.test('older versions of the sign-in provider\'s library answer with a plain list instead of {data}; both work', async () => {
  const r = await backfill(fakeClerk([clerkUser(9101), clerkUser(9102)], { shape: 'v5' }))
  t.eq([r.body.seen, r.body.created], [2, 2])
})

await t.test('if the sign-in provider fails half way, what was done is kept and said, and running again finishes the job', async () => {
  const crowd = Array.from({ length: 150 }, (_, i) => clerkUser(10000 + i))
  const r = await backfill(fakeClerk(crowd, { failOn: 100 }))
  t.eq(r.status, 502)
  t.eq(r.body.ok, false)
  t.eq(r.body.code, 'CLERK_FAILED')
  t.eq(r.body.created, 100, 'the first page was saved')
  t.ok(!JSON.stringify(r.body).includes('clerk is down'), 'no internal message in the answer')
  const done = await backfill(fakeClerk(crowd))
  t.eq([done.status, done.body.created, done.body.already_had, done.body.complete], [200, 50, 100, true])
})

await t.test('a backfill returns an audit entry for the route to write, with counts only', async () => {
  const r = await backfill(fakeClerk([clerkUser(9201)]))
  t.eq([r.audit.action, r.audit.resource], ['users.backfill', 'users'])
  t.eq(r.audit.details.created, 1)
  t.ok(!JSON.stringify(r.audit).includes('@example.com'))
})

await t.test('two backfills at the same moment do not both run', async () => {
  let release
  const latch = new Promise((resolve) => { release = resolve })
  const slow = backfill(fakeClerk([clerkUser(9301)], { latch }))
  await new Promise((r) => setTimeout(r, 50))
  const second = await backfill(fakeClerk([clerkUser(9302)]))
  t.eq(second.status, 409)
  t.eq(second.body.code, 'ALREADY_RUNNING')
  release()
  t.eq((await slow).status, 200)
  t.eq(await users.countDocuments({ clerk_id: 'user_c9302' }), 0)
})

await t.test('it stops at the limit and says the list was not complete', async () => {
  const crowd = Array.from({ length: 30 }, (_, i) => clerkUser(20000 + i))
  const r = await backfill(fakeClerk(crowd), { confirm: true }, { maxUsers: 20 })
  t.eq([r.body.seen, r.body.complete], [20, false])
})

await t.test('a missing admin cannot start it', async () => {
  const r = await backfill(fakeClerk([clerkUser(9401)]), { confirm: true }, { actor: null })
  t.eq(r.status, 403)
  t.eq(await users.countDocuments({ clerk_id: 'user_c9401' }), 0)
})

await t.done()
