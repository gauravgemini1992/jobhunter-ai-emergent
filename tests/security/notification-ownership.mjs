#!/usr/bin/env node
// v3.1.9 — Notifications & Reminders Delivery — security + ownership regression suite.
//
// Exercises the REAL notificationsService / remindersService against a fake in-memory Mongo,
// using this repo's established harness technique (same pattern as
// tests/security/offer-ownership.mjs).
//
// Properties proven:
//   A) notifications — list()/unreadCount() never surface another user's notifications;
//      markRead()/markAllRead() from a different user are silent no-ops that never mark (or leak
//      the existence of) the real owner's notification; a malformed id degrades safely.
//   B) reminders — get()/update()/remove() are denied cross-user with the SAME null/false result
//      a genuinely nonexistent id gets (no existence leak); list()/due() (the user-facing
//      scheduler-poll hook) never return another user's reminders.
//   C) mass-assignment resistance — update() ignores an attacker-supplied userId/applicationId/id
//      in the patch; only due_at/message/state/meta are ever applied (pre-existing repo
//      behavior, re-verified here because this phase is the first to actually consume due()).
//   D) the reminder processor's cross-user primitives (dueAcrossUsers/claim) are, BY DESIGN,
//      global/cross-user — proven safe not because they refuse cross-user data (they don't; that
//      is their job) but because they are reachable ONLY from the CRON_SECRET-gated
//      /api/cron/process-reminders route, never from any user-facing route. Verified both by
//      runtime behavior and by a static check that the user-facing API route file never calls
//      them directly.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/security/notification-ownership.mjs

import { readFileSync } from 'node:fs'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness (mirrors tests/security/offer-ownership.mjs, extended with
// dotted-path resolution + findOneAndUpdate, needed by reminders.service.js's claim()/update()) ==============
class FakeCollection {
  constructor(name) { this.name = name; this.docs = []; this.uniqueIndexes = [] }
  async createIndex(keys, opts = {}) { if (opts?.unique) this.uniqueIndexes.push({ keys, partialFilterExpression: opts.partialFilterExpression || null }); return 'idx' }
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
  async findOneAndUpdate(query, update) {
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
  collection(name) { if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name)); return this.cols.get(name) }
}

process.env.MONGO_URL = 'mongodb://fake-for-notification-ownership-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { notificationsService } = await import('../../services/notifications/notifications.service.js')
const { remindersService } = await import('../../services/applications/reminders.service.js')
const { repos } = await import('../../repositories/index.js')

async function run() {
  const userA = 'user_notif_own_a_' + Date.now()
  const userB = 'user_notif_own_b_' + Date.now()

  // ===== A: notifications =====
  const n = await notificationsService.push({ userId: userA, type: 'system', title: 'Private', dedupeKey: 'own:1' })
  assert(!!n, 'A0: sanity — notification created for user A')

  const listA = await notificationsService.list(userA, { limit: 50 })
  assert(listA.items.some(x => x.id === n.id), 'A1: user A sees their own notification in list()')
  const listB = await notificationsService.list(userB, { limit: 50 })
  assert(!listB.items.some(x => x.id === n.id), 'A2: user B does NOT see user A\'s notification in list()')

  await notificationsService.markRead(n.id, userB)
  const stillUnreadForA = (await notificationsService.list(userA, { limit: 50 })).items.find(x => x.id === n.id)
  assert(stillUnreadForA?.read === false, 'A3: markRead(id, userB) on user A\'s notification is a silent no-op — it stays unread for the real owner')

  await notificationsService.markRead(n.id, userA)
  const nowReadForA = (await notificationsService.list(userA, { limit: 50 })).items.find(x => x.id === n.id)
  assert(nowReadForA?.read === true, 'A4: markRead(id, userA) by the real owner does mark it read')

  // list(userB, ...) at A2 already auto-provisioned userB's own "welcome"/
  // "tour" notifications (ensureWelcome() — pre-existing, intentional
  // behavior, unrelated to this phase) — so the real security property is
  // "exactly those 2, never anything of user A's", not literally 0.
  assert((await notificationsService.unreadCount(userB)) === 2, 'A5: unreadCount(userB) reflects only userB\'s own auto-provisioned welcome notifications (2) — never counts user A\'s private notification')

  await notificationsService.markAllRead(userB)
  assert((await notificationsService.list(userA, { limit: 50 })).items.find(x => x.id === n.id)?.read === true, 'A6: markAllRead(userB) has no effect on user A\'s already-read notification (still read, not un-read or altered)')

  let malformedErr = null
  try { await notificationsService.markRead("not-a-real-id'; DROP TABLE notifications;--", userA) } catch (e) { malformedErr = e }
  assert(malformedErr === null, 'A7: a malformed notification id does not throw — degrades to a safe no-op')

  // ===== B: reminders =====
  const app = await repos.application.create({ userId: userA, company: 'Acme', role: 'Engineer', title: 'Engineer', status: 'applied' })
  const rem = await remindersService.create({ applicationId: app.id, userId: userA, type: 'personal_reminder', due_at: new Date().toISOString(), message: 'secret plan' })

  assert((await remindersService.get({ id: rem.id, userId: userA }))?.id === rem.id, 'B1: the owner can read their own reminder')
  assert((await remindersService.get({ id: rem.id, userId: userB })) === null, 'B2: a different user reading the SAME reminder id gets null, not the record')
  assert((await remindersService.get({ id: 'does-not-exist', userId: userA })) === null, 'B3: a genuinely nonexistent id gets the SAME null — no existence leak between "not yours" and "does not exist"')

  const crossUpdate = await remindersService.update({ id: rem.id, userId: userB, patch: { state: 'dismissed' } })
  assert(crossUpdate === null, 'B4: update() from a different user does not modify or return the record')
  assert((await remindersService.get({ id: rem.id, userId: userA })).state === 'pending', 'B5: the real owner\'s reminder state is untouched after the cross-user update attempt')

  const crossRemove = await remindersService.remove({ id: rem.id, userId: userB })
  assert(crossRemove === false, 'B6: remove() from a different user reports false — nothing deleted')
  assert((await remindersService.get({ id: rem.id, userId: userA })) !== null, 'B7: the real owner\'s reminder still exists after the attempted cross-user delete')

  assert(!(await remindersService.list({ userId: userB })).some(r => r.id === rem.id), 'B8: list({userId: userB}) never returns user A\'s reminder')
  assert(!(await remindersService.due({ userId: userB })).some(r => r.id === rem.id), 'B9: due({userId: userB}) — the user-facing GET /applications/reminders/due hook — never returns user A\'s reminder even though it is due')

  // ===== C: mass-assignment resistance on reminders.update() =====
  const rem2 = await remindersService.create({ applicationId: app.id, userId: userA, type: 'personal_reminder', due_at: new Date().toISOString(), message: 'm' })
  const updated = await remindersService.update({ id: rem2.id, userId: userA, patch: { userId: userB, applicationId: 'stolen-app', id: 'stolen-id', state: 'dismissed' } })
  assert(updated.userId === userA, 'C1: update() ignores an attacker-supplied userId in the patch — ownership cannot be reassigned')
  assert(updated.applicationId === app.id, 'C2: update() ignores an attacker-supplied applicationId — only due_at/message/state/meta are ever applied')
  assert(updated.id === rem2.id, 'C3: update() ignores an attacker-supplied id')

  // ===== D: dueAcrossUsers()/claim() are intentionally cross-user, and reachable ONLY via the
  // CRON_SECRET-gated cron route — never a user-facing one. =====
  // (rem2 was legitimately dismissed by the real owner as part of section C above, so it is
  // correctly no longer "due" — only rem, still pending, is expected here.)
  const globalScan = await remindersService.dueAcrossUsers({ limit: 200 })
  assert(globalScan.some(r => r.id === rem.id), 'D1: dueAcrossUsers() DOES intentionally return a due reminder regardless of which user is asking (it has no userId filter) — this is correct precisely because it is never exposed on a user-facing route (see D2/D3)')

  const routeSrc = readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')
  assert(!routeSrc.includes('dueAcrossUsers'), 'D2: app/api/[[...path]]/route.js never references dueAcrossUsers() — reachable only through services/notifications/reminder-processor.service.js')
  assert(!/remindersService\.claim\(/.test(routeSrc), 'D3: app/api/[[...path]]/route.js never calls remindersService.claim() directly — no user-facing route can claim an arbitrary reminder by id+state alone')
  assert(routeSrc.includes("route === '/cron/process-reminders'") && routeSrc.includes('CRON_SECRET'), 'D4: the reminder-processing cron route exists and is gated on CRON_SECRET (sanity check that D1-D3\'s safety premise — "only reachable via that route" — has an actual gate, not just an absence of other callers)')

  console.log(failures === 0 ? '\nAll notification-ownership assertions passed.' : `\n${failures} assertion(s) failed.`)
  process.exit(failures === 0 ? 0 : 1)
}

run().catch(e => { console.error('FATAL:', e); process.exit(1) })
