#!/usr/bin/env node
// Phase 6C operator tool — proves an encrypted field survived mongodump ->
// mongorestore byte-for-byte, WITHOUT ever printing, logging, or returning
// the field's actual value (ciphertext, resume text, a transcript, an
// email, a phone number — any of it). Only a SHA-256 hash of the value is
// ever computed or displayed, on both sides, plus MATCH/MISMATCH.
//
// This deliberately never connects to the real production source. It
// compares the DUMP FILE mongodump already produced (sitting on the
// operator's own disk, from PHASE_6C_PRODUCTION_BACKUP_OPERATOR_GUIDE.md
// section F) against the DISPOSABLE RESTORED COPY (section I) — which is
// exactly what needs proving ("did mongodump/mongorestore round-trip this
// value correctly"), without a second read against Emergent.
//
// Usage (see the operator guide section I for the full walkthrough):
//   node scripts/migration/verify-encrypted-field-integrity.mjs \
//     --dump-file=./ncj-production-backup-<ts>/monorepo-init-1-jobhunter_ai/resumes.bson.gz \
//     --restored-uri="<disposable restore-target URI>" \
//     --restored-db=ncj_restoretest_dryrun \
//     --collection=resumes \
//     --field=encrypted_text
//
// Requires `bsondump` and `zcat` on PATH (both are part of, or ship
// alongside, MongoDB Database Tools / any POSIX system respectively —
// see operator guide section C).

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { MongoClient } from 'mongodb'

function parseArgs(argv) {
  const out = { collection: null, field: null, idField: 'id' }
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z-]+)=(.*)$/)
    if (!m) continue
    const key = m[1]
    const val = m[2]
    if (key === 'dump-file') out.dumpFile = val
    else if (key === 'restored-uri') out.restoredUri = val
    else if (key === 'restored-db') out.restoredDb = val
    else if (key === 'collection') out.collection = val
    else if (key === 'field') out.field = val
    else if (key === 'id-field') out.idField = val
  }
  return out
}

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex')
}

/**
 * Streams a gzipped .bson dump file through `zcat | bsondump --type=json`
 * (two spawned processes piped together — never a shell string, so an
 * unusual file path can never be mis-parsed as shell syntax), reads the
 * NDJSON output line by line, and returns { idValue, hash } for the FIRST
 * document whose `field` is a non-empty string. The document's other
 * fields, and the field's own value, are never retained past the hash
 * computation and are never written to stdout/stderr.
 */
function extractFirstFieldHashFromDump({ dumpFile, field, idField }) {
  return new Promise((resolve, reject) => {
    const zcat = spawn('zcat', [dumpFile], { stdio: ['ignore', 'pipe', 'pipe'] })
    const bsondump = spawn('bsondump', ['--type=json', '--quiet'], { stdio: ['pipe', 'pipe', 'pipe'] })

    zcat.stdout.pipe(bsondump.stdin)

    let zcatErr = ''
    zcat.stderr.on('data', (d) => { zcatErr += d.toString() })
    let bsonErr = ''
    bsondump.stderr.on('data', (d) => { bsonErr += d.toString() })

    const rl = createInterface({ input: bsondump.stdout })
    let resolved = false

    rl.on('line', (line) => {
      if (resolved || !line.trim()) return
      let doc
      try {
        doc = JSON.parse(line)
      } catch {
        return // skip a non-JSON line rather than crash the whole stream
      }
      const value = doc[field]
      if (typeof value === 'string' && value.length > 0) {
        resolved = true
        const idValue = doc[idField]
        const hash = sha256(value)
        // Discard `doc` here — nothing else about it is retained or printed.
        rl.close()
        zcat.kill()
        bsondump.kill()
        resolve({ idValue, hash })
      }
    })

    rl.on('close', () => {
      if (!resolved) {
        reject(new Error(
          `No document with a non-empty "${field}" field found in ${dumpFile}` +
          (zcatErr ? ` (zcat stderr: ${zcatErr.trim()})` : '') +
          (bsonErr ? ` (bsondump stderr: ${bsonErr.trim()})` : '')
        ))
      }
    })

    zcat.on('error', (e) => reject(new Error(`Failed to spawn zcat: ${e.message}`)))
    bsondump.on('error', (e) => reject(new Error(`Failed to spawn bsondump: ${e.message}`)))
  })
}

/**
 * Connects (read-only — a single findOne) to the disposable restored
 * copy, finds the document matching idValue, and returns a hash of
 * `field`'s value. Never logs the connection URI, never returns or prints
 * the raw field value.
 */
async function extractFieldHashFromRestoredCopy({ restoredUri, restoredDb, collection, idField, idValue, field }) {
  const client = new MongoClient(restoredUri, { serverSelectionTimeoutMS: 8000 })
  try {
    await client.connect()
    const doc = await client.db(restoredDb).collection(collection).findOne({ [idField]: idValue })
    if (!doc) throw new Error(`No document with ${idField}="${idValue}" found in ${restoredDb}.${collection}`)
    const value = doc[field]
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`Document ${idValue} has no non-empty "${field}" field in the restored copy`)
    }
    return sha256(value)
  } finally {
    await client.close()
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const missing = ['dumpFile', 'restoredUri', 'restoredDb', 'collection', 'field'].filter((k) => !args[k])
  if (missing.length) {
    console.log(`[FAIL] Missing required argument(s): ${missing.join(', ')}`)
    console.log('Usage: node verify-encrypted-field-integrity.mjs --dump-file=<path> --restored-uri=<uri> --restored-db=<name> --collection=<name> --field=<name> [--id-field=id]')
    process.exitCode = 1
    return
  }

  let dumpSide
  try {
    dumpSide = await extractFirstFieldHashFromDump(args)
  } catch (e) {
    console.log(`[FAIL] Could not read "${args.field}" from the dump file: ${e.message}`)
    process.exitCode = 1
    return
  }

  let restoredHash
  try {
    restoredHash = await extractFieldHashFromRestoredCopy({ ...args, idValue: dumpSide.idValue })
  } catch (e) {
    console.log(`[FAIL] Could not read "${args.field}" from the restored copy: ${e.message}`)
    process.exitCode = 1
    return
  }

  console.log(`Document id: ${dumpSide.idValue}`)
  console.log(`Field: ${args.collection}.${args.field}`)
  console.log(`Dump-file SHA-256:     ${dumpSide.hash}`)
  console.log(`Restored-copy SHA-256: ${restoredHash}`)

  if (dumpSide.hash === restoredHash) {
    console.log('[PASS] Encrypted field integrity: MATCH — byte-identical between the dump and the restored copy.')
    process.exitCode = 0
  } else {
    console.log('[FAIL] Encrypted field integrity: MISMATCH — the restored value does not match the dump. Do not accept this backup (see operator guide section K).')
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.log(`[FAIL] Unexpected error: ${e.message}`)
  process.exitCode = 1
})
