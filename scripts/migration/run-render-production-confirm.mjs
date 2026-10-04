#!/usr/bin/env node
// Render Shell -> Atlas production restore CONFIRM runner. Sibling to
// run-render-production-restore.mjs (the PLAN-side Render wrapper) -- same
// "thin orchestrator, never a second implementation" discipline. This
// script's entire job is resolving the SAME durable --out-dir default
// run-render-production-restore.mjs's plan step already resolves (via the
// shared lib/render-persistent-state.mjs -- see that file for why this
// exists and how it fails safely) before calling confirmAndExecuteRestore()
// -- imported UNCHANGED from emergent-production-restore-gate.mjs, the
// exact same function that file's own CLI already calls for `confirm`.
// Nothing about the actual authorization/write logic is reimplemented,
// wrapped, weakened, or bypassed here -- see that file for the full
// three-gate mechanism (EMERGENT_PRODUCTION_RESTORE_ENABLED, token/
// plan-file/TTL/single-use re-verification, Migrate.assertNotProduction()).
//
// WHY THIS SCRIPT EXISTS (as opposed to just running
// `emergent-production-restore-gate.mjs confirm` directly on Render): that
// file's own CLI defaults --out-dir to ".emergent-restore-runs" resolved
// against process.cwd() -- correct for local/Mac use, but on Render
// process.cwd() is the deployed app root, which is neither writable nor
// durable across separate Shell invocations. Without this wrapper, an
// operator confirming on Render would need to correctly retype the exact
// durable path (copy-pasted from a separate, earlier Shell session's plan
// output) as --out-dir every single time -- exactly the kind of manual,
// error-prone step at the highest-stakes moment this fix exists to
// remove. You can still run emergent-production-restore-gate.mjs confirm
// directly with an explicit --out-dir if you prefer; this wrapper changes
// nothing about that file's own behavior, it just removes the need to.
//
// USAGE (on Render Shell, in a LATER session than the one that ran
// `plan` -- MONGO_URL already set in the environment, same variable the
// live app and the plan step already use):
//   node scripts/migration/run-render-production-confirm.mjs \
//     --run-id="<exact runId plan printed>" \
//     --dest-db=jobhunter_ai_prod \
//     --i-approve-writing-to-production
//
// That's it -- three flags. You no longer retrieve a confirmationToken
// from `plan`'s output and paste it here (Sept 2026 -- see "TOKEN
// AUTO-RESOLUTION" below). Do not hand-edit or reintroduce a
// --confirmation-token requirement into the usage/require checks below;
// that manual step is gone by deliberate, explicit operator decision, not
// an oversight.
//
//   Optional flags:
//     --export=<dir>     default: auto-resolved (see below) -- the exact,
//                        hash-verified export the matching `plan` run
//                        persisted for this --run-id. Pass this explicitly
//                        only to override that with a different,
//                        already-extracted directory.
//     --out-dir=<dir>    default: the same persistent-disk directory
//                        run-render-production-restore.mjs's plan step
//                        used by default (see lib/render-persistent-state.mjs).
//                        An explicit value here always overrides, exactly
//                        like every other script in this tool.
//     --confirmation-token=<token>   default: auto-derived from --run-id
//                        (see "TOKEN AUTO-RESOLUTION" below). Pass this
//                        explicitly only if you have a specific reason to
//                        override the auto-derived value -- an incorrect
//                        one is refused exactly as it always was.
//
// REQUIRED ENVIRONMENT VARIABLE: MONGO_URL -- read the same way, with the
// same never-a-default, never-echoed discipline, as
// run-local-production-restore.mjs and run-render-production-restore.mjs
// (via runPlanMode()). Never accepted as a --dest-uri flag here on
// purpose: a flag value can end up in shell history or a process listing
// (`ps aux`) in a way an environment variable read directly by this
// process does not.
//
// --export auto-resolution (Sept 2026): when --export is not given, Step
// 0b below locates the export archive run-render-production-restore.mjs's
// `plan` step persisted for this exact --run-id (lib/render-export-
// persistence.mjs's loadAndVerifyPersistedExport()) -- re-hashing it fresh
// off disk and re-deriving the CURRENT destination identity every time,
// refusing outright on any mismatch (wrong runId, wrong destination db or
// host, or a SHA-256 that no longer matches what `plan` verified) rather
// than proceeding with something merely plausible. Only once every one of
// those checks passes is it re-extracted (the same shared
// lib/archive-extract.mjs code the plan step itself uses) into a fresh
// throwaway directory for this run. None of this changes what
// confirmAndExecuteRestore() itself does with the resulting exportDir --
// it still re-runs validateRestoreTarget() fresh, every time, exactly as
// before; this only changes how that directory gets chosen when you don't
// pick one yourself. What --out-dir protects is the AUTHORIZATION -- the
// runId, confirmationToken, TTL, single-use marker, and destination
// binding; what the export auto-resolution above protects is a second,
// independent thing -- that the export DATA being imported is still
// exactly what was hash-verified at plan time for this exact run, not
// merely "some directory that happens to look like a valid export."
//
// TOKEN AUTO-RESOLUTION (Sept 2026): when --confirmation-token is not
// given, it is derived the same way migrate.mjs's
// authorizeProductionMigrationWrite() would independently re-derive and
// require it to match anyway -- deriveConfirmationToken(runId)
// (lib/restore-token.mjs), a deterministic, keyless SHA-256 hash of the
// runId alone. This is not a new trust decision: that function has ALWAYS
// recomputed and compared this value itself, on every confirm, regardless
// of how the caller obtained the value being checked -- a human typing it
// correctly was never what made a write safe, and an explicitly-supplied
// --confirmation-token is still re-verified the exact same way (see
// migrate.mjs). What actually protects a production write is, and
// remains, the full independent re-verification chain in migrate.mjs
// (both enable flags, plan-file existence/match, destination host+db
// binding, TTL, single-use) -- completely unmodified, see that function's
// own comment. What auto-resolution removes is only the manual,
// error-prone, easy-to-fumble-at-2am copy/paste step. In its place, BEFORE
// any of that (Step 0a below), this script now runs a check manual entry
// never actually performed: verifyPlanIntegrity() (lib/plan-integrity.mjs)
// proves the plan file on disk is still byte-for-byte what `plan` wrote --
// an HMAC-SHA256 recorded at plan time, keyed by MONGO_URL (an existing
// secret already present in both the plan and confirm environments,
// deliberately not a new one to configure) -- and refuses outright if it
// has been modified since, or if no such record exists at all (e.g. a
// plan from before this mechanism existed). Never prints the HMAC, the
// confirmation token, or MONGO_URL itself, in either case.
//
// WHAT THIS SCRIPT NEVER DOES: never mints, weakens, relaxes, or bypasses
// any part of the three-gate authorization -- see TOKEN AUTO-RESOLUTION
// immediately above for exactly what changed and, in detail, what did
// not; never fabricates or defaults MONGO_URL beyond reading it from the
// environment, exactly like every sibling script; never prints MONGO_URL,
// the confirmation token, or any document field/value.

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { resolveRestoreStateDir } from './lib/render-persistent-state.mjs'
import { loadAndVerifyPersistedExport, deletePersistedExport } from './lib/render-export-persistence.mjs'
import { extractArchive, removeMacosMetadata, resolveExtractedRoot } from './lib/archive-extract.mjs'
import { confirmAndExecuteRestore } from './emergent-production-restore-gate.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'
import { sanitizeMongoErrorMessage } from './lib/redact.mjs'
import { planFilePath, deriveConfirmationToken } from './lib/restore-token.mjs'
import { verifyPlanIntegrity } from './lib/plan-integrity.mjs'

// generateRunId() (lib/restore-token.mjs) only ever produces
// [A-Za-z0-9-]+ (an ISO timestamp with ':'/'.' replaced by '-', plus a hex
// suffix -- see that file). This wrapper is the first thing on the CONFIRM
// side to build filesystem paths from an operator-supplied --run-id
// (planFilePath() joins it directly into a filename), so it is validated
// against that same real shape BEFORE it touches any path -- defense in
// depth against a crafted value (e.g. containing '../') reaching
// path.join() and resolving outside outDir. This does not change what
// runIds `plan` ever produces or what `confirm` ever accepts in practice
// -- every real runId already matches this.
const RUN_ID_FORMAT = /^[A-Za-z0-9-]{1,200}$/

function parseArgs(argv) {
  const out = { flags: new Set() }
  for (const arg of argv) {
    if (arg.startsWith('--') && !arg.includes('=')) { out.flags.add(arg.slice(2)); continue }
    const m = arg.match(/^--([a-zA-Z0-9-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

function banner(text) {
  const line = '='.repeat(Math.min(78, text.length + 4))
  console.log(`\n${line}\n  ${text}\n${line}`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (!args['run-id'] || !args['dest-db']) {
    console.error('Usage: node scripts/migration/run-render-production-confirm.mjs --run-id=<id> --dest-db=<name> --i-approve-writing-to-production [--export=<dir>] [--out-dir=<dir>] [--confirmation-token=<token>]')
    console.error('  --export is optional: when omitted, the exact validated export the matching `plan` run persisted for this --run-id is located and re-verified automatically (see lib/render-export-persistence.mjs). Pass --export explicitly only to override that with a different, already-extracted directory.')
    console.error('  --confirmation-token is optional: when omitted, it is derived from --run-id the same way migrate.mjs would independently re-derive and require it to match anyway (see this file\'s header, "TOKEN AUTO-RESOLUTION"). Pass it explicitly only if you have a specific reason to.')
    process.exitCode = 2
    return
  }
  if (!args.flags.has('i-approve-writing-to-production')) {
    console.error('[FAIL] Refusing without --i-approve-writing-to-production. This is the actual, real, irreversible-once-run production write step -- pass this flag only once you mean it.')
    process.exitCode = 1
    return
  }
  if (!RUN_ID_FORMAT.test(args['run-id'])) {
    console.error(`REFUSED: --run-id has an unexpected shape (expected only letters, digits, and '-', matching what generateRunId() actually produces). Refusing before constructing any file path from it. Got: ${JSON.stringify(args['run-id'])}`)
    process.exitCode = 2
    return
  }

  const destDb = args['dest-db'] || process.env.DEST_DB_NAME || 'jobhunter_ai_prod'
  const destUri = process.env.MONGO_URL
  if (!destUri) {
    console.error('REFUSED: MONGO_URL is not set in this environment. This script never fabricates or falls back to any other value for it -- it must already be set (same variable the live app and the plan step already use), then re-run.')
    process.exitCode = 2
    return
  }

  let outDir
  try {
    banner('Step 0: resolve the durable run-state directory (must match what plan used)')
    outDir = resolveRestoreStateDir(args['out-dir'])
    console.log(`  run-state directory: ${outDir}`)
  } catch (e) {
    console.error(`\n[STOPPED] ${e.message}`)
    process.exitCode = 2
    return
  }

  try {
    banner('Step 0a: verify the plan file on disk is still exactly what `plan` wrote')
    verifyPlanIntegrity({
      stateDir: outDir,
      runId: args['run-id'],
      planFilePath: planFilePath(outDir, args['run-id']),
      keyMaterial: destUri,
    })
    console.log('  OK -- plan file matches its recorded integrity hash.')
  } catch (e) {
    console.error(`\n[STOPPED] ${e.message}`)
    process.exitCode = 2
    return
  }

  const confirmationToken = args['confirmation-token'] || deriveConfirmationToken(args['run-id'])
  console.log(args['confirmation-token']
    ? '  confirmation token: explicitly supplied via --confirmation-token.'
    : '  confirmation token: auto-resolved from --run-id (see this file\'s header, "TOKEN AUTO-RESOLUTION"). Never printed.')

  let exportDir = args.export
  let autoResolvedExport = false
  if (!exportDir) {
    banner('Step 0b: auto-resolve the validated export the matching `plan` run persisted for this --run-id')
    try {
      const currentIdentity = checkDestinationIdentityStatic({ uri: destUri, dbName: destDb })
      if (!currentIdentity.ok) {
        throw new Error(`REFUSED: cannot auto-resolve a persisted export -- this destination's own identity check failed: ${currentIdentity.reason}${currentIdentity.details ? ` (${JSON.stringify(currentIdentity.details)})` : ''}. (confirmAndExecuteRestore() would refuse this destination for the exact same reason regardless -- this just fails earlier and more specifically, at the export-resolution step.)`)
      }
      const resolved = await loadAndVerifyPersistedExport({
        stateDir: outDir,
        runId: args['run-id'],
        destDbName: destDb,
        destinationHost: currentIdentity.details.host,
      })
      console.log(`  found persisted export archive: ${resolved.archivePath}`)
      console.log(`  bound to runId=${args['run-id']}, destDb=${destDb}, host=${currentIdentity.details.host} -- re-verified fresh just now (SHA-256 + destination), never trusted from the manifest alone.`)
      const workDir = mkdtempSync(path.join(tmpdir(), 'ncj-render-confirm-export-'))
      const extractDir = path.join(workDir, 'extracted')
      await extractArchive(resolved.archivePath, extractDir)
      removeMacosMetadata(extractDir)
      exportDir = resolveExtractedRoot(extractDir)
      autoResolvedExport = true
      console.log(`  re-extracted to a fresh throwaway directory for this confirm run: ${exportDir}`)
    } catch (e) {
      console.error(`\n[STOPPED] ${e.message}`)
      process.exitCode = 2
      return
    }
  }

  banner('CONFIRM -- this performs a real, gated write if every check below passes')
  console.log(`  run id:              ${args['run-id']}`)
  console.log(`  export directory:    ${exportDir}${autoResolvedExport ? ' (auto-resolved from the persisted, hash-verified export for this runId)' : ' (explicitly passed via --export)'}`)
  console.log(`  destination db:      ${destDb}`)
  console.log('  Everything from here is the exact same confirmAndExecuteRestore() emergent-production-restore-gate.mjs\'s')
  console.log('  own `confirm` CLI calls -- this wrapper only resolved --out-dir, verified plan integrity, and (when not given explicitly) --confirmation-token and --export for you.')
  console.log('  See that file\'s header for the full three-gate mechanism this call re-verifies from scratch before anything is written.')

  try {
    const result = await confirmAndExecuteRestore({
      runId: args['run-id'],
      confirmationToken,
      exportDir,
      destUri,
      destDbName: destDb,
      outDir,
    })
    console.log(JSON.stringify(result, null, 2))
    const anyFailed = result.results.some((r) => r.status === 'FAILED')
    process.exitCode = anyFailed ? 1 : 0
    if (!anyFailed && autoResolvedExport) {
      const cleanup = deletePersistedExport({ stateDir: outDir, runId: args['run-id'] })
      console.log(cleanup.ok
        ? `  cleaned up the persisted export for this runId (${cleanup.dir}) -- it was single-use and the write already completed.`
        : `  (note: could not clean up the persisted export at ${cleanup.dir}: ${cleanup.error} -- harmless, the migration itself completed successfully; remove it manually whenever convenient.)`)
    }
  } catch (e) {
    console.error(`\n❌ ${sanitizeMongoErrorMessage(e?.message, [destUri])}`)
    process.exitCode = 2
  }
}

main()
