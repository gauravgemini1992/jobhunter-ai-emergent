#!/usr/bin/env node
// Phase 6C operator tool — starts a throwaway, purely local MongoDB
// instance to restore-test the production backup archive against.
//
// This process never touches Emergent, never touches Atlas, never touches
// jobhunter_ai_prod, jobhunter_ai_preview, or jobhunter_ai_prod_validation.
// The instance it starts exists only in a temp directory on this machine
// and is deleted completely the moment this script exits. It requires no
// credential and no configuration — it is the same `mongodb-memory-server`
// mechanism already used (and proven) by this repo's own migration-tool
// dry-run suite and by the Phase 6C rehearsal documented in
// PHASE_6C_PRODUCTION_BACKUP_PLAN.md section N. It DOES need outbound
// network access the first time it runs on a given machine with no
// mongod binary cached yet (a one-time ~200MB fetch of the disposable
// mongod binary itself, cached afterward under $MONGOMS_DOWNLOAD_DIR /
// /tmp/mongodb-binaries — see lib/disposable-mongo.mjs); that binary
// fetch is unrelated to, and happens before, any connection this tool
// makes, and still connects to nothing but itself once running.
//
// USAGE (see PHASE_6C_PRODUCTION_BACKUP_OPERATOR_GUIDE.md section I for the
// full walkthrough):
//
//   node scripts/migration/disposable-restore-target.mjs
//
// It prints a connection URI, then stays running. While it's running, in a
// SEPARATE terminal:
//
//   mongorestore --uri="<printed URI>" --gzip \
//     --nsInclude="monorepo-init-1-jobhunter_ai.*" \
//     --nsFrom="monorepo-init-1-jobhunter_ai.*" \
//     --nsTo="ncj_restoretest_dryrun.*" \
//     ./ncj-production-backup-<timestamp>/
//
//   SOURCE_MONGO_URL="<printed URI>" \
//   SOURCE_DB_NAME="ncj_restoretest_dryrun" \
//   node scripts/migration/verify-migration.mjs
//
// Press Ctrl+C in THIS terminal when you're done — that tears the
// disposable instance down completely, with nothing left behind.

import { createDisposableMongo } from './lib/disposable-mongo.mjs'

const mongod = await createDisposableMongo()
const uri = mongod.getUri()

console.log('')
console.log('Disposable local MongoDB instance is running.')
console.log('This is NOT Emergent. This is NOT Atlas. This is NOT any real,')
console.log('shared, or persistent database — it lives only in a temp')
console.log('directory on this machine and disappears the moment this')
console.log('script exits.')
console.log('')
console.log(`Connection URI (safe to use/print — purely local, no auth, no real data of any kind): ${uri}`)
console.log('')
console.log('Leave this running. In another terminal, run your mongorestore')
console.log('command and then verify-migration.mjs against the URI above.')
console.log('')
console.log('Press Ctrl+C here when you are done — this tears the instance')
console.log('down completely.')
console.log('')

let shuttingDown = false
async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  console.log('\nShutting down disposable instance...')
  await mongod.stop()
  console.log('Done. Nothing from it remains on disk.')
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

// Idle forever until the operator interrupts it.
await new Promise(() => {})
