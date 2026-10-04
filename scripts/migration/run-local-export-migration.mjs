#!/usr/bin/env node
// Local-export-to-Atlas migration wrapper — Mac -> Atlas directly, Render
// not involved at all (the running web service already points at this same
// Atlas database, so it needs nothing from this run).
//
// This is an ORCHESTRATOR, not a new migration mechanism. Every real step
// below is a direct call into, or subprocess invocation of, code that
// already exists in this repo and is already covered by its own test
// suite — nothing about the migration architecture, the collection
// classification, or the safety gates is redefined here:
//   1. export validation + full local dry-run -> verify-emergent-import.mjs
//      (runs the REAL pipeline end to end against two disposable, local
//      mongodb-memory-server instances — never Atlas, never Emergent)
//   2. destination connectivity (real, read-only)  -> check-destination-connectivity.mjs
//   3. migration plan (read-only)                  -> emergent-production-restore-gate.mjs's planRestore()
//
// This script deliberately STOPS after step 3 and never calls
// confirmAndExecuteRestore() or anything else that can write to a real
// destination. The "confirm" step — the one actual write to
// jobhunter_ai_prod — remains a separate, later, human-run command that
// this script prints for you at the end but never executes itself. That is
// not a limitation of this script; it is the whole point of it (see
// emergent-production-restore-gate.mjs's own header for why plan and
// confirm are deliberately two separate steps).
//
// USAGE:
//   MONGO_URL="<your existing Atlas connection string>" \
//   node scripts/migration/run-local-export-migration.mjs --zip=/absolute/path/to/export.zip
//
//   Optional flags:
//     --dest-db=jobhunter_ai_prod     (default: jobhunter_ai_prod, or $DEST_DB_NAME)
//     --out-dir=.emergent-restore-runs (default: .emergent-restore-runs, relative to cwd)
//
// REQUIRED ENVIRONMENT VARIABLE:
//   MONGO_URL — the Atlas connection string for jobhunter_ai_prod, exactly
//               as already configured wherever you keep it (e.g. the same
//               value already set on the Render web service). Read from
//               YOUR shell environment only. This script:
//                 - never has a default or fallback value for it — if it
//                   is not set, this script refuses to run rather than
//                   guess or reuse some other value;
//                 - never writes it to any file in this repo;
//                 - never echoes it to the console, including inside error
//                   messages (every error is passed through this repo's
//                   own sanitizeMongoErrorMessage() first).
//
// WHAT THIS SCRIPT NEVER DOES:
//   - Never calls confirmAndExecuteRestore(), or any other function that
//     performs a real write.
//   - Never prints MONGO_URL, any other credential, resume_text, or any
//     other document field/value. Only collection names, counts, file
//     paths, byte sizes, SHA-256 hashes, and pass/fail status reach the
//     console.
//   - Never modifies lib/classification.mjs or any other existing
//     migration-tool file's logic.

import { execFile } from 'node:child_process'
import { mkdirSync, existsSync, statSync, createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { extractIfZip } from './verify-emergent-import.mjs'
import { planRestore } from './emergent-production-restore-gate.mjs'
import { sanitizeMongoErrorMessage } from './lib/redact.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function parseArgs(argv) {
  const out = {}
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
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

function banner(text) {
  const line = '='.repeat(Math.min(78, text.length + 4))
  console.log(`\n${line}\n  ${text}\n${line}`)
}

// Runs an existing migration-tool script as a real subprocess, streaming
// its own output straight through (so its existing, already-reviewed
// console output is exactly what you see — nothing paraphrased or
// re-implemented here) and rejecting on a non-zero exit code.
function runSubcommand(label, scriptFile, args, extraEnv = {}) {
  banner(`STEP: ${label}`)
  console.log(`$ node scripts/migration/${scriptFile} ${args.join(' ')}`)
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [path.join(__dirname, scriptFile), ...args],
      { env: { ...process.env, ...extraEnv }, maxBuffer: 1024 * 1024 * 64 }
    )
    child.stdout.pipe(process.stdout)
    child.stderr.pipe(process.stderr)
    child.on('exit', (code) => {
      if (code === 0) { console.log(`[OK] ${label}`); resolve() }
      else reject(new Error(`${label} exited with code ${code}`))
    })
    child.on('error', reject)
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.zip) {
    console.error('Usage: MONGO_URL=<atlas-uri> node scripts/migration/run-local-export-migration.mjs --zip=<path-to-export.zip> [--dest-db=jobhunter_ai_prod] [--out-dir=.emergent-restore-runs]')
    process.exitCode = 2
    return
  }

  const zipPath = path.resolve(args.zip)
  const destDb = args['dest-db'] || process.env.DEST_DB_NAME || 'jobhunter_ai_prod'
  const outDir = path.resolve(args['out-dir'] || '.emergent-restore-runs')
  const destUri = process.env.MONGO_URL

  if (!existsSync(zipPath)) {
    console.error(`REFUSED: --zip path does not exist: ${zipPath}`)
    process.exitCode = 2
    return
  }
  if (!destUri) {
    console.error('REFUSED: MONGO_URL is not set in your environment. This script never fabricates or falls back to any other value for it — export it yourself, in your own shell, then re-run.')
    process.exitCode = 2
    return
  }

  mkdirSync(outDir, { recursive: true })

  banner('Archive identification (contents never read or printed here)')
  const st = statSync(zipPath)
  const hash = await sha256OfFile(zipPath)
  console.log(`  path:   ${zipPath}`)
  console.log(`  bytes:  ${st.size}`)
  console.log(`  sha256: ${hash}`)
  console.log('  Compare this hash yourself against whatever you already know to be the verified export hash before trusting anything below.')

  try {
    // ---- Steps 1 + 5: export validation AND a full local dry-run, using
    // the existing tool completely unmodified. This runs the real
    // stage -> verify -> promote/reconcile pipeline end to end against two
    // disposable mongodb-memory-server instances it creates and destroys
    // itself — never Atlas, never Emergent. ----
    await runSubcommand(
      'export validation + full local dry-run (verify-emergent-import.mjs)',
      'verify-emergent-import.mjs',
      [`--export=${zipPath}`, `--report=${path.join(outDir, 'dry-run-report.json')}`]
    )

    // ---- Step 4: destination connectivity — the first point this script
    // touches the real Atlas destination, and it is read-only (ping +
    // counts only; see that script's own header). ----
    await runSubcommand(
      'destination connectivity (real Atlas, read-only ping + counts)',
      'check-destination-connectivity.mjs',
      [],
      { DB_NAME: destDb }
    )

    // ---- Extract once more into a directory that will still exist when
    // you run the printed confirm command later — plan/confirm both take
    // a directory, not a .zip, so this is not optional. ----
    banner('Extracting export for the restore gate (plan/confirm need a directory)')
    const runTag = new Date().toISOString().replace(/[:.]/g, '-')
    const extractRoot = path.join(outDir, `extracted-${runTag}`)
    mkdirSync(extractRoot, { recursive: true })
    const exportDir = await extractIfZip(zipPath, extractRoot)
    console.log(`  extracted to: ${exportDir}`)
    console.log('  Keep this directory in place until after you run the confirm command below.')

    // ---- Step 3/6: the actual, existing, read-only plan step. Reuses
    // emergent-production-restore-gate.mjs's own planRestore() directly —
    // the exact function its own CLI `plan` subcommand calls. ----
    banner('Migration plan (read-only — emergent-production-restore-gate.mjs planRestore())')
    const { plan, planPath } = await planRestore({ exportDir, destUri, destDbName: destDb, outDir })

    console.log(`  sourceValid:          ${plan.sourceValid}`)
    if (!plan.sourceValid) console.log(`  validationReasons:    ${JSON.stringify(plan.validationReasons)}`)
    console.log(`  destinationReachable: ${plan.destinationReachable}`)
    if (plan.destinationError) console.log(`  destinationError:     ${sanitizeMongoErrorMessage(plan.destinationError, [destUri])}`)
    console.log(`  destinationHost:      ${plan.destinationHost}`)
    console.log(`  destDbName:           ${plan.destDbName}`)
    console.log(`  destinationCounts:    ${JSON.stringify(plan.destinationCounts)}`)
    console.log(`  planPath:             ${planPath}`)

    const ready = plan.sourceValid && plan.destinationReachable
    banner(ready ? 'READY — stopped here on purpose' : 'NOT READY — do not proceed')

    if (!ready) {
      console.log('One or more checks above did not pass. Fix them and re-run this script from the top — do not hand-run confirm past a failed plan.')
      process.exitCode = 1
      return
    }

    console.log('Everything above is read-only. Nothing has been written to Atlas.')
    console.log('This script stops here by design. The final production write requires YOU to read the plan file above and run this exact command yourself:\n')
    console.log(plan.nextStep)
    console.log('\n(This command embeds this run\'s one-time runId and confirmationToken. It is only valid for this specific plan, only for a limited time, and can only be used once — see emergent-production-restore-gate.mjs / restore-token.mjs for the mechanism. This script will not run it for you.)')
  } catch (e) {
    console.error(`\n[STOPPED] ${sanitizeMongoErrorMessage(e?.message, [destUri])}`)
    process.exitCode = process.exitCode || 1
  }
}

main()
