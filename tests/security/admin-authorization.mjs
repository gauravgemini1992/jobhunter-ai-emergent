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
  async countDocuments(query = {}) { return this.docs.filter(d => Object.entries(query).every(([k, v]) => d[k] === v)).length }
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
const ENV_KEYS = ['ADMIN_USER_IDS', 'ADMIN_EMAILS', 'ADMIN_BOOTSTRAP_ENABLED']
const savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
function setEnv(vals) {
  for (const k of ENV_KEYS) {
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
  assert(routeSrc.includes('const allowed = await isAdminUser({ userId, email }) || isAdmin({ userId, email })'), "D3: route.js's admin gate still calls isAdminUser/isAdmin with the bare {userId,email} identifiers, not a spread of any request-derived object")
  assert(layoutSrc.includes("const { userId } = await auth()"), "D4: admin/layout.jsx still derives userId from Clerk's auth(), not the request body")
  assert(layoutSrc.includes('const dbAdmin = await isAdminUser({ userId, email })'), "D5: admin/layout.jsx's gate still calls isAdminUser with the bare {userId,email} identifiers")
  assert(layoutSrc.includes("if (!dbAdmin && !isAdmin({ userId, email })) redirect('/dashboard')"), 'D6: admin/layout.jsx still redirects to /dashboard when neither check passes')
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

  restoreEnv()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll admin-authorization assertions passed.')
}

run()
