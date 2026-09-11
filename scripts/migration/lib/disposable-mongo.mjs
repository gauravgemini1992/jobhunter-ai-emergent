// Writable binary-cache location for every disposable, purely-local
// mongodb-memory-server instance this toolchain starts -- added (Sept 2026)
// after a real Render Shell run of run-render-production-confirm.mjs hit:
//
//   EACCES: permission denied, mkdir '/home/nextjs'
//
// ROOT CAUSE (confirmed by reading the installed mongodb-memory-server-core
// v11.2.0 source directly in this repo's own node_modules, not guessed):
// with no explicit `binary.downloadDir` passed to MongoMemoryServer.create()
// and no MONGOMS_DOWNLOAD_DIR set, DryMongoBinary.generatePaths() (lib/util/
// DryMongoBinary.js) resolves the default cache/download directory to
// `path.resolve(os.homedir(), '.cache', 'mongodb-binaries')` -- a default
// postinstallHelper.js itself installs via resolveConfig's `setDefaultValue`.
// On Render, the `nextjs` runtime user (Dockerfile: `useradd --system --uid
// 1001 --gid nodejs nextjs`) has HOME=/home/nextjs in /etc/passwd, but that
// directory is never created and /home itself isn't writable by uid 1001 --
// so the first `mkdir` inside that resolved path fails closed exactly as
// observed live.
//
// Separately confirmed empirically (this sandbox runs as root, the same
// user as the Dockerfile's `migration-deps` build stage): a real `yarn
// install` here downloads the ~210MB mongod binary to /root/.cache/mongodb-
// binaries, NOT anywhere under node_modules -- so it is NOT actually baked
// into the runtime image by the existing `COPY --from=migration-deps
// .../node_modules` line (that comment in the Dockerfile was wrong; see the
// correction added alongside this file). Every environment this toolchain
// runs in -- Render, this sandbox, Gaurav's Mac, CI -- was therefore always
// going to need real write access to download/cache this binary somewhere,
// the very first time any of these scripts actually run. This file makes
// sure "somewhere" is a path that requires no chmod/chown from an operator
// and works identically for root, a normal dev user, or a locked-down
// non-root container user alike: /tmp, which is mode 1777 (world-writable,
// sticky bit) on the Debian base image this repo's Dockerfile uses --
// confirmed via `stat -c %a /tmp` in this sandbox, which runs the same base
// image family.
//
// This changes ONLY where the disposable mongod's binary/cache lives on
// disk. It does not change what gets downloaded, verified, imported, or
// written anywhere else -- every production-write gate (EMERGENT_PRODUCTION_
// RESTORE_ENABLED, authorizeProductionMigrationWrite()'s token/TTL/single-
// use/destination-binding checks, assertNotProduction()), the no-manual-
// token flow, and the HMAC plan-integrity check are all untouched by this
// file and every one of its call sites.
//
// SELF-HEALING OWNERSHIP FALLBACK (found by this file's own regression test,
// scripts/migration/smoke-test-disposable-mongo-cache-dir.mjs, not
// hypothetical): mkdir-ing an already-existing directory always succeeds
// regardless of who owns it, but WRITING into it doesn't -- if
// /tmp/mongodb-binaries happens to already exist owned by a different OS
// user (observed live in that test: created by root, then reused by an
// unprivileged test user), mongodb-memory-server-core fails with a
// "does not have sufficient permissions" EACCES on the directory itself,
// not on creating it. Render's own Dockerfile avoids this in the normal
// case by pre-creating and chown-ing this exact directory to `nextjs`
// before the app ever starts (see the Dockerfile runner stage), but this
// file does not assume that always held -- it actively checks writability
// and, if the shared directory isn't writable by the current process,
// falls back automatically to a directory namespaced by this process's own
// uid instead. No manual chmod/chown, ever, either way.

import { mkdirSync, accessSync, constants as fsConstants } from 'node:fs'
import { createHash } from 'node:crypto'
import { MongoMemoryServer } from 'mongodb-memory-server'

// Respect an operator- or platform-set MONGOMS_DOWNLOAD_DIR if one already
// exists (mongodb-memory-server's own standard env var -- see resolveConfig.js
// in the installed package), so this never fights an intentional existing
// configuration. Otherwise fall back automatically to /tmp/mongodb-binaries
// -- no new environment variable is required anywhere for this to work.
export const DISPOSABLE_MONGO_DOWNLOAD_DIR = process.env.MONGOMS_DOWNLOAD_DIR || '/tmp/mongodb-binaries'

function isWritableDir(dir) {
  try {
    accessSync(dir, fsConstants.W_OK | fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

// Idempotent: safe to call every time a disposable instance is started, in
// every process that starts one, concurrently. mkdirSync with recursive:true
// does not throw if the directory already exists, and creating a directory
// under /tmp needs no ownership setup beyond /tmp's own default mode -- see
// the "SELF-HEALING OWNERSHIP FALLBACK" note above for the one case where
// that default mode alone isn't enough and this falls back automatically
// instead of failing.
export function ensureDisposableMongoDownloadDir(preferredDir = DISPOSABLE_MONGO_DOWNLOAD_DIR) {
  mkdirSync(preferredDir, { recursive: true })
  if (isWritableDir(preferredDir)) return preferredDir
  const uidSuffix = typeof process.getuid === 'function' ? process.getuid() : 'nouid'
  const fallbackDir = `${preferredDir}-uid${uidSuffix}`
  mkdirSync(fallbackDir, { recursive: true })
  return fallbackDir
}

// MongoDB enforces a 63-character limit on database names -- a real
// production confirm hit exactly this (Sept 2026):
// emergent-production-restore-gate.mjs's confirmAndExecuteRestore() built
// its disposable raw-import database name as
// `emergent_restore_raw_${runId}`, and a real generateRunId()
// (lib/restore-token.mjs) value is already ~50 characters (an ISO
// timestamp with a random hex suffix) -- combined with that 21-character
// prefix, the assembled name came out to 71 characters. CONFIRMED
// EMPIRICALLY (not guessed): createDisposableMongo() itself does NOT
// validate instance.dbName and starts a real mongod successfully either
// way -- the failure is the MongoDB Node.js driver's own client-side check
// inside MongoClient#db(name), which throws "db name must be at most 63
// characters, found: 71" the moment that name is used to select a
// database, before any collection in it is ever touched. Either way,
// nothing was written anywhere, staged, or promoted -- production Atlas
// was never touched.
//
// Truncating the ASSEMBLED name from the end (e.g. `name.slice(0, 63)`)
// would silently chop off the runId's own random suffix -- the only part
// of it that actually guarantees uniqueness across concurrent or
// rapid-fire runs -- which is exactly backwards for a name whose entire
// purpose is to avoid collisions. Instead this derives a short,
// deterministic fingerprint from the FULL runId first (a truncated
// SHA-256 hex digest, 64 bits of it), then combines that with the prefix.
// Same runId in -> same disposableDbName() out, every time (useful for
// idempotency/debugging); two DIFFERENT runIds can only ever produce the
// same output via a SHA-256 collision, which is a categorically different
// (and vastly smaller) risk than truncation's guaranteed loss of entropy.
//
// This changes nothing about destination identity validation, production
// migration authorization, plan-integrity/HMAC/token logic, or
// staging/promotion behavior -- it only changes how a NAME for a
// throwaway, purely-local disposable database is assembled, before that
// name is ever used to open anything.
export function disposableDbName(prefix, runId) {
  if (!prefix || typeof prefix !== 'string') {
    throw new Error('disposableDbName: prefix is required and must be a non-empty string.')
  }
  if (!runId || typeof runId !== 'string') {
    throw new Error('disposableDbName: runId is required and must be a non-empty string.')
  }
  const fingerprint = createHash('sha256').update(runId).digest('hex').slice(0, 16)
  const name = `${prefix}${fingerprint}`
  if (name.length > 63) {
    // Structurally unreachable with any prefix this toolchain currently
    // uses (21 chars + 16 hex chars = 37, well under the limit) -- kept as
    // a loud, explicit guard rather than a silent truncation so a future
    // caller with a much longer prefix fails fast and obviously instead of
    // handing mongod an invalid name again.
    throw new Error(`disposableDbName: assembled name '${name}' is ${name.length} characters, over MongoDB's 63-character database name limit -- shorten 'prefix' ('${prefix}', ${prefix.length} characters) and try again.`)
  }
  return name
}

// Drop-in replacement for `MongoMemoryServer.create(opts)` -- identical
// signature and return value -- that additionally pins `binary.downloadDir`
// to a directory this process can actually write to, creating it first if
// necessary. A caller-supplied `opts.binary` still wins over this default
// for any key it sets explicitly (none of this toolchain's current call
// sites pass one); every other option (`instance`, etc.) passes through
// completely unchanged.
export async function createDisposableMongo(opts = {}) {
  const downloadDir = ensureDisposableMongoDownloadDir()
  return MongoMemoryServer.create({
    ...opts,
    binary: { downloadDir, ...opts.binary },
  })
}
