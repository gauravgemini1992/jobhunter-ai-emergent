// Shared archive-extraction helpers, factored out of
// run-render-production-restore.mjs unchanged (moved, not rewritten) so
// run-render-production-confirm.mjs can reuse the exact same code when
// re-extracting a persisted export at confirm time, rather than growing a
// second, driftable copy of format-detection/extraction/macOS-cleanup
// logic -- the same "thin orchestrator, never a second implementation"
// discipline every file in this directory already follows.
//
// Nothing in this file performs any network access, reads any credential,
// or touches Atlas/Mongo in any way -- it only shells out to the system's
// own `tar`/`unzip` against local files, exactly as before this file
// existed.

import { readdirSync, rmSync, mkdirSync } from 'node:fs'
import { open as fsOpen } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const execFileAsync = promisify(execFile)

// Detects zip vs. tar.gz/tgz by magic bytes (never trusts the URL or a file
// extension alone) and shells out to the corresponding, already-present
// system tool -- never reimplements archive extraction.
export async function extractArchive(archivePath, destDir) {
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
export function removeMacosMetadata(dir) {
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
// on the Mac side (~/ncj-migration/export vs. .../export/export), applied
// here to whatever the archive itself contained. If neither shape matches,
// this deliberately does NOT guess further -- it hands the raw extraction
// dir to the caller (resolveExportDir()/validateRestoreTarget()), which
// will report the real problem (e.g. "0 json files found") using the same
// reporting Gaurav already sees elsewhere.
export function resolveExtractedRoot(dir) {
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
