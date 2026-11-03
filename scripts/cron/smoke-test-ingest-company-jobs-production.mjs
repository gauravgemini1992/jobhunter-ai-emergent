#!/usr/bin/env node
// Regression suite for scripts/cron/ingest-company-jobs-production.mjs -- the new Render Cron
// Job entry point for PRODUCTION company-source job ingestion (Sept 2026 Emergent-exit audit,
// Stage 3, explicitly authorized). Runs entirely against a local mock HTTP server; makes no
// real network call to notcookedjobs-production or anywhere else.
//
// Usage: node scripts/cron/smoke-test-ingest-company-jobs-production.mjs
// Exit code 0 = all assertions passed, 1 = at least one failed.

import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { run, runDetailed, runHourly, remindersTargetFor } from './ingest-company-jobs-production.mjs'

// A *synchronous* child-process call (execFileSync/spawnSync) would block this parent
// process's own event loop for the child's entire lifetime -- which would deadlock Case F
// below, since the child's HTTP request targets a mock server running IN this same parent
// process: the parent could never service that request while its event loop is frozen
// waiting on a sync spawn. spawn() is async specifically so the mock server stays live.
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

// A tiny mock ingestion endpoint: records every request it receives, and its behavior is
// controlled per-test via `mockServerState`.
let received = []
let mockServerState = { status: 200, body: '{"ok":true}' }
let pathStatus = {} // optional per-path status override for the combined-run cases below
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
    res.writeHead(pathStatus[req.url] ?? mockServerState.status, { 'Content-Type': 'application/json' })
    res.end(mockServerState.body)
  })
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const targetUrl = `http://127.0.0.1:${port}/api/cron/ingest-company-jobs`

try {
  // --- Case A: missing CRON_SECRET => refuses to call the endpoint at all ---
  received = []
  const codeA = await run({ targetUrl, cronSecret: undefined })
  ok(codeA === 1, 'missing CRON_SECRET: exits 1')
  ok(received.length === 0, 'missing CRON_SECRET: makes NO network request (fails closed, not open)')

  // --- Case B: correct secret, server returns 200 => success ---
  received = []
  mockServerState = { status: 200, body: '{"companies":13,"jobsIngested":4}' }
  const codeB = await run({ targetUrl, cronSecret: 'real-secret-value' })
  ok(codeB === 0, '200 response: exits 0')
  ok(received.length === 1, '200 response: exactly one request was made')
  ok(received[0]?.method === 'POST', 'request uses POST')
  ok(received[0]?.authorization === 'Bearer real-secret-value', 'Authorization header is exactly "Bearer <secret>"')
  ok(received[0]?.contentType === 'application/json', "Content-Type header is 'application/json'")
  ok(received[0]?.path === '/api/cron/ingest-company-jobs', 'request path matches the real ingestion endpoint path')

  // --- Case C: correct secret, server returns a non-200 (e.g. the real endpoint's own 401
  // for a stale/rotated CRON_SECRET, or a 500) => treated as failure ---
  received = []
  mockServerState = { status: 401, body: '{"error":"Unauthorized"}' }
  const codeC = await run({ targetUrl, cronSecret: 'wrong-or-stale-secret' })
  ok(codeC === 1, '401 response: exits 1 (surfaced as a failed Render cron run, not silently swallowed)')

  mockServerState = { status: 500, body: '{"error":"internal"}' }
  const codeC2 = await run({ targetUrl, cronSecret: 'real-secret-value' })
  ok(codeC2 === 1, '500 response: exits 1')

  // --- Case D: server unreachable (closed port) => network-error path, does not hang/throw ---
  const closedPortUrl = `http://127.0.0.1:${port + 1}/api/cron/ingest-company-jobs`
  const codeD = await run({ targetUrl: closedPortUrl, cronSecret: 'real-secret-value' })
  ok(codeD === 1, 'unreachable server: exits 1 rather than hanging or throwing uncaught')

  // --- Case E: malformed target URL => validated before any request is attempted ---
  received = []
  const codeE = await run({ targetUrl: 'not a url', cronSecret: 'real-secret-value' })
  ok(codeE === 1, 'malformed INGEST_CRON_TARGET_URL: exits 1')
  ok(received.length === 0, 'malformed target URL: makes no request')

  // --- Case F: real subprocess CLI invocation (the actual `node ingest-company-jobs-
  // production.mjs` entry point Render will run), proving isDirectRun + process.exit(code)
  // actually works end-to-end, not just the exported run() function in isolation ---
  received = []
  mockServerState = { status: 200, body: '{"ok":true}' }
  const scriptPath = fileURLToPath(new URL('./ingest-company-jobs-production.mjs', import.meta.url))
  const resultF1 = await runChildScript(scriptPath, { ...process.env, INGEST_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultF1.code === 0, 'real subprocess run (as Render will invoke it) exits 0 on success')
  ok(received[0]?.authorization === 'Bearer cli-secret', 'real subprocess run sends the CRON_SECRET from its own environment')

  received = []
  mockServerState = { status: 500, body: '{}' }
  const resultF2 = await runChildScript(scriptPath, { ...process.env, INGEST_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultF2.code === 1, 'real subprocess run exits non-zero on a failing response (so Render marks the cron run failed)')


  // ======================================================================================
  // Combined hourly run. The reminders job used to be a second Render cron job with its own
  // CRON_SECRET, which was never set, so it failed every hour. Now this one job (which has a
  // working secret) also processes reminders: reminders FIRST (quick, independent), then
  // ingestion (slow). Neither run can stop the other; the job exits 1 if either failed.
  // ======================================================================================
  const origin = `http://127.0.0.1:${port}`
  const INGEST = '/api/cron/ingest-company-jobs'
  const REMIND = '/api/cron/process-reminders'
  const both = { ingestTargetUrl: `${origin}${INGEST}`, remindersTargetUrl: `${origin}${REMIND}`, cronSecret: 'real-secret-value', alsoReminders: true, log: () => {} }

  // --- Case G: both succeed ---
  received = []; pathStatus = {}; mockServerState = { status: 200, body: '{"ok":true}' }
  const codeG = await runHourly(both)
  ok(codeG === 0, 'combined run, both endpoints 200: exits 0')
  ok(received.length === 2, 'combined run: exactly two requests (one per endpoint)')
  ok(received[0]?.path === REMIND, 'combined run: reminders go FIRST (quick; a slow or hung ingestion cannot delay them)')
  ok(received[1]?.path === INGEST, 'combined run: ingestion goes second')
  ok(received.every((r) => r.method === 'POST' && r.authorization === 'Bearer real-secret-value'), 'combined run: both requests are POSTs carrying the same bearer secret')

  // --- Case H: reminders fail -> ingestion STILL runs, job exits 1 so Render reports it ---
  received = []; pathStatus = { [REMIND]: 500 }
  const codeH = await runHourly(both)
  ok(codeH === 1, 'reminders 500: the job exits 1 (failure stays visible)')
  ok(received.map((r) => r.path).join(',') === `${REMIND},${INGEST}`, 'reminders 500: ingestion still ran afterwards')

  // --- Case I: ingestion fails -> reminders had already run; exits 1 ---
  received = []; pathStatus = { [INGEST]: 401 }
  const codeI = await runHourly(both)
  ok(codeI === 1, 'ingestion 401: the job exits 1')
  ok(received.length === 2 && received[0].path === REMIND, 'ingestion 401: reminders had already run')

  // --- Case J: kill switch (CRON_ALSO_PROCESS_REMINDERS=off) -> only ingestion, exactly as before ---
  received = []; pathStatus = {}
  const codeJ = await runHourly({ ...both, alsoReminders: false })
  ok(codeJ === 0 && received.length === 1 && received[0].path === INGEST, 'kill switch off: exactly one request, the ingestion endpoint, exit 0')

  // --- Case K: missing secret -> neither endpoint is called (fails closed) ---
  received = []
  const codeK = await runHourly({ ...both, cronSecret: undefined })
  ok(codeK === 1 && received.length === 0, 'missing CRON_SECRET: no request to either endpoint, exit 1')

  // --- Case L: the reminders URL follows the ingestion URL's origin, so an override can never leave
  // the second call pointing at production ---
  ok(remindersTargetFor('http://127.0.0.1:4010/api/cron/ingest-company-jobs', {}) === 'http://127.0.0.1:4010/api/cron/process-reminders', 'reminders target is derived from the same origin as the ingestion target')
  ok(remindersTargetFor('https://notcookedjobs-production.onrender.com/api/cron/ingest-company-jobs', {}) === 'https://notcookedjobs-production.onrender.com/api/cron/process-reminders', 'in production the derived URL equals the reminders default')
  ok(remindersTargetFor('http://127.0.0.1:4010/x', { PROCESS_REMINDERS_CRON_TARGET_URL: 'http://127.0.0.1:9/custom' }) === 'http://127.0.0.1:9/custom', 'an explicit PROCESS_REMINDERS_CRON_TARGET_URL wins')
  ok(remindersTargetFor('not a url', {}) === 'not a url', 'a malformed ingestion URL is passed through, so the reminders call fails validation instead of falling back to production')

  // --- Case M: the real subprocess, as Render runs it: only INGEST_CRON_TARGET_URL is set, yet both
  // calls land on the mock server (never on production), reminders first ---
  received = []; pathStatus = {}; mockServerState = { status: 200, body: '{"ok":true}' }
  const resultM1 = await runChildScript(scriptPath, { ...process.env, INGEST_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultM1.code === 0, 'subprocess combined run exits 0')
  ok(received.map((r) => r.path).join(',') === `${REMIND},${INGEST}`, 'subprocess combined run: reminders then ingestion, both on the local mock (no production call)')
  ok(/SUMMARY ingest=ok reminders=ok/.test(resultM1.stdout), 'subprocess prints a one-line SUMMARY the Render logs can be searched for')

  received = []; pathStatus = { [REMIND]: 500 }
  const resultM2 = await runChildScript(scriptPath, { ...process.env, INGEST_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultM2.code === 1 && /SUMMARY ingest=ok reminders=failed/.test(resultM2.stdout), 'subprocess: reminders failure -> exit 1 and the SUMMARY names the failing part')

  received = []; pathStatus = {}
  const resultM3 = await runChildScript(scriptPath, { ...process.env, INGEST_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret', CRON_ALSO_PROCESS_REMINDERS: 'off' })
  ok(resultM3.code === 0 && received.length === 1 && received[0].path === INGEST, 'subprocess with CRON_ALSO_PROCESS_REMINDERS=off: only ingestion, as before')

  // ======================================================================================
  // Release 16 (Nov 2026): new listings are pulled once every 3 HOURS, decided inside the app. This cron
  // job still calls the endpoint every hour (reminders and housekeeping stay hourly); on the hours when no
  // pull is due the endpoint answers 200 { ok: true, skipped: true, reason: 'not_due', next_due_at } and the
  // job must treat that as a normal, successful run -- exit 0 -- and say so in the SUMMARY line.
  // ======================================================================================
  const NOT_DUE = '{"ok":true,"skipped":true,"reason":"not_due","next_due_at":"2026-11-03T14:50:03.000Z"}'

  // --- Case N: the endpoint says "not due": exit 0, reminders still ran first, SUMMARY says ingest=skipped ---
  received = []; pathStatus = {}; mockServerState = { status: 200, body: NOT_DUE }
  const linesN = []
  const codeN = await runHourly({ ...both, log: (l) => linesN.push(l) })
  ok(codeN === 0, 'ingestion answers "not due": the hourly job still exits 0 (a skipped hour is a success, not a failure)')
  ok(received.map((r) => r.path).join(',') === `${REMIND},${INGEST}`, '"not due": reminders were processed and the endpoint was called, as every hour')
  ok(linesN.includes('SUMMARY ingest=skipped reminders=ok'), '"not due": the SUMMARY line says ingest=skipped (searchable in the Render logs)')

  // --- Case O: a skip does not hide a reminders failure ---
  received = []; pathStatus = { [REMIND]: 500 }
  const linesO = []
  const codeO = await runHourly({ ...both, log: (l) => linesO.push(l) })
  ok(codeO === 1 && linesO.includes('SUMMARY ingest=skipped reminders=failed'), '"not due" + reminders failed: exit 1, and the SUMMARY still names the failing part')

  // --- Case P: only a 200 can be a skip; a failing response that happens to mention "skipped" is a failure ---
  received = []; pathStatus = { [INGEST]: 500 }
  mockServerState = { status: 200, body: NOT_DUE }
  const linesP = []
  const codeP = await runHourly({ ...both, log: (l) => linesP.push(l) })
  ok(codeP === 1 && linesP.includes('SUMMARY ingest=failed reminders=ok'), 'HTTP 500 with a "skipped" body is still ingest=failed')

  // --- Case Q: ordinary 200 bodies (the pull ran, a plain {"ok":true}, text that is not JSON, skipped:false) are ingest=ok ---
  pathStatus = {}
  for (const body of ['{"ran_at":"x","companies":[],"pull":{"run_id":"r1","reason":"cadence","every_hours":3}}', '{"ok":true}', 'plain text, not JSON', '{"ok":true,"skipped":false}', '{"skipped":true}']) {
    received = []; mockServerState = { status: 200, body }
    const lines = []
    const code = await runHourly({ ...both, log: (l) => lines.push(l) })
    ok(code === 0 && lines.includes('SUMMARY ingest=ok reminders=ok'), `200 with body ${body.slice(0, 40)}...: ingest=ok (only { ok: true, skipped: true } counts as a skip)`)
  }

  // --- Case R: run() keeps returning a plain exit code; runDetailed() also says whether the pull was skipped ---
  mockServerState = { status: 200, body: NOT_DUE }
  ok((await run({ targetUrl, cronSecret: 'real-secret-value' })) === 0, 'run() on a "not due" answer: still the plain exit code 0')
  const detailR = await runDetailed({ targetUrl, cronSecret: 'real-secret-value' })
  ok(detailR.code === 0 && detailR.skipped === true, 'runDetailed() reports { code: 0, skipped: true }')
  mockServerState = { status: 200, body: '{"companies":[]}' }
  const detailR2 = await runDetailed({ targetUrl, cronSecret: 'real-secret-value' })
  ok(detailR2.code === 0 && detailR2.skipped === false, 'runDetailed() reports skipped: false when the pull ran')
  const detailR3 = await runDetailed({ targetUrl, cronSecret: undefined })
  ok(detailR3.code === 1 && detailR3.skipped === false, 'runDetailed() without a secret: { code: 1, skipped: false } and no request')

  // --- Case S: the real subprocess prints ingest=skipped on a "not due" answer and exits 0 ---
  received = []; pathStatus = {}; mockServerState = { status: 200, body: NOT_DUE }
  const resultS = await runChildScript(scriptPath, { ...process.env, INGEST_CRON_TARGET_URL: targetUrl, CRON_SECRET: 'cli-secret' })
  ok(resultS.code === 0 && /SUMMARY ingest=skipped reminders=ok/.test(resultS.stdout), 'subprocess: "not due" -> exit 0 and SUMMARY ingest=skipped reminders=ok')
  ok(/"reason":"not_due"/.test(resultS.stdout), 'subprocess: the endpoint\'s answer is still printed in full (next_due_at is visible in the Render logs)')
} finally {
  server.close()
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll ingest-company-jobs-production cron assertions passed.')
process.exit(0)
