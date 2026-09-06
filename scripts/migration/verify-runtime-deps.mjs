#!/usr/bin/env node
// Build-time (and manually-runnable: `node scripts/migration/verify-runtime-deps.mjs`)
// proof that the migration CLI's actual runtime dependency graph resolves in
// THIS environment — not just that its source files exist (see the
// Dockerfile's adjacent `test -f check-destination-connectivity.mjs` check)
// or that mongodb-memory-server was installed in some earlier, discarded
// build stage. This is exactly the failure mode a prior deploy hit live in
// Render Shell: `Error [ERR_MODULE_NOT_FOUND]: Cannot find package
// 'mongodb-memory-server' imported from
// /app/scripts/migration/emergent-production-restore-gate.mjs` — moving that
// package between package.json's dependencies/devDependencies sections
// (commit aeaa4c5) could never have fixed it, because Next.js's
// `output: "standalone"` tracer never looks at scripts/migration's imports
// at all (see the Dockerfile's migration-deps stage comment for the full
// explanation). This script exists so that regression fails the BUILD
// instead of surfacing the next time an operator opens a shell to run a
// real migration.
//
// A dynamic import() of emergent-production-restore-gate.mjs only exercises
// module resolution — it never reaches that file's own CLI dispatch
// (runCli() only runs when `process.argv[1]` resolves to that file's own
// path, which is never true for an importer), so this needs no environment
// variables, opens no network connection, and touches no database.
//
// Deliberately NOT included here: disposable-restore-target.mjs. It also
// imports mongodb-memory-server (confirmed by grep), but unlike
// emergent-production-restore-gate.mjs its top-level code runs
// unconditionally on load — it starts a real disposable mongod and then
// `await new Promise(() => {})`s forever, waiting for an operator's Ctrl+C.
// Importing it here would hang this check, and the build, indefinitely.
// Since it lives in the same directory and therefore resolves node_modules
// via the exact same search path, proving mongodb-memory-server resolves
// for emergent-production-restore-gate.mjs already proves it resolves for
// disposable-restore-target.mjs too, without ever loading that file.
const targets = ['./emergent-production-restore-gate.mjs']

let failed = false
for (const target of targets) {
  try {
    await import(target)
    console.log(`OK: ${target} and its runtime dependencies (mongodb, mongodb-memory-server) resolve`)
  } catch (e) {
    failed = true
    console.error(`FATAL: ${target} failed to import — ${e.message}`)
  }
}
if (failed) process.exit(1)
