#!/usr/bin/env node
// Static regression guard for the Round 11 CRITICAL finding: a client
// JSON body's `userId` key silently overriding the trusted, server-derived
// session `userId` because of unsafe object-spread ordering.
//
// This needs no database, no network, no secrets — it runs anywhere,
// including CI, in milliseconds. It exists specifically so this exact bug
// class (found live, reproduced against the deployed preview, fixed in
// commit d388207 — see NOTCOOKEDJOBS_PROGRESS.md Round 11) can never come
// back silently.
//
// Usage: node tests/security/no-client-userid-override.mjs
// Exit code 0 = clean, 1 = the dangerous pattern was found.
//
// What it looks for: `{ userId, ...someVar }` or `{userId,...someVar}` —
// any object literal where `userId` is a named property listed BEFORE a
// spread. In JS, a spread placed after a named property overwrites it, so
// if `someVar` is (or could be) client-controlled, this pattern lets the
// client's `userId` win over the trusted one. The fix is always the same:
// reorder to `{ ...someVar, userId }` so the trusted value is applied last
// and always wins.
//
// This is intentionally a dumb, literal pattern match — not a full JS
// parser — because the bug itself was a literal, mechanical mistake
// (property order in an object literal), and a simple check that a human
// can read and trust is more valuable here than a clever one.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../../', import.meta.url).pathname
const DANGEROUS = /\{\s*userId\s*,\s*\.\.\./g

// Scan the API route file(s), services/, and repositories/ — anywhere a
// request body could plausibly be merged with a trusted userId. Round 11
// found real instances in all three layers (route.js itself, a service
// file, and two repository files), so this guard does not trust any one
// layer to be the only place the bug can occur.
const SCAN_DIRS = ['app/api', 'services', 'repositories']
const SKIP_DIRS = new Set(['node_modules', '.next', '.git'])

function walk(dir, out = []) {
  let entries
  try { entries = readdirSync(dir) } catch { return out }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

let files = []
for (const d of SCAN_DIRS) files = files.concat(walk(join(ROOT, d)))

// A function/method DEFINITION's parameter list — e.g.
// `async create({ userId, ...data }) {` — is safe: it's just naming its
// parameters, not constructing a value from client input. Only flag the
// pattern where it's constructing an object VALUE (a call argument, an
// assignment, a return) — i.e. NOT immediately preceded by
// `async <name>(` or `function <name>(` or `<name>(` right at the start
// of a parameter list for a definition.
const DEFINITION_BEFORE = /(?:async\s+function\s*\w*|async\s+\w+|function\s*\w*)\s*\($/

const findings = []
for (const file of files) {
  const content = readFileSync(file, 'utf8')
  let m
  DANGEROUS.lastIndex = 0
  while ((m = DANGEROUS.exec(content))) {
    const before = content.slice(Math.max(0, m.index - 60), m.index)
    if (DEFINITION_BEFORE.test(before)) continue // parameter destructuring, not a value construction
    const upTo = content.slice(0, m.index)
    const line = upTo.split('\n').length
    findings.push({ file: file.replace(ROOT, ''), line, snippet: m[0] })
  }
}

if (findings.length) {
  console.error(`[FAIL] Found ${findings.length} instance(s) of the dangerous`)
  console.error(`  "{ userId, ...X }" pattern — a client-controlled object`)
  console.error(`  spread AFTER userId can silently override the trusted`)
  console.error(`  session identity. Reorder to "{ ...X, userId }" instead.\n`)
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.snippet}`)
  process.exit(1)
}

console.log('[PASS] No client-supplied-userId-override pattern found.')
process.exit(0)
