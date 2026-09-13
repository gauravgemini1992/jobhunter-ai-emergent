#!/usr/bin/env node
// Regression suite for scripts/cron/process-reminders-production.mjs -- the Render Cron Job
// entry point for the centralized notification/reminder processor (v3.1.9). Modeled directly on
// scripts/cron/smoke-test-ingest-company-jobs-production.mjs (read in full before writing this
// file) -- same structure, same cases, same mock-server approach. Runs entirely against a local
// mock HTTP server; makes no real network call to notcookedjobs-production or anywhere else.
//
// Usage: node scripts/cron/smoke-test-process-reminders-production.mjs
// Exit code 0 = all assertions passed, 1 = at least one failed.

import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { run } from './process-reminders-production.mjs'

// A *synchronous* child-process call would block this parent process's own event loop for the
// child's entire lifetime -- which would deadlock Case F below, since the child's HTTP request
// targets a mock server running IN this same parent process. spawn() is async specifically so the
// mock server stays live.
function runChildScript(scriptPath, env) {
  return new Promise((resolve) => {
    const child = spawn('node', [scriptPath], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    child.stdout.on('data', (d) => { stdout += d })
    child.on('close', (code) => resolve({ code, stdout }))
    child.on('error', () => resolve({ code: 1, stdout }))
  })
}

let failures = 0
function ok(cond, label) {
  if (cond) { console.log(`ok — ${label}`) }
  else { failures++; console.error(`FAIL — ${label}`) }
}

// A tiny mock reminder-processing endpoint: records every request it receives, and its behavior
// is controlled per-test via `mockServerState`.
let received = []
let mockServerState = { status: 200, body: '{"ok":true}' }
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (d) => { body += d })
  req.on('end', () => {
    received.push({
      method: req.method,
      path: req.url,
      authorization: req.headers['authorization'],
      contentType: req.headers['content-type'],
      body,
    })
    res.writeHead(mockServerState.status, { 'Content-Type': 'application/json' })
    res.end(mockServerState.body)
  })
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const targetUrl = `http://127.0.0.1:${port}/api/cron/process-reminders`

try {
  // --- Case A: missing CRON_SECRET => refuses to call the endpoint at all ---
  received = []
  const codeA = await run({ targetUrl, cronSecret: undefined })
  ok(codeA === 1, 'missing CRON_SECRET: exits 1')
  ok(received.length === 0, 'missing CRON_SECRET: makes NO network request (fails closed, not open)')

  // --- Case B: correct secret, server returns 200 => success ---
  received = []
  mockServerState = { status: 200, body: '{"remindersProcessed":3,"notificationsCreated":3}' }
  const codeB = await run({ targetUrl, cronSecret: 'real-secret-value' })
  ok(codeB === 0, '200 response: exits 0')
  ok(received.length === 1, '200 response: exactly one request was made')
  ok(received[0]?.method === 'POST', 'request uses POST')
  ok(received[0]?.authorization === 'Bearer real-secret-value', 'Authorization header is exactly "Bearer <secret>"')
  ok(received[0]?.contentType === 'application/json', "Content-Type header is 'application/json'")
  ok(received[0]?.path === '/api/cron/process-reminders', 'request path matches the real reminder-processing endpoint path')

  // --- Case C: correct secret, server returns a non-200 (e.g. the real endpoint's own 401 for a
  // stale/rotated CRON_SECRET, or a 500 from a genuine processor error) => treated as failure ---
  received = []
  mockServerState = { status: 401, body: '{"error":"Unauthorized"}' }
  const codeC = await run({ targetUrl, cronSecret: 'wrong-or-stale-secret' })
  ok(codeC === 1, '401 response: exits 1 (surfaced as a failed Render cron run, not silently swallowed)')

  mockServerState = { status: 500, body: '{"error":"internal"}' }
  const codeC2 = await run({ targetUrl, cronSecret: 'real-secret-value' })
  ok(codeC2 === 1, '500 response: exits 1')

  // --- Case D: server unreachable (closed port) => network-error path, does not hang/throw ---
  const closedPortUrl = `http://127.0.0.1:${port + 1}/api/cron/process-reminders`
  const codeD = await run({ targetUrl: closedPortUrl, cronSecret: 'real-secret-value' })
  ok(codeD === 1, 'unreachable server: exits 1 rather than hanging or throwing uncaught')

  // --- Case E: malformed target URL => validated before any request is attempted ---
  received = []
  const codeE = await run({ targetUrl: 'not a url', cronSecret: 'real-secret-value' })
  ok(codeE === 1, 'malformed PROCESS_REMINDERS_CRON_TARGET_URL: exits 1')
  ok(received.length === 0, 'malformed target URL: makes no request')

  // --- Case F: real subprocess CLI invocation (the actual `node process-reminders-production.mjs`
  // entry point Render will run), proving isDirectRun + process.exit(code) actually works
  // end-to-end, not just the exported run() function in isolation ---
  received = []
  mockServerState = { status: 200, body: '{"ok":true}' }
  const scriptPath = fileURLToPath(new URL('./process-reminders-production.mjs', import.meta.url))
  const resultF1 = await runChildScript(scriptPath, { ...process.env, PROCESS_REMINDERS_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultF1.code === 0, 'real subprocess run (as Render will invoke it) exits 0 on success')
  ok(received[0]?.authorization === 'Bearer cli-secret', 'real subprocess run sends the CRON_SECRET from its own environment')

  received = []
  mockServerState = { status: 500, body: '{}' }
  const resultF2 = await runChildScript(scriptPath, { ...process.env, PROCESS_REMINDERS_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultF2.code === 1, 'real subprocess run exits non-zero on a failing response (so Render marks the cron run failed)')

} finally {
  server.close()
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll process-reminders-production cron assertions passed.')
process.exit(0)
