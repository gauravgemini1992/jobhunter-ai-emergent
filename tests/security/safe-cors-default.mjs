#!/usr/bin/env node
// Regression guard for the Sept 2026 Emergent-exit security audit finding: the API catch-all
// route's cors() helper (app/api/[[...path]]/route.js) — which sets
// Access-Control-Allow-Origin on every single JSON API response, ~470 call sites — defaulted
// to the wildcard '*' whenever the CORS_ORIGINS env var was left unset. next.config.js's own
// static-header CORS policy had already made the opposite decision for page-level headers
// (`process.env.CORS_ORIGINS || 'same-origin'`, with an explicit "SEC hardening" comment), so
// this was an inconsistency between the two CORS mechanisms, and the more permissive one
// governed the one that actually matters most (every API response). If CORS_ORIGINS is ever
// left unset on a real deployment (it is `sync: false` in render-production.yaml, i.e. a human
// must remember to type a value in — nothing enforces that today), the API silently allows
// any origin to read authenticated JSON responses in a browser context that doesn't otherwise
// block cross-origin reads.
//
// This is a static pattern check — like tests/security/no-client-userid-override.mjs — rather
// than a functional test, because cors() is a small unexported function inside a ~2000-line
// route file; asserting on the literal source text avoids widening that file's export surface
// just to test one line, and matches this repo's own established convention for exactly this
// kind of "lock in a specific fix, in a specific file, forever" regression guard.
//
// Usage: node tests/security/safe-cors-default.mjs
// Exit code 0 = the safe default is in place, 1 = the wildcard default has crept back in.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const ROUTE_FILE = ROOT + 'app/api/[[...path]]/route.js'

let failures = 0
function ok(cond, label) {
  if (cond) { console.log(`ok — ${label}`) }
  else { failures++; console.error(`FAIL — ${label}`) }
}

const content = readFileSync(ROUTE_FILE, 'utf8')

// Find the cors() function body specifically, not just anywhere in the file, so this check
// stays meaningful even if some other, unrelated line elsewhere happens to mention '*'.
const corsFnMatch = content.match(/function cors\(res\)\s*\{[\s\S]*?\n\}/)
ok(!!corsFnMatch, 'route.js still defines a function named cors(res) — if this fails, this test needs updating, not silencing')

const corsFnBody = corsFnMatch ? corsFnMatch[0] : ''

const originLineMatch = corsFnBody.match(/Access-Control-Allow-Origin['"]?\s*,\s*(.+)\)/)
ok(!!originLineMatch, "cors() sets an 'Access-Control-Allow-Origin' header — if this fails, this test needs updating, not silencing")

const originExpr = originLineMatch ? originLineMatch[1] : ''

// The dangerous pattern this guard exists to catch: `process.env.CORS_ORIGINS || '*'` (any
// quote style, any spacing) — a wildcard used as the SILENT DEFAULT when the env var is unset.
const WILDCARD_DEFAULT = /\|\|\s*['"]\*['"]/
ok(!WILDCARD_DEFAULT.test(originExpr), "cors()'s Access-Control-Allow-Origin default is not the wildcard '*' (found: " + JSON.stringify(originExpr.trim()) + ')')

// Positive check: the actual fix in place — default should be 'same-origin', matching
// next.config.js's own already-established CORS policy for consistency between the two
// mechanisms.
const SAFE_DEFAULT = /\|\|\s*['"]same-origin['"]/
ok(SAFE_DEFAULT.test(originExpr), "cors()'s default matches the safe 'same-origin' fallback used by next.config.js (found: " + JSON.stringify(originExpr.trim()) + ')')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll safe-cors-default assertions passed.')
process.exit(0)
