// Phase E test infrastructure — a small, TEST-ONLY Node ESM loader hook
// that resolves this repo's `@/...` import alias (defined in jsconfig.json
// for Next.js's webpack bundler) when a script is run under plain `node`
// instead of Next.js.
//
// WHY THIS EXISTS: every existing Node smoke test in this repo
// (scripts/smoke-test-*.mjs) deliberately targets modules with "no @
// aliasing and no I/O" (see e.g. smoke-test-ats-engine.mjs's own header) —
// `@/` only resolves inside Next's build. services/interview/
// recording.service.js legitimately needs `@/` (it wires together
// repositories, the storage package, and the AI provider registry — the
// exact cross-cutting orchestration `@/` exists for), so it cannot follow
// that same "zero-@/-import" discipline the way recording-model.js does.
// Rather than either (a) rewriting recording.service.js to relative
// imports — breaking consistency with how every other service in this
// codebase is written — or (b) not testing its real code at all, this
// loader lets scripts/smoke-test-recording-service.mjs run the REAL,
// unmodified recording.service.js under plain `node`, injecting only fake
// repo/storage/transcription doubles through its existing constructor
// dependency-injection parameters (see that file's header for what this
// does and does not prove).
//
// This changes NOTHING about how the actual application resolves imports —
// Next.js's own webpack alias is untouched, this hook is only ever
// registered by a test script's own `node --import` flag, never globally.
//
// Usage: node --import ./scripts/lib/at-alias-loader.mjs <script.mjs>
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')

// Native ESM resolution (unlike CommonJS require()) does not auto-append
// `/index.js` for a bare directory specifier — Next.js's webpack alias
// resolver does, so `@/repositories` (a directory) works there but needs a
// little help here.
function resolveAliasPath(abs) {
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
    for (const candidate of ['index.js', 'index.mjs']) {
      const withIndex = path.join(abs, candidate)
      if (fs.existsSync(withIndex)) return withIndex
    }
  }
  if (fs.existsSync(abs)) return abs
  for (const ext of ['.js', '.mjs']) {
    if (fs.existsSync(abs + ext)) return abs + ext
  }
  return abs // let nextResolve produce the real error if truly missing
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const abs = resolveAliasPath(path.join(REPO_ROOT, specifier.slice(2)))
    return nextResolve(pathToFileURL(abs).href, context)
  }
  return nextResolve(specifier, context)
}
