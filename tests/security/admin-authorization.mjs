#!/usr/bin/env node
// Sept 2026 Emergent-exit follow-up — regression tests for the production
// admin-authorization investigation ("a non-admin account could view/access
// the Admin area").
//
// Root cause found by direct code review of services/admin/admin-users.js's
// DB-backed check: `if (doc) return true` treated MERE EXISTENCE of an
// admin_users document matching {userId} as sufficient for full admin
// access, with zero check of that document's `role` or `active` fields. Two
// concrete, real ways such a document can exist without representing a
// current, intended admin grant:
//   1. `admin_users` is classified NEVER_USER_OWNED / MUST_MIGRATE in
//      scripts/migration/lib/classification.mjs, so it is carried over
//      VERBATIM by every migration/restore rehearsal — a record from earlier
//      development (e.g. before the Round 10 default-deny fix existed, when
//      "first caller becomes super_admin" ran unconditionally whenever the
//      collection was empty) survives indefinitely with nothing to prune it.
//   2. `remove(userId)` hard-deletes a record, but nothing ever enforced the
//      `active` flag `ensureRecord()` already writes on insert — the field
//      existed in the schema but was dead code on the read path, so a
//      record could never be soft-revoked.
// Neither the API gate (app/api/[[...path]]/route.js:1531) nor the Admin UI
// gate (app/(dashboard)/admin/layout.jsx:15-16) has its own bug — both
// correctly derive identity from Clerk (`auth()`/`currentUser()`, never a
// request body) and correctly OR together isAdminUser()/isAdmin() — the gap
// was entirely inside isAdminUser()'s DB-backed branch, which both callers
// share. Fix: that branch now also requires `role` to be a real admin role
// and `active !== false`.
//
// This suite proves the 5 properties the investigation explicitly required,
// plus F/G as direct regression tests for the exact bug found:
//   A) legitimate admin can access Admin
//   B) normal user cannot access Admin (UI gate logic)
//   C) normal user cannot call Admin APIs
//   D) forged client userId/email cannot become admin
//   E) missing admin configuration denies access
//   F) a pre-existing record with a non-admin role no longer grants access
//   G) a record explicitly deactivated (active:false) is denied
//
// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 7 —
// extended with H-L below to map explicitly onto that directive's own
// 9-point acceptance list (numbers are the directive's, not this file's
// section letters):
//   (1) Gaurav's account → allowed             -> H
//   (2) a normal account → denied              -> B1
//   (3) a SECOND, distinct test account →
//       denied, independent of the first        -> I
//   (4) a normal account should NOT see Admin
//       in the UI (nav-visibility, not just
//       the API/service boolean)                -> L
//   (5) forged userId → denied                  -> D1, J
//   (6) forged email → denied                   -> D1, K
//   (7) inactive admin record → denied          -> G
//   (8) non-admin role → denied                 -> F
//   (9) missing admin configuration → denied    -> E1
//
// Nov 2026 "only the owner is ever an admin" lockdown (M-Q below). The audit behind it found four ways somebody other than
// the owner could, in principle, end up with admin:
//   W1) the e-mail match accepted ANY address on the person's account (the gate read `emailAddresses[0]`, whatever its state),
//       so an address that was never confirmed could match the allowlist. Now only the VERIFIED PRIMARY address counts.
//   W2) anybody who was an admin could add another admin (or promote one to super admin) through /admin/users/add and
//       PATCH /admin/users/:id. Now only the owner (named in the Render settings) or, if the in-app list is switched on,
//       a super admin can change the list, and while the Render settings name the owner the in-app list grants nothing.
//   W3) a record saved because the settings list once named someone ("source: env") kept granting access after that person
//       was taken OFF the settings list. Such records are now inert, and are never written over a hand-made one.
//   W4) old records carried over from earlier test accounts (admin_users is migrated verbatim) still granted admin.
//       While ADMIN_USER_IDS / ADMIN_EMAILS name the owner, no saved record can grant anything.
// Sections:  M) verified primary address only   N) the settings list rules and saved records   O) who may change the list
//            P) static: no admin route outside the guard, no bypass flags, no other admin page/route   Q) the access report
//
// Nov 2026 "the Admin option is shown only when I sign in as the owner's own address" (S-U below):
//   W5) with no Render list (or a wrongly filled one) the site fell back to "saved records decide", so old records from earlier test
//       accounts could open Admin, and the first stranger could be made an admin by a bootstrap switch left on. The owner's address is
//       now BUILT IN (BUILT_IN_OWNER_EMAILS in services/admin/admin-users.service.js): signed in with that address (verified primary
//       address, exact match) the owner always opens Admin; because it is always present the "no list" state no longer exists, so
//       saved records grant nothing unless ADMIN_ALLOW_DB_ROSTER=true and the bootstrap switch can never make a stranger an admin.
//       Sections A-R switch the built-in address off (ADMIN_BUILT_IN_OWNER=off, see setEnv) so that they keep testing the Render-list
//       rules on their own; S-U run the site as it ships.
// Sections:  S) the built-in owner gate   T) the access report with the built-in owner   U) the audit reports and static checks
//
// Run with: node tests/security/admin-authorization.mjs

import { readFileSync } from 'node:fs'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ---- Inject a fake Mongo db via the exact same process-global cache
// repositories/mongo/mongo.client.js itself uses, so isAdminUser() and
// ensureRecord() run completely UNMODIFIED against a fake collection —
// this is not a reimplementation of the service, it's the real service
// against a fake store, exactly like the company-source.service.js tests
// do via an injected getDb (admin-users.service.js has no such injection
// point, so this test reaches the same result via the module's own cache).
class FakeAdminUsersCollection {
  constructor(seed = []) { this.docs = seed.map(d => ({ ...d })) }
  async findOne(query) { return this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v)) || null }
  async countDocuments(query = {}) {
    // Supports plain equality and the one operator the service uses ({ userId: { $ne: x } }).
    return this.docs.filter(d => Object.entries(query).every(([k, v]) => (v && typeof v === 'object' && '$ne' in v) ? d[k] !== v.$ne : d[k] === v)).length
  }
  async deleteOne(query) {
    const i = this.docs.findIndex(d => Object.entries(query).every(([k, v]) => d[k] === v))
    if (i >= 0) this.docs.splice(i, 1)
    return { deletedCount: i >= 0 ? 1 : 0 }
  }
  find() {
    const rows = this.docs.map(d => ({ ...d }))
    const chain = { sort() { return chain }, project() { return chain }, async toArray() { return rows } }
    return chain
  }
  async updateOne(query, update, opts = {}) {
    let doc = this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v))
    if (!doc) {
      if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0 }
      doc = { ...query, ...(update.$setOnInsert || {}) }
      this.docs.push(doc)
    }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
}
class FakeDb {
  constructor(col) { this.col = col }
  collection(name) {
    if (name !== 'admin_users') throw new Error(`admin-authorization test: unexpected collection "${name}"`)
    return this.col
  }
}

// mongo.client.js's getDb() throws immediately unless process.env.MONGO_URL
// is set, then returns the cached db if one is already populated — so
// pre-seeding both drives the REAL getDb()/col() code with zero real
// network/mongod dependency, and zero modification to production code.
process.env.MONGO_URL = 'mongodb://fake-for-admin-authorization-test/'
const GLOBAL_KEY = '__jobhunter_mongo__'
let fakeCol = new FakeAdminUsersCollection()
global[GLOBAL_KEY] = { client: null, db: new FakeDb(fakeCol), indexed: true }
function reseed(docs) {
  fakeCol = new FakeAdminUsersCollection(docs)
  global[GLOBAL_KEY].db = new FakeDb(fakeCol)
}

// Save/restore the real env — these vars are read fresh on every call (not
// cached at import time), so toggling them per-test is safe and each test
// starts from a clean slate.
const ENV_KEYS = ['ADMIN_USER_IDS', 'ADMIN_EMAILS', 'ADMIN_BOOTSTRAP_ENABLED', 'ADMIN_ALLOW_DB_ROSTER', 'ADMIN_BUILT_IN_OWNER']
const savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
function setEnv(vals) {
  for (const k of ENV_KEYS) {
    if (k === 'ADMIN_BUILT_IN_OWNER') {
      // Sections A-R test the Render-list rules on their own, so the built-in owner address is switched OFF for them unless a scenario
      // says otherwise. Pass 'default' to leave the setting unset, i.e. the site exactly as it ships (the built-in owner in force).
      if (vals[k] === undefined) process.env[k] = 'off'
      else if (vals[k] === 'default') delete process.env[k]
      else process.env[k] = vals[k]
      continue
    }
    if (vals[k] === undefined) delete process.env[k]
    else process.env[k] = vals[k]
  }
}
function restoreEnv() {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
}

const { isAdminUser } = await import('../../services/admin/admin-users.service.js')
const { isAdmin } = await import('../../services/billing/pricing.service.js')
const { adminUsersService } = await import('../../services/admin/admin-users.service.js')
const { verifiedPrimaryEmail, canOpenAdmin, canManageAdmins, describeAdminAccess } = await import('../../services/admin/admin-access.js')
const { getVisibleNavGroups } = await import('../../packages/config/navigation.js')

// The EXACT expression route.js:1531 and admin/layout.jsx:15-16 both use to
// decide admin access, reproduced here (it isn't its own exported function)
// so a regression in either file's wiring is also a test failure here, not
// just a regression in the two underlying functions individually. Both
// production call sites only ever use this in a boolean context (`if
// (!allowed)` / `if (!dbAdmin && !isAdmin(...))`), so the `!!` here matches
// real usage — isAdmin() itself can return '' rather than `false` when
// `email` is falsy (short-circuit of `email && ...`), which is harmless in
// production's `if (!x)` checks but would otherwise make a strict `=== false`
// assertion below fail on a falsy-but-non-boolean value.
async function allowed({ userId, email, ...rest }) {
  return !!((await isAdminUser({ userId, email, ...rest })) || isAdmin({ userId, email, ...rest }))
}

async function run() {
  // ============== A: legitimate admin can access Admin ==============
  setEnv({ ADMIN_USER_IDS: 'user_realAdmin1' })
  reseed([])
  assert(await allowed({ userId: 'user_realAdmin1', email: 'admin@ncj.example' }) === true, 'A1: env ADMIN_USER_IDS match is granted admin')

  setEnv({ ADMIN_EMAILS: 'boss@ncj.example' })
  reseed([])
  assert(await allowed({ userId: 'user_whoever', email: 'boss@ncj.example' }) === true, 'A2: env ADMIN_EMAILS match is granted admin')

  setEnv({})
  reseed([{ userId: 'user_dbAdmin1', email: 'db-admin@ncj.example', role: 'admin', active: true, source: 'manual' }])
  assert(await allowed({ userId: 'user_dbAdmin1', email: 'db-admin@ncj.example' }) === true, 'A3: a real admin_users record with role=admin, active=true is granted admin')

  reseed([{ userId: 'user_superAdmin1', role: 'super_admin' }]) // no `active` field at all
  assert(await allowed({ userId: 'user_superAdmin1', email: '' }) === true, 'A4: a legitimate record with no active field at all (pre-existing schema) still grants admin — the fix does not regress real admins')

  // ============== B: normal user cannot access Admin (UI gate) ==============
  setEnv({})
  reseed([])
  assert(await allowed({ userId: 'user_normal1', email: 'normal@ncj.example' }) === false, 'B1: a normal user with no allowlist/DB match is denied — the exact boolean admin/layout.jsx uses to decide whether to redirect to /dashboard')

  // ============== C: normal user cannot call Admin APIs ==============
  reseed([{ userId: 'user_someOtherAdmin', role: 'admin', active: true }])
  assert(await allowed({ userId: 'user_normal2', email: 'normal2@ncj.example' }) === false, 'C1: a normal user is denied even while an unrelated admin record exists in the collection — no cross-account leakage')

  // ============== D: forged client userId/email cannot become admin ==============
  setEnv({ ADMIN_USER_IDS: 'user_realAdmin1' })
  reseed([{ userId: 'user_dbAdmin1', role: 'admin', active: true }])
  const forgedExtraFields = { role: 'super_admin', isAdmin: true, admin: true, active: true, source: 'env' }
  assert(await allowed({ userId: 'user_attacker', email: 'attacker@evil.example', ...forgedExtraFields }) === false, 'D1: extra attacker-controlled fields alongside a real (non-admin) userId/email have zero effect on the outcome')

  // Structural proof that the gate is only ever fed Clerk-server-derived
  // identity, never a parsed request body — mirrors the approach of
  // tests/security/no-client-userid-override.mjs, applied to the admin gate
  // specifically. Exact literal snippets, as read from the real source.
  const routeSrc = readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')
  const layoutSrc = readFileSync(new URL('../../app/(dashboard)/admin/layout.jsx', import.meta.url), 'utf8')
  const adminSvcSrc = readFileSync(new URL('../../services/admin/admin-users.service.js', import.meta.url), 'utf8')
  assert(routeSrc.includes("const { userId } = await auth()"), "D2: route.js still derives userId from Clerk's auth(), not the request body")
  assert(routeSrc.includes('const allowed = await canOpenAdmin({ userId, user })'), "D3: route.js's admin gate calls canOpenAdmin with the bare Clerk userId and the Clerk user object, not a spread of any request-derived object")
  assert(layoutSrc.includes("const { userId } = await auth()"), "D4: admin/layout.jsx still derives userId from Clerk's auth(), not the request body")
  assert(layoutSrc.includes('await canOpenAdmin({ userId, user: u })'), "D5: admin/layout.jsx's gate calls canOpenAdmin with the bare Clerk userId and the Clerk user object")
  assert(layoutSrc.includes("if (!(await canOpenAdmin({ userId, user: u }))) redirect('/dashboard')"), 'D6: admin/layout.jsx still redirects to /dashboard when the check does not pass')
  assert(adminSvcSrc.includes('export async function isAdminUser({ userId, email }) {'), 'D7: isAdminUser() still only ever destructures {userId,email} from its argument — no other client-suppliable field (e.g. a forged "role" or "isAdmin" flag) is even readable inside it')

  // ============== E: missing admin configuration denies access ==============
  setEnv({})
  reseed([])
  assert(await allowed({ userId: 'user_anyone', email: 'anyone@ncj.example' }) === false, 'E1: fully unconfigured admin access (no env allowlist, no DB records, no bootstrap) denies every user')

  setEnv({ ADMIN_BOOTSTRAP_ENABLED: 'true' })
  reseed([{ userId: 'user_existingAdmin', role: 'super_admin', active: true }]) // already bootstrapped once
  assert(await allowed({ userId: 'user_newRandom', email: 'random@ncj.example' }) === false, 'E2: once admin_users is non-empty, a NEW unrelated user is still denied even with ADMIN_BOOTSTRAP_ENABLED=true left on')

  // ============== F/G: direct regression tests for the bug this round found ==============
  setEnv({})
  reseed([{ userId: 'user_legacyRecord', email: 'legacy@ncj.example', role: 'support' }]) // migrated/foreign role value
  assert(await allowed({ userId: 'user_legacyRecord', email: 'legacy@ncj.example' }) === false, 'F: a pre-existing admin_users record with a non-admin role value (e.g. a migrated "support" row) no longer grants admin — before this fix, ANY matching document, any role, was sufficient')

  reseed([{ userId: 'user_revoked', role: 'admin', active: false }])
  assert(await allowed({ userId: 'user_revoked', email: '' }) === false, 'G: a record explicitly marked active:false (soft-revoked) is denied — the active flag ensureRecord() already writes is now actually enforced on read, not dead code')

  // ============== H: Gaurav's real production account is granted ==============
  // Directive point (1). Production's target config is effectively just
  // ADMIN_EMAILS=gaurav.gemini1992@gmail.com. Exercised with mismatched
  // case and surrounding whitespace on BOTH sides (the allowlist value and
  // the "Clerk-returned" email) to directly prove the Sept 2026 "normalized
  // exact email matching" fix in isAdmin()/isAdminUser() — before that fix,
  // this exact scenario (a real, human-entered env var vs. however Clerk
  // happens to have the address cased) could deny the real admin.
  setEnv({ ADMIN_EMAILS: '  Gaurav.Gemini1992@Gmail.com  ' })
  reseed([])
  assert(await allowed({ userId: 'user_gaurav_real', email: 'gaurav.gemini1992@gmail.com' }) === true, 'H1: Gaurav\'s real account (lowercase, as Clerk would return it) is granted admin even when ADMIN_EMAILS was entered with different case/whitespace')
  assert(await allowed({ userId: 'user_gaurav_real2', email: '  GAURAV.GEMINI1992@GMAIL.COM' }) === true, 'H2: matching is normalized on the INCOMING email too, not just the allowlist side')

  // ============== I: a second, distinct normal account is independently denied ==============
  // Directive point (3) — explicitly two DIFFERENT non-admin accounts, to
  // rule out any check that accidentally keys off "the first user seen" or
  // otherwise conflates separate identities. Reuses B1's normal1 alongside
  // a brand-new normal2 in the SAME configuration (env allowlist set, one
  // legitimate unrelated DB admin present) so neither can piggyback on the
  // other or on the real admin record.
  setEnv({ ADMIN_EMAILS: 'gaurav.gemini1992@gmail.com' })
  reseed([{ userId: 'user_gaurav_real', role: 'super_admin', active: true, source: 'env' }])
  assert(await allowed({ userId: 'user_normal_A', email: 'normal-a@ncj.example' }) === false, 'I1: first normal test account is denied')
  assert(await allowed({ userId: 'user_normal_B', email: 'normal-b@ncj.example' }) === false, 'I2: second, distinct normal test account is independently denied — not merely "not the first denied user again"')
  assert(await allowed({ userId: 'user_gaurav_real', email: 'gaurav.gemini1992@gmail.com' }) === true, 'I3: the real admin is still granted in the same run/configuration where both normal accounts were correctly denied')

  // ============== J: forged userId is denied ==============
  // Directive point (5), labeled distinctly from D1 for direct traceability
  // against the directive's own numbered list. An attacker who somehow gets
  // a string equal to a REAL admin's userId into {userId} but is not
  // actually authenticated as them (e.g. a hypothetical body/param
  // injection bug elsewhere) still needs a matching, un-forgeable email or
  // a genuine admin_users record — a bare userId string alone, attached to
  // an attacker's own (non-matching) email, is not sufficient.
  setEnv({ ADMIN_USER_IDS: 'user_realAdmin1' })
  reseed([])
  assert(await allowed({ userId: 'user_realAdmin1_but_actually_attacker_supplied_string', email: 'attacker@evil.example' }) === false, "J: a userId string that does not EXACTLY match the allowlist (even one crafted to look like it) is denied — there is no partial/fuzzy match")

  // ============== K: forged email is denied ==============
  // Directive point (6), labeled distinctly from D1. An attacker's own
  // account (own userId, own email) gains nothing by also attaching the
  // real admin's email as an extra, forged field — allowed() above only
  // ever reads the {userId,email} pair actually passed in, mirroring how
  // production only ever passes the single (userId,email) pair Clerk's
  // auth()/currentUser() returned for THIS request; there is no code path
  // that reads a second, attacker-suppliable email field.
  setEnv({ ADMIN_EMAILS: 'gaurav.gemini1992@gmail.com' })
  reseed([])
  assert(await allowed({ userId: 'user_attacker2', email: 'attacker2@evil.example', spoofed_email: 'gaurav.gemini1992@gmail.com', adminEmail: 'gaurav.gemini1992@gmail.com' }) === false, "K: an attacker's real (non-matching) email is denied even when extra, differently-named fields carry the real admin's email — allowed() never reads anything but the actual {userId,email} pair")

  // ============== L: normal accounts do not see Admin in the nav (UI visibility) ==============
  // Directive point (4) — explicitly NOT the same thing as B/C/E/etc above.
  // Those prove the AUTHORIZATION boolean; this proves the SEPARATE
  // nav-rendering bug found in the same investigation (packages/ui/layout/
  // Sidebar.jsx and MobileNav.jsx used to map NAV_GROUPS unconditionally,
  // so a non-admin saw "Admin" in the sidebar even though /admin itself
  // always correctly redirected them). getVisibleNavGroups() is what
  // Sidebar.jsx/MobileNav.jsx now call instead of mapping NAV_GROUPS
  // directly (see packages/config/navigation.js) — this exercises that
  // exact function, not a reimplementation of it.
  const adminItemVisible = (groups) => groups.some(g => g.items.some(i => i.key === 'admin'))
  assert(adminItemVisible(getVisibleNavGroups({ isAdmin: false })) === false, 'L1: a normal account (isAdmin:false) never gets an "admin" nav item back from getVisibleNavGroups()')
  assert(adminItemVisible(getVisibleNavGroups({})) === false, 'L2: omitting isAdmin entirely (e.g. before the /api/me/is-admin fetch resolves) defaults to hidden — fails closed, never shows Admin speculatively')
  assert(adminItemVisible(getVisibleNavGroups({ isAdmin: true })) === true, 'L3: a genuine admin (isAdmin:true) still gets the "admin" nav item — the fix does not regress the real admin\'s own navigation')
  const settingsStillThere = getVisibleNavGroups({ isAdmin: false }).some(g => g.items.some(i => i.key === 'settings'))
  assert(settingsStillThere === true, 'L4: filtering out the admin-only item never removes unrelated, non-gated items (e.g. Settings) from the same group')

  // ============================================================================================================
  // M: only the VERIFIED PRIMARY e-mail address can match the allowlist (W1)
  // ============================================================================================================
  // These objects have the shape of Clerk's backend `User` (primaryEmailAddressId, emailAddresses[] with a
  // `verification` that is null or { status }, and the primaryEmailAddress getter).
  const em = (id, emailAddress, status) => ({ id, emailAddress, verification: status === null ? null : { status, strategy: 'email_code' } })
  const clerkUser = ({ id = 'user_x', primary = 'idn_1', emails } = {}) => {
    const list = emails || [em('idn_1', 'someone@ncj.example', 'verified')]
    return { id, primaryEmailAddressId: primary, emailAddresses: list, primaryEmailAddress: list.find(e => e.id === primary) || null }
  }

  setEnv({ ADMIN_EMAILS: 'boss@ncj.example' })
  reseed([])
  const verifiedBoss = clerkUser({ id: 'user_boss', emails: [em('idn_1', 'boss@ncj.example', 'verified')] })
  assert(verifiedPrimaryEmail(verifiedBoss) === 'boss@ncj.example', 'M1: a verified primary address is returned')
  assert(await canOpenAdmin({ userId: 'user_boss', user: verifiedBoss }) === true, 'M2: the owner, with a verified primary address on the settings list, can open Admin')
  for (const status of ['unverified', 'transferable', 'failed', 'expired']) {
    const u = clerkUser({ id: 'user_imp', emails: [em('idn_1', 'boss@ncj.example', status)] })
    assert(verifiedPrimaryEmail(u) === '' && await canOpenAdmin({ userId: 'user_imp', user: u }) === false, `M3: a primary address in state "${status}" is never used, so it cannot match the allowlist`)
  }
  const noVerification = clerkUser({ id: 'user_imp2', emails: [em('idn_1', 'boss@ncj.example', null)] })
  assert(verifiedPrimaryEmail(noVerification) === '' && await canOpenAdmin({ userId: 'user_imp2', user: noVerification }) === false, 'M4: an address with no verification record at all is never used')
  const secondaryOnly = clerkUser({ id: 'user_sec', primary: 'idn_2', emails: [em('idn_1', 'boss@ncj.example', 'verified'), em('idn_2', 'own@elsewhere.example', 'verified')] })
  assert(verifiedPrimaryEmail(secondaryOnly) === 'own@elsewhere.example', 'M5a: the PRIMARY address is the one used, not the first in the list')
  assert(await canOpenAdmin({ userId: 'user_sec', user: secondaryOnly }) === false, 'M5b: a verified but NON-primary address that is on the allowlist does not open Admin')
  const sneaky = clerkUser({ id: 'user_sneaky', primary: 'idn_2', emails: [em('idn_1', 'boss@ncj.example', 'unverified'), em('idn_2', 'sneaky@evil.example', 'verified')] })
  assert(await canOpenAdmin({ userId: 'user_sneaky', user: sneaky }) === false, 'M6: an unconfirmed allowlisted address sitting FIRST in the list (what emailAddresses[0] used to read) does not open Admin while the primary address is someone else\'s')

  setEnv({ ADMIN_USER_IDS: 'user_owner' })
  const ownerUnverified = clerkUser({ id: 'user_owner', emails: [em('idn_1', 'o@ncj.example', 'unverified')] })
  assert(await canOpenAdmin({ userId: 'user_owner', user: ownerUnverified }) === true, 'M7a: the user-id allowlist does not depend on e-mail verification (a Clerk id cannot be typed in by someone else)')
  assert(await canOpenAdmin({ userId: 'user_owner', user: null }) === true, 'M7b: ... nor on the Clerk user lookup succeeding')

  setEnv({ ADMIN_EMAILS: '  Gaurav.Gemini1992@Gmail.com ' })
  const gaurav = clerkUser({ id: 'user_g', emails: [em('idn_1', 'GAURAV.GEMINI1992@gmail.com', 'verified')] })
  assert(await canOpenAdmin({ userId: 'user_g', user: gaurav }) === true, 'M8: matching stays case- and whitespace-insensitive on both sides (exact match otherwise)')
  const lookalike = clerkUser({ id: 'user_g2', emails: [em('idn_1', 'gaurav.gemini1992@gmail.com.evil.example', 'verified')] })
  assert(await canOpenAdmin({ userId: 'user_g2', user: lookalike }) === false, 'M8b: a look-alike address is denied (no prefix or suffix matching)')

  assert(await canOpenAdmin({}) === false && await canOpenAdmin() === false, 'M9a: no identity at all is denied')
  assert(await canOpenAdmin({ userId: '', user: gaurav }) === false, 'M9b: an empty userId is denied even with a matching verified address')
  assert(await canOpenAdmin({ userId: 'user_g3', user: null }) === false, 'M9c: a signed-in id with no user record and no id on the list is denied')

  const noGetter = { id: 'user_boss', primaryEmailAddressId: 'idn_9', emailAddresses: [em('idn_9', 'boss@ncj.example', 'verified')] }
  assert(verifiedPrimaryEmail(noGetter) === 'boss@ncj.example', 'M10a: the primary address is found by id when the primaryEmailAddress getter is absent')
  const noPrimary = { id: 'user_boss', primaryEmailAddressId: null, primaryEmailAddress: null, emailAddresses: [em('idn_1', 'boss@ncj.example', 'verified')] }
  assert(verifiedPrimaryEmail(noPrimary) === '', 'M10b: with no primary address set, nothing is used (there is no fall-back to the first address)')
  setEnv({ ADMIN_EMAILS: 'boss@ncj.example' })
  assert(await canOpenAdmin({ userId: 'user_attacker', user: verifiedBoss }) === false, 'M11: a Clerk user object that belongs to a DIFFERENT id than the signed-in one is not used (identity mismatch ignores the address)')

  // ============================================================================================================
  // N: the settings list rules and saved records (W3, W4)
  // ============================================================================================================
  setEnv({ ADMIN_EMAILS: 'boss@ncj.example' })
  reseed([{ userId: 'user_stray', email: 'stray@ncj.example', role: 'super_admin', active: true }]) // an old record: no `source`
  assert(await allowed({ userId: 'user_stray', email: 'stray@ncj.example' }) === false, 'N1: while the settings list names the owner, an OLD saved super-admin record for someone else grants nothing')
  reseed([{ userId: 'user_manual', email: 'manual@ncj.example', role: 'admin', active: true, source: 'manual', addedBy: 'user_somebody' }])
  assert(await allowed({ userId: 'user_manual', email: 'manual@ncj.example' }) === false, 'N2: ... and neither does a hand-added record')
  assert(await allowed({ userId: 'user_boss', email: 'boss@ncj.example' }) === true, 'N2b: the owner on the settings list still gets in, with those records present')

  setEnv({ ADMIN_EMAILS: 'boss@ncj.example', ADMIN_ALLOW_DB_ROSTER: 'true' })
  reseed([
    { userId: 'user_manual', role: 'admin', active: true, source: 'manual' },
    { userId: 'user_mirror', role: 'super_admin', active: true, source: 'env' },
    { userId: 'user_off', role: 'admin', active: false, source: 'manual' },
    { userId: 'user_foreign', role: 'support', active: true, source: 'manual' },
  ])
  assert(await allowed({ userId: 'user_manual', email: '' }) === true, 'N3a: with the in-app list explicitly switched on (ADMIN_ALLOW_DB_ROSTER=true) a hand-added record grants access')
  assert(await allowed({ userId: 'user_mirror', email: '' }) === false, 'N3b: ... but a record that only mirrors the settings list (source env) never grants access on its own')
  assert(await allowed({ userId: 'user_off', email: '' }) === false, 'N3c: ... an inactive record is denied')
  assert(await allowed({ userId: 'user_foreign', email: '' }) === false, 'N3d: ... a record with a foreign role is denied')
  setEnv({ ADMIN_EMAILS: 'boss@ncj.example', ADMIN_ALLOW_DB_ROSTER: 'yes' })
  assert(await allowed({ userId: 'user_manual', email: '' }) === false, 'N3e: only the exact word "true" switches the in-app list on')

  setEnv({})
  reseed([
    { userId: 'user_legacy', role: 'admin', active: true },
    { userId: 'user_mirror', role: 'super_admin', active: true, source: 'env' },
  ])
  assert(await allowed({ userId: 'user_legacy', email: '' }) === true, 'N4a: with NO settings list configured at all, records still work as they always have (nobody is locked out of an unconfigured site)')
  assert(await allowed({ userId: 'user_mirror', email: '' }) === false, 'N4b: ... except records that only mirror a settings list, which is no longer there')

  setEnv({ ADMIN_USER_IDS: 'user_boss' })
  reseed([{ userId: 'user_boss', email: 'boss@ncj.example', role: 'admin', active: true, source: 'manual', addedBy: 'user_x' }])
  assert(await allowed({ userId: 'user_boss', email: '' }) === true, 'N5a: a person who is on the settings list gets in')
  const keptDoc = fakeCol.docs.find(d => d.userId === 'user_boss')
  assert(keptDoc.role === 'admin' && keptDoc.source === 'manual' && keptDoc.addedBy === 'user_x', 'N5b: letting them in does not overwrite their existing record (role/source stay as they were)')
  reseed([])
  assert(await allowed({ userId: 'user_boss', email: '' }) === true, 'N5c: first time in, a mirror record is created for the roster view')
  const mirror = fakeCol.docs.find(d => d.userId === 'user_boss')
  assert(mirror && mirror.source === 'env' && mirror.role === 'super_admin', 'N5d: ... marked source env')
  setEnv({ ADMIN_USER_IDS: 'user_other' })
  assert(await allowed({ userId: 'user_boss', email: '' }) === false, 'N6a: once the person is taken off the settings list, their old mirror record no longer lets them in')
  setEnv({ ADMIN_USER_IDS: 'user_other', ADMIN_ALLOW_DB_ROSTER: 'true' })
  assert(await allowed({ userId: 'user_boss', email: '' }) === false, 'N6b: ... even with the in-app list switched on')

  setEnv({ ADMIN_BOOTSTRAP_ENABLED: 'true' })
  reseed([])
  assert(await allowed({ userId: 'user_first', email: '' }) === true, 'N7a: bootstrap still works exactly as before on a site with no settings list and an empty roster (explicit opt-in only)')
  setEnv({ ADMIN_USER_IDS: 'user_boss', ADMIN_BOOTSTRAP_ENABLED: 'true' })
  reseed([])
  assert(await allowed({ userId: 'user_first', email: '' }) === false && fakeCol.docs.length === 0, 'N7b: with a settings list, the bootstrap flag does nothing at all: nobody is let in and nothing is written')

  setEnv({ ADMIN_USER_IDS: 'user_boss' })
  class ThrowingCollection extends FakeAdminUsersCollection { async updateOne() { throw new Error('database down') } async findOne() { throw new Error('database down') } }
  global[GLOBAL_KEY].db = new FakeDb(new ThrowingCollection())
  assert(await allowed({ userId: 'user_boss', email: '' }) === true, 'N8a: the owner on the settings list still gets in when the database cannot be written (the record is only for display)')
  assert(await allowed({ userId: 'user_notboss', email: '' }) === false, 'N8b: ... and a stranger is denied, never let in by an error')
  reseed([])

  // ============================================================================================================
  // O: who may change the admin list (W2)
  // ============================================================================================================
  const asUser = (id, email) => clerkUser({ id, emails: [em('idn_1', email || `${id}@ncj.example`, 'verified')] })
  setEnv({ ADMIN_USER_IDS: 'user_owner' })
  reseed([{ userId: 'user_strayAdmin', role: 'super_admin', active: true, source: 'manual' }, { userId: 'user_plain', role: 'admin', active: true, source: 'manual' }])
  assert(await canManageAdmins({ userId: 'user_owner', user: asUser('user_owner') }) === true, 'O1a: the owner (settings list) may manage the admin list')
  assert(await canManageAdmins({ userId: 'user_strayAdmin', user: asUser('user_strayAdmin') }) === false, 'O1b: while the settings list names the owner, a saved SUPER ADMIN record cannot manage the list')
  assert(await canManageAdmins({ userId: 'user_plain', user: asUser('user_plain') }) === false, 'O1c: ... nor can a saved plain admin record')
  assert(await canManageAdmins({ userId: 'user_nobody', user: asUser('user_nobody') }) === false, 'O1d: ... nor an ordinary user')
  const addLocked = await adminUsersService.add({ userId: 'user_new', email: 'new@ncj.example', role: 'super_admin', addedBy: 'user_owner' })
  assert(addLocked.ok === false && addLocked.reason === 'roster_locked' && !fakeCol.docs.some(d => d.userId === 'user_new'), 'O1e: adding someone to the list is refused (roster_locked) and writes nothing while the settings list rules')
  const roleLocked = await adminUsersService.setRole('user_plain', 'super_admin', 'user_owner')
  assert(roleLocked.ok === false && roleLocked.reason === 'roster_locked' && fakeCol.docs.find(d => d.userId === 'user_plain').role === 'admin', 'O1f: promoting someone is refused (roster_locked) and changes nothing')
  const removed = await adminUsersService.remove('user_strayAdmin', 'user_owner')
  assert(removed.ok === true && !fakeCol.docs.some(d => d.userId === 'user_strayAdmin'), 'O1g: the owner can still REMOVE an old record (taking access away is always allowed)')

  setEnv({ ADMIN_USER_IDS: 'user_owner', ADMIN_ALLOW_DB_ROSTER: 'true' })
  reseed([
    { userId: 'user_superManual', role: 'super_admin', active: true, source: 'manual' },
    { userId: 'user_plain', role: 'admin', active: true, source: 'manual' },
    { userId: 'user_mirrorSuper', role: 'super_admin', active: true, source: 'env' },
    { userId: 'user_offSuper', role: 'super_admin', active: false, source: 'manual' },
  ])
  assert(await canManageAdmins({ userId: 'user_owner', user: asUser('user_owner') }) === true, 'O2a: with the in-app list switched on, the owner may manage it')
  assert(await canManageAdmins({ userId: 'user_superManual', user: asUser('user_superManual') }) === true, 'O2b: ... and so may a hand-added super admin')
  assert(await canOpenAdmin({ userId: 'user_plain', user: asUser('user_plain') }) === true && await canManageAdmins({ userId: 'user_plain', user: asUser('user_plain') }) === false, 'O2c: a plain admin can open Admin but cannot change the list (no self-promotion, no adding friends)')
  assert(await canManageAdmins({ userId: 'user_mirrorSuper', user: asUser('user_mirrorSuper') }) === false, 'O2d: a leftover mirror record of someone no longer on the settings list cannot manage the list')
  assert(await canManageAdmins({ userId: 'user_offSuper', user: asUser('user_offSuper') }) === false, 'O2e: an inactive super admin cannot manage the list')
  assert(await canManageAdmins({ userId: 'user_nobody', user: asUser('user_nobody') }) === false, 'O2f: an ordinary user cannot')
  const addOk = await adminUsersService.add({ userId: 'user_new', email: 'new@ncj.example', role: 'admin', addedBy: 'user_owner' })
  assert(addOk.ok === true && fakeCol.docs.some(d => d.userId === 'user_new' && d.source === 'manual' && d.role === 'admin'), 'O2g: with the in-app list switched on, adding works and is stored as a hand-made record')

  setEnv({})
  reseed([{ userId: 'user_superManual', role: 'super_admin', active: true, source: 'manual' }, { userId: 'user_plain', role: 'admin', active: true, source: 'manual' }])
  assert(await canManageAdmins({ userId: 'user_superManual', user: asUser('user_superManual') }) === true, 'O3a: with no settings list at all, a super admin record may manage the list (as before)')
  assert(await canManageAdmins({ userId: 'user_plain', user: asUser('user_plain') }) === false, 'O3b: ... and a plain admin record may not')
  assert(await canManageAdmins({}) === false, 'O3c: no identity, no management')

  // ============================================================================================================
  // P: static checks. Nothing admin can sit outside the guard, no bypass switch, no second door.
  // ============================================================================================================
  const lines = routeSrc.split('\n')
  const guardAt = lines.findIndex(l => l === "    if (route.startsWith('/admin/')) {")
  assert(guardAt > 0, 'P1a: the single admin guard block exists in route.js')
  let guardEnd = -1
  for (let i = guardAt + 1; i < lines.length; i++) if (lines[i] === '    }') { guardEnd = i; break }
  assert(guardEnd - guardAt > 200, `P1b: the guard block is the large one that holds the admin routes (${guardEnd - guardAt} lines)`)
  const outside = []
  lines.forEach((l, i) => { if ((i < guardAt || i > guardEnd) && /['"`]\/admin(\/|['"`])/.test(l)) outside.push(i + 1) })
  assert(outside.length === 0, `P1c: no '/admin...' route literal exists outside the guard block${outside.length ? ' (lines ' + outside.join(', ') + ')' : ''}`)
  const guardHead = lines.slice(guardAt, guardAt + 12).join('\n')
  assert(/canOpenAdmin\(\{ userId, user \}\)/.test(guardHead) && /Forbidden/.test(guardHead) && /status: 403/.test(guardHead), 'P2: the first thing the guard does is canOpenAdmin and a 403 on no')
  const beforeGate = lines.slice(guardAt + 1, guardAt + 12).join('\n')
  assert(!/return cors\(NextResponse\.json\(\s*await/.test(beforeGate.split('Forbidden')[0] || ''), 'P2b: nothing is served before the check')
  assert(/rosterGate/.test(routeSrc) && /Only a super admin can change who has admin access\./.test(routeSrc), 'P3a: route.js has the roster gate with the plain-words refusal')
  for (const needle of ["route === '/admin/users/add'", "admatch && method === 'DELETE'", "admatch && method === 'PATCH'"]) {
    const line = lines.find(l => l.includes(needle)) || ''
    assert(/rosterGate\(\)/.test(line) && line.indexOf('rosterGate()') < line.indexOf('adminUsersService'), `P3b: ${needle} asks rosterGate() before it touches the list`)
  }
  assert(lines.some(l => l.includes("route === '/admin/access-report'") && l.includes('describeAdminAccess')), 'P3c: the owner-only access report route exists inside the guard')
  // Release 17: the owner's Applications view (apply activity). Read-only, inside the one guard, and it takes nothing from the caller.
  const applyAt = lines.findIndex(l => l.includes("route === '/admin/applications/activity'"))
  assert(applyAt > guardAt && applyAt < guardEnd && /method === 'GET'/.test(lines[applyAt]) && lines.filter(l => l.includes("'/admin/applications")).length === 1, 'P3d: the Applications activity route is inside the guard block, answers GET only, and is the only admin applications route')
  let applyEnd = applyAt + 1
  while (applyEnd < lines.length && lines[applyEnd] !== '      }') applyEnd++
  const applyBlock = lines.slice(applyAt, applyEnd + 1).join('\n')
  assert(/applyActivityReport/.test(applyBlock) && !/request\.json\(\)|userId|rosterGate|auditLog/.test(applyBlock), 'P3e: it only reads (no request body, no write, no audit entry) and never passes the caller\'s id to the report')
  const meBlock = routeSrc.slice(routeSrc.indexOf("route === '/me/is-admin'"), routeSrc.indexOf("route === '/me/is-admin'") + 400)
  assert(/canOpenAdmin\(\{ userId, user \}\)/.test(meBlock), 'P4: /me/is-admin (what shows the Admin link) uses the same canOpenAdmin check')
  assert(!/emailAddresses\??\.\[0\]/.test(routeSrc), 'P5a: route.js no longer reads emailAddresses[0] anywhere')
  assert(!/emailAddresses\??\.\[0\]/.test(layoutSrc) && !/emailAddresses\??\.\[0\]/.test(adminSvcSrc), 'P5b: neither the admin layout nor the admin service reads emailAddresses[0]')
  assert(!/isAdmin\(\{ userId, email \}\)/.test(routeSrc) && !/isAdmin\(\{ userId, email \}\)/.test(layoutSrc), 'P5c: the old gate expression is gone from the route and the layout')

  const { readdirSync, statSync } = await import('node:fs')
  const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.next' || name === '.git') continue
      const full = dir + '/' + name
      const st = statSync(full)
      if (st.isDirectory()) walk(full, out); else out.push(full)
    }
    return out
  }
  const root = new URL('../../', import.meta.url).pathname.replace(/\/$/, '')
  const appFiles = walk(root + '/app').map(f => f.slice(root.length + 1))
  const adminDirs = new Set(appFiles.map(f => f.split('/')).filter(parts => parts.slice(0, -1).includes('admin')).map(parts => parts.slice(0, parts.indexOf('admin') + 1).join('/')))
  assert([...adminDirs].every(d => d === 'app/(dashboard)/admin'), `P6a: every page folder named admin lives under app/(dashboard)/admin, behind its layout (found: ${[...adminDirs].join(', ')})`)
  assert(!appFiles.some(f => /^app\/\(dashboard\)\/admin\/.*\/?route\.(js|ts|mjs)$/.test(f)), 'P6b: no route handler lives inside the admin pages folder (it would skip the layout gate)')
  assert(appFiles.includes('app/(dashboard)/admin/layout.jsx') && /canOpenAdmin/.test(layoutSrc), 'P6c: the admin layout exists and uses canOpenAdmin')
  assert(appFiles.includes('app/(dashboard)/admin/applications/page.jsx'), 'P6c2: the Applications page lives under the admin pages folder, so the admin layout gate covers it')
  assert(appFiles.filter(f => /^app\/api\//.test(f) && /\/admin\//.test(f)).length === 0, 'P6d: there is no second API folder for admin; every admin API goes through the guarded catch-all')
  const mwSrc = readFileSync(new URL('../../middleware.js', import.meta.url), 'utf8')
  // Nov 2026 (Release 22): the list of pages that need sign-in moved out of middleware.js into lib/crawler-access.js (PROTECTED_PREFIXES), because the crawler
  // rule needs the same list; the middleware builds the matcher from it ('/admin' and '/admin/:path*' for every entry). The test follows the list, and also
  // proves the new crawler shortcut can never skip /admin, whatever the User-Agent says.
  const { PROTECTED_PREFIXES, shouldBypassClerk } = await import('../../lib/crawler-access.js')
  assert(PROTECTED_PREFIXES.includes('/admin')
    && mwSrc.includes('PROTECTED_PREFIXES.flatMap((p) => [p, `${p}/:path*`])') && mwSrc.includes('if (isProtectedRoute(req)) await auth.protect()'),
  'P7: the sign-in middleware protects /admin and everything under it (the entry is on PROTECTED_PREFIXES, which the matcher expands into /admin and /admin/:path*)')
  const crawlerUas = ['Googlebot/2.1 (+http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', 'Mozilla/5.0 AppleWebKit/537.36 (compatible; Googlebot/2.1)', '']
  assert(['/admin', '/admin/', '/admin/access', '/admin/users/123', '/ADMIN', '/admin%2Faccess'].every(pathname => crawlerUas.every(userAgent => ['GET', 'HEAD', 'POST'].every(method => shouldBypassClerk({ method, pathname, userAgent }) === false))),
  'P7b: the crawler shortcut never skips Clerk for /admin or anything under it, for any method or User-Agent')
  const bypass = /E2E_AUTH_BYPASS|AUTH_BYPASS|SKIP_AUTH|DISABLE_AUTH|NO_AUTH|BYPASS_AUTH|ADMIN_OVERRIDE|FORCE_ADMIN|IS_ADMIN_OVERRIDE/
  const scanned = []
  for (const dir of ['app', 'lib', 'services', 'packages', 'repositories', 'components', 'hooks']) {
    for (const f of walk(root + '/' + dir)) {
      if (!/\.(js|jsx|mjs|ts|tsx)$/.test(f)) continue
      scanned.push(f)
      if (bypass.test(readFileSync(f, 'utf8'))) assert(false, `P8: no auth-bypass or admin-override switch in application code (${f.slice(root.length + 1)})`)
    }
  }
  assert(scanned.length > 300 && !bypass.test(mwSrc) && !bypass.test(routeSrc), `P8: no auth-bypass or admin-override switch anywhere in ${scanned.length} application files, the middleware or the route`)
  const accessSrc = readFileSync(new URL('../../services/admin/admin-access.js', import.meta.url), 'utf8')
  assert(!/process\.env\.(?!ADMIN_)/.test(accessSrc) && !/request|body|searchParams|headers/.test(accessSrc.replace(/\/\/.*$/gm, '')), 'P9: the access module reads only ADMIN_* settings and never anything from a request')

  // P10 / P11: the older, weaker helper is not wired into anything, and the admin settings are read in exactly one place.
  const importsLegacy = []
  const readsSettings = []
  for (const f of scanned) {
    const text = readFileSync(f, 'utf8')
    if (/import\s*\{[^}]*\bisAdmin\b[^}]*\}\s*from\s*['"][^'"]*pricing\.service/.test(text) || /\{[^}]*\bisAdmin\b[^}]*\}\s*=\s*await\s+import\(\s*['"][^'"]*pricing\.service/.test(text)) importsLegacy.push(f.slice(root.length + 1))
    if (/\benv\.ADMIN_(USER_IDS|EMAILS)\b/.test(text)) readsSettings.push(f.slice(root.length + 1))
  }
  assert(importsLegacy.length === 0, `P10: no application file imports the legacy isAdmin helper from pricing.service${importsLegacy.length ? ' (' + importsLegacy.join(', ') + ')' : ''}`)
  assert(readsSettings.sort().join(',') === 'services/admin/admin-users.service.js,services/billing/pricing.service.js', `P11: the Render admin list is read only by the one settings reader (and the unused legacy helper): ${readsSettings.join(', ')}`)

  // ============================================================================================================
  // Q: the access report the owner reads to check that only they can get in
  // ============================================================================================================
  setEnv({ ADMIN_EMAILS: 'gaurav.gemini1992@gmail.com', ADMIN_USER_IDS: 'user_2abcdefghijklmnop9xyz' })
  reseed([
    { userId: 'user_stray_1234567890', email: 'stray.person@example.com', role: 'super_admin', active: true, createdAt: '2026-09-01T00:00:00.000Z' },
    { userId: 'user_2abcdefghijklmnop9xyz', email: 'gaurav.gemini1992@gmail.com', role: 'super_admin', active: true, source: 'env', createdAt: '2026-09-02T00:00:00.000Z' },
  ])
  const owner = clerkUser({ id: 'user_2abcdefghijklmnop9xyz', emails: [em('idn_1', 'gaurav.gemini1992@gmail.com', 'verified')] })
  const report = await describeAdminAccess({ userId: 'user_2abcdefghijklmnop9xyz', user: owner })
  const reportJson = JSON.stringify(report)
  assert(report.mode === 'settings_only', 'Q1: with the settings list naming the owner, the access mode is settings_only')
  assert(report.you.can_open_admin === true && report.you.via === 'settings_user_id' && report.you.email_verified === true, 'Q2: the report says how the reader got in (settings user id) and that the address is verified')
  const stray = report.list.entries.find(e => e.source === 'older record')
  assert(stray && stray.grants_access === false && /ignored/i.test(stray.note), 'Q3: an old super-admin record is listed and clearly marked as granting NOTHING')
  assert(report.list.entries.filter(e => e.grants_access).length === 0, 'Q4: no saved record grants access in this mode')
  assert(!reportJson.includes('gaurav.gemini1992') && !reportJson.includes('stray.person') && !reportJson.includes('user_2abcdefghijklmnop9xyz') && !reportJson.includes('user_stray_1234567890'), 'Q5: the report masks every address and id (it can be looked at over a shoulder)')
  assert(report.settings.email_count === 1 && report.settings.user_id_count === 1 && report.settings.masked.some(m => /^ga\*+92@gmail\.com$/.test(m)), 'Q6: the report shows how many people the settings name, masked (ga***92@gmail.com)')
  assert(report.findings.some(f => /ignored/i.test(f.message)) && !report.findings.some(f => f.severity === 'critical'), 'Q7: the one stray record is reported as an ignored leftover, and nothing critical is raised')

  setEnv({})
  reseed([{ userId: 'user_legacy', role: 'admin', active: true }])
  const open = await describeAdminAccess({ userId: 'user_legacy', user: clerkUser({ id: 'user_legacy' }) })
  assert(open.mode === 'list_only_no_settings' && open.findings.some(f => f.severity === 'critical' && /ADMIN_EMAILS|ADMIN_USER_IDS/.test(f.message)), 'Q8: with no settings list the report says so loudly (critical) and tells the owner which settings to fill in')
  assert(open.you.via === 'saved_record' && open.list.entries[0].grants_access === true, 'Q9: ... and shows which saved record is the one letting people in')

  setEnv({ ADMIN_USER_IDS: 'user_boss', ADMIN_BOOTSTRAP_ENABLED: 'true' })
  reseed([])
  const boot = await describeAdminAccess({ userId: 'user_boss', user: clerkUser({ id: 'user_boss' }) })
  assert(boot.findings.some(f => f.severity === 'high' && /ADMIN_BOOTSTRAP_ENABLED/.test(f.message)), 'Q10: a bootstrap flag left switched on is reported as a high finding')

  setEnv({ ADMIN_EMAILS: 'boss@ncj.example' })
  const unverifiedBoss = clerkUser({ id: 'user_boss', emails: [em('idn_1', 'boss@ncj.example', 'unverified')] })
  const lockedOut = await describeAdminAccess({ userId: 'user_boss', user: unverifiedBoss })
  assert(lockedOut.you.can_open_admin === false && lockedOut.you.email_verified === false && lockedOut.findings.some(f => /verif/i.test(f.message)), 'Q11: a person whose address is on the list but not confirmed is told that is the reason')

  // ============================================================================================================
  // R: the older security-audit and beta-readiness reports tell the same story as the gate (one settings reader)
  // ============================================================================================================
  class FakeAuditCollection {
    constructor(docs = []) { this.docs = docs }
    async countDocuments() { return this.docs.length }
    find() {
      const rows = this.docs.map((d) => ({ ...d }))
      const chain = { sort() { return chain }, limit() { return chain }, project() { return chain }, async toArray() { return rows } }
      return chain
    }
  }
  class FakeAuditDb {
    constructor(adminDocs) { this.adminDocs = adminDocs }
    collection(name) { return new FakeAuditCollection(name === 'admin_users' ? this.adminDocs : []) }
  }
  const { securityAudit, betaReadiness } = await import('../../services/security/audit.js')
  const keepDb = global[GLOBAL_KEY].db
  const withAuditDb = (docs) => { global[GLOBAL_KEY].db = new FakeAuditDb(docs) }
  const checkNamed = (report, name) => report.checks.find((c) => c.name === name)
  const REACH = 'At least one admin can reach /admin/*'
  const POSTURE = 'Admin access is limited to the owner and the Render list (default-deny posture)'

  setEnv({ ADMIN_EMAILS: 'boss@ncj.example' })
  withAuditDb([{ userId: 'user_old', role: 'super_admin', active: true }])
  const auditStrict = await securityAudit()
  assert(auditStrict.admin_env_allowlist_configured === true && auditStrict.admin_saved_list_honored === false && auditStrict.admin_roster_granting_count === 0, 'R1: with the Render list set, the audit says the saved list is not in use and that no saved record grants anything')
  assert(auditStrict.findings.some((f) => /ignored/.test(f.message)) && !auditStrict.findings.some((f) => f.severity === 'critical'), 'R2: ... it reports the old record as an ignored leftover, and nothing critical')
  const readyStrict = await betaReadiness()
  assert(checkNamed(readyStrict, REACH).status === 'PASS' && /Render admin list configured/.test(checkNamed(readyStrict, REACH).detail), 'R3: beta readiness passes the "an admin can get in" check because of the Render list')

  setEnv({})
  withAuditDb([{ userId: 'user_old', role: 'admin', active: true }, { userId: 'user_off', role: 'admin', active: false }])
  const auditCompat = await securityAudit()
  assert(auditCompat.admin_env_allowlist_configured === false && auditCompat.admin_saved_list_honored === true && auditCompat.admin_roster_granting_count === 1, 'R4: with no Render list the audit counts only the saved records that can really open Admin (the switched-off one is not counted)')
  assert(auditCompat.findings.some((f) => f.severity === 'critical' && /ADMIN_EMAILS|ADMIN_USER_IDS/.test(f.message)), 'R5: ... and says loudly, as critical, that the Render list is missing')
  const readyCompat = await betaReadiness()
  assert(checkNamed(readyCompat, REACH).status === 'PASS' && /1 saved admin record/.test(checkNamed(readyCompat, REACH).detail) && checkNamed(readyCompat, POSTURE).status === 'WARNING', 'R6: beta readiness passes only because of the one working saved record, and warns that no admin list is in force')

  withAuditDb([{ userId: 'user_off', role: 'admin', active: false }, { userId: 'user_mirror', role: 'super_admin', active: true, source: 'env' }])
  const readyNone = await betaReadiness()
  assert(checkNamed(readyNone, REACH).status === 'FAIL', 'R7: switched-off records and display mirrors do not count as a way in: with nothing else, the check fails')

  setEnv({ ADMIN_USER_IDS: 'user_boss', ADMIN_BOOTSTRAP_ENABLED: 'true' })
  withAuditDb([])
  const auditBoot = await securityAudit()
  assert(auditBoot.admin_bootstrap_enabled === true && auditBoot.findings.some((f) => f.severity === 'high' && /ADMIN_BOOTSTRAP_ENABLED/.test(f.message)), 'R8: a bootstrap flag left on is reported as a high finding')
  global[GLOBAL_KEY].db = keepDb

  // ============================================================================================================
  // S: the owner's address is built in (W5). From here on the site runs as it ships: ADMIN_BUILT_IN_OWNER is NOT set ('default').
  // ============================================================================================================
  const OWNER = 'gaurav.gemini1992@gmail.com'
  const SHIPPED = { ADMIN_BUILT_IN_OWNER: 'default' }
  const ownerClerk = (id = 'user_owner_any') => clerkUser({ id, emails: [em('idn_1', OWNER, 'verified')] })
  const menuFor = async (userId, user) => getVisibleNavGroups({ isAdmin: await canOpenAdmin({ userId, user }) }).find((g) => g.label === 'Account').items.map((i) => i.key)

  // S1: nothing at all in the Render settings, and a database holding old records of every kind
  setEnv({ ...SHIPPED })
  reseed([
    { userId: 'user_old_super', email: 'old@ncj.example', role: 'super_admin', active: true },                // an old record: no source
    { userId: 'user_hand', role: 'admin', active: true, source: 'manual', addedBy: 'user_somebody' },         // hand-added
    { userId: 'user_boot', role: 'super_admin', active: true, source: 'auto-bootstrap' },                      // from the old first-run switch
  ])
  assert(await canOpenAdmin({ userId: 'user_owner_any', user: ownerClerk() }) === true, 'S1a: signed in with the built-in owner address (verified primary), the owner opens Admin with NOTHING set in the Render settings')
  assert(await canOpenAdmin({ userId: 'user_owner_other_id', user: clerkUser({ id: 'user_owner_other_id', emails: [em('idn_1', '  Gaurav.Gemini1992@GMAIL.com ', 'verified')] }) }) === true, 'S1b: ... whatever the Clerk user id of the account is, and however the address is cased')
  for (const id of ['user_old_super', 'user_hand', 'user_boot']) {
    assert(await canOpenAdmin({ userId: id, user: asUser(id) }) === false, `S1c: the saved record ${id} grants nothing: with nothing in the Render settings the site is no longer in the old "saved records decide" mode`)
  }
  assert(await canOpenAdmin({ userId: 'user_normal', user: asUser('user_normal') }) === false, 'S1d: an ordinary signed-in user is denied')
  assert(await allowed({ userId: 'user_old_super', email: 'old@ncj.example' }) === false, 'S1e: the older two-argument check (isAdminUser) agrees: the old super-admin record does not get in')

  // S2: the bootstrap switch left on cannot make a stranger an admin any more
  setEnv({ ...SHIPPED, ADMIN_BOOTSTRAP_ENABLED: 'true' })
  reseed([])
  assert(await canOpenAdmin({ userId: 'user_first_stranger', user: asUser('user_first_stranger') }) === false && fakeCol.docs.length === 0, 'S2a: with the bootstrap switch left on and an empty database, the first stranger is NOT made an admin and nothing is written')
  assert(await canOpenAdmin({ userId: 'user_owner_any', user: ownerClerk() }) === true, 'S2b: ... while the owner still gets in')

  // S3-S4: look-alikes and addresses that are not confirmed primary addresses never match
  setEnv({ ...SHIPPED })
  reseed([])
  const variants = {
    'a longer domain': 'gaurav.gemini1992@gmail.com.evil.example',
    'the same name on another domain': 'gaurav.gemini1992@evil.example',
    'the googlemail twin': 'gaurav.gemini1992@googlemail.com',
    'the dot-less twin': 'gauravgemini1992@gmail.com',
    'a plus tag': 'gaurav.gemini1992+admin@gmail.com',
    'a longer name': 'xgaurav.gemini1992@gmail.com',
    'a suffix on the name': 'gaurav.gemini1992x@gmail.com',
    'a sub-domain': 'gaurav.gemini1992@mail.gmail.com',
  }
  for (const [what, address] of Object.entries(variants)) {
    const u = clerkUser({ id: 'user_variant', emails: [em('idn_1', address, 'verified')] })
    assert(await canOpenAdmin({ userId: 'user_variant', user: u }) === false, `S3: a verified address that is only ${what} (${address}) is denied: the match is exact`)
  }
  for (const status of ['unverified', 'transferable', 'failed', 'expired']) {
    const u = clerkUser({ id: 'user_imp', emails: [em('idn_1', OWNER, status)] })
    assert(await canOpenAdmin({ userId: 'user_imp', user: u }) === false, `S4a: the owner address in state "${status}" is never used`)
  }
  assert(await canOpenAdmin({ userId: 'user_imp2', user: clerkUser({ id: 'user_imp2', emails: [em('idn_1', OWNER, null)] }) }) === false, 'S4b: ... nor an owner address with no verification record at all')
  const ownerSecondary = clerkUser({ id: 'user_imp3', primary: 'idn_2', emails: [em('idn_1', OWNER, 'verified'), em('idn_2', 'someone.else@ncj.example', 'verified')] })
  assert(await canOpenAdmin({ userId: 'user_imp3', user: ownerSecondary }) === false, 'S4c: ... nor a verified owner address that is only a SECONDARY address (the primary one is somebody else\'s)')
  assert(await canOpenAdmin({ userId: 'user_attacker', user: ownerClerk('user_owner_any') }) === false, 'S4d: a Clerk user object that belongs to a different id than the signed-in one is not used')
  assert(await canOpenAdmin({ userId: 'user_whoever', user: null }) === false && await canOpenAdmin({ userId: 'user_whoever' }) === false, 'S4e: when the Clerk lookup fails (no user object) the address cannot be matched, and nobody is let in by an error')
  assert(await canOpenAdmin({ userId: '', user: ownerClerk('') }) === false && await canOpenAdmin({ user: ownerClerk() }) === false, 'S4f: no signed-in id, no Admin, even with the owner address in hand')
  assert(await allowed({ userId: 'user_attacker3', email: 'attacker@evil.example', spoofed_email: OWNER, adminEmail: OWNER, email2: OWNER }) === false, 'S4g: extra fields carrying the owner address have no effect: only the verified {userId, email} pair is read')

  // S5: the Render list ADDS to the built-in owner; it never replaces it
  setEnv({ ...SHIPPED, ADMIN_USER_IDS: 'user_partner', ADMIN_EMAILS: 'partner@ncj.example' })
  reseed([])
  assert(await canOpenAdmin({ userId: 'user_owner_any', user: ownerClerk() }) === true, 'S5a: with a Render list that names somebody else, the built-in owner still opens Admin')
  assert(await canOpenAdmin({ userId: 'user_partner', user: null }) === true, 'S5b: ... and a person on the Render list by id opens it too (even when the Clerk lookup fails)')
  assert(await canOpenAdmin({ userId: 'user_p2', user: asUser('user_p2', 'partner@ncj.example') }) === true, 'S5c: ... and by verified primary address')
  assert(await canOpenAdmin({ userId: 'user_nobody', user: asUser('user_nobody') }) === false, 'S5d: anybody else is still denied')

  // S6: who may change the admin list: only the owner, and nothing can be added from the browser while the saved list is off
  setEnv({ ...SHIPPED })
  reseed([{ userId: 'user_strayAdmin', role: 'super_admin', active: true, source: 'manual' }, { userId: 'user_plain', role: 'admin', active: true, source: 'manual' }])
  assert(await canManageAdmins({ userId: 'user_owner_any', user: ownerClerk() }) === true, 'S6a: the owner may manage the admin list')
  assert(await canManageAdmins({ userId: 'user_strayAdmin', user: asUser('user_strayAdmin') }) === false && await canManageAdmins({ userId: 'user_plain', user: asUser('user_plain') }) === false, 'S6b: no saved record, super admin or plain admin, may')
  const addShipped = await adminUsersService.add({ userId: 'user_new', email: 'new@ncj.example', role: 'super_admin', addedBy: 'user_owner_any' })
  const roleShipped = await adminUsersService.setRole('user_plain', 'super_admin', 'user_owner_any')
  assert(addShipped.reason === 'roster_locked' && roleShipped.reason === 'roster_locked' && !fakeCol.docs.some((d) => d.userId === 'user_new') && fakeCol.docs.find((d) => d.userId === 'user_plain').role === 'admin', 'S6c: with nothing set in the Render settings, adding or promoting anyone is refused (roster_locked): the browser can never create a second admin')
  assert((await adminUsersService.remove('user_strayAdmin', 'user_owner_any')).ok === true && !fakeCol.docs.some((d) => d.userId === 'user_strayAdmin'), 'S6d: ... while clearing out an old record is still allowed')
  setEnv({ ...SHIPPED, ADMIN_ALLOW_DB_ROSTER: 'true' })
  reseed([{ userId: 'user_hand', role: 'admin', active: true, source: 'manual' }])
  assert(await canOpenAdmin({ userId: 'user_hand', user: asUser('user_hand') }) === true && await canOpenAdmin({ userId: 'user_owner_any', user: ownerClerk() }) === true, 'S6e: only with ADMIN_ALLOW_DB_ROSTER=true do saved records open Admin (and the owner still does)')

  // S7: the break-glass switch and what does NOT trigger it
  for (const off of ['off', 'OFF', ' off ']) {
    setEnv({ ADMIN_BUILT_IN_OWNER: off, ADMIN_USER_IDS: 'user_boss' })
    reseed([])
    assert(await canOpenAdmin({ userId: 'user_owner_any', user: ownerClerk() }) === false, `S7a: ADMIN_BUILT_IN_OWNER="${off}" switches the built-in address off: the owner address alone no longer opens Admin`)
  }
  assert(await canOpenAdmin({ userId: 'user_boss', user: null }) === true, 'S7b: ... and the Render list still works')
  for (const keep of ['', 'false', '0', 'no', 'disabled', 'of', 'true', 'on']) {
    setEnv({ ADMIN_BUILT_IN_OWNER: keep })
    reseed([])
    assert(await canOpenAdmin({ userId: 'user_owner_any', user: ownerClerk() }) === true, `S7c: ADMIN_BUILT_IN_OWNER="${keep}" is not the word "off", so the built-in owner stays in force`)
  }

  // S8: the Account menu, for two different sign-ins and for the look-alike: Settings for everybody, Admin only for the owner address
  setEnv({ ...SHIPPED })
  reseed([{ userId: 'user_old_super', role: 'super_admin', active: true }])
  const ownerMenu = await menuFor('user_owner_any', ownerClerk())
  const userMenu = await menuFor('user_normal', asUser('user_normal'))
  const staleAdminMenu = await menuFor('user_old_super', asUser('user_old_super'))
  const lookalikeMenu = await menuFor('user_variant', clerkUser({ id: 'user_variant', emails: [em('idn_1', 'gaurav.gemini1992@googlemail.com', 'verified')] }))
  assert(ownerMenu.join(',') === 'settings,admin', `S8a: signed in as the owner address, the Account menu shows Settings and Admin (${ownerMenu.join(', ')})`)
  assert(userMenu.join(',') === 'settings', `S8b: an ordinary user sees only Settings (${userMenu.join(', ')})`)
  assert(staleAdminMenu.join(',') === 'settings' && lookalikeMenu.join(',') === 'settings', 'S8c: neither an old saved admin record nor a look-alike address shows Admin')

  // ============================================================================================================
  // T: the access report with the built-in owner
  // ============================================================================================================
  setEnv({ ...SHIPPED })
  reseed([{ userId: 'user_stray_1234567890', email: 'stray.person@example.com', role: 'super_admin', active: true, createdAt: '2026-09-01T00:00:00.000Z' }])
  const repOwner = await describeAdminAccess({ userId: 'user_owner_any', user: ownerClerk() })
  const repOwnerJson = JSON.stringify(repOwner)
  assert(repOwner.mode === 'owner_only' && repOwner.you.can_open_admin === true && repOwner.you.via === 'built_in_owner' && repOwner.you.email_verified === true, 'T1: with nothing in the Render settings the report says "owner only" and that the reader got in through the built-in owner address')
  assert(repOwner.settings.built_in_owner_on === true && repOwner.settings.built_in_owner_masked.length === 1 && /^ga\*+92@gmail\.com$/.test(repOwner.settings.built_in_owner_masked[0]) && repOwner.settings.user_id_count === 0 && repOwner.settings.email_count === 0 && repOwner.settings.masked.length === 0 && repOwner.settings.others_on_render_list === 0, 'T2: it shows the built-in address masked (ga***92@gmail.com), and that the Render list itself is empty')
  assert(!repOwnerJson.includes('gaurav.gemini1992') && !repOwnerJson.includes('stray.person') && !repOwnerJson.includes('user_owner_any') && !repOwnerJson.includes('user_stray_1234567890'), 'T3: the report still masks every address and id')
  assert(!repOwner.findings.some((f) => f.severity === 'critical' || f.severity === 'high') && repOwner.findings.some((f) => /ignored/i.test(f.message)), 'T4: nothing critical or high is raised; the old stray record is reported as an ignored leftover')
  assert(repOwner.list.entries.length === 1 && repOwner.list.entries[0].grants_access === false && /Ignored/.test(repOwner.list.entries[0].note), 'T5: the stray record is listed and marked as granting nothing')

  setEnv({ ...SHIPPED, ADMIN_USER_IDS: 'user_owner_any', ADMIN_EMAILS: OWNER })
  reseed([])
  const repOwn = await describeAdminAccess({ userId: 'user_owner_any', user: ownerClerk() })
  assert(repOwn.mode === 'owner_only' && repOwn.settings.others_on_render_list === 0 && !repOwn.findings.some((f) => f.severity !== 'medium' && f.severity !== undefined && f.severity !== 'info'), 'T6: when the Render list names only the owner (own id and own address) it is still "owner only", and nobody else is counted')

  setEnv({ ...SHIPPED, ADMIN_USER_IDS: 'user_owner_any,user_friend_1234567', ADMIN_EMAILS: `${OWNER},friend@ncj.example` })
  reseed([])
  const repOthers = await describeAdminAccess({ userId: 'user_owner_any', user: ownerClerk() })
  assert(repOthers.mode === 'settings_only' && repOthers.settings.others_on_render_list === 2 && repOthers.findings.some((f) => f.severity === 'high' && /2 other entries/.test(f.message)), 'T7: another id and another address on the Render list are counted and raised as a high finding ("Admin should be only yours")')
  assert(!JSON.stringify(repOthers).includes('friend@ncj.example') && !JSON.stringify(repOthers).includes('user_friend_1234567'), 'T7b: ... without ever showing them in full')

  setEnv({ ...SHIPPED, ADMIN_USER_IDS: 'user_test' })
  reseed([])
  const repStub = await describeAdminAccess({ userId: 'user_test', user: clerkUser({ id: 'user_test', emails: [em('idn_1', 'test@example.com', 'verified')] }) })
  assert(repStub.mode === 'settings_only' && repStub.you.via === 'settings_user_id' && repStub.settings.others_on_render_list === 0 && repStub.settings.built_in_owner_on === true, 'T8: a reader who is on the Render list by id but is not the owner address sees "settings_only", via the id, with no "others" finding')

  setEnv({ ...SHIPPED, ADMIN_ALLOW_DB_ROSTER: 'true' })
  reseed([])
  const repList = await describeAdminAccess({ userId: 'user_owner_any', user: ownerClerk() })
  assert(repList.mode === 'settings_and_list' && repList.findings.some((f) => f.severity === 'medium' && /ADMIN_ALLOW_DB_ROSTER/.test(f.message)), 'T9: the saved list switched on is reported as "settings_and_list" with a medium finding')

  setEnv({ ADMIN_BUILT_IN_OWNER: 'off', ADMIN_USER_IDS: 'user_boss' })
  reseed([])
  const repOff = await describeAdminAccess({ userId: 'user_boss', user: clerkUser({ id: 'user_boss' }) })
  assert(repOff.mode === 'settings_only' && repOff.settings.built_in_owner_on === false && repOff.settings.built_in_owner_masked.length === 0 && repOff.findings.some((f) => f.severity === 'medium' && /ADMIN_BUILT_IN_OWNER=off/.test(f.message)), 'T10: with the built-in address switched off the report says so (medium finding) and lists no built-in address')
  setEnv({ ADMIN_BUILT_IN_OWNER: 'off' })
  reseed([{ userId: 'user_legacy', role: 'admin', active: true }])
  const repOffNone = await describeAdminAccess({ userId: 'user_legacy', user: clerkUser({ id: 'user_legacy' }) })
  assert(repOffNone.mode === 'list_only_no_settings' && repOffNone.findings.some((f) => f.severity === 'critical' && /ADMIN_BUILT_IN_OWNER/.test(f.message) && /ADMIN_EMAILS/.test(f.message)), 'T11: switched off AND no Render list is the one critical case, and the message says how to fix it')

  // ============================================================================================================
  // U: the audit reports and static checks for the built-in owner
  // ============================================================================================================
  setEnv({ ...SHIPPED })
  withAuditDb([{ userId: 'user_old', role: 'super_admin', active: true }])
  const auditShipped = await securityAudit()
  assert(auditShipped.admin_built_in_owner_on === true && auditShipped.admin_env_allowlist_configured === true && auditShipped.admin_saved_list_honored === false && auditShipped.admin_roster_granting_count === 0 && !auditShipped.findings.some((f) => f.severity === 'critical'), 'U1: the older audit report, with nothing in the Render settings: built-in owner on, saved list not in use, no saved record grants anything, nothing critical')
  assert(auditShipped.findings.some((f) => /ignored/.test(f.message) && /owner address/.test(f.message)), 'U2: ... and the old record is reported as an ignored leftover in the new wording')
  const readyShipped = await betaReadiness()
  assert(checkNamed(readyShipped, REACH).status === 'PASS' && /built-in owner address/.test(checkNamed(readyShipped, REACH).detail) && checkNamed(readyShipped, POSTURE).status === 'PASS', 'U3: beta readiness passes the admin checks because of the built-in owner address')
  setEnv({ ADMIN_BUILT_IN_OWNER: 'off' })
  withAuditDb([])
  const auditOff = await securityAudit()
  assert(auditOff.admin_built_in_owner_on === false && auditOff.findings.some((f) => f.severity === 'critical' && /ADMIN_BUILT_IN_OWNER/.test(f.message)), 'U4: switched off with no Render list, the older audit raises the critical finding and names ADMIN_BUILT_IN_OWNER')
  global[GLOBAL_KEY].db = keepDb

  // Static: the built-in address lives in exactly one place, is frozen, and its setting is read in exactly one place
  const ownerDefs = []
  const ownerSettingReaders = []
  const ownerSettingMentions = []
  for (const f of scanned) {
    const text = readFileSync(f, 'utf8')
    if (/BUILT_IN_OWNER_EMAILS\s*=/.test(text)) ownerDefs.push(f.slice(root.length + 1))
    if (/\benv\.ADMIN_BUILT_IN_OWNER\b|\benv\[\s*['"]ADMIN_BUILT_IN_OWNER['"]\s*\]/.test(text)) ownerSettingReaders.push(f.slice(root.length + 1))
    if (/ADMIN_BUILT_IN_OWNER/.test(text)) ownerSettingMentions.push(f.slice(root.length + 1))
  }
  assert(ownerDefs.join(',') === 'services/admin/admin-users.service.js', `U5: the built-in owner list is defined in exactly one file: ${ownerDefs.join(', ')}`)
  const { BUILT_IN_OWNER_EMAILS } = await import('../../services/admin/admin-users.service.js')
  assert(Object.isFrozen(BUILT_IN_OWNER_EMAILS) && BUILT_IN_OWNER_EMAILS.length === 1 && BUILT_IN_OWNER_EMAILS[0] === OWNER, 'U6: it is frozen and holds exactly one address, the owner\'s')
  assert(ownerSettingReaders.join(',') === 'services/admin/admin-users.service.js', `U7: ADMIN_BUILT_IN_OWNER is read from the environment only by the one settings reader (${ownerSettingReaders.join(', ')}); other files only mention it in wording (${ownerSettingMentions.filter((f) => !ownerSettingReaders.includes(f)).join(', ')})`)
  assert(!/process\.env\.ADMIN_BUILT_IN_OWNER|env\.ADMIN_BUILT_IN_OWNER/.test(readFileSync(new URL('../../services/admin/admin-access.js', import.meta.url), 'utf8')) && !/process\.env\.ADMIN_BUILT_IN_OWNER|env\.ADMIN_BUILT_IN_OWNER/.test(readFileSync(new URL('../../services/security/audit.js', import.meta.url), 'utf8')), 'U8: the report and the audit take the built-in setting from readAdminEnv(), never from the environment themselves')

  // Static: nothing keeps the answer to "may this person see Admin" around for the next person
  const shellSrc = readFileSync(new URL('../../packages/ui/layout/Shell.jsx', import.meta.url), 'utf8')
  assert(/fetch\('\/api\/me\/is-admin',\s*\{\s*cache:\s*'no-store'\s*\}\)/.test(shellSrc) && /useUser\(\)/.test(shellSrc) && /\[signedInId\]/.test(shellSrc) && /setIsAdmin\(false\)\s*\n\s*if \(!signedInId\)/.test(shellSrc), 'U9: the menu asks again whenever the signed-in person changes, resets to "no" first, and never uses a cached answer')
  assert(/route === '\/me\/is-admin'[\s\S]{0,500}Cache-Control': 'no-store'/.test(routeSrc) && /route === '\/admin\/access-report'[^\n]*Cache-Control': 'no-store'/.test(routeSrc), 'U10: /me/is-admin and /admin/access-report are answered with Cache-Control: no-store')

  restoreEnv()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll admin-authorization assertions passed.')
}

run()
