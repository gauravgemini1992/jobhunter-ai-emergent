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
