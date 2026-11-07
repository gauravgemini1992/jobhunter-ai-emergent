// The user record: one document per signed-in person in the `users` collection, keyed by their sign-in (Clerk) id.
//
//   touch()          written when a person signs in and opens the app; throttled, so a busy session is one small write every ten minutes
//   view()           touch() plus the safe subset the browser needs (does this person still owe the welcome step?)
//   complete()       the welcome step: full name, mobile number (required), the Terms agreement, the optional offers answer
//   setOffers()      the Settings switch for offers e-mail, both ways, each change recorded with its own time
//   updateDetails()  the Settings card for name and number; it never touches an agreement or an answer
//   consentHistory() every agreement and every offers answer this person has ever given, oldest first
//
// What is recorded, and why it is built this way:
//   - `full_name` is only ever what the person typed or confirmed. The name the sign-in provider holds is kept apart as
//     `signin_name`, so a record never claims a name the person did not confirm, yet the form can still be pre-filled with it.
//   - Every agreement and every offers answer is stored twice: on the user record (the current state) and as a row in
//     `user_consent_events` (append-only history). Each carries the time, the version of the words the person saw
//     (services/users/consent-wording.js) and where it happened. A row is written only when something actually changed, and the write
//     is conditional, so pressing Continue twice, or two tabs at once, cannot log it twice.
//   - Nothing here reads a user id from a request body. The caller passes the id from the verified session.
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { readProfileInput } from './profile-validation.js'
import { TERMS_VERSION, OFFERS_WORDING_VERSION } from './consent-wording.js'

export const TOUCH_WRITE_EVERY_MS = 10 * 60_000
export const VISIT_GAP_MS = 30 * 60_000

const indexed = new Set()
/** Create the indexes the user record relies on (the unique one is what makes a first sign-in racing itself still one record). */
export async function ensureUserIndexes(db) {
  if (indexed.has(db.databaseName)) return
  const users = db.collection('users')
  await users.createIndex({ clerk_id: 1 }, { unique: true, name: 'uniq_clerk_id', partialFilterExpression: { clerk_id: { $type: 'string' } } })
  await Promise.allSettled([
    users.createIndex({ email: 1 }, { name: 'email' }),
    users.createIndex({ createdAt: -1 }, { name: 'createdAt_desc' }),
    users.createIndex({ last_seen_at: -1 }, { name: 'last_seen_desc' }),
    users.createIndex({ 'offers_consent.granted': 1 }, { name: 'offers_granted' }),
    db.collection('user_consent_events').createIndex({ clerk_id: 1, at: 1 }, { name: 'user_time' }),
  ])
  indexed.add(db.databaseName)
}

function cleanId(userId) {
  if (typeof userId !== 'string') return null
  const s = userId.trim()
  return s && s.length <= 128 ? s : null
}
function cleanEmail(email) {
  if (typeof email !== 'string') return null
  const s = email.trim().toLowerCase()
  return s && s.length <= 254 ? s : null
}
function cleanHint(name) {
  if (typeof name !== 'string') return null
  const s = name.replace(/[\s ]+/gu, ' ').trim().slice(0, 120)
  return s || null
}
function newId() { return globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}` }

/** A brand-new record. `createdAt` and `lastSeen` are only passed for people recorded after the fact (the backfill in admin-user-data.js). */
export function newUserDoc({ id, email, signinName, iso, source = 'app', createdAt = iso, lastSeen = iso }) {
  return {
    id,
    clerk_id: id,
    email,
    signin_name: signinName,
    full_name: null,
    phone: null,
    createdAt,
    first_seen_at: createdAt,
    last_seen_at: lastSeen,
    updatedAt: iso,
    visit_count: 1,
    source,
    terms: null,
    profile_completed_at: null,
    offers_consent: { granted: false, at: null, wording_version: null, source: null },
  }
}

// A person still owes the welcome step when there is no confirmed name, no mobile number (it is required, so someone who was
// recorded before it was is asked once too), or no agreement to the current Terms. services/users/admin-user-data.js keeps the
// same rule as a database query (WELCOME_PENDING); change them together.
export function needsWelcome(doc) {
  return !doc?.full_name || !doc?.phone || doc?.terms?.version !== TERMS_VERSION
}

/** The part of a record the person's own browser may receive. */
export function toView(doc) {
  const terms = doc?.terms || null
  const offers = doc?.offers_consent || null
  return {
    needs_welcome: needsWelcome(doc),
    full_name: doc?.full_name || null,
    name_suggestion: doc?.full_name || doc?.signin_name || null,
    phone: doc?.phone || null,
    email: doc?.email || null,
    terms: {
      accepted: terms?.version === TERMS_VERSION,
      version: terms?.version || null,
      accepted_at: terms?.accepted_at || null,
      current_version: TERMS_VERSION,
    },
    offers: {
      granted: !!offers?.granted,
      at: offers?.at || null,
      wording_version: offers?.wording_version || null,
    },
    first_seen_at: doc?.first_seen_at || null,
    last_seen_at: doc?.last_seen_at || null,
  }
}

async function logEvent(db, { id, kind, granted, version, source, iso }) {
  await db.collection('user_consent_events').insertOne({ id: newId(), clerk_id: id, kind, granted, version, source, at: iso })
}

export const userProfileService = {
  toView,

  /** Record that this person is here. Creates the record on the first sign-in. Returns the record. */
  async touch({ userId, email, signinName, now = new Date() }) {
    const id = cleanId(userId)
    if (!id) throw new Error('userId is required')
    const db = await getDb()
    await ensureUserIndexes(db)
    const col = db.collection('users')
    const iso = now.toISOString()
    const mail = cleanEmail(email)
    const hint = cleanHint(signinName)

    let doc = await col.findOne({ clerk_id: id })
    if (!doc) {
      const fresh = newUserDoc({ id, email: mail, signinName: hint, iso })
      try {
        await col.insertOne(fresh)
        return fresh
      } catch (e) {
        if (e?.code !== 11000) throw e
        doc = await col.findOne({ clerk_id: id }) // a sign-in at the very same moment won the race: use its record
      }
    }

    const gap = Math.max(0, now.getTime() - (Date.parse(doc.last_seen_at || doc.createdAt || '') || 0))
    const emailChanged = !!mail && mail !== doc.email
    const hintChanged = !!hint && hint !== doc.signin_name
    const dueForWrite = gap >= TOUCH_WRITE_EVERY_MS
    if (!dueForWrite && !emailChanged && !hintChanged) return doc

    const set = { updatedAt: iso }
    if (dueForWrite) set.last_seen_at = iso
    if (emailChanged) set.email = mail
    if (hintChanged) set.signin_name = hint
    const update = { $set: set }
    if (gap >= VISIT_GAP_MS) update.$inc = { visit_count: 1 }
    // The filter on last_seen_at means that of two tabs touching together only one counts the visit.
    const updated = await col.findOneAndUpdate({ clerk_id: id, last_seen_at: doc.last_seen_at }, update, { returnDocument: 'after' })
    return updated || (await col.findOne({ clerk_id: id }))
  },

  /**
   * The record, but only when it was written in the last ten minutes and has its e-mail; otherwise null. A busy session asks this
   * first, so most page loads cost one small read and no call to the sign-in provider (touch() would write nothing in that case anyway).
   */
  async fresh({ userId, now = new Date() }) {
    const id = cleanId(userId)
    if (!id) return null
    const db = await getDb()
    await ensureUserIndexes(db)
    const doc = await db.collection('users').findOne({ clerk_id: id })
    if (!doc || !doc.email) return null
    const age = now.getTime() - (Date.parse(doc.last_seen_at || '') || 0)
    return age < TOUCH_WRITE_EVERY_MS ? doc : null
  },

  /** touch() and the safe view of the result: what the welcome gate asks for when the app opens. */
  async view(args) {
    return toView(await this.touch(args))
  },

  /** The welcome step. `input` is the raw form. Returns `{ ok: true, view }` or `{ ok: false, errors }`. */
  async complete({ userId, email, signinName, input, now = new Date() }) {
    const parsed = readProfileInput(input)
    if (!parsed.ok) return { ok: false, errors: parsed.errors }
    const { full_name, phone, offers_opt_in } = parsed.value
    const doc = await this.touch({ userId, email, signinName, now })
    const id = doc.clerk_id
    const db = await getDb()
    const col = db.collection('users')
    const iso = now.toISOString()

    await col.updateOne({ clerk_id: id }, { $set: { full_name, phone, updatedAt: iso } })
    await col.updateOne({ clerk_id: id, profile_completed_at: null }, { $set: { profile_completed_at: iso } })

    // The Terms agreement: recorded the first time, and again whenever the version changes.
    const termsWrite = await col.updateOne(
      { clerk_id: id, 'terms.version': { $ne: TERMS_VERSION } },
      { $set: { terms: { version: TERMS_VERSION, accepted_at: iso } } },
    )
    if (termsWrite.modifiedCount) await logEvent(db, { id, kind: 'terms', granted: true, version: TERMS_VERSION, source: 'welcome', iso })

    // The offers answer: recorded the first time (a "no" is an answer too) and whenever it changes.
    const offersWrite = await col.updateOne(
      { clerk_id: id, $or: [{ 'offers_consent.at': null }, { 'offers_consent.granted': !offers_opt_in }] },
      { $set: { offers_consent: { granted: offers_opt_in, at: iso, wording_version: OFFERS_WORDING_VERSION, source: 'welcome' } } },
    )
    if (offersWrite.modifiedCount) await logEvent(db, { id, kind: 'offers', granted: offers_opt_in, version: OFFERS_WORDING_VERSION, source: 'welcome', iso })

    return { ok: true, view: toView(await col.findOne({ clerk_id: id })) }
  },

  /** The Settings switch for offers e-mail. `granted` must be a real true or false. Returns the safe view. */
  async setOffers({ userId, email, signinName, granted, source = 'settings', now = new Date() }) {
    if (typeof granted !== 'boolean') throw new TypeError('granted must be true or false')
    const doc = await this.touch({ userId, email, signinName, now })
    const id = doc.clerk_id
    const db = await getDb()
    const col = db.collection('users')
    const iso = now.toISOString()
    const write = await col.updateOne(
      { clerk_id: id, $or: [{ 'offers_consent.at': null }, { 'offers_consent.granted': !granted }] },
      { $set: { offers_consent: { granted, at: iso, wording_version: OFFERS_WORDING_VERSION, source }, updatedAt: iso } },
    )
    if (write.modifiedCount) await logEvent(db, { id, kind: 'offers', granted, version: OFFERS_WORDING_VERSION, source, iso })
    return toView(await col.findOne({ clerk_id: id }))
  },

  /** The Settings card: name and number only. Returns `{ ok: true, view }` or `{ ok: false, errors }`. */
  async updateDetails({ userId, email, signinName, input, now = new Date() }) {
    const parsed = readProfileInput(input, { detailsOnly: true })
    if (!parsed.ok) return { ok: false, errors: parsed.errors }
    const doc = await this.touch({ userId, email, signinName, now })
    const db = await getDb()
    const col = db.collection('users')
    await col.updateOne({ clerk_id: doc.clerk_id }, { $set: { full_name: parsed.value.full_name, phone: parsed.value.phone, updatedAt: now.toISOString() } })
    return { ok: true, view: toView(await col.findOne({ clerk_id: doc.clerk_id })) }
  },

  /** Every agreement and offers answer this person has given, oldest first. */
  async consentHistory(userId) {
    const id = cleanId(userId)
    if (!id) return []
    const db = await getDb()
    const rows = await db.collection('user_consent_events').find({ clerk_id: id }).sort({ at: 1, _id: 1 }).toArray()
    return rows.map((r) => ({ kind: r.kind, granted: r.granted, version: r.version, source: r.source, at: r.at }))
  },
}
