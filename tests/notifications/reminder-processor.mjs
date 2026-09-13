#!/usr/bin/env node
// v3.1.9 — Notifications & Reminders Delivery — functional/idempotency regression suite.
//
// Exercises the REAL reminderProcessorService / notificationsService / remindersService /
// emailDeliveryService against a fake in-memory Mongo, using this repo's established harness
// technique (same pattern as tests/security/offer-ownership.mjs), extended with findOneAndUpdate,
// $inc, dotted-path $set/query resolution, and a real unique-partial-index duplicate-key (E11000)
// simulation — this phase's mandatory idempotency guarantee (requirement G) is built on exactly
// those three Mongo primitives, so the fake has to actually model them, not just no-op them.
//
// Properties proven:
//   1) notificationsService.push() is idempotent on (userId, dedupeKey) — a second push with the
//      same key is a no-op, not a second document (backed by the unique partial index).
//   2) A due application_reminders row becomes exactly one canonical notification, with the
//      correct type mapping and deep link; running the processor AGAIN immediately (simulating a
//      duplicate/overlapping cron fire) produces zero additional reminders processed and zero
//      additional notifications — the reminder's own state transition (pending -> sent) is what
//      prevents re-processing, independent of the notification dedupeKey.
//   3) remindersService.claim() is atomic: a second claim attempt on the same id (concurrent cron
//      runs) fails, proving only one caller ever wins.
//   4) interview_prep reminders map onto the EXISTING interview_reminder notification type (not a
//      new one — see reminder-processor.service.js's own comment on why).
//   5) Offer-expiry notifications (approaching / expired) fire once each, are idempotent across
//      repeated processor runs, respect the 3-day noise threshold, and are never generated for a
//      terminal-status (declined/accepted/withdrawn) offer even if its expiry_date is imminent.
//   6) offers.service.js's new offer_update notification fires on create().
//   7) Email delivery states are honest: not_configured (no provider creds at all), suppressed_by_
//      preference (category disabled), sent (mocked 200), retrying (mocked 5xx, under the retry
//      cap), failed (mocked 4xx, immediately terminal), and retry exhaustion (5 consecutive
//      transient failures ends in failed, not an infinite retry loop).
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/notifications/reminder-processor.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness (extends the tests/security/offer-ownership.mjs pattern) ==============
class FakeCollection {
  constructor(name) { this.name = name; this.docs = []; this.uniqueIndexes = [] }
  async createIndex(keys, opts = {}) {
    if (opts.unique) this.uniqueIndexes.push({ keys, partialFilterExpression: opts.partialFilterExpression || null })
    return 'idx'
  }
  _getNested(doc, path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc) }
  _setNested(doc, path, val) {
    const parts = path.split('.')
    let o = doc
    for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = (o[parts[i]] && typeof o[parts[i]] === 'object') ? o[parts[i]] : {}; o = o[parts[i]] }
    o[parts[parts.length - 1]] = val
  }
  _matches(doc, query) {
    return Object.entries(query).every(([k, v]) => {
      if (k === '$or') return v.some(sub => this._matches(doc, sub))
      if (k === '$and') return v.every(sub => this._matches(doc, sub))
      const actual = this._getNested(doc, k)
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$gte' in v) return actual >= v.$gte
        if ('$lte' in v) return actual <= v.$lte
        if ('$in' in v) return v.$in.includes(actual)
        if ('$ne' in v) return actual !== v.$ne
        if ('$exists' in v) return v.$exists ? actual !== undefined : actual === undefined
        if ('$lt' in v) return actual < v.$lt
      }
      return actual === v
    })
  }
  _matchesPartialFilter(doc, pfe) {
    if (!pfe) return true
    return Object.entries(pfe).every(([k, cond]) => {
      const actual = this._getNested(doc, k)
      if (cond && typeof cond === 'object' && '$type' in cond) return cond.$type === 'string' ? typeof actual === 'string' : true
      return actual === cond
    })
  }
  _checkUniqueConstraints(doc) {
    for (const idx of this.uniqueIndexes) {
      if (!this._matchesPartialFilter(doc, idx.partialFilterExpression)) continue
      const keyNames = Object.keys(idx.keys)
      const clash = this.docs.some(d => this._matchesPartialFilter(d, idx.partialFilterExpression) && keyNames.every(k => this._getNested(d, k) === this._getNested(doc, k)))
      if (clash) { const e = new Error('E11000 duplicate key error'); e.code = 11000; throw e }
    }
  }
  async insertOne(doc) { this._checkUniqueConstraints(doc); this.docs.push(doc); return { insertedId: doc.id } }
  async findOne(query) { const d = this.docs.find(x => this._matches(x, query)); return d ? { ...d } : null }
  async countDocuments(query = {}) { return this.docs.filter(d => this._matches(d, query)).length }
  find(query = {}) {
    let results = this.docs.filter(d => this._matches(d, query))
    const api = {
      sort(spec) { const [[k, dir]] = Object.entries(spec || {}); results = [...results].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1)); return api },
      limit(n) { if (n != null) results = results.slice(0, n); return api },
      project() { return api },
      async toArray() { return results.map(d => ({ ...d })) },
    }
    return api
  }
  _applyUpdate(doc, update) {
    if (update.$set) for (const [k, v] of Object.entries(update.$set)) this._setNested(doc, k, v)
    if (update.$inc) for (const [k, v] of Object.entries(update.$inc)) this._setNested(doc, k, (this._getNested(doc, k) || 0) + v)
    return doc
  }
  async updateOne(query, update) {
    const doc = this.docs.find(d => this._matches(d, query))
    if (!doc) return { matchedCount: 0, modifiedCount: 0 }
    this._applyUpdate(doc, update)
    return { matchedCount: 1, modifiedCount: 1 }
  }
  async updateMany(query, update) {
    const matched = this.docs.filter(d => this._matches(d, query))
    for (const doc of matched) this._applyUpdate(doc, update)
    return { matchedCount: matched.length, modifiedCount: matched.length }
  }
  async findOneAndUpdate(query, update, _opts = {}) {
    const doc = this.docs.find(d => this._matches(d, query))
    if (!doc) return { value: null }
    this._applyUpdate(doc, update)
    return { value: { ...doc } }
  }
  async deleteOne(query) { const i = this.docs.findIndex(d => this._matches(d, query)); if (i === -1) return { deletedCount: 0 }; this.docs.splice(i, 1); return { deletedCount: 1 } }
  async deleteMany(query) { const before = this.docs.length; this.docs = this.docs.filter(d => !this._matches(d, query)); return { deletedCount: before - this.docs.length } }
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name))
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-reminder-processor-test/'
delete process.env.RESEND_API_KEY
delete process.env.RESEND_FROM_EMAIL
const fakeDb = new FakeDb()
global.__jobhunter_mongo__ = { client: null, db: fakeDb, indexed: true }
// Register the SAME unique/partial index production's ensureIndexes() declares, so this test
// actually enforces it the same way — not just a no-op createIndex().
await fakeDb.collection('notifications').createIndex({ userId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } })

const { remindersService } = await import('../../services/applications/reminders.service.js')
const { notificationsService } = await import('../../services/notifications/notifications.service.js')
const { reminderProcessorService } = await import('../../services/notifications/reminder-processor.service.js')
const { emailDeliveryService } = await import('../../services/notifications/email-delivery.service.js')
const { offersService } = await import('../../services/offers/offers.service.js')
const { repos } = await import('../../repositories/index.js')

const pastDue = () => new Date(Date.now() - 1000).toISOString()

async function run() {
  const userA = 'user_notif_a_' + Date.now()

  // ===== 1: push() idempotency =====
  const n1 = await notificationsService.push({ userId: userA, type: 'system', title: 'Hello', dedupeKey: 'dk:1' })
  assert(!!n1, '1a: push() creates a notification')
  const n1dup = await notificationsService.push({ userId: userA, type: 'system', title: 'Hello again', dedupeKey: 'dk:1' })
  assert(n1dup === null, '1b: pushing again with the SAME dedupeKey returns null (idempotent no-op via E11000), not a second document')
  assert((await notificationsService.unreadCount(userA)) === 1, '1c: exactly one notification exists for user A after the duplicate push attempt')

  // Notification type validation: an unrecognized type never crashes push()/meta() — it falls
  // back to the 'system' icon/color rather than throwing (pre-existing NOTIF_TYPES behavior,
  // re-verified here since this phase adds new types alongside it).
  const nUnknown = await notificationsService.push({ userId: userA, type: 'totally_made_up_type', title: 'x', dedupeKey: 'dk:unknown-type' })
  assert(!!nUnknown, '1d: push() accepts an unrecognized type without throwing')
  assert(notificationsService.meta('totally_made_up_type').icon === notificationsService.meta('system').icon, '1e: an unrecognized type falls back to the system icon/color instead of crashing')

  // ===== 2: reminder -> notification via the processor, + duplicate cron execution =====
  const app = await repos.application.create({ userId: userA, company: 'Acme', role: 'Engineer', title: 'Engineer', status: 'applied' })
  const reminder = await remindersService.create({ applicationId: app.id, userId: userA, type: 'recruiter_followup', due_at: pastDue(), message: 'Follow up now' })
  assert(reminder.state === 'pending', '2a: sanity — new reminder starts pending')

  const summary1 = await reminderProcessorService.run({ limit: 50 })
  assert(summary1.remindersProcessed >= 1, '2b: first processor run processes the due reminder')
  const afterFirst = await remindersService.get({ id: reminder.id, userId: userA })
  assert(afterFirst.state === 'sent', '2c: the reminder is now state=sent after processing')

  const notifsA1 = (await notificationsService.list(userA, { limit: 50 })).items
  const reminderNotif = notifsA1.find(n => n.dedupeKey === `reminder:${reminder.id}`)
  assert(!!reminderNotif, '2d: a notification with the deterministic reminder:<id> dedupeKey exists')
  assert(reminderNotif.type === 'application_reminder', '2e: recruiter_followup maps to the application_reminder notification type')
  assert(reminderNotif.url === `/applications/${app.id}`, '2f: deep link points at the Application Workspace')

  const summary2 = await reminderProcessorService.run({ limit: 50 })
  assert(summary2.remindersScanned === 0, '2g: second (duplicate) run finds NOTHING due — the reminder is no longer pending, so it is not scanned again')
  const dupeCount = (await notificationsService.list(userA, { limit: 50 })).items.filter(n => n.dedupeKey === `reminder:${reminder.id}`).length
  assert(dupeCount === 1, '2h: exactly ONE notification exists for this reminder after two processor runs — no duplicate from re-running the cron')

  // ===== 3: concurrent/duplicate claim on the SAME reminder id =====
  const reminder2 = await remindersService.create({ applicationId: app.id, userId: userA, type: 'status_review', due_at: pastDue(), message: 'Check status' })
  const claim1 = await remindersService.claim(reminder2.id)
  const claim2 = await remindersService.claim(reminder2.id)
  assert(!!claim1, '3a: the first claim on a pending reminder succeeds')
  assert(claim2 === null, '3b: a second, concurrent/duplicate claim on the SAME reminder id fails — only one caller ever wins')

  // ===== 4: interview_prep maps to the EXISTING interview_reminder type =====
  const reminder3 = await remindersService.create({ applicationId: app.id, userId: userA, type: 'interview_prep', due_at: pastDue(), message: 'Rehearse two stories' })
  await reminderProcessorService.run({ limit: 50 })
  const interviewNotif = (await notificationsService.list(userA, { limit: 50 })).items.find(n => n.dedupeKey === `reminder:${reminder3.id}`)
  assert(interviewNotif?.type === 'interview_reminder', '4a: interview_prep reminders map to the existing interview_reminder notification type')
  assert(interviewNotif?.priority === 'urgent', '4b: interview prep reminders are urgent priority')

  // ===== 5: offer expiry — approaching + expired, idempotent, noise-threshold, terminal-status exclusion =====
  const userB = 'user_notif_b_' + Date.now()
  const soonExpiring = await offersService.create(userB, { company: 'Globex', role: 'PM', expiry_date: new Date(Date.now() + 2 * 86400000).toISOString() })
  const alreadyExpired = await offersService.create(userB, { company: 'Initech', role: 'Analyst', expiry_date: new Date(Date.now() - 86400000).toISOString() })
  const farOut = await offersService.create(userB, { company: 'Umbrella', role: 'Lead', expiry_date: new Date(Date.now() + 20 * 86400000).toISOString() })

  await reminderProcessorService.run({ limit: 50 })
  const notifsB1 = (await notificationsService.list(userB, { limit: 50 })).items
  assert(notifsB1.some(n => n.dedupeKey === `offer:expiry-approaching:${soonExpiring.id}`), '5a: an offer expiring in 2 days gets an "expiry approaching" notification')
  assert(notifsB1.some(n => n.dedupeKey === `offer:expired:${alreadyExpired.id}`), '5b: an offer whose expiry_date has already passed gets an "expired" notification')
  assert(!notifsB1.some(n => [`offer:expiry-approaching:${farOut.id}`, `offer:expired:${farOut.id}`].includes(n.dedupeKey)), '5c: an offer expiring 20 days out gets NO expiry notification yet (avoids noise)')

  await reminderProcessorService.run({ limit: 50 }) // duplicate run
  const notifsB2 = (await notificationsService.list(userB, { limit: 50 })).items
  assert(notifsB2.filter(n => n.dedupeKey === `offer:expiry-approaching:${soonExpiring.id}`).length === 1, '5d: exactly one "expiry approaching" notification after two processor runs')
  assert(notifsB2.filter(n => n.dedupeKey === `offer:expired:${alreadyExpired.id}`).length === 1, '5e: exactly one "expired" notification after two processor runs')

  const declinedButExpiring = await offersService.create(userB, { company: 'Soylent', role: 'VP', expiry_date: new Date(Date.now() + 1 * 86400000).toISOString() })
  await offersService.update(declinedButExpiring.id, userB, { status: 'declined' })
  await reminderProcessorService.run({ limit: 50 })
  const notifsB3 = (await notificationsService.list(userB, { limit: 100 })).items
  assert(!notifsB3.some(n => n.dedupeKey === `offer:expiry-approaching:${declinedButExpiring.id}`), '5f: a DECLINED offer never gets an expiry notification, even with an imminent expiry_date')

  // ===== 6: offer status-change notifications (offer_update type) fire on create() =====
  assert(notifsB1.some(n => n.type === 'offer_update' && n.dedupeKey === `offer:received:${soonExpiring.id}`), '6a: creating an offer produces an immediate offer_update "received" notification')

  // ===== 7: email delivery states =====
  const userC = 'user_notif_c_' + Date.now()
  const appC = await repos.application.create({ userId: userC, company: 'Stark', role: 'Dev', title: 'Dev', status: 'applied' })

  // 7a: not_configured — no RESEND_API_KEY/RESEND_FROM_EMAIL at all (this sandbox's real state).
  const remC1 = await remindersService.create({ applicationId: appC.id, userId: userC, type: 'personal_reminder', due_at: pastDue(), message: 'Do the thing' })
  await reminderProcessorService.run({ limit: 50 })
  const notifC1 = (await notificationsService.list(userC, { limit: 50 })).items.find(n => n.dedupeKey === `reminder:${remC1.id}`)
  assert(notifC1?.channels?.email?.state === 'not_configured', '7a: with no RESEND_API_KEY/RESEND_FROM_EMAIL set, email state honestly records not_configured — never a fabricated "sent"')

  // 7b: preference suppression.
  await repos.preferences.upsert(userC, { notifications: { email: true, email_categories: { application_reminders: false } } })
  const remC2 = await remindersService.create({ applicationId: appC.id, userId: userC, type: 'status_review', due_at: pastDue(), message: 'Check again' })
  await reminderProcessorService.run({ limit: 50 })
  const notifC2 = (await notificationsService.list(userC, { limit: 50 })).items.find(n => n.dedupeKey === `reminder:${remC2.id}`)
  assert(notifC2?.channels?.email?.state === 'suppressed_by_preference', '7b: disabling the application_reminders category suppresses email for that category specifically')

  await repos.preferences.upsert(userC, { notifications: { email: true, email_categories: { application_reminders: true } } })
  process.env.RESEND_API_KEY = 'test-key'
  process.env.RESEND_FROM_EMAIL = 'noreply@notcookedjobs.com'
  const realFetch = globalThis.fetch
  let fetchQueue = []
  globalThis.fetch = async () => fetchQueue.shift() || { ok: true, status: 200, json: async () => ({ id: 'mock' }) }
  const emailCache = new Map([[userC, 'user-c@example.com']])

  try {
    // 7c: successful send.
    fetchQueue = [{ ok: true, status: 200, json: async () => ({ id: 'em_1' }) }]
    const pushedC = await notificationsService.push({ userId: userC, type: 'application_reminder', title: 'x', body: 'y', dedupeKey: 'dk:sent-1' })
    const r1 = await emailDeliveryService.attempt(pushedC, { emailCache })
    assert(r1.state === 'sent', '7c: a 200 from the provider records state=sent')

    // 7d: transient failure -> retrying.
    fetchQueue = [{ ok: false, status: 503, json: async () => ({ message: 'unavailable' }) }]
    const pushedD = await notificationsService.push({ userId: userC, type: 'application_reminder', title: 'x', body: 'y', dedupeKey: 'dk:transient-1' })
    const r2 = await emailDeliveryService.attempt(pushedD, { emailCache })
    assert(r2.state === 'retrying', '7d: a 503 (transient) records state=retrying (attempt 1 of 5)')

    // 7e: permanent failure -> failed immediately, never queued for retry.
    fetchQueue = [{ ok: false, status: 422, json: async () => ({ message: 'invalid recipient' }) }]
    const pushedE = await notificationsService.push({ userId: userC, type: 'application_reminder', title: 'x', body: 'y', dedupeKey: 'dk:permanent-1' })
    const r3 = await emailDeliveryService.attempt(pushedE, { emailCache })
    assert(r3.state === 'failed', '7e: a 422 (permanent, non-retryable) records state=failed on the FIRST attempt')

    // 7f: retry exhaustion — 5 consecutive transient failures ends in failed, not an infinite loop.
    let current = await notificationsService.push({ userId: userC, type: 'application_reminder', title: 'x', body: 'y', dedupeKey: 'dk:retry-exhaust-1' })
    let lastState = null
    for (let i = 0; i < 5; i++) {
      fetchQueue = [{ ok: false, status: 500, json: async () => ({}) }]
      const r = await emailDeliveryService.attempt(current, { emailCache })
      lastState = r.state
      current = (await notificationsService.list(userC, { limit: 200 })).items.find(x => x.id === current.id) || current
    }
    assert(lastState === 'failed', '7f: after 5 consecutive transient failures, the final state is failed (never retries forever)')
    assert(current.channels.email.attempts === 5, '7g: attempts is accurate at 5, not incremented indefinitely')
  } finally {
    globalThis.fetch = realFetch
    delete process.env.RESEND_API_KEY
    delete process.env.RESEND_FROM_EMAIL
  }

  console.log(failures === 0 ? '\nAll reminder-processor assertions passed.' : `\n${failures} assertion(s) failed.`)
  process.exit(failures === 0 ? 0 : 1)
}

run().catch(e => { console.error('FATAL:', e); process.exit(1) })
