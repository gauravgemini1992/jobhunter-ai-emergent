// Persists the exact, hash-verified export archive a `plan` run validated,
// bound to that plan's own runId, so a LATER, SEPARATE `confirm` Render
// Shell session can automatically re-use it -- closing the same kind of
// cross-process gap lib/render-persistent-state.mjs already closed for the
// plan/authorization state itself, but for the export DATA.
//
// WHY THIS EXISTS: run-render-production-restore.mjs's `plan` step always
// downloaded, hash-verified, and extracted the export into a deliberately
// THROWAWAY work directory (never durable -- a `plan` re-run always
// re-downloads from scratch, so there was never a reason to persist it).
// That was fine as long as a human typed --export=<dir> by hand at confirm
// time, using their own judgement about which extraction to point at. Once
// confirm auto-resolves the export instead of a human choosing it, this
// file's binding/verification becomes the thing that makes that safe: see
// loadAndVerifyPersistedExport() below, which never trusts the manifest at
// face value -- it re-hashes the archive fresh off disk and re-derives the
// CURRENT destination identity every time, refusing on any mismatch.
//
// WHAT THIS FILE DOES NOT DO: it does not touch runId/confirmationToken
// minting, plan-file validity, TTL, or single-use enforcement -- all of
// that is still entirely migrate.mjs's authorizeProductionMigrationWrite()
// and emergent-production-restore-gate.mjs's confirmAndExecuteRestore(),
// completely unmodified. This file only answers a narrower question asked
// AFTER that authorization has already independently succeeded: "given
// this exact, already-authorized runId, which export archive was actually
// validated for it, and can this copy still be trusted?" A wrong answer
// here can at most cause a REFUSAL (see every throw below) or, if somehow
// bypassed, cause confirmAndExecuteRestore() to import the wrong-but-
// otherwise-valid-looking data -- which is exactly why every field here is
// independently re-verified rather than assumed, and why any mismatch
// refuses rather than warns.
//
// The persisted archive lives on the SAME durable Render Disk directory
// (stateDir, resolved by lib/render-persistent-state.mjs's
// resolveRestoreStateDir()) the plan file itself already lives on -- a
// fresh subdirectory per runId, never reused across runs, so there is no
// cross-run collision by construction; loadAndVerifyPersistedExport()'s
// own checks are the second, independent layer of defense against reusing
// the wrong (or a tampered/stale) one.
//
// No credential of any kind is ever written into anything under this
// directory -- the manifest records only a content hash and non-secret
// destination identity (host + db name), the exact same non-secret shape
// the plan file itself already uses.

import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, createReadStream, rmSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

// Plan-file basenames only (never *.consumed.json single-use markers,
// never an export-<runId>/ subdirectory) -- the same naming convention
// lib/restore-token.mjs's planFilePath() writes.
export function listPlanFileNames(dir) {
  try {
    return readdirSync(dir).filter((f) => f.startsWith('plan-') && f.endsWith('.json') && !f.endsWith('.consumed.json'))
  } catch {
    return []
  }
}

export function persistedExportDir(stateDir, runId) {
  return path.join(stateDir, `export-${runId}`)
}

export function exportManifestPath(stateDir, runId) {
  return path.join(persistedExportDir(stateDir, runId), 'export-manifest.json')
}

function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

// Called by the PLAN side, and ONLY after a real plan file has genuinely
// been written for runId (see run-render-production-restore.mjs's Step F
// -- never called speculatively, never for a run that never reached a
// written plan). Copies the already hash-verified archive -- the exact
// bytes `plan` just checked against --sha256 -- into a runId-scoped
// subdirectory of the same durable disk, alongside a small manifest
// binding it to runId + sha256 + destinationHost + destDbName, all taken
// directly from the plan object planRestore() itself just produced (never
// independently re-derived here, so there is no risk of this file's own
// computation silently disagreeing with what gate #2 will separately
// re-check).
export function persistValidatedExport({ stateDir, runId, archivePath, archiveFormat, sha256, destinationHost, destDbName }) {
  const dir = persistedExportDir(stateDir, runId)
  mkdirSync(dir, { recursive: true })
  const ext = archiveFormat === 'zip' ? 'zip' : 'tar.gz'
  const persistedArchivePath = path.join(dir, `archive.${ext}`)
  copyFileSync(archivePath, persistedArchivePath)
  const manifest = {
    runId,
    sha256,
    destinationHost,
    destDbName,
    archiveFileName: path.basename(persistedArchivePath),
    archiveFormat,
    persistedAt: new Date().toISOString(),
  }
  writeFileSync(exportManifestPath(stateDir, runId), JSON.stringify(manifest, null, 2), 'utf8')
  return { dir, archivePath: persistedArchivePath, manifest }
}

// Called by the PLAN side's Step F, once per invocation, right after
// runPlanMode() returns. Wraps the "did THIS invocation write a fresh,
// source-valid plan file, and if so, persist its export" orchestration
// that used to live inline in run-render-production-restore.mjs -- moved
// here (Sept 2026) so it's independently unit-testable: the full CLI can
// never itself reach a written-plan state inside an automated test (its
// own separate, unmodified destination-connectivity pre-flight cannot be
// satisfied by any safe fake host), so this had to become a plain
// function callable directly with a synthetic plan file on disk.
//
// Never throws for any of the ordinary "nothing to persist" outcomes --
// no new plan file, an ambiguous number of new plan files, or a plan
// whose own sourceValid is false -- callers should not need a try/catch
// just to log Step F's outcome. It CAN still throw if
// persistValidatedExport() itself fails (e.g. the disk is full or
// unwritable); that is a genuine failure, not a routine outcome, and is
// left to propagate to the caller's own top-level error handling exactly
// as it did before this was factored out.
//
// plansBefore is the caller's own listPlanFileNames(stateDir) snapshot
// taken BEFORE runPlanMode() ran -- passed in rather than captured here
// so this function has no hidden dependency on call timing and is
// trivial to drive from a test with a hand-built "before" list.
//
// Returns a result object rather than logging directly, so callers (and
// tests) can each use it how they need: `status` for programmatic
// assertions, `lines` (an array of already-formatted, caller-prefixed-
// with-nothing message lines) for a CLI to console.log verbatim.
export function persistExportForFreshPlan({ stateDir, plansBefore, archivePath, archiveFormat, sha256 }) {
  const newPlanFiles = listPlanFileNames(stateDir).filter((f) => !plansBefore.includes(f))

  if (newPlanFiles.length === 0) {
    return {
      status: 'no-new-plan',
      newPlanFiles,
      lines: ['no new plan file was written this run (see RESULT above) -- nothing to persist an export for.'],
    }
  }

  if (newPlanFiles.length > 1) {
    return {
      status: 'ambiguous',
      newPlanFiles,
      lines: [`unexpected: ${newPlanFiles.length} new plan files appeared during this single invocation -- skipping export persistence defensively rather than guessing which one this run's.`],
    }
  }

  const planFileName = newPlanFiles[0]
  const plan = JSON.parse(readFileSync(path.join(stateDir, planFileName), 'utf8'))

  if (plan.sourceValid !== true) {
    return {
      status: 'invalid-source',
      newPlanFiles,
      plan,
      lines: [`plan.sourceValid is false for runId ${plan.runId} -- authorizeProductionMigrationWrite() would refuse this plan regardless, so not persisting an export for it.`],
    }
  }

  const persisted = persistValidatedExport({
    stateDir,
    runId: plan.runId,
    archivePath,
    archiveFormat,
    sha256,
    destinationHost: plan.destinationHost,
    destDbName: plan.destDbName,
  })

  return {
    status: 'persisted',
    newPlanFiles,
    plan,
    persisted,
    lines: [
      `persisted export archive: ${persisted.archivePath}`,
      `bound to runId=${plan.runId}, destDb=${plan.destDbName}, host=${plan.destinationHost}, sha256=${sha256}`,
      'A later `confirm` run (this Shell session or a separate, later one) can now auto-resolve this export from --run-id alone -- no --export flag needed, and no manual file handling.',
    ],
  }
}

// Called by the CONFIRM side when --export was not given explicitly. Never
// trusts the manifest at face value: re-hashes the archive fresh off disk
// (catches at-rest tampering/corruption) and compares runId/destDbName/
// destinationHost against what confirm is ACTUALLY being run with right
// now (catches cross-run reuse and destination drift). Throws a plain,
// specific Error -- never returns a "best effort" partial result -- on the
// very first check that fails; returns { archivePath, archiveFormat,
// manifest } only when every single check passes.
export async function loadAndVerifyPersistedExport({ stateDir, runId, destDbName, destinationHost }) {
  const manifestPath = exportManifestPath(stateDir, runId)
  if (!existsSync(manifestPath)) {
    throw new Error(`REFUSED: no persisted export found for runId '${runId}' at the expected location (${manifestPath}). Pass --export=<an already-extracted directory> explicitly, or re-run the plan step for a fresh run.`)
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (e) {
    throw new Error(`REFUSED: the persisted export manifest for runId '${runId}' could not be read or parsed: ${e.message}`)
  }
  if (manifest.runId !== runId) {
    throw new Error(`REFUSED: the persisted export manifest at ${manifestPath} is bound to a different runId ('${manifest.runId}') than the one being confirmed ('${runId}') -- refusing to use it.`)
  }
  if (!manifest.archiveFileName) {
    throw new Error(`REFUSED: the persisted export manifest for runId '${runId}' has no archiveFileName recorded -- refusing to guess which file it refers to.`)
  }
  const archivePath = path.join(persistedExportDir(stateDir, runId), manifest.archiveFileName)
  if (!existsSync(archivePath)) {
    throw new Error(`REFUSED: the persisted export manifest for runId '${runId}' points at an archive that no longer exists on disk (${archivePath}).`)
  }
  const actualSha256 = await sha256OfFile(archivePath)
  if (actualSha256.toLowerCase() !== String(manifest.sha256 || '').toLowerCase()) {
    throw new Error(`REFUSED: the persisted export archive for runId '${runId}' does not match the SHA-256 recorded when it was planned (expected ${manifest.sha256}, got ${actualSha256}) -- it may have been modified or corrupted at rest since \`plan\` ran. Refusing to use it.`)
  }
  if (manifest.destDbName !== destDbName) {
    throw new Error(`REFUSED: the persisted export for runId '${runId}' was validated against destination database '${manifest.destDbName}', not '${destDbName}' -- refusing to use an export validated for a different destination.`)
  }
  if (manifest.destinationHost !== destinationHost) {
    throw new Error(`REFUSED: the persisted export for runId '${runId}' was validated against destination host '${manifest.destinationHost}', not '${destinationHost}' -- refusing to use an export validated for a different destination.`)
  }
  return { archivePath, archiveFormat: manifest.archiveFormat, manifest }
}

// Called by the CONFIRM side ONLY after confirmAndExecuteRestore() has
// actually returned successfully (never on refusal or failure -- a failed
// or refused run's persisted export is deliberately left in place for
// investigation and retry). Mirrors the existing single-use philosophy
// already used for the confirmation marker: once a run's export has been
// spent on a real, completed write, there is no reason for a copy of that
// (potentially PII-bearing) export data to keep sitting on durable disk.
// Never throws: cleanup failing is logged, not fatal -- by the time this
// runs, the actual production write already completed, and a cleanup
// hiccup must never be reported as if the migration itself had failed.
export function deletePersistedExport({ stateDir, runId }) {
  const dir = persistedExportDir(stateDir, runId)
  try {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    return { ok: true, dir }
  } catch (e) {
    return { ok: false, dir, error: e.message }
  }
}
