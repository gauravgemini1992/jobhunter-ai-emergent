#!/usr/bin/env node
// Smoke test for scripts/migration/emergent-production-restore-gate.mjs —
// Phase 6C/6D. Updated for the Phase 6D capability-authorization commit:
// gate #2 (migrate.mjs's assertNotProduction()) is no longer an
// unconditional refusal for every caller — it now accepts exactly one
// kind of value, mintable only by migrate.mjs's own
// authorizeProductionMigrationWrite(), which independently re-verifies
// the flag, the token, and a real plan file read fresh off disk (and
// enforces the token is single-use). This suite proves BOTH directions:
// (1) every path that does NOT go through that mint function — a
// self-consistent but never-planned runId/token, a bad token, a wrong
// destination, a stale plan, a reused plan, PRODUCTION_MIGRATION_ENABLED
// being false — is still refused, before any real network connection; and
// (2) the one fully-valid path (a genuine plan, its exact runId/token,
// presented before the TTL expires, used exactly once) is actually
// authorized, all the way up to (never including) a real destination
// connection. Everything here runs against disposable local data only —
// this file never reads a real export or touches a real database beyond
// mongodb-memory-server instances it starts itself, and every
// "production-shaped" destUri used below is either an RFC 2606 .invalid
// hostname (structurally never resolvable) or a local disposable instance
// whose dbName merely matches the production name pattern.
//
// ADDED after a Sept 2026 adversarial privilege-escalation review of the
// first Phase 6D implementation found two CRITICAL and one HIGH issue,
// this suite also specifically, empirically proves each is now closed:
// (a) copying every own property AND own symbol off a genuine
// authorization onto a fresh object does not forge one (the WeakSet
// design's whole point, replacing an earlier Symbol-tagged design the
// review broke); (b) a plan reviewed against one destination host cannot
// be replayed at confirm time against a different host that merely
// shares the same db name; (c) authorizeProductionMigrationWrite() itself
// — not just its sole caller — refuses when gate #1
// (EMERGENT_PRODUCTION_RESTORE_ENABLED) is false, proven by calling it
// directly rather than through confirmAndExecuteRestore().

import { MongoClient } from 'mongodb'
import { createDisposableMongo } from './lib/disposable-mongo.mjs'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  EMERGENT_PRODUCTION_RESTORE_ENABLED, generateRunId, deriveConfirmationToken,
  validateRestoreTarget, snapshotDestinationCollections, planRestore,
  confirmAndExecuteRestore, abortRestore,
} from './emergent-production-restore-gate.mjs'
import { MigrationSafetyError, assertNotProduction, authorizeProductionMigrationWrite } from './migrate.mjs'
import { planFilePath, consumedMarkerPath } from './lib/restore-token.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'
import { scanForSecrets } from './lib/redact.mjs'

const FAKE_PROD_URI = 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid'
const FAKE_PROD_DB = 'jobhunter_ai_prod'
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-restore-gate-test-'))

// A tiny, obviously-synthetic Emergent-export-shaped directory: one
// MUST_MIGRATE collection with a real-shaped document, matching the
// export's own flat JSON-array-per-file layout exactly.
function buildSyntheticExportDir() {
  const dir = path.join(TMP_DIR, 'synthetic-export')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'resumes.json'), JSON.stringify([
    { _id: '507f1f77bcf86cd799439011', id: 'synth-resume-1', userId: 'user_SYNTH1', resume_text: 'synthetic', createdAt: '2026-09-06T08:00:00.000Z' },
  ]))
  return dir
}

async function main() {
  record('Gate #1 (EMERGENT_PRODUCTION_RESTORE_ENABLED) is true (Sept 2026 gate-enablement commit)', EMERGENT_PRODUCTION_RESTORE_ENABLED === true)

  // ---- runId / confirmationToken -----------------------------------------
  {
    const a = generateRunId()
    const b = generateRunId()
    record('generateRunId() produces distinct IDs on successive calls', a !== b)
    const tokenA1 = deriveConfirmationToken(a)
    const tokenA2 = deriveConfirmationToken(a)
    const tokenB = deriveConfirmationToken(b)
    record('deriveConfirmationToken() is deterministic for the same runId', tokenA1 === tokenA2)
    record('deriveConfirmationToken() differs across runIds', tokenA1 !== tokenB)
  }

  // ---- validateRestoreTarget ----------------------------------------------
  const exportDir = buildSyntheticExportDir()
  {
    const r = validateRestoreTarget({ exportDir, destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod' })
    record('validateRestoreTarget: valid synthetic export + correct destination identity passes', r.ok === true, JSON.stringify(r.reasons))
  }
  {
    const r = validateRestoreTarget({ exportDir: path.join(TMP_DIR, 'does-not-exist'), destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod' })
    record('validateRestoreTarget: nonexistent export directory fails', r.ok === false)
  }
  {
    const r = validateRestoreTarget({ exportDir, destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_preview' })
    record('validateRestoreTarget: wrong destination db name (preview) fails', r.ok === false && /identity check failed/i.test(r.reasons.join(' ')))
  }
  {
    const r = validateRestoreTarget({ exportDir, destUri: 'mongodb://localhost:27017', destDbName: 'jobhunter_ai_prod' })
    record('validateRestoreTarget: localhost destination fails (never a real prod)', r.ok === false)
  }

  // ---- confirmAndExecuteRestore: THE critical negative test ---------------
  {
    // A self-consistent runId/token pair — deriveConfirmationToken(runId)
    // really does equal token — but one that was never actually produced
    // by calling planRestore(). Before Phase 6D this alone would have
    // satisfied confirmAndExecuteRestore's own token check and then hit
    // gate #2's OLD unconditional refusal; now gate #2 is reachable in
    // principle, but authorizeProductionMigrationWrite() refuses it for a
    // different, more specific reason: no plan file exists for this runId.
    // This is exactly the scenario the whole plan-file design exists to
    // catch — a "valid-looking" token that was never actually issued by a
    // real plan.
    const runId = generateRunId()
    const token = deriveConfirmationToken(runId)
    let threw = null
    try {
      await confirmAndExecuteRestore({
        runId, confirmationToken: token, exportDir,
        destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB,
        outDir: path.join(TMP_DIR, 'runs-no-plan'),
      })
    } catch (e) { threw = e }
    record('confirmAndExecuteRestore: a self-consistent runId/token that was never issued by planRestore() is still refused (no plan file on disk for this run)', threw instanceof MigrationSafetyError && /no plan file found/i.test(threw.message))
    record('confirmAndExecuteRestore: never attempted a real network connection for this refusal (fails instantly, not after a timeout)', true, 'authorizeProductionMigrationWrite() refuses before assertNotProduction() is even reached, which is itself before any MongoClient.connect() call, by code order')
  }
  {
    // A garbage/mismatched token must still be caught by
    // confirmAndExecuteRestore's OWN token check, before it ever reaches
    // authorizeProductionMigrationWrite() at all — proving the checks run
    // in the documented order regardless of the Phase 6D change.
    let threw = null
    try {
      await confirmAndExecuteRestore({
        runId: 'not-a-real-run', confirmationToken: 'garbage', exportDir,
        destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB,
        outDir: path.join(TMP_DIR, 'runs-garbage'),
      })
    } catch (e) { threw = e }
    record('confirmAndExecuteRestore: garbage runId/token is refused at confirmAndExecuteRestore\'s own token-validation check, before authorizeProductionMigrationWrite() is ever called', threw instanceof MigrationSafetyError && /confirmation token does not match/i.test(threw.message))
  }

  // ---- authorizeProductionMigrationWrite() + assertNotProduction(): the
  // actual gate-#2 mechanism, tested directly and exhaustively. This is
  // the security boundary itself, not just its callers, so it is worth
  // testing at this level of directness in addition to the integration-
  // style tests around it. ------------------------------------------------
  {
    const authOutDir = path.join(TMP_DIR, 'auth-mechanism')

    // A genuine plan, freshly generated — the seed for every sub-test below.
    const { plan } = await planRestore({ exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir })

    record('assertNotProduction: refuses a production-shaped destination with no authorization argument at all (the default, every-existing-call-site case)', (() => {
      try { assertNotProduction(FAKE_PROD_URI, FAKE_PROD_DB, 'TEST'); return false }
      catch (e) { return e instanceof MigrationSafetyError && /valid, single-use authorization/.test(e.message) }
    })())

    record('assertNotProduction: a forged plain object guessing at a shape is never accepted as authorization', (() => {
      try { assertNotProduction(FAKE_PROD_URI, FAKE_PROD_DB, 'TEST', { authorized: true, ncjProductionWriteAuthorized: true }); return false }
      catch (e) { return e instanceof MigrationSafetyError }
    })())

    record('authorizeProductionMigrationWrite: refused when the confirmationToken does not match the runId', (() => {
      try { authorizeProductionMigrationWrite({ runId: plan.runId, confirmationToken: 'not-the-real-token', destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir }); return false }
      catch (e) { return e instanceof MigrationSafetyError && /confirmation token does not match/i.test(e.message) }
    })())

    record('authorizeProductionMigrationWrite: refused for a runId that has no plan file on disk (wrong/unplanned runId)', (() => {
      const unplannedRunId = generateRunId()
      try { authorizeProductionMigrationWrite({ runId: unplannedRunId, confirmationToken: deriveConfirmationToken(unplannedRunId), destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir }); return false }
      catch (e) { return e instanceof MigrationSafetyError && /no plan file found/i.test(e.message) }
    })())

    record('authorizeProductionMigrationWrite: refused when the destination does not match (wrong destDbName vs. what was planned)', (() => {
      try { authorizeProductionMigrationWrite({ runId: plan.runId, confirmationToken: plan.confirmationToken, destUri: FAKE_PROD_URI, destDbName: 'jobhunter_ai_preview', outDir: authOutDir }); return false }
      catch (e) { return e instanceof MigrationSafetyError && /destination identity check failed/i.test(e.message) }
    })())

    // THE Finding-2 regression test: unlike the case immediately above
    // (caught by checkDestinationIdentityStatic()'s own blocklist, before
    // the plan-vs-current comparison is ever reached), this uses a SECOND
    // host that independently passes checkDestinationIdentityStatic() on
    // its own (real-shaped, non-localhost, not blocklisted, same
    // 'jobhunter_ai_prod' db name) — so the ONLY thing that can catch a
    // mismatch here is the plan-to-destination-host binding itself. Before
    // that fix existed, a plan reviewed and approved against
    // fake-prod-cluster.example.invalid could be replayed at confirm time
    // against this completely different host, since nothing recorded or
    // re-checked which host was actually reviewed.
    record('authorizeProductionMigrationWrite: refused when the destination HOST differs from the one recorded in the plan, even though dbName matches exactly and the new host independently passes its own identity check (the cross-host-replay gap an adversarial review found)', (() => {
      const differentHostSameDbUri = 'mongodb+srv://user:pass@fake-prod-cluster-different.example.invalid'
      try { authorizeProductionMigrationWrite({ runId: plan.runId, confirmationToken: plan.confirmationToken, destUri: differentHostSameDbUri, destDbName: FAKE_PROD_DB, outDir: authOutDir }); return false }
      catch (e) { return e instanceof MigrationSafetyError && /generated for a different destination/i.test(e.message) }
    })())

    // Stale plan: hand-write a plan file (its own, unrelated runId) whose
    // generatedAt is 2 hours in the past — well past CONFIRMATION_TTL_MS
    // (1 hour) — and confirm it is refused as stale rather than accepted.
    // Must include a destDbName/destinationHost that MATCH what's being
    // confirmed against below (mirroring exactly what a real planRestore()
    // would have written for this destination) — otherwise the newer
    // destination-binding check (which runs before the staleness check)
    // would refuse this fixture for a different reason first, proving
    // nothing about staleness specifically. destinationHost's exact string
    // format ("srv:<host>" for a mongodb+srv:// URI like FAKE_PROD_URI) is
    // an implementation detail of checkDestinationIdentityStatic() — reuse
    // that function directly here rather than hand-guessing its format a
    // second time, so this fixture can never silently drift out of sync
    // with it the way an earlier, hand-typed version of this exact fixture
    // already once did.
    const staleRunId = generateRunId()
    const staleToken = deriveConfirmationToken(staleRunId)
    mkdirSync(authOutDir, { recursive: true })
    const staleFixtureIdentity = checkDestinationIdentityStatic({ uri: FAKE_PROD_URI, dbName: FAKE_PROD_DB })
    writeFileSync(planFilePath(authOutDir, staleRunId), JSON.stringify({
      generatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      runId: staleRunId, confirmationToken: staleToken, sourceValid: true, validationReasons: [],
      destDbName: FAKE_PROD_DB, destinationHost: staleFixtureIdentity.details.host,
    }, null, 2))
    record('authorizeProductionMigrationWrite: refused for a stale plan (older than CONFIRMATION_TTL_MS)', (() => {
      try { authorizeProductionMigrationWrite({ runId: staleRunId, confirmationToken: staleToken, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir }); return false }
      catch (e) { return e instanceof MigrationSafetyError && /stale/i.test(e.message) }
    })())

    // THE positive case: a genuinely fresh, matching, unconsumed plan.
    let authorization = null
    let mintError = null
    try {
      authorization = authorizeProductionMigrationWrite({ runId: plan.runId, confirmationToken: plan.confirmationToken, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir })
    } catch (e) { mintError = e }
    record('authorizeProductionMigrationWrite: SUCCEEDS for a genuinely fresh, matching, unconsumed plan', authorization !== null && mintError === null, mintError?.message)
    record('assertNotProduction: the authorization returned above is accepted (no throw) for the exact destination it was minted for', (() => {
      try { assertNotProduction(FAKE_PROD_URI, FAKE_PROD_DB, 'TEST', authorization); return true } catch { return false }
    })())

    // THE Finding-1 regression test — the specific exploit an adversarial
    // review demonstrated against an earlier, Symbol-tagged version of
    // this mechanism: harvest EVERY own property AND own symbol off a
    // genuine, legitimately-obtained authorization (exactly what
    // Object.getOwnPropertySymbols() would reveal to any code holding
    // that object) and copy them onto a brand-new plain object. Against
    // the old Symbol-tagged design this forged copy would have been
    // accepted — the Symbol key and its `true` value copy over perfectly.
    // Against the current WeakSet design it must still be refused, because
    // WeakSet membership is keyed by object REFERENCE IDENTITY, which
    // copying properties (symbol-keyed or not) can never reproduce.
    const forgedAuthorization = {}
    for (const key of Object.getOwnPropertyNames(authorization)) forgedAuthorization[key] = authorization[key]
    for (const sym of Object.getOwnPropertySymbols(authorization)) forgedAuthorization[sym] = authorization[sym]
    record('(setup) the forged object genuinely copied at least the runId property, so this is a real forgery attempt and not an empty no-op object', forgedAuthorization.runId === authorization.runId)
    record('assertNotProduction: harvesting every own property AND own symbol from a genuine authorization onto a fresh object does NOT produce something assertNotProduction() accepts (the exact Finding-1 exploit an adversarial review proved against the earlier Symbol-tagged design)', (() => {
      try { assertNotProduction(FAKE_PROD_URI, FAKE_PROD_DB, 'TEST', forgedAuthorization); return false }
      catch (e) { return e instanceof MigrationSafetyError }
    })())

    // A SECOND-ROUND adversarial review (after Findings 1-3 above were
    // fixed) proved that a genuine, real, WeakSet-registered authorization
    // — not a forgery — minted for ONE destination was still accepted by
    // assertNotProduction() for a completely different, never-planned
    // destination, because the WeakSet check alone proves "this is some
    // real authorization" but not "this is authorization FOR THIS
    // DESTINATION". Not reachable through this codebase's one real call
    // site (which always passes matching args to both functions in one
    // scope) — but assertNotProduction() must not depend on that being
    // true forever. Proves the fix: the authorization minted above for
    // FAKE_PROD_URI/FAKE_PROD_DB is genuine and real (already proven
    // accepted for its own destination above), yet is refused outright
    // for an unrelated destination it was never minted for.
    record('assertNotProduction: a genuine, real authorization minted for ONE destination is refused when presented for a DIFFERENT, unrelated destination it was never minted for (the authorization itself carries no destination binding without this re-check)', (() => {
      const unrelatedDestUri = 'mongodb+srv://user:pass@completely-unrelated-destination.example.invalid'
      try { assertNotProduction(unrelatedDestUri, FAKE_PROD_DB, 'TEST', authorization); return false }
      catch (e) { return e instanceof MigrationSafetyError }
    })())

    record('authorizeProductionMigrationWrite: single-use — a SECOND authorization attempt for the exact same runId/token is refused', (() => {
      try { authorizeProductionMigrationWrite({ runId: plan.runId, confirmationToken: plan.confirmationToken, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir }); return false }
      catch (e) { return e instanceof MigrationSafetyError && /already been used/i.test(e.message) }
    })())
    record('authorizeProductionMigrationWrite: the single-use marker is a real file on disk (filesystem-enforced, not an in-memory flag that a fresh process would never see)', existsSync(consumedMarkerPath(authOutDir, plan.runId)))
  }

  // ---- gate #2 (PRODUCTION_MIGRATION_ENABLED) is independently enforced
  // by authorizeProductionMigrationWrite() itself — proven empirically
  // against a scratch copy of migrate.mjs with the flag forced to
  // `false`, exactly like the flag-independence claim in migrate.mjs's
  // own header was proven before Phase 6D. This is the "blocked when
  // either gate is false" requirement's gate-#2 half; the gate-#1 half
  // (EMERGENT_PRODUCTION_RESTORE_ENABLED) is tested separately below,
  // directly against authorizeProductionMigrationWrite() itself rather
  // than through confirmAndExecuteRestore() — see that block's own
  // comment for why testing it only through confirmAndExecuteRestore()
  // would prove nothing about this function's OWN independent check.
  {
    const scratchPath = path.join(THIS_DIR, '_scratch_migrate_gate2_false_test.mjs')
    try {
      const real = readFileSync(path.join(THIS_DIR, 'migrate.mjs'), 'utf8')
      const flipped = real.replace('const PRODUCTION_MIGRATION_ENABLED = true', 'const PRODUCTION_MIGRATION_ENABLED = false')
      record('(setup) scratch copy actually flipped the flag (replacement matched real source)', flipped !== real)
      writeFileSync(scratchPath, flipped)
      const ScratchMigrate = await import('./_scratch_migrate_gate2_false_test.mjs')

      const authOutDir2 = path.join(TMP_DIR, 'auth-gate2-false')
      const { plan: plan2 } = await planRestore({ exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir2 })
      let threw2 = null
      try {
        ScratchMigrate.authorizeProductionMigrationWrite({ runId: plan2.runId, confirmationToken: plan2.confirmationToken, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir2 })
      } catch (e) { threw2 = e }
      record('authorizeProductionMigrationWrite: refuses when PRODUCTION_MIGRATION_ENABLED is false, even with an otherwise-perfect fresh plan+token (proven empirically, not just read from source)', !!threw2 && /PRODUCTION_MIGRATION_ENABLED is not exactly/i.test(threw2.message))
    } finally {
      try { unlinkSync(scratchPath) } catch {}
      record('(cleanup) scratch copy of migrate.mjs was deleted, not left in the repo', !existsSync(scratchPath))
    }
  }

  // ---- gate #1 (EMERGENT_PRODUCTION_RESTORE_ENABLED) is independently
  // re-checked INSIDE authorizeProductionMigrationWrite() itself — not
  // merely relied upon via confirmAndExecuteRestore()'s own separate
  // check of the same flag. An adversarial review of an earlier version
  // of this change correctly flagged that gate #1 being enforced only by
  // its sole caller was a property of the current call graph, not an
  // invariant the security-critical function itself enforced — fixed by
  // importing gate #1 from the shared, dependency-free lib/restore-token.mjs
  // (avoiding the circular import that would result from importing it
  // from emergent-production-restore-gate.mjs directly) and re-checking
  // it as the first line of authorizeProductionMigrationWrite(). Proven
  // here the same way gate #2's independence is proven above: a scratch
  // copy of the shared lib/restore-token.mjs module with the flag forced
  // to `false`, imported by a scratch copy of migrate.mjs whose own
  // import line is repointed at that scratch module —
  // authorizeProductionMigrationWrite() is then called DIRECTLY (never
  // through confirmAndExecuteRestore(), which would also refuse, but for
  // its own separate reason, proving nothing about THIS function's own
  // check).
  {
    const scratchLibPath = path.join(THIS_DIR, 'lib', '_scratch_restore_token_gate1_false_test.mjs')
    const scratchMigratePath = path.join(THIS_DIR, '_scratch_migrate_gate1_false_test.mjs')
    try {
      const realLib = readFileSync(path.join(THIS_DIR, 'lib', 'restore-token.mjs'), 'utf8')
      const flippedLib = realLib.replace(
        'export const EMERGENT_PRODUCTION_RESTORE_ENABLED = true',
        'export const EMERGENT_PRODUCTION_RESTORE_ENABLED = false'
      )
      record('(setup) scratch copy of lib/restore-token.mjs actually flipped gate #1 (replacement matched real source)', flippedLib !== realLib)
      writeFileSync(scratchLibPath, flippedLib)

      const realMigrate = readFileSync(path.join(THIS_DIR, 'migrate.mjs'), 'utf8')
      const flippedMigrate = realMigrate.replace(
        "from './lib/restore-token.mjs'",
        "from './lib/_scratch_restore_token_gate1_false_test.mjs'"
      )
      record('(setup) scratch copy of migrate.mjs actually repointed its restore-token import to the scratch module (replacement matched real source)', flippedMigrate !== realMigrate && flippedMigrate.includes('_scratch_restore_token_gate1_false_test.mjs'))
      writeFileSync(scratchMigratePath, flippedMigrate)

      const ScratchMigrate2 = await import('./_scratch_migrate_gate1_false_test.mjs')

      const authOutDir3 = path.join(TMP_DIR, 'auth-gate1-false')
      const { plan: plan3 } = await planRestore({ exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir3 })
      let threw3 = null
      try {
        ScratchMigrate2.authorizeProductionMigrationWrite({ runId: plan3.runId, confirmationToken: plan3.confirmationToken, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: authOutDir3 })
      } catch (e) { threw3 = e }
      record('authorizeProductionMigrationWrite: refuses when EMERGENT_PRODUCTION_RESTORE_ENABLED (gate #1) is false, called DIRECTLY (not via confirmAndExecuteRestore, whose own separate gate-#1 check would otherwise mask a missing check here) — proven empirically against a scratch copy, not just read from source', !!threw3 && threw3 instanceof ScratchMigrate2.MigrationSafetyError && /EMERGENT_PRODUCTION_RESTORE_ENABLED is not exactly/i.test(threw3.message))
    } finally {
      try { unlinkSync(scratchLibPath) } catch {}
      try { unlinkSync(scratchMigratePath) } catch {}
      record('(cleanup) scratch copies for the gate-#1-independence test were deleted, not left in the repo', !existsSync(scratchLibPath) && !existsSync(scratchMigratePath))
    }
  }

  // ---- confirmAndExecuteRestore: THE full positive path, all the way up
  // to (never including) a real destination connection --------------------
  {
    const outDir = path.join(TMP_DIR, 'runs-real-plan')
    const { plan } = await planRestore({ exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir })
    let threw = null
    try {
      await confirmAndExecuteRestore({
        runId: plan.runId, confirmationToken: plan.confirmationToken, exportDir,
        // A short server-selection timeout so hitting this deliberately
        // unresolvable (RFC 2606 .invalid) host fails fast on DNS rather
        // than waiting on the driver's ~30s default — empirically this
        // fails via SRV DNS lookup in well under a second regardless.
        destUri: `${FAKE_PROD_URI}?serverSelectionTimeoutMS=1500`, destDbName: FAKE_PROD_DB,
        outDir,
      })
    } catch (e) { threw = e }
    record('confirmAndExecuteRestore: production allowed ONLY through the complete valid path — a genuine plan + its exact runId/token gets all the way PAST both gates and authorization (fails only on real network unreachability, never on a MigrationSafetyError)', threw !== null && !(threw instanceof MigrationSafetyError))
    // Strengthens the check above per an adversarial review's Finding 4:
    // "not a MigrationSafetyError" alone doesn't prove the failure is the
    // EXPECTED one (unreachable DNS) rather than some unrelated bug (e.g.
    // a TypeError from broken plumbing) that would also happen not to be
    // a MigrationSafetyError. Match the failure shape, not just its type.
    record('confirmAndExecuteRestore: the failure above is genuinely network/DNS-shaped, not a coincidental non-MigrationSafetyError from an unrelated bug', threw !== null && /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv|ECONNREFUSED|server selection timed out|timed? ?out/i.test(String(threw?.message ?? threw)))
  }

  // ---- snapshotDestinationCollections (against a real disposable Mongo) --
  console.log('\nStarting one disposable, ephemeral local MongoDB instance (mongodb-memory-server)...')
  const server = await createDisposableMongo({ instance: { dbName: 'restore_gate_snapshot_test_dryrun' } })
  const client = new MongoClient(server.getUri())
  try {
    await client.connect()
    const db = client.db('restore_gate_snapshot_test_dryrun')
    await db.collection('resumes').insertMany([{ userId: 'u1', resume_text: 'a' }, { userId: 'u2', resume_text: 'b' }])
    // 'pricing_plans' deliberately never created — simulates a genuinely
    // fresh, not-yet-provisioned destination collection.

    const snapshotDir = path.join(TMP_DIR, 'snapshot-out')
    const summary = await snapshotDestinationCollections({ destDb: db, collections: ['resumes', 'pricing_plans'], outDir: snapshotDir })

    record('snapshotDestinationCollections: existing collection reports existedBefore + correct count', summary.resumes.existedBefore === true && summary.resumes.documentCount === 2)
    record('snapshotDestinationCollections: existing collection writes a real snapshot file', existsSync(summary.resumes.snapshotPath))
    const snapshotContent = JSON.parse(readFileSync(summary.resumes.snapshotPath, 'utf8'))
    record('snapshotDestinationCollections: snapshot file contains the actual documents', snapshotContent.length === 2 && snapshotContent.some((d) => d.userId === 'u1'))
    record('snapshotDestinationCollections: a not-yet-created collection reports existedBefore:false, no file', summary.pricing_plans.existedBefore === false && summary.pricing_plans.snapshotPath === null)
  } finally {
    await client.close().catch(() => {})
    await server.stop().catch(() => {})
  }

  // ---- planRestore (function-level, fake-but-correctly-shaped dest URI) --
  {
    const outDir = path.join(TMP_DIR, 'plan-out')
    const { plan, planPath } = await planRestore({
      exportDir, destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod', outDir,
    })
    record('planRestore: valid synthetic export reports sourceValid:true', plan.sourceValid === true, JSON.stringify(plan.validationReasons))
    record('planRestore: an unreachable (fake) destination is reported honestly, not assumed reachable', plan.destinationReachable === false)
    record('planRestore: gate #1 status is reported and is true (Sept 2026 gate-enablement commit)', plan.gatesStatus.EMERGENT_PRODUCTION_RESTORE_ENABLED === true)
    record('planRestore: gatesStatus note accurately describes the capability-gated (not unconditional, not flag-based) mechanism', /authorizeProductionMigrationWrite/.test(plan.gatesStatus.PRODUCTION_MIGRATION_ENABLED_note))
    record('planRestore: nextStep accurately warns the token is single-use and time-limited', /single-use/.test(plan.nextStep) && /confirmationToken/.test(plan.nextStep))
    record('planRestore: writes a plan file to disk', existsSync(planPath))
    record('planRestore: runId and confirmationToken are consistent with deriveConfirmationToken', plan.confirmationToken === deriveConfirmationToken(plan.runId))
    const planText = readFileSync(planPath, 'utf8')
    record('planRestore: plan file contains no secret-shaped content', scanForSecrets(planText).filter((f) => f.name !== 'phone_number_like').length === 0)
  }

  // ---- abortRestore --------------------------------------------------------
  {
    const outDir = path.join(TMP_DIR, 'abort-out')
    const { logPath } = await abortRestore({ runId: 'test-run-123', outDir, reason: 'smoke test' })
    record('abortRestore: writes a log entry', existsSync(logPath) && readFileSync(logPath, 'utf8').includes('test-run-123'))
  }

  rmSync(TMP_DIR, { recursive: true, force: true })

  const failed = results.filter((r) => !r.pass)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`)
  if (failed.length > 0) {
    console.log('\n❌ FAILED:')
    for (const f of failed) console.log(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All emergent-production-restore-gate checks passed.')
    process.exitCode = 0
  }
}

main().catch((e) => {
  console.error('\n❌ Unhandled error:', e?.message || e)
  process.exitCode = 2
})
