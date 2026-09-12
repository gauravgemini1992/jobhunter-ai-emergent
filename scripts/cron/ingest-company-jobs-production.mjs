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
// SAFETY: this script performs exactly one HTTP request and prints its result. It never reads,
// writes, or touches any database, file, or credential other than the CRON_SECRET env var it
// forwards verbatim in the Authorization header -- which it never logs. It never runs unless
// CRON_SECRET is set (fails closed, no request sent, matching this codebase's other fail-closed
// conventions -- see services/security/encryption.js's production guard from the same audit).

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

const DEFAULT_TARGET_URL = 'https://notcookedjobs-production.onrender.com/api/cron/ingest-company-jobs'
const TIMEOUT_MS = 280_000 // matches the validation cron's --max-time 280 and the GH Actions workflows' pattern

export function run({
  targetUrl = process.env.INGEST_CRON_TARGET_URL || DEFAULT_TARGET_URL,
  cronSecret = process.env.CRON_SECRET,
} = {}) {
  return new Promise((resolve) => {
    if (!cronSecret) {
      console.error('CRON_SECRET is not set -- refusing to call the ingestion endpoint. Set CRON_SECRET in this cron job\'s environment (it must match the value configured on notcookedjobs-production).')
      resolve(1)
      return
    }

    let url
    try {
      url = new URL(targetUrl)
    } catch (e) {
      console.error('INGEST_CRON_TARGET_URL is not a valid URL:', e.message)
      resolve(1)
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
          resolve(res.statusCode === 200 ? 0 : 1)
        })
      }
    )
    req.on('timeout', () => {
      console.error(`Request timed out after ${TIMEOUT_MS}ms`)
      req.destroy()
      resolve(1)
    })
    req.on('error', (e) => {
      console.error('Request error:', e.message)
      resolve(1)
    })
    req.end()
  })
}

// Only auto-run when executed directly (`node ingest-company-jobs-production.mjs`), not when
// imported by the test file.
const isDirectRun = process.argv[1] && import.meta.url === `file://${process.argv[1]}`
if (isDirectRun) {
  const code = await run()
  process.exit(code)
}
