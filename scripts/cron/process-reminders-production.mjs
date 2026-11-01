#!/usr/bin/env node
// Render Cron Job entry point for the centralized notification/reminder processor.
//
// WHY THIS EXISTS (v3.1.9 — Notifications & Reminders Delivery): the audit for this phase found
// that services/applications/reminders.service.js has created real, correctly-dated reminder
// documents in application_reminders for every stage transition since v3.1.7 shipped, but nothing
// has ever consumed them — its own due() method is documented as "a poll hook for a future
// scheduler," which never existed until this phase. Offer expiry (v3.1.8) has the same gap: the
// data (offer.expiry_date) exists and is already used defensively in scoring, but nothing
// proactively tells a user their response window is closing. This script is that scheduler.
//
// This does NOT introduce a new ingestion/cron architecture — it is the exact same pattern as
// scripts/cron/ingest-company-jobs-production.mjs (same file, read in full before writing this
// one): a zero-dependency Node core http/https client that makes one POST to an internal,
// already-authenticated endpoint (POST /api/cron/process-reminders, gated by the exact same
// CRON_SECRET bearer-token check at app/api/[[...path]]/route.js's cron auth block) and turns the
// HTTP status into a process exit code Render's cron dashboard understands. All reminder-claiming,
// notification, idempotency, and email-delivery logic lives entirely in
// services/notifications/reminder-processor.service.js and is completely untouched by this file.
//
// NOTE (Nov 2026): this script is no longer run as its own Render cron job. That job
// ("notcookedjobs-production-reminders") never had a CRON_SECRET of its own and failed every hour, so
// run() is now called by scripts/cron/ingest-company-jobs-production.mjs as the first step of the one
// hourly job that has a working secret. Running this file directly still works exactly as before.
//
// Target URL is overridable via PROCESS_REMINDERS_CRON_TARGET_URL (defaults to the real
// production endpoint) purely so this script is unit-testable against a local mock server without
// any network access, and so an operator has a documented escape hatch without a code change.
//
// SAFETY: this script performs exactly one HTTP request and prints its result. It never reads,
// writes, or touches any database, file, or credential other than the CRON_SECRET env var it
// forwards verbatim in the Authorization header — which it never logs. It never runs unless
// CRON_SECRET is set (fails closed, no request sent — same convention as the ingestion cron).

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

const DEFAULT_TARGET_URL = 'https://notcookedjobs-production.onrender.com/api/cron/process-reminders'
const TIMEOUT_MS = 280_000 // matches ingest-company-jobs-production.mjs's own timeout ballpark

export function run({
  targetUrl = process.env.PROCESS_REMINDERS_CRON_TARGET_URL || DEFAULT_TARGET_URL,
  cronSecret = process.env.CRON_SECRET,
} = {}) {
  return new Promise((resolve) => {
    if (!cronSecret) {
      console.error('CRON_SECRET is not set -- refusing to call the reminder-processing endpoint. Set CRON_SECRET in this cron job\'s environment (it must match the value configured on notcookedjobs-production).')
      resolve(1)
      return
    }

    let url
    try {
      url = new URL(targetUrl)
    } catch (e) {
      console.error('PROCESS_REMINDERS_CRON_TARGET_URL is not a valid URL:', e.message)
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

// Only auto-run when executed directly (`node process-reminders-production.mjs`), not when
// imported by the test file.
const isDirectRun = process.argv[1] && import.meta.url === `file://${process.argv[1]}`
if (isDirectRun) {
  const code = await run()
  process.exit(code)
}
