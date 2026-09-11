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
//     --confirmation-token="<exact confirmationToken plan printed>" \
//     --export=<an export directory, re-extracted the same way plan's own
//               Steps A-D produced one -- see below> \
//     --dest-db=jobhunter_ai_prod \
//     --i-approve-writing-to-production
//
//   Optional flags:
//     --out-dir=<dir>    default: the same persistent-disk directory
//                        run-render-production-restore.mjs's plan step
//                        used by default (see lib/render-persistent-state.mjs).
//                        An explicit value here always overrides, exactly
//                        like every other script in this tool.
//
// REQUIRED ENVIRONMENT VARIABLE: MONGO_URL -- read the same way, with the
// same never-a-default, never-echoed discipline, as
// run-local-production-restore.mjs and run-render-production-restore.mjs
// (via runPlanMode()). Never accepted as a --dest-uri flag here on
// purpose: a flag value can end up in shell history or a process listing
// (`ps aux`) in a way an environment variable read directly by this
// process does not.
//
// --export: this script does NOT re-download or re-verify an archive the
// way run-render-production-restore.mjs's plan step does (--source-url/
// --sha256) -- it takes an already-extracted export directory directly,
// exactly like emergent-production-restore-gate.mjs's own `confirm` CLI
// already does. That directory does not need to be byte-identical to the
// exact same files reviewed at plan time to be SAFE -- confirmAndExecuteRestore()
// re-runs validateRestoreTarget() fresh against whatever --export you give
// it here, every time, regardless of what plan reviewed. What --out-dir
// (this script's actual fix) protects is the AUTHORIZATION -- the runId,
// confirmationToken, TTL, single-use marker, and destination binding --
// not the export contents, which were never persisted across the plan/
// confirm boundary by this mechanism and still are not.
//
// WHAT THIS SCRIPT NEVER DOES: never mints, weakens, relaxes, or bypasses
// any part of the three-gate authorization; never fabricates or defaults
// MONGO_URL beyond reading it from the environment, exactly like every
// sibling script; never prints MONGO_URL, or any document field/value.

import { resolveRestoreStateDir } from './lib/render-persistent-state.mjs'
import { confirmAndExecuteRestore } from './emergent-production-restore-gate.mjs'
import { sanitizeMongoErrorMessage } from './lib/redact.mjs'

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

  if (!args['run-id'] || !args['confirmation-token'] || !args.export || !args['dest-db']) {
    console.error('Usage: node scripts/migration/run-render-production-confirm.mjs --run-id=<id> --confirmation-token=<token> --export=<dir> --dest-db=<name> --i-approve-writing-to-production [--out-dir=<dir>]')
    process.exitCode = 2
    return
  }
  if (!args.flags.has('i-approve-writing-to-production')) {
    console.error('[FAIL] Refusing without --i-approve-writing-to-production. This is the actual, real, irreversible-once-run production write step -- pass this flag only once you mean it.')
    process.exitCode = 1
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

  banner('CONFIRM -- this performs a real, gated write if every check below passes')
  console.log(`  run id:              ${args['run-id']}`)
  console.log(`  export directory:    ${args.export}`)
  console.log(`  destination db:      ${destDb}`)
  console.log('  Everything from here is the exact same confirmAndExecuteRestore() emergent-production-restore-gate.mjs\'s')
  console.log('  own `confirm` CLI calls -- this wrapper only resolved --out-dir for you. See that file\'s header for the')
  console.log('  full three-gate mechanism this call re-verifies from scratch before anything is written.')

  try {
    const result = await confirmAndExecuteRestore({
      runId: args['run-id'],
      confirmationToken: args['confirmation-token'],
      exportDir: args.export,
      destUri,
      destDbName: destDb,
      outDir,
    })
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = result.results.some((r) => r.status === 'FAILED') ? 1 : 0
  } catch (e) {
    console.error(`\n❌ ${sanitizeMongoErrorMessage(e?.message, [destUri])}`)
    process.exitCode = 2
  }
}

main()
