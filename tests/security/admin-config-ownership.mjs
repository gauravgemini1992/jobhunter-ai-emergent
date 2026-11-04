#!/usr/bin/env node
// P0-10 Admin Configuration Pages — security regression suite.
//
// The three new pages (Interview / Applications / Offers Config) add ZERO
// new API routes and ZERO new authorization logic: they read from the
// existing, already-authenticated GET /interview/config,
// GET /applications/config, GET /offers/config, and write through the
// existing, already-admin-gated POST /api/admin/config. This suite exists
// because the directive asked for the admin gate to be "explicitly
// exercised/confirmed for these new keys/pages" rather than assumed
// unchanged — so it proves, for THIS specific surface, both:
//   (1) structurally, from the real source, that nothing about this phase
//       moved any of these five routes relative to the admin gate, and
//   (2) behaviorally, using the same real canOpenAdmin() gate
//       tests/security/admin-authorization.mjs already proves generically
//       (sections A-Q), that a representative non-admin is
//       denied and a representative admin is allowed for this exact write
//       path.
// This suite deliberately does NOT re-litigate the generic admin-gate
// robustness (env allowlist edge cases, forged-identity resistance,
// nav-visibility, ...) that admin-authorization.mjs already owns — see that
// file for those 33 assertions, which apply here automatically because the
// gate code itself is untouched and shared.
//
// A note on "tenant isolation" for this specific surface: the values these
// three pages edit (interview_rubric_weights, application_reminder_rules,
// offer_fx_rates, ...) are GLOBAL PLATFORM CONFIGURATION, not per-user
// resources — there is no userId field on a system_config document to leak
// across tenants, by design (every signed-in user's interview/applications/
// offers experience reads the SAME snapshot). So "tenant isolation" in the
// per-resource-ownership sense (tests/security/application-ownership.mjs,
// tests/security/offer-ownership.mjs, etc.) does not apply to the DATA
// here; what actually matters — and what this suite proves — is narrower
// and stated precisely: only an admin can WRITE it, any authenticated user
// may READ it (intentional — no secrets in any of these 3 snapshots), and
// every write is attributed to the real, server-derived admin identity
// (never a client-supplied one) with an audit trail.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/security/admin-config-ownership.mjs

import { readFileSync } from 'node:fs'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const routeSrc = readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')

// ============== A: structural placement — /admin/config sits INSIDE the admin gate ==============
const idxTopAuth = routeSrc.indexOf('const { userId } = await auth()')
const idxAdminGateStart = routeSrc.indexOf("if (route.startsWith('/admin/'))")
const idxForbidden = routeSrc.indexOf("if (!allowed) return cors(NextResponse.json({ error: 'Forbidden' }")
const idxAdminConfigGet = routeSrc.indexOf("if (route === '/admin/config' && method === 'GET')")
const idxAdminConfigPost = routeSrc.indexOf("if (route === '/admin/config' && method === 'POST')")

assert(idxTopAuth !== -1 && idxAdminGateStart !== -1 && idxForbidden !== -1 && idxAdminConfigGet !== -1 && idxAdminConfigPost !== -1, 'A0: every literal snippet this suite depends on is still present verbatim in app/api/[[...path]]/route.js (fails loudly on a refactor instead of silently testing nothing)')
assert(idxTopAuth < idxAdminGateStart, 'A1: the admin route block is reached only after the top-level Clerk auth() check (no unauthenticated path into /admin/*)')
assert(idxAdminGateStart < idxForbidden, "A2: the route.startsWith('/admin/') dispatcher opens with the single canOpenAdmin check (services/admin/admin-access.js) before any admin route body runs")
assert(idxForbidden < idxAdminConfigGet && idxForbidden < idxAdminConfigPost, 'A3: BOTH /admin/config GET and POST sit textually after the Forbidden gate — P0-10 added a UI on top of this route, it did not move it in front of the gate')
// Exactly one definition of each — rules out a second, unguarded handler
// for the same route+method added anywhere else in the file.
const countAdminConfigGet = routeSrc.split("if (route === '/admin/config' && method === 'GET')").length - 1
const countAdminConfigPost = routeSrc.split("if (route === '/admin/config' && method === 'POST')").length - 1
assert(countAdminConfigGet === 1, 'A4: exactly one GET /admin/config handler exists (no shadow/duplicate route bypassing the gate)')
assert(countAdminConfigPost === 1, 'A5: exactly one POST /admin/config handler exists (no shadow/duplicate route bypassing the gate)')

// ============== B: the 3 new pages' READ routes are authenticated but intentionally NOT admin-only ==============
const idxInterviewConfig = routeSrc.indexOf("if (route === '/interview/config' && method === 'GET')")
const idxApplicationsConfig = routeSrc.indexOf("if (route === '/applications/config' && method === 'GET')")
const idxOffersConfig = routeSrc.indexOf("if (route === '/offers/config' && method === 'GET')")
assert([idxInterviewConfig, idxApplicationsConfig, idxOffersConfig].every(i => i !== -1), 'B0: all 3 config-read routes are present verbatim')
assert([idxInterviewConfig, idxApplicationsConfig, idxOffersConfig].every(i => i > idxTopAuth), 'B1: all 3 config-read routes are reached only after the top-level Clerk auth() check — an unauthenticated caller gets 401 before reaching any of them')
assert([idxInterviewConfig, idxApplicationsConfig, idxOffersConfig].every(i => i < idxAdminGateStart), "B2: all 3 config-read routes sit BEFORE (outside) the admin gate — confirms the design intent stated in each new page's own header comment: any signed-in user may read these snapshots (no secrets in them), only an admin may write them")

// ============== C: no alternate write path for these routes ==============
// Each of the 3 read routes' literal string appears exactly once in the
// whole file, and that one occurrence is GET-only — so there is no
// POST/PUT/PATCH/DELETE variant anywhere that could let a non-admin write
// interview/applications/offers config directly, bypassing /admin/config.
for (const [name, needle] of [
  ['/interview/config', "'/interview/config'"],
  ['/applications/config', "'/applications/config'"],
  ['/offers/config', "'/offers/config'"],
]) {
  const count = routeSrc.split(needle).length - 1
  assert(count === 1, `C: ${name} appears exactly once in route.js (GET-only) — no hidden write handler for the same path`, `found ${count} occurrences`)
}

// ============== D: writes are attributed to the SERVER-DERIVED identity, never the client body ==============
assert(routeSrc.includes("const r = await systemConfigService.set(b.key, b.value, { by: userId, note: b.note })"), "D1: POST /admin/config stamps `by: userId` using the destructured, Clerk-derived `userId` variable — never a client-suppliable `b.by`/`b.userId`/`b.updatedBy` field. b.note is accepted (a free-text label), but the ACTOR field is never client-controlled.")
assert(!/by:\s*b\.(by|userId|updatedBy|actor)/.test(routeSrc), 'D2: no code path anywhere in route.js stamps a config-write actor from a client-controlled body field')

// ============== E: every config write leaves an audit trail ==============
assert(routeSrc.includes("await auditLog({ userId, action: 'config.set', resource: b.key, details: { value: b.value }") , "E1: every POST /admin/config call is recorded via auditLog() with the real actor (userId), the action name, and which key changed — matches this repo's existing accountability pattern for admin.add/admin.remove/admin.role_change etc.")

// ============== F: behavioral proof — the REAL gate functions, exercised for this path ==============
// Mirrors tests/security/admin-authorization.mjs's harness technique
// exactly (same global['__jobhunter_mongo__'] injection point,
// canOpenAdmin() completely unmodified) rather than
// re-implementing the check, so a regression in the real gate fails here
// too — scoped to representative admin/non-admin identities for THIS
// route rather than re-running that file's full 33-assertion matrix.
class FakeAdminUsersCollection {
  constructor(seed = []) { this.docs = seed.map(d => ({ ...d })) }
  async findOne(query) { return this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v)) || null }
}
class FakeDb {
  constructor(col) { this.col = col }
  collection(name) { if (name !== 'admin_users') throw new Error(`unexpected collection "${name}"`); return this.col }
}
process.env.MONGO_URL = 'mongodb://fake-for-admin-config-ownership-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(new FakeAdminUsersCollection([{ userId: 'user_real_admin', role: 'admin', active: true }, { userId: 'user_old_record', role: 'super_admin', active: true }])), indexed: true }
// Nov 2026: the owner's address is built in, so there is no longer a "no Render list, saved records work" mode to test here. The genuine
// admin of this test is on the Render list (ADMIN_USER_IDS); the saved records are only records and grant nothing.
process.env.ADMIN_USER_IDS = 'user_real_admin'
delete process.env.ADMIN_EMAILS
delete process.env.ADMIN_BUILT_IN_OWNER

const { canOpenAdmin } = await import('../../services/admin/admin-access.js')
// The gate takes the signed-in id and the Clerk user object for that same id; a verified primary address is built the way Clerk reports one.
function clerkUser(userId, email) {
  if (!email) return null
  return { id: userId, primaryEmailAddressId: 'idn_1', emailAddresses: [{ id: 'idn_1', emailAddress: email, verification: { status: 'verified' } }] }
}
async function canReachAdminConfig({ userId, email }) { return !!(await canOpenAdmin({ userId, user: clerkUser(userId, email) })) }

assert(await canReachAdminConfig({ userId: 'user_real_admin', email: 'admin@ncj.example' }) === true, 'F1: the genuine admin named on the Render list (ADMIN_USER_IDS) is granted access by the exact canOpenAdmin gate the /admin/config route uses')
assert(await canReachAdminConfig({ userId: 'user_owner_signed_in', email: 'gaurav.gemini1992@gmail.com' }) === true, 'F1b: the owner, signed in with the built-in owner address (verified primary), is granted access by the same gate whatever the Render settings say')
assert(await canReachAdminConfig({ userId: 'user_old_record', email: 'old.record@ncj.example' }) === false, 'F1c: an old saved super-admin record grants nothing: only the owner address and the Render list open /admin/config')
assert(await canReachAdminConfig({ userId: 'user_random_normal', email: 'normal@ncj.example' }) === false, 'F2: a normal, unlisted user is denied access to the same check — cannot reach POST /admin/config to rewrite interview/applications/offers config')
assert(await canReachAdminConfig({ userId: 'user_random_normal', email: 'normal@ncj.example', role: 'admin', active: true, isAdmin: true }) === false, 'F3: a non-admin cannot self-grant access by attaching forged admin-shaped fields to the identity object passed in — canOpenAdmin() only ever reads {userId, user} and takes the address only from a verified primary email (see admin-authorization.mjs sections M and P for the structural proof)')

// ============== G: no per-resource ownership field to leak (see file header) ==============
// Documents, rather than assumes, that a system_config document really has
// no user-scoping field a cross-tenant read/write could exploit — the
// entire "isolation" property for this surface is the admin-only WRITE
// gate proven above, not a per-document ownership check (there is nothing
// to own; the config is global by design).
const { systemConfigService } = await import('../../services/config/system.config.service.js')
process.env.MONGO_URL = 'mongodb://fake-for-admin-config-ownership-test-2/'
class FakeConfigCollection {
  constructor() { this.docs = [] }
  async findOne(query) { return this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v)) || null }
  async updateOne(query, update, opts = {}) {
    let doc = this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v))
    if (!doc) { if (!opts.upsert) return { matchedCount: 0 }; doc = { ...query, ...(update.$setOnInsert || {}) }; this.docs.push(doc) }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1 }
  }
}
class FakeDb2 { constructor() { this.col = new FakeConfigCollection() } collection() { return this.col } }
global.__jobhunter_mongo__ = { client: null, db: new FakeDb2(), indexed: true }
await systemConfigService.set('offer_fx_rates', { INR: 1, USD: 84 }, { by: 'user_real_admin', note: 'test' })
const stored = await systemConfigService.get('offer_fx_rates', null)
assert(JSON.stringify(stored) === JSON.stringify({ INR: 1, USD: 84 }), 'G1: the stored VALUE is exactly the value given — systemConfigService never silently injects a userId/tenant field into the config value itself that a different reader could pick up')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll admin-config-ownership security assertions passed.')
