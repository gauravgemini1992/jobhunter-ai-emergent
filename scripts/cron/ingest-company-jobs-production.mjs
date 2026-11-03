#!/usr/bin/env node
// Render Cron Job entry point for PRODUCTION direct-company-source job ingestion.
//
// WHY THIS EXISTS: the Sept 2026 Emergent-exit audit found that notcookedjobs-production
// has no scheduled trigger of any kind for services/jobs/sources/company-source.service.js's
// ingestAll() pipeline -- only the separate notcookedjobs-prod-validation service has a working
// hourly Render Cron Job (notcookedjobs-validation-company-ingestion). This script is that same
// job, retargeted at production, created after Gaurav's explicit authorization to do so.
//
// This does NOT introduce a new ingestion architecture. It calls the exact same, already-
// existing, already-tested authenticated endpoint every other trigger in this codebase uses --
// POST /api/cron/ingest-company-jobs, gated by the exact same CRON_SECRET bearer-token check
// at app/api/[[...path]]/route.js (see that file's cron auth block) -- from a new scheduled
// caller. All ingestion logic, dedup, per-source failure isolation, and stale-job handling
// live entirely in the application itself and are completely untouched by this file.
//
// WHY NODE CORE INSTEAD OF THE curlimages/curl DOCKER IMAGE THE VALIDATION CRON USES:
// the Render MCP tool available to create this cron job explicitly does not support
// Docker-image-based or container-registry cron jobs ("This tool ... only supports cron jobs
// which don't use Docker, or a container registry" -- see its own description). This script is
// the functional equivalent using a `node` runtime instead: same target shape, same auth
// header, same timeout ballpark, same pass/fail semantics (HTTP 200 = success, anything else =
// failure, exit code communicates that to Render's dashboard exactly like a failed curl would).
// Zero npm dependencies -- only Node's built-in http/https modules -- so the cron's build step
// needs no `yarn install` at all.
//
// Target URL is overridable via INGEST_CRON_TARGET_URL (defaults to the real production
// endpoint) purely so this script is unit-testable against a local mock server without any
// network access, and so an operator has a documented escape hatch without a code change.
//
// ALSO PROCESSES REMINDERS (Nov 2026): the separate "notcookedjobs-production-reminders" Render cron
// job failed every hour because it was created without its own CRON_SECRET, and it e-mailed a
// failure notice each time. Rather than keep two scheduled services that must share one secret,
// this job -- which already has the working secret -- now makes a second call, to
// POST /api/cron/process-reminders (see scripts/cron/process-reminders-production.mjs, whose run()
// it reuses unchanged). Order and failure rules:
//   - reminders first: the call is quick, and a slow or hung ingestion must never delay it;
//   - the two calls are independent: one failing never skips the other;
//   - the job exits 1 if EITHER failed, so Render still reports a failure, and the last log line
//     (`SUMMARY ingest=ok|failed reminders=ok|failed|skipped`) says which part;
//   - kill switch: set CRON_ALSO_PROCESS_REMINDERS=off on this cron job to go back to ingestion only;
//   - the reminders URL is derived from the ingestion URL's origin, so INGEST_CRON_TARGET_URL
//     (tests, escape hatch) can never leave the second call pointing at production.
// The old reminders cron stays suspended and can be deleted; nothing else depended on it.
//
// EVERY 3 HOURS, DECIDED BY THE APP (Release 16, Nov 2026): this job still runs every hour, because the
// reminders call above and the housekeeping the endpoint does first must stay hourly. New company listings
// are pulled once every INGEST_EVERY_HOURS (default 3): on the hours when no pull is due the endpoint
// answers 200 { ok: true, skipped: true, reason: 'not_due', next_due_at } and does nothing else. That is a
// normal, successful run (exit 0) and the last log line says so: `SUMMARY ingest=skipped ...`. Only a 200
// whose body says exactly { ok: true, skipped: true } counts as a skip; anything else that fails is still
// ingest=failed. See services/jobs/sources/pull-schedule.js. Nothing about the Render schedule changes.
//
// SAFETY: each call performs exactly one HTTP request and prints its result. It never reads,
// writes, or touches any database, file, or credential other than the CRON_SECRET env var it
// forwards verbatim in the Authorization header -- which it never logs. It never runs unless
// CRON_SECRET is set (fails closed, no request sent, matching this codebase's other fail-closed
// conventions -- see services/security/encryption.js's production guard from the same audit).

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

const DEFAULT_TARGET_URL = 'https://notcookedjobs-production.onrender.com/api/cron/ingest-company-jobs'
const TIMEOUT_MS = 280_000 // matches the validation cron's --max-time 280 and the GH Actions workflows' pattern

/** Does a 200 body say "no pull was due this hour"? Only { ok: true, skipped: true } does; any other body (or not JSON) is a normal answer. */
export function bodySaysSkipped(body) {
  try {
    const parsed = JSON.parse(body)
    return parsed?.ok === true && parsed?.skipped === true
  } catch {
    return false
  }
}

/** Like run(), but resolves { code, skipped } so the caller can tell "pulled" from "nothing due this hour". */
export function runDetailed({
  targetUrl = process.env.INGEST_CRON_TARGET_URL || DEFAULT_TARGET_URL,
  cronSecret = process.env.CRON_SECRET,
} = {}) {
  return new Promise((resolve) => {
    if (!cronSecret) {
      console.error('CRON_SECRET is not set -- refusing to call the ingestion endpoint. Set CRON_SECRET in this cron job\'s environment (it must match the value configured on notcookedjobs-production).')
      resolve({ code: 1, skipped: false })
      return
    }

    let url
    try {
      url = new URL(targetUrl)
    } catch (e) {
      console.error('INGEST_CRON_TARGET_URL is not a valid URL:', e.message)
      resolve({ code: 1, skipped: false })
      return
    }

    const transport = url.protocol === 'http:' ? httpRequest : httpsRequest
    const req = transport(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cronSecret}`,
          'Content-Type': 'application/json',
          'Content-Length': 0,
        },
        timeout: TIMEOUT_MS,
      },
      (res) => {
        let body = ''
        res.on('data', (d) => { body += d })
        res.on('end', () => {
          console.log(`HTTP_STATUS:${res.statusCode}`)
          console.log(body)
          const success = res.statusCode === 200
          resolve({ code: success ? 0 : 1, skipped: success && bodySaysSkipped(body) })
        })
      }
    )
    req.on('timeout', () => {
      console.error(`Request timed out after ${TIMEOUT_MS}ms`)
      req.destroy()
      resolve({ code: 1, skipped: false })
    })
    req.on('error', (e) => {
      console.error('Request error:', e.message)
      resolve({ code: 1, skipped: false })
    })
    req.end()
  })
}

/** One call to the ingestion endpoint. Resolves to the process exit code: 0 = HTTP 200 (a pull ran, or none was due), 1 = anything else. */
export async function run(options = {}) {
  return (await runDetailed(options)).code
}

/**
 * Where the reminders call goes: an explicit PROCESS_REMINDERS_CRON_TARGET_URL wins; otherwise the same
 * origin as the ingestion URL with the reminders path. A malformed ingestion URL is passed through as is,
 * so the reminders call fails URL validation (and sends nothing) instead of falling back to production.
 */
export function remindersTargetFor(ingestUrl, env = process.env) {
  if (env.PROCESS_REMINDERS_CRON_TARGET_URL) return env.PROCESS_REMINDERS_CRON_TARGET_URL
  try {
    return `${new URL(ingestUrl).origin}/api/cron/process-reminders`
  } catch {
    return ingestUrl
  }
}

/**
 * The whole hourly job: reminders, then ingestion. Resolves to the process exit code (0 only when every
 * call that was made succeeded; an ingestion call answered "not due" counts as succeeded and is reported
 * as `ingest=skipped`).
 */
export async function runHourly({
  ingestTargetUrl = process.env.INGEST_CRON_TARGET_URL || DEFAULT_TARGET_URL,
  remindersTargetUrl = undefined,
  cronSecret = process.env.CRON_SECRET,
  alsoReminders = process.env.CRON_ALSO_PROCESS_REMINDERS !== 'off',
  log = console.log,
} = {}) {
  let reminders = 'skipped'
  if (alsoReminders) {
    log('== process-reminders ==')
    try {
      const { run: runReminders } = await import('./process-reminders-production.mjs')
      const code = await runReminders({ targetUrl: remindersTargetUrl || remindersTargetFor(ingestTargetUrl), cronSecret })
      reminders = code === 0 ? 'ok' : 'failed'
    } catch (e) {
      // Never let the extra step take ingestion down with it.
      console.error('process-reminders could not run:', e?.message || e)
      reminders = 'failed'
    }
  }
  log('== ingest-company-jobs ==')
  const { code: ingestCode, skipped } = await runDetailed({ targetUrl: ingestTargetUrl, cronSecret })
  // 'skipped' = the endpoint answered 200 "no pull is due this hour" (new listings are pulled every 3 hours)
  const ingest = ingestCode !== 0 ? 'failed' : skipped ? 'skipped' : 'ok'
  log(`SUMMARY ingest=${ingest} reminders=${reminders}`)
  return ingest !== 'failed' && reminders !== 'failed' ? 0 : 1
}

// Only auto-run when executed directly (`node ingest-company-jobs-production.mjs`), not when
// imported by the test file.
const isDirectRun = process.argv[1] && import.meta.url === `file://${process.argv[1]}`
if (isDirectRun) {
  const code = await runHourly()
  process.exit(code)
}
