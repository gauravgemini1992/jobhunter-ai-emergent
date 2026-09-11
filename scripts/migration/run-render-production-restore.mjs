#!/usr/bin/env node
// Render Shell -> Atlas production restore runner. This is the FALLBACK
// execution path for when the Mac -> Atlas path
// (run-local-production-restore.mjs) is blocked by network-level issues
// (see that script's MAC_ATLAS_TLS_BLOCKED status) -- Render's own
// environment already reaches jobhunter_ai_prod successfully, since the
// live web service runs there against this same Atlas cluster.
//
// This is an ORCHESTRATOR, not a second migration implementation. Once the
// export is downloaded, verified, extracted, and cleaned of macOS metadata
// below, EVERYTHING else -- the pre-Atlas structure report, the full local
// dry run, destination connectivity, TLS-failure detection, and the
// read-only plan step -- is the exact same code as
// run-local-production-restore.mjs's own `plan` mode: this script imports
// and calls its runPlanMode() directly rather than reimplementing any of
// it. Migration logic is therefore IDENTICAL between the Mac path and this
// one, not just similar -- it is the same function.
//
// WHAT THIS SCRIPT NEVER DOES:
//   - Never calls confirmAndExecuteRestore(), or any other function that
//     performs a real write to any destination -- same guarantee as
//     run-local-production-restore.mjs, because it's the same code.
//   - Never fabricates or guesses --source-url or --sha256. Both are
//     required, read only from what you pass on the command line.
//   - Never prints MONGO_URL, the downloaded content, any other
//     credential, resume_text, or any other document field/value.
//   - Never writes the downloaded archive or extracted export into this
//     repo's git working tree or any Docker image -- everything happens
//     under a throwaway work directory (a fresh OS temp dir by default).
//   - Never modifies the live application runtime.
//
// USAGE (on Render Shell, where MONGO_URL is already set in the
// environment -- this is the same service that already runs the live app
// against jobhunter_ai_prod):
//   node scripts/migration/run-render-production-restore.mjs \
//     --source-url="<a direct-download HTTPS URL for the validated export
//                    archive you uploaded -- e.g. a Google Drive
//                    direct-download link>" \
//     --sha256="<the SHA-256 you computed from that SAME file on your Mac,
//                BEFORE uploading it>"
//
// The --sha256 you pass is the integrity gate: computed on your own
// machine from the file you are about to upload, before you upload it
// (e.g. `shasum -a 256 ncj-export.tar.gz` in your own Terminal). A
// mismatch here stops this script before extraction ever runs -- nothing
// downstream sees a file that didn't hash to what you expected.
//
//   Optional flags (same meaning as run-local-production-restore.mjs):
//     --dest-db=<name>        default: jobhunter_ai_prod (or $DEST_DB_NAME)
//     --out-dir=<dir>         default: the persistent Render Disk directory
//                             lib/render-persistent-state.mjs resolves (see
//                             below) -- NOT run-local-production-restore.mjs's
//                             own cwd-relative ".emergent-restore-runs"
//                             default, which this script deliberately never
//                             relies on, since Render's cwd (the deployed
//                             app root) is neither writable nor durable
//                             across separate Shell invocations.
//     --work-dir=<dir>        default: a fresh OS-temp-dir directory --
//                             where the download/extraction happens.
//                             Never inside this repo's working tree. Never
//                             needs to be durable: a `plan` re-run always
//                             re-downloads and re-verifies the export from
//                             scratch, unlike the run-state/plan directory.
//
// WHY --out-dir GETS ITS OWN DEFAULT HERE: run-local-production-restore.mjs's
// runPlanMode() defaults --out-dir to ".emergent-restore-runs" resolved
// against process.cwd() -- correct on a Mac, where cwd is a writable
// checkout, but on Render process.cwd() is the deployed app root, which is
// not writable (mkdir there fails EACCES) and, separately, not shared
// across separate Shell invocations even if it were. This script resolves
// a concrete, durable --out-dir itself via
// lib/render-persistent-state.mjs's resolveRestoreStateDir() -- which
// defaults to notcookedjobs-production's persistent Render Disk, mounted
// at /mnt/migration, and throws rather than silently using ephemeral
// storage if that disk isn't present (see that file's own header for why
// this matters for more than just reliability). An explicit --out-dir
// still overrides this default completely, exactly as before.
// run-local-production-restore.mjs itself is NOT changed -- its own
// default, and Mac behavior, stay exactly as they were.
//
// EXPORT VALIDATION, WITHOUT mongodb-memory-server: the shared plan logic's
// Step 1 normally runs verify-emergent-import.mjs, which proves an export
// imports cleanly by actually staging it through a disposable pair of
// mongodb-memory-server instances -- reliable on a Mac, but that package's
// binary-download step needs a writable cache directory and network access
// that don't reliably work in every container environment. Rather than keep
// tuning mongodb-memory-server configuration for Render, this script asks
// the shared plan logic (via the 'static-export-validation' flag below) to
// run verify-emergent-export-static.mjs instead: the exact same
// classification/required-field/duplicate/shape checks, reusing the exact
// same pure functions (lib/emergent-export-adapter.mjs,
// migrate.mjs's validateDocument), run directly against the in-memory
// parsed export with NO database of any kind -- disposable or real. See
// that script's own header for exactly what depth this trades away versus
// the full dry-run, and why that's an acceptable, deliberate choice for a
// PRE-check. Mac behavior is completely unchanged: this flag is never set
// by run-local-production-restore.mjs's own default, only by this script.
//
// ARCHIVE FORMAT: auto-detected from the downloaded bytes' own magic
// number (never guessed from the URL or a file extension) -- a zip
// ("PK..") is extracted with the system `unzip`, a gzip/tar.gz ("\x1f\x8b")
// with the system `tar`. Any macOS packaging cruft the archive contains
// (__MACOSX/ directories, .DS_Store, ._* AppleDouble files) is removed
// before anything downstream ever sees the extracted directory -- no
// *.json collection file is ever touched by this cleanup.
//
// REQUIRED ENVIRONMENT VARIABLE: MONGO_URL -- read the same way, with the
// same never-a-default, never-echoed discipline, as
// run-local-production-restore.mjs (enforced by that file's own
// runPlanMode(), which this script calls directly).

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, mkdtempSync, mkdirSync, statSync, rmSync, readdirSync } from 'node:fs'
import { open as fsOpen } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { runPlanMode } from './run-local-production-restore.mjs'
import { resolveRestoreStateDir } from './lib/render-persistent-state.mjs'

const execFileAsync = promisify(execFile)

function parseArgs(argv) {
  const out = {}
  for (const arg of argv) {
    // [a-zA-Z0-9-]+, not just [a-zA-Z-]+ -- this script's own --sha256 flag
    // has a digit in its name, unlike every flag on the sibling script this
    // was copied from.
    const m = arg.match(/^--([a-zA-Z0-9-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

function banner(text) {
  const line = '='.repeat(Math.min(78, text.length + 4))
  console.log(`\n${line}\n  ${text}\n${line}`)
}

async function downloadToFile(url, destPath) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) {
    throw new Error(`download failed: HTTP ${response.status} ${response.statusText}`)
  }
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('text/html')) {
    throw new Error(`the response looks like an HTML page, not a file download (content-type: ${contentType}). This usually means the link needs to be a direct-download link rather than a normal share/preview link. Check --source-url and try again.`)
  }
  if (!response.body) {
    throw new Error('download failed: empty response body')
  }
  await pipeline(response.body, createWriteStream(destPath))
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

// Detects zip vs. tar.gz/tgz by magic bytes (never trusts the URL or a file
// extension alone) and shells out to the corresponding, already-present
// system tool -- never reimplements archive extraction.
async function extractArchive(archivePath, destDir) {
  const fd = await fsOpen(archivePath, 'r')
  const buf = Buffer.alloc(4)
  await fd.read(buf, 0, 4, 0)
  await fd.close()
  mkdirSync(destDir, { recursive: true })
  if (buf[0] === 0x50 && buf[1] === 0x4b) { // "PK" -- zip
    await execFileAsync('unzip', ['-q', '-o', archivePath, '-d', destDir])
    return 'zip'
  }
  if (buf[0] === 0x1f && buf[1] === 0x8b) { // gzip magic -- assumed tar.gz/tgz
    await execFileAsync('tar', ['-xzf', archivePath, '-C', destDir])
    return 'tar.gz'
  }
  throw new Error('downloaded file is neither a zip ("PK..") nor a gzip/tar.gz archive ("\\x1f\\x8b..") by magic bytes -- refusing to guess. Re-export as one of these two formats and try again.')
}

// Removes only known macOS packaging cruft (__MACOSX/ directories,
// .DS_Store files, ._* AppleDouble resource-fork files) that a zip/tar
// created via macOS Finder or `tar` on a Mac commonly embeds. Never
// touches any *.json collection file or anything else.
function removeMacosMetadata(dir) {
  let removedCount = 0
  function walk(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '__MACOSX') {
          rmSync(full, { recursive: true, force: true })
          removedCount += 1
          continue
        }
        walk(full)
      } else if (entry.name === '.DS_Store' || entry.name.startsWith('._')) {
        rmSync(full, { force: true })
        removedCount += 1
      }
    }
  }
  walk(dir)
  return removedCount
}

// If the archive extracted to a single wrapping directory (e.g. an
// "export/" folder) rather than the *.json files sitting directly at the
// top, descend into it -- the same shape-tolerance
// run-local-production-restore.mjs's own default-discovery already applies
// on the Mac side (~/ncj-migration/export vs. .../export/export),
// applied here to whatever the archive itself contained. If neither shape
// matches, this deliberately does NOT guess further -- it hands the raw
// extraction dir to the shared runPlanMode()/resolveExportDir(), which
// will report the real problem (e.g. "0 json files found") using the same
// reporting Gaurav already sees on the Mac path.
function resolveExtractedRoot(dir) {
  const entries = readdirSync(dir, { withFileTypes: true })
  const jsonHere = entries.some((e) => e.isFile() && e.name.endsWith('.json'))
  if (jsonHere) return dir
  const dirs = entries.filter((e) => e.isDirectory())
  if (dirs.length === 1) {
    const nested = path.join(dir, dirs[0].name)
    const nestedHasJson = readdirSync(nested).some((n) => n.endsWith('.json'))
    if (nestedHasJson) return nested
  }
  return dir
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const sourceUrl = args['source-url']
  const expectedSha256 = args['sha256']
  const workDir = args['work-dir'] ? path.resolve(args['work-dir']) : mkdtempSync(path.join(tmpdir(), 'ncj-render-restore-'))
  // Deliberately a SEPARATE directory from workDir (never reused) so a
  // run's checkpoint/plan state -- which MUST be durable -- is never mixed
  // into the same directory as the throwaway download/extraction files --
  // which never need to be, since a `plan` re-run always re-downloads and
  // re-verifies from scratch. Resolved via the shared
  // resolveRestoreStateDir() (lib/render-persistent-state.mjs) so this
  // script and run-render-production-confirm.mjs can never independently
  // drift on where "the expected location" is -- both default to the same
  // persistent Render Disk directory, and both throw the same clear error
  // rather than silently falling back to ephemeral storage if it isn't
  // present. An explicit --out-dir always overrides this default, exactly
  // as before. Resolved inside the try block below (Step 0), not here, so
  // a disk-mount failure gets the same clean [STOPPED] formatting as every
  // other failure in this script, and fails FAST -- before spending any
  // time downloading a potentially large archive.
  let stateDir

  if (!sourceUrl) {
    console.error('REFUSED: --source-url is required (a direct-download HTTPS URL for the validated export archive). This script never guesses or defaults it.')
    process.exitCode = 2
    return
  }
  if (!expectedSha256) {
    console.error('REFUSED: --sha256 is required (the hash you computed from this same file on your Mac, before uploading it). This script never proceeds without something to verify the download against.')
    process.exitCode = 2
    return
  }

  mkdirSync(workDir, { recursive: true })
  const archivePath = path.join(workDir, 'export-archive.download')

  try {
    banner('Step 0: resolve the durable run-state directory (before spending any time on download)')
    stateDir = resolveRestoreStateDir(args['out-dir'])
    console.log(`  run-state/checkpoint directory (plan.json, validation/destination reports live here): ${stateDir}`)

    banner(`Step A: download (to a throwaway work dir, never this repo -- ${workDir})`)
    await downloadToFile(sourceUrl, archivePath)
    console.log(`  downloaded bytes: ${statSync(archivePath).size}`)

    banner('Step B: SHA-256 integrity check')
    const actualSha256 = await sha256OfFile(archivePath)
    console.log(`  expected: ${expectedSha256}`)
    console.log(`  actual:   ${actualSha256}`)
    if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      console.error('\n[STOPPED] SHA-256 mismatch -- refusing to extract or use this file. Re-check the --sha256 value and the uploaded file, then try again.')
      process.exitCode = 1
      return
    }
    console.log('  MATCH')

    banner('Step C: extract')
    const extractDir = path.join(workDir, 'extracted')
    const format = await extractArchive(archivePath, extractDir)
    console.log(`  format detected: ${format}`)

    banner('Step D: remove macOS packaging metadata')
    const removed = removeMacosMetadata(extractDir)
    console.log(`  removed: ${removed} file(s)/__MACOSX director(y/ies)`)

    const exportRoot = resolveExtractedRoot(extractDir)

    banner('Step E: hand off to the shared plan logic (run-local-production-restore.mjs runPlanMode())')
    console.log('  Everything below -- the export-structure report, the full local dry run, destination')
    console.log('  connectivity, TLS-failure detection, and the read-only plan step -- is the exact same')
    console.log('  code path as the Mac runner\'s own `plan` mode.')
    console.log(`  run-state/checkpoint directory (plan.json, validation/destination reports live here): ${stateDir}`)
    console.log('  export validation: static, no-database mode (verify-emergent-export-static.mjs) -- mongodb-memory-server is not used anywhere in this script.')
    await runPlanMode({ export: exportRoot, 'dest-db': args['dest-db'], 'out-dir': stateDir, 'static-export-validation': true })
    // runPlanMode() manages process.exitCode itself (0/1/2/3) and never
    // throws for an ordinary plan failure -- nothing further to do here.
  } catch (e) {
    console.error(`\n[STOPPED] ${e?.message || e}`)
    process.exitCode = process.exitCode || 1
  }
}

main()
