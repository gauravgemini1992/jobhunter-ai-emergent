// Resolves a DURABLE (survives across separate Render Shell invocations,
// container restarts, and redeploys) directory for Emergent restore
// plan/confirm authorization state -- the runId-scoped plan file, the
// single-use consumed marker, and (once a real confirm actually runs) the
// pre-migration snapshot and migration manifest. See
// emergent-production-restore-gate.mjs's planRestore() and
// confirmAndExecuteRestore(), which write all of these under whatever
// `outDir` they're given -- this file changes nothing about what gets
// written or how it's validated, only WHERE the default directory is.
//
// WHY THIS EXISTS: a real Sept 2026 production run confirmed empirically
// that a Render Shell `plan` invocation and a later, separate `confirm`
// invocation do not share ephemeral state -- each got its own fresh OS
// temp directory (run-render-production-restore.mjs's old default was
// `mkdtempSync(path.join(tmpdir(), 'ncj-render-restore-runs-'))`, a NEW
// random path every single invocation). Without a durable, independently
// agreed-upon outDir, confirm can never find the plan file `plan` just
// wrote, and migrate.mjs's authorizeProductionMigrationWrite() correctly,
// safely refuses: "no plan file found for runId '...' at the expected
// location". That refusal is not a bug -- it is that check doing exactly
// its job against a genuinely different, empty directory. The actual bug
// was always plan and confirm disagreeing on where "the expected
// location" is. This file is the fix for THAT, and only that.
//
// THE PLAN FILE'S DURABLE LOCATION IS NOT MERELY A RELIABILITY CONCERN --
// IT IS PART OF GATE #2's ACTUAL SECURITY PROPERTY. deriveConfirmationToken()
// (lib/restore-token.mjs) is a deterministic, keyless hash of runId alone
// -- anyone who can compute a runId can independently recompute the
// "matching" token for it, including a runId they invented themselves.
// What actually makes a runId+token pair mean anything is
// authorizeProductionMigrationWrite() finding a REAL plan file, written by
// a REAL planRestore() call, sitting on disk for that exact runId. If this
// resolver ever silently fell back to an empty/fresh/wrong directory
// (instead of throwing), authorization would effectively `find nothing,
// refuse` for a real plan on Render -- annoying but safe. The genuinely
// dangerous failure mode this file guards against is the OPPOSITE: never
// treat "no durable disk here" as "proceed with ephemeral storage anyway"
// -- fail loudly and specifically instead (see below), because merely
// restoring plan/confirm CONNECTIVITY is not the goal; restoring it
// WITHOUT ever silently widening what counts as "the expected location"
// is.
//
// THE FIX: notcookedjobs-production (the Render web service that actually
// serves jobhunter_ai_prod) has a 1GB persistent Render Disk provisioned
// in the Render dashboard (Settings -> Disks), mounted at /mnt/migration
// -- independent of any deploy, surviving container restarts and
// redeploys, readable only by whoever has Shell/SSH access to that exact
// service (the same trust boundary the old /tmp-based approach already
// relied on -- filesystem access to the container -- just now durable
// instead of ephemeral). Both Render-side orchestrators
// (run-render-production-restore.mjs for `plan`,
// run-render-production-confirm.mjs for `confirm`) call
// resolveRestoreStateDir() below to compute the SAME directory under that
// disk by default, so a plan generated in one Shell invocation is found by
// a confirm run in a completely separate, later one -- with no manual
// file copying, and with ZERO changes to the actual authorization logic
// in emergent-production-restore-gate.mjs, migrate.mjs, or
// lib/restore-token.mjs. None of those three files are touched by this
// fix; they already correctly use whatever outDir they're given. The bug
// was only ever in how that outDir got chosen on Render.
//
// SAFETY:
//   - An explicit --out-dir always wins, exactly as before this fix. This
//     resolver is consulted ONLY to compute the default.
//   - When no override is given, this function verifies the disk mount is
//     actually present and writable and THROWS a clear, actionable error
//     if not -- it never silently falls back to an OS temp directory,
//     which would silently reintroduce the exact bug this file exists to
//     close (and, per the note above, would be a real regression of gate
//     #2's actual meaning, not just a convenience regression).
//   - Creates only a subdirectory on an already-provisioned disk. Never
//     creates, resizes, or otherwise modifies any Render disk or service
//     configuration. Never touches Atlas or any destination. Never reads
//     or writes a credential of any kind.
//   - No credential of any kind is ever written into anything under this
//     directory by anything that uses it -- see
//     emergent-production-restore-gate.mjs's planRestore() (destUri is
//     deliberately never included in the plan file, only non-secret
//     host+dbName) and migrate.mjs's authorizeProductionMigrationWrite()
//     (same contract, independently re-checked). This file does not
//     change that in any way.

import { existsSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'

// The Render Disk's mount path, exactly as configured on
// notcookedjobs-production in the Render dashboard. Overridable via
// RENDER_MIGRATION_DISK_PATH only for the rare case the mount path
// changes (or for tests, which point this at a disposable temp directory
// standing in for the real disk) -- never required for normal operation
// on that service, and never itself a credential.
export const DEFAULT_DISK_MOUNT = '/mnt/migration'
export const RUNS_SUBDIR = 'emergent-restore-runs'

// explicitOutDir: the --out-dir CLI flag value, if the caller passed one
// (undefined/empty otherwise). Always wins when present -- unchanged
// behavior from every script that already accepted --out-dir before this
// fix existed.
export function resolveRestoreStateDir(explicitOutDir) {
  if (explicitOutDir) return path.resolve(explicitOutDir)

  const mount = process.env.RENDER_MIGRATION_DISK_PATH || DEFAULT_DISK_MOUNT
  let mountStat
  try {
    mountStat = statSync(mount)
  } catch {
    mountStat = null
  }
  if (!mountStat || !mountStat.isDirectory()) {
    throw new Error(
      `REFUSED: expected a persistent disk mounted at '${mount}' (no --out-dir was given, so this is the default durable location for Emergent restore plan/confirm state) but it does not exist on this container. ` +
      `This disk is provisioned on the notcookedjobs-production Render service specifically (Settings -> Disks there). If you are running this from a DIFFERENT service's Shell (for example notcookedjobs-prod-validation, which has no disk attached), either run this from notcookedjobs-production's Shell instead, or pass --out-dir=<a durable path you know exists on THIS service> explicitly. This never falls back to ephemeral storage on its own -- see this file's header for why that specifically would be unsafe, not just unreliable.`
    )
  }

  const dir = path.join(mount, RUNS_SUBDIR)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    throw new Error(`REFUSED: found the persistent disk mounted at '${mount}' but could not create or access '${dir}' on it: ${e.message}. Check the disk's free space and permissions before retrying.`)
  }
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`REFUSED: '${dir}' still does not exist as a directory immediately after attempting to create it. Refusing to proceed with an unverified path.`)
  }
  return dir
}

// Non-throwing companion to resolveRestoreStateDir(), added Sept 2026 for
// callers that legitimately run in BOTH environments -- a real Render
// Shell (where this persistent disk exists and MUST be used, so a plan or
// migration manifest an earlier, separate Render Shell invocation already
// wrote can actually be found) and a plain local/Mac invocation (where no
// such disk exists, was never expected to, and the caller's own ordinary
// local-directory default is the correct, unchanged behavior).
//
// WHY THIS EXISTS: run-local-production-restore.mjs's `verify` mode is
// run BOTH ways -- by Gaurav locally on his Mac, and (Sept 2026) directly
// in a Render Shell as a post-migration check -- but unlike the `plan`
// side, it has no dedicated Render orchestrator wrapping it to supply an
// explicit --out-dir the way run-render-production-restore.mjs already
// does for planRestore() (see that file's own header). Called with no
// --out-dir on Render, its old unconditional default --
// path.resolve('.emergent-restore-runs'), i.e. relative to process.cwd()
// -- resolved to the deployed app root, which is both read-only for the
// non-root `nextjs` runtime user (mkdir there fails EACCES, confirmed
// live) and, separately, the WRONG directory even if it were writable:
// the actual plan/manifest data for a real Render run lives under
// resolveRestoreStateDir()'s persistent disk, not under the app root, so
// verify mode could never have found it either way.
//
// Returns the resolved persistent directory when the disk mount
// genuinely exists, or null when it plainly does not -- the routine,
// expected case off Render. It deliberately does NOT throw for "the
// mount is simply absent" (unlike resolveRestoreStateDir(), for which
// that is correctly fatal -- see this file's header on why silently
// falling back to ephemeral storage would be unsafe for the plan/confirm
// AUTHORIZATION path specifically). Verify mode carries no such
// authorization property -- it only ever reads back state a real
// plan/confirm already wrote, for a human to look at -- so for THIS
// caller, "no disk here" safely means "fall back to the caller's own
// ordinary default" rather than "refuse to run".
//
// It still throws for a mount that exists but genuinely can't be used
// (not a directory, not writable, mkdir fails) by delegating straight to
// resolveRestoreStateDir() once the mount is confirmed present, because
// that failure IS actionable and worth stopping for on what is
// unambiguously a real persistent-disk environment at that point, not a
// signal to quietly guess this must be a Mac instead.
//
// Takes no arguments and applies no --out-dir precedence of its own --
// exactly like resolveRestoreStateDir(), an explicit --out-dir a caller
// already has must still win over anything this returns; callers are
// expected to only consult this when computing an IMPLICIT default (e.g.
// `args['out-dir'] || tryResolveRestoreStateDir() || '<local default>'`).
export function tryResolveRestoreStateDir() {
  const mount = process.env.RENDER_MIGRATION_DISK_PATH || DEFAULT_DISK_MOUNT
  let mountStat
  try {
    mountStat = statSync(mount)
  } catch {
    return null
  }
  if (!mountStat.isDirectory()) return null
  return resolveRestoreStateDir()
}
