#!/usr/bin/env node
// Render Shell -> Atlas production restore REPLAN runner. Sibling to
// run-render-production-restore.mjs (PLAN-from-a-fresh-download) and
// run-render-production-confirm.mjs (the write step) -- same "thin
// orchestrator, never a second implementation" discipline as both.
//
// WHY THIS SCRIPT EXISTS (Sept 2026): a real Render production run reached
// this exact situation -- a `plan` run had already downloaded, hash-
// verified, and persisted a real Emergent export archive (Step F of
// run-render-production-restore.mjs), but its plan's single-use
// confirmation was already spent, and the original --source-url that
// export came from is (by deliberate design -- see that script's own
// header) never recorded anywhere, so it cannot be re-downloaded. The
// underlying export archive was still sitting on the durable disk, still
// hash-verified, still bound to a known destination -- there was no actual
// reason to require a brand new download just to mint a brand new plan
// from data that had already been validated once. This script is that
// narrow, additive path: given an EXISTING persisted export (identified by
// the runId of the `plan` run that originally validated and persisted it),
// re-verify it from scratch and feed it into the exact same plan-minting
// pipeline every other path already uses.
//
// WHAT THIS SCRIPT NEVER DOES:
//   - Never calls confirmAndExecuteRestore(), or any other function that
//     performs a real write to any destination -- same guarantee as both
//     sibling scripts. This script only ever calls planRestore() (via
//     runPlanMode(), imported unchanged), which is read-only.
//   - Never reuses the SOURCE run's runId for anything -- it is used
//     exclusively as a lookup key into the persisted-export directory.
//     runPlanMode() -> planRestore() mints a genuinely fresh runId exactly
//     as it always does; this file adds an explicit assertion that the
//     fresh runId differs from the source one, as a regression trap.
//   - Never touches the SOURCE run's own plan file, consumed-marker, or
//     integrity record in any way -- not read, not written, not deleted.
//     Whatever state that run is in (consumed, missing, predating the
//     integrity mechanism entirely) is completely irrelevant to this
//     script, which only ever reads that run's *export manifest*
//     (lib/render-export-persistence.mjs's exportManifestPath()) -- a
//     structurally separate concern from plan/authorization state. This is
//     what makes reusing the archive safe without reusing the
//     authorization: the archive's own hash-verification and destination
//     binding are independent of whether the run that produced it was ever
//     confirmed, or how.
//   - Never fabricates, guesses, or accepts a --source-url of any kind.
//     There is no download anywhere in this file.
//   - Never modifies migrate.mjs, emergent-production-restore-gate.mjs, or
//     lib/restore-token.mjs -- gate #1 (EMERGENT_PRODUCTION_RESTORE_ENABLED),
//     gate #2 (Migrate.authorizeProductionMigrationWrite() /
//     assertNotProduction()), TTL, single-use consumption, and destination
//     binding are all exactly as they were, completely untouched. This
//     script produces exactly the same SHAPE of plan file, via the exact
//     same planRestore() call, that every other path already produces --
//     a later `confirm` of the fresh runId this script mints is subject to
//     every one of those checks, identically.
//   - Never prints MONGO_URL, the archive's contents, resume_text, or any
//     other document field/value.
//   - Never deletes or modifies the SOURCE persisted export -- it is only
//     ever read from. A second replan from the same source runId later
//     (e.g. if THIS run's fresh plan also somehow goes unconfirmed) works
//     exactly the same way, for the same reason.
//
// USAGE (on Render Shell -- MONGO_URL already set in the environment, same
// variable the live app and both sibling scripts already use):
//   node scripts/migration/run-render-production-replan.mjs \
//     --source-run-id="<the runId of a PREVIOUS plan run whose export was
//                        persisted -- e.g. printed by that run, or found by
//                        listing export-*/ directories under the durable
//                        state directory>"
//
//   Optional flags (same meaning as both sibling scripts):
//     --dest-db=<name>   default: jobhunter_ai_prod (or $DEST_DB_NAME)
//     --out-dir=<dir>    default: the persistent Render Disk directory
//                        lib/render-persistent-state.mjs resolves -- MUST
//                        be the same directory the source run's `plan`
//                        step used, or its persisted export will not be
//                        found there.
//
// WHAT THIS SCRIPT DOES, STEP BY STEP:
//   Step 0:  resolve the durable state directory (shared resolver, same as
//            both sibling scripts -- fails fast, before any archive I/O).
//   Step S1: validate --source-run-id's shape (defense in depth, same
//            RUN_ID_FORMAT regex run-render-production-confirm.mjs already
//            applies to its own --run-id, before either is used to build a
//            filesystem path).
//   Step S2: compute the CURRENT destination identity from MONGO_URL
//            (lib/destination-identity.mjs's checkDestinationIdentityStatic()
//            -- connection-free, never opens a socket) and use it to
//            locate + independently re-verify the source run's persisted
//            export (lib/render-export-persistence.mjs's
//            loadAndVerifyPersistedExport(), completely unmodified -- the
//            EXACT SAME function run-render-production-confirm.mjs's own
//            Step 0b already calls for the identical purpose. Re-hashes
//            the archive fresh off disk; refuses outright on a SHA-256
//            mismatch, a destination db/host mismatch, or a missing/
//            unreadable manifest -- never trusts anything at face value.
//   Step S3: extract the freshly-reverified archive (lib/archive-extract.mjs,
//            completely unmodified -- the exact same extractArchive() /
//            removeMacosMetadata() / resolveExtractedRoot() both sibling
//            scripts already use) into a throwaway work directory. Never
//            inside this repo's working tree.
//   Step E:  hand off to the shared plan logic
//            (run-local-production-restore.mjs's runPlanMode(), imported
//            and called completely unmodified -- the exact same function
//            run-render-production-restore.mjs's own Step E calls). This
//            re-runs static export validation
//            (verify-emergent-export-static.mjs, via the
//            'static-export-validation' flag), the real read-only
//            destination-connectivity check, and the real read-only
//            planRestore() call that mints a BRAND NEW runId and writes a
//            brand new plan file. Nothing about this step differs from the
//            fresh-download path except where the export directory came
//            from.
//   Step F:  persist the re-verified archive again, now bound to the fresh
//            runId Step E minted (lib/render-export-persistence.mjs's
//            persistExportForFreshPlan(), completely unmodified -- the
//            exact same Step F run-render-production-restore.mjs already
//            has), so a later `confirm` can auto-resolve it exactly as it
//            always does.
//   Step G:  record a plan-integrity HMAC for the fresh plan file
//            (lib/plan-integrity.mjs's writePlanIntegrityRecord(),
//            completely unmodified -- the exact same Step G
//            run-render-production-restore.mjs already has), so `confirm`'s
//            own Step 0a check passes for this run exactly as it always
//            does. This is precisely the mechanism the ORIGINAL source
//            run's plan was missing or had already spent -- this fresh
//            plan gets its own, independent one.
//   Step A:  (audit only, non-gating) write a small replan-<newRunId>.json
//            record in the state directory noting which source runId this
//            fresh plan's export was replanned from. Nothing anywhere ever
//            reads this file back -- it exists purely so a human looking
//            at the state directory later can see the provenance. Never
//            contains a credential of any kind.
//
// REQUIRED ENVIRONMENT VARIABLE: MONGO_URL -- read the same way, with the
// same never-a-default, never-echoed discipline, as both sibling scripts.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { runPlanMode } from './run-local-production-restore.mjs'
import { resolveRestoreStateDir } from './lib/render-persistent-state.mjs'
import { extractArchive, removeMacosMetadata, resolveExtractedRoot } from './lib/archive-extract.mjs'
import { loadAndVerifyPersistedExport, listPlanFileNames, persistExportForFreshPlan } from './lib/render-export-persistence.mjs'
import { writePlanIntegrityRecord } from './lib/plan-integrity.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'

// Same regex, same rationale, as run-render-production-confirm.mjs's own
// --run-id validation: generateRunId() (lib/restore-token.mjs) only ever
// produces [A-Za-z0-9-]+. This script is the first thing on the REPLAN
// path to build a filesystem path from an operator-supplied
// --source-run-id (persistedExportDir() joins it directly into a
// directory name, via loadAndVerifyPersistedExport()), so it is validated
// against that same real shape BEFORE it touches any path.
export const RUN_ID_FORMAT = /^[A-Za-z0-9-]{1,200}$/

function parseArgs(argv) {
  const out = {}
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z0-9-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

function banner(text) {
  const line = '='.repeat(Math.min(78, text.length + 4))
  console.log(`\n${line}\n  ${text}\n${line}`)
}

// The reusable, directly-testable core of Steps S1-S3: locate, independently
// re-verify, and extract the SOURCE run's persisted export. Pure filesystem
// + hashing + connection-free identity logic -- opens no socket, performs
// no DNS/SRV lookup, writes nothing except the throwaway extraction it
// returns the path to. Exported so a test can exercise every refusal path
// (missing, tampered, wrong destination, malformed archive) directly, with
// no network dependency of any kind.
export async function loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb, destUri }) {
  if (!RUN_ID_FORMAT.test(sourceRunId || '')) {
    throw new Error(`REFUSED: --source-run-id has an unexpected shape (expected only letters, digits, and '-', matching what generateRunId() actually produces). Refusing before constructing any file path from it. Got: ${JSON.stringify(sourceRunId)}`)
  }

  const currentIdentity = checkDestinationIdentityStatic({ uri: destUri, dbName: destDb })
  if (!currentIdentity.ok) {
    throw new Error(`REFUSED: cannot replan from a persisted export -- this destination's own identity check failed: ${currentIdentity.reason}${currentIdentity.details ? ` (${JSON.stringify(currentIdentity.details)})` : ''}. (planRestore() would go on to record this same problem in the fresh plan's own destinationReachable/sourceValid fields regardless -- this just fails earlier and more specifically, before any archive I/O.)`)
  }

  const resolved = await loadAndVerifyPersistedExport({
    stateDir,
    runId: sourceRunId,
    destDbName: destDb,
    destinationHost: currentIdentity.details.host,
  })

  const workDir = mkdtempSync(path.join(tmpdir(), 'ncj-render-replan-'))
  const extractDir = path.join(workDir, 'extracted')
  const archiveFormat = await extractArchive(resolved.archivePath, extractDir)
  const removed = removeMacosMetadata(extractDir)
  const exportDir = resolveExtractedRoot(extractDir)

  return {
    exportDir,
    archiveFormat,
    macosMetadataRemoved: removed,
    sourceArchivePath: resolved.archivePath,
    sourceManifest: resolved.manifest,
    currentIdentity,
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const sourceRunId = args['source-run-id']
  const destDb = args['dest-db'] || process.env.DEST_DB_NAME || 'jobhunter_ai_prod'
  const destUri = process.env.MONGO_URL

  if (!sourceRunId) {
    console.error('Usage: node scripts/migration/run-render-production-replan.mjs --source-run-id=<runId of a previous plan run whose export was persisted> [--dest-db=<name>] [--out-dir=<dir>]')
    console.error('  This never downloads anything -- it re-verifies and reuses an export a PREVIOUS `plan` run already validated and persisted, then mints a completely fresh plan from it.')
    process.exitCode = 2
    return
  }
  if (!destUri) {
    console.error('REFUSED: MONGO_URL is not set in your environment. This script never fabricates or falls back to any other value for it -- export it yourself, in your own shell, then re-run.')
    process.exitCode = 2
    return
  }

  let stateDir
  try {
    banner('Step 0: resolve the durable run-state directory (must match what the SOURCE plan used)')
    stateDir = resolveRestoreStateDir(args['out-dir'])
    console.log(`  run-state/checkpoint directory: ${stateDir}`)

    banner(`Step S: locate, independently re-verify, and extract the persisted export for source-run-id=${sourceRunId}`)
    console.log('  This never downloads anything. The archive is re-hashed fresh off disk and the CURRENT')
    console.log('  destination identity is re-derived from MONGO_URL right now -- never trusted from the manifest')
    console.log('  or from whatever was true when the source run originally validated it.')
    const { exportDir, archiveFormat, macosMetadataRemoved, sourceArchivePath, sourceManifest, currentIdentity } =
      await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb, destUri })
    console.log(`  source export re-verified: sha256=${sourceManifest.sha256}, originally persisted at ${sourceManifest.persistedAt}`)
    console.log(`  archive format: ${archiveFormat}; macOS packaging cruft removed: ${macosMetadataRemoved} file(s)/director(y/ies)`)
    console.log(`  extracted to a throwaway directory for this run: ${exportDir}`)
    console.log('  Note: this deliberately never reads or touches the SOURCE run\'s own plan file, consumed-marker,')
    console.log('  or integrity record -- only its independently-verified export archive. Whatever state that run\'s')
    console.log('  own authorization is in (consumed, expired, or predating the integrity mechanism) is irrelevant here.')

    banner('Step E: hand off to the shared plan logic (run-local-production-restore.mjs runPlanMode())')
    console.log('  Everything below -- the export-structure report, static export validation, the real read-only')
    console.log('  destination connectivity check, and the read-only plan step -- is the exact same code path every')
    console.log('  other plan (fresh-download or Mac) already uses. A completely fresh runId is minted here; nothing')
    console.log(`  about the source run (${sourceRunId}) is reused for it.`)
    const plansBefore = listPlanFileNames(stateDir)
    await runPlanMode({ export: exportDir, 'dest-db': destDb, 'out-dir': stateDir, 'static-export-validation': true })
    // runPlanMode() manages process.exitCode itself (0/1/2/3) and never
    // throws for an ordinary plan failure -- nothing further to do here.

    banner('Step F: persist the re-verified export, bound to the FRESH runId, for a later confirm to auto-resolve')
    const stepFResult = persistExportForFreshPlan({
      stateDir,
      plansBefore,
      archivePath: sourceArchivePath,
      archiveFormat,
      sha256: sourceManifest.sha256,
    })
    for (const line of stepFResult.lines) console.log(`  ${line}`)

    if (stepFResult.plan && stepFResult.newPlanFiles.length === 1) {
      const newRunId = stepFResult.plan.runId
      if (newRunId === sourceRunId) {
        // Structurally should be unreachable -- generateRunId() embeds a
        // fresh timestamp + random suffix every call -- but this script
        // exists specifically to avoid ever reusing a source runId, so it
        // is asserted explicitly rather than merely assumed.
        throw new Error(`INTERNAL SAFETY CHECK FAILED: the fresh plan's runId ('${newRunId}') is identical to --source-run-id. Refusing to proceed -- this must never happen. Report this.`)
      }

      banner('Step G: record a tamper-evidence hash for the plan file this run just wrote')
      const stepGPlanFilePath = path.join(stateDir, stepFResult.newPlanFiles[0])
      writePlanIntegrityRecord({ stateDir, runId: newRunId, planFilePath: stepGPlanFilePath, keyMaterial: destUri })
      console.log(`  integrity record written for runId=${newRunId} (a later \`confirm\` for this runId will refuse if the plan file has changed since).`)

      banner('Step A: write a non-gating audit record of this replan\'s provenance')
      const auditPath = path.join(stateDir, `replan-${newRunId}.json`)
      writeFileSync(auditPath, JSON.stringify({
        newRunId,
        sourceRunId,
        sourceArchiveSha256: sourceManifest.sha256,
        sourceOriginallyPersistedAt: sourceManifest.persistedAt,
        replannedAt: new Date().toISOString(),
      }, null, 2), 'utf8')
      console.log(`  wrote ${auditPath} (informational only -- nothing reads this back; the fresh plan's own authorization does not depend on it).`)
    }
  } catch (e) {
    console.error(`\n[STOPPED] ${e?.message || e}`)
    process.exitCode = process.exitCode || 1
  }
}

// Only run the CLI when this file is executed directly, never when it's
// imported as a module -- the test suite imports
// loadVerifyAndExtractSourceExport() directly (same pattern
// run-local-production-restore.mjs already established for runPlanMode()).
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isDirectRun) main()
