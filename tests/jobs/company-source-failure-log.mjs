#!/usr/bin/env node
// Release 30 -- the pull log names the employers it could not read.
//
// Why: on 7 Nov 2026 the hourly pull reported "companies 53" for a registry that holds 33 Workday and 21 SmartRecruiters boards. The 54th, NXP
// Semiconductors on Workday, had begun answering "tenant not found" (HTTP 422) and failed every hour. Nothing in the pull's log said so: a failed company is
// written to its sync state (the admin source-health report) and counted nowhere else, so the one way to see it was to sign in as the owner. Now one line,
// `[company-source] ingestion failures {...}`, lists the failed companies (at most 20, with the start of each error) and how many failed in all.
//
// What counts as a failure: a company that was started and could not be read (an error, a rejected promise, no adapter). What does not: a company the run never
// started because its deadline or the memory guard stopped the run (`skipped: true`): it keeps its health and goes first next run.
//
// Fully offline: ingestOne is a stub, the database is an in-memory fake, the registry is a small file in a temporary directory.
//
// Run with: node tests/jobs/company-source-failure-log.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const { summarizeFailures } = await import('../../services/jobs/sources/company-source.service.js')

// ------------------------------------------- 1. summarizeFailures(): the pure part
{
  const none = summarizeFailures([])
  assert(none.count === 0 && Array.isArray(none.companies) && none.companies.length === 0, 'A1: no results, no failures')
  assert(summarizeFailures(undefined).count === 0 && summarizeFailures(null).count === 0 && summarizeFailures('x').count === 0, 'A2: results that are not a list are no failures (never a throw)')

  const mixed = summarizeFailures([
    { company: 'Ok One', ok: true, job_count: 5 },
    { company: 'NXP Semiconductors', ok: false, error: 'Workday list request failed: HTTP 422' },
    { company: 'Skipped By Deadline', ok: false, skipped: true, error: 'skipped_run_deadline', reason: 'run_deadline' },
    { company: 'Skipped By Memory', ok: false, skipped: true, error: 'skipped_memory_pressure', reason: 'hard_ceiling' },
    null,
    undefined,
    { company: 'Ok Two', ok: true },
    { company: 'No Adapter', ok: false, error: 'no_adapter' },
  ])
  assert(mixed.count === 2, 'A3: two failures: the two companies that were started and could not be read')
  assert(mixed.companies.map(c => c.company).join('|') === 'NXP Semiconductors|No Adapter', 'A4: listed in the order of the results (registry order)')
  assert(mixed.companies[0].error === 'Workday list request failed: HTTP 422' && mixed.companies[1].error === 'no_adapter', 'A5: each carries its error')
  assert(!mixed.companies.some(c => /Skipped/.test(c.company)), 'A6: a company the run never started (deadline, memory guard) is not a failure')
  assert(summarizeFailures([{ company: 'Ok', ok: true }, { company: 'Fine', ok: true }]).count === 0, 'A7: successes only: nothing to report')
  assert(summarizeFailures([{ company: 'Odd' }]).count === 0, 'A8: a result without ok:false is not a failure')

  const many = Array.from({ length: 27 }, (_, i) => ({ company: `Down ${String(i).padStart(2, '0')}`, ok: false, error: `HTTP 5${i % 10}0` }))
  const capped = summarizeFailures(many)
  assert(capped.count === 27 && capped.companies.length === 20, 'A9: 27 failures: all counted, the first 20 listed')
  assert(capped.companies[0].company === 'Down 00' && capped.companies[19].company === 'Down 19', 'A10: the first 20 in order')
  const small = summarizeFailures(many, { max: 3 })
  assert(small.count === 27 && small.companies.length === 3, 'A11: the cap can be changed')
  assert(summarizeFailures(many, { max: 0 }).companies.length === 20 && summarizeFailures(many, { max: -4 }).companies.length === 20 && summarizeFailures(many, { max: 'x' }).companies.length === 20, 'A12: a cap that is not a positive whole number falls back to 20')

  const long = summarizeFailures([{ company: 'Wordy', ok: false, error: 'x'.repeat(500) }])
  assert(long.companies[0].error.length === 140 && long.companies[0].error.endsWith('…'), 'A13: a long error is cut to 140 characters with an ellipsis')
  const exact = summarizeFailures([{ company: 'Exact', ok: false, error: 'y'.repeat(140) }])
  assert(exact.companies[0].error === 'y'.repeat(140), 'A14: an error of exactly 140 characters is kept whole')
  const lines = summarizeFailures([{ company: 'Lines', ok: false, error: '  first line\n\n   second\tline  ' }])
  assert(lines.companies[0].error === 'first line second line', 'A15: line breaks and runs of spaces become single spaces, the ends are trimmed')
  const odd = summarizeFailures([{ company: 'NoText', ok: false }, { company: 'Empty', ok: false, error: '   ' }, { company: 'Obj', ok: false, error: { message: 'x' } }, { company: 'Num', ok: false, error: 500 }])
  assert(odd.companies.every(c => c.error === 'unknown error'), 'A16: a missing, blank or non-text error reads "unknown error"')
  assert(summarizeFailures([{ ok: false, error: 'HTTP 404' }]).companies[0].company === '', 'A17: a result without a company name is still counted (empty name)')
  const input = [{ company: 'A', ok: false, error: 'e1' }]
  const before = JSON.stringify(input)
  summarizeFailures(input)
  assert(JSON.stringify(input) === before, 'A18: the results are not changed')
}

// ------------------------------------------- 2. ingestAll(): the line in the log and the result
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-failure-log-'))
const PINNED_NOW = 1_800_000_000_000
try {
  const mk = n => ({ company: `Board ${String(n).padStart(2, '0')}`, domain: `board${n}.example`, careers_url: `https://board${n}.example`, ats_provider: 'greenhouse', source_type: 'direct', source_identifier: `board${n}`, ingestion_adapter: 'greenhouse', enabled: true, fortune500: null, country: 'US', industry: 'Test', startup: false })
  const companies = [...Array.from({ length: 30 }, (_, i) => mk(i)), { ...mk(99), enabled: false, disabled_reason: 'switched off for the test, not part of any run' }]
  fs.mkdirSync(path.join(tmp, 'services/jobs/sources'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'services/jobs/sources/registry.json'), JSON.stringify({ schema_version: 2, companies }))
  process.chdir(tmp) // loadRegistry() reads the registry from the working directory, once
  process.env.COMPANY_SOURCE_OVERDUE_FIRST = 'off'

  const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
  const { createMemoryGuard } = await import('../../services/jobs/sources/memory-guard.js')
  class Col {
    async updateOne() {}
    async findOne() { return null }
    async bulkWrite() { return { ok: 1 } }
    async updateMany() { return { modifiedCount: 0 } }
    find() { return { limit: () => ({ toArray: async () => [] }), toArray: async () => [] } }
  }
  const col = new Col()
  const getDb = async () => ({ collection: () => col })
  const makeService = (logLines, extra = {}) => createCompanySourceService({ getDb, createGuard: () => createMemoryGuard({ limitBytes: null }), log: (l) => { logLines.push(String(l)) }, windowNow: () => PINNED_NOW, ...extra })
  const failureLines = lines => lines.filter(l => l.startsWith('[company-source] ingestion failures '))
  const parseFailures = line => JSON.parse(line.slice('[company-source] ingestion failures '.length, line.indexOf(' -- ')))

  // B: a few failures among successes, one company the run never started, one that throws
  {
    const lines = []
    const svc = makeService(lines)
    const failing = new Map([['Board 03', 'Workday list request failed: HTTP 422'], ['Board 11', 'fetch failed'], ['Board 20', 'greenhouse 404 for board20']])
    svc.ingestOne = async (c) => {
      if (c.company === 'Board 07') return { company: c.company, ok: false, skipped: true, error: 'skipped_run_deadline', reason: 'run_deadline' }
      if (c.company === 'Board 15') throw new Error('boom from the adapter')
      if (failing.has(c.company)) return { company: c.company, ok: false, error: failing.get(c.company), response_time_ms: 12 }
      return { company: c.company, ok: true, job_count: 1 }
    }
    const res = await svc.ingestAll()
    const fl = failureLines(lines)
    assert(fl.length === 1, 'B1: one failures line in the log')
    const f = fl.length ? parseFailures(fl[0]) : { count: -1, companies: [] }
    assert(f.count === 4, 'B2: four failed (three returned an error, one threw); the company the run never started is not counted')
    assert(f.companies.map(c => c.company).join('|') === 'Board 03|Board 11|Board 15|Board 20', 'B3: named, in registry order')
    assert(f.companies.find(c => c.company === 'Board 03')?.error === 'Workday list request failed: HTTP 422', 'B4: with the reason')
    assert(f.companies.find(c => c.company === 'Board 15')?.error === 'boom from the adapter', 'B5: a company that threw is named with the error it threw')
    assert(fl.length > 0 && fl[0].includes(' -- 4 companies could not be read this run') && !fl[0].includes('are listed'), 'B6: the sentence after the data says how many, and does not say "listed" when all are')
    assert(res.failures && res.failures.count === 4 && res.failures.companies.length === 4, 'B7: the result of the run carries the same figure (the cron job prints it)')
    assert(res.companies.length === 30, 'B8: the other results are as before (30 enabled companies, the switched-off one is not run)')
  }

  // C: more than 20 failures: all counted, 20 named, the sentence says so
  {
    const lines = []
    const svc = makeService(lines)
    svc.ingestOne = async (c) => {
      const n = Number(c.company.slice(-2))
      return n < 25 ? { company: c.company, ok: false, error: `HTTP ${500 + n}` } : { company: c.company, ok: true, job_count: 1 }
    }
    const res = await svc.ingestAll()
    const fl = failureLines(lines)
    const f = fl.length ? parseFailures(fl[0]) : { count: -1, companies: [] }
    assert(f.count === 25 && f.companies.length === 20, 'C1: 25 failed: all counted, the first 20 named')
    assert(fl.length > 0 && fl[0].includes('(the first 20 are listed)'), 'C2: the sentence says that only the first 20 are listed')
    assert(res.failures.count === 25, 'C3: the run result counts all 25')
  }

  // D: nothing failed: no line, and an empty summary in the result
  {
    const lines = []
    const svc = makeService(lines)
    svc.ingestOne = async (c) => ({ company: c.company, ok: true, job_count: 1 })
    const res = await svc.ingestAll()
    assert(failureLines(lines).length === 0, 'D1: no failures line when every company was read')
    assert(res.failures && res.failures.count === 0 && res.failures.companies.length === 0, 'D2: the result carries an empty summary')
  }

  // E: only skipped companies (a run stopped by its deadline): still no failures line
  {
    const lines = []
    const svc = makeService(lines)
    svc.ingestOne = async (c) => ({ company: c.company, ok: false, skipped: true, error: 'skipped_run_deadline', reason: 'run_deadline' })
    const res = await svc.ingestAll()
    assert(failureLines(lines).length === 0 && res.failures.count === 0, 'E1: companies the run never started are not reported as failures')
  }

  // F: a log function that throws must not fail the run (the logging block is guarded)
  {
    const svc = createCompanySourceService({ getDb, createGuard: () => createMemoryGuard({ limitBytes: null }), log: () => { throw new Error('log is broken') }, windowNow: () => PINNED_NOW })
    svc.ingestOne = async (c) => ({ company: c.company, ok: false, error: 'HTTP 422' })
    let threw = null
    let res = null
    try { res = await svc.ingestAll() } catch (e) { threw = e }
    assert(threw === null && res && res.failures.count === 30, 'F1: a failing log function does not fail the run, and the result still carries the 30 failures')
  }

  // G: the line sits with the other ingestion lines, after the http line and before the paging ones
  {
    const lines = []
    const svc = makeService(lines)
    svc.ingestOne = async (c) => c.company === 'Board 00' ? { company: c.company, ok: false, error: 'HTTP 422' } : { company: c.company, ok: true, job_count: 1, listings: 3, details_fetched: 1, list_pages: 1 }
    await svc.ingestAll()
    const idx = (prefix) => lines.findIndex(l => l.startsWith(prefix))
    const iHttp = idx('[company-source] ingestion http')
    const iFail = idx('[company-source] ingestion failures')
    const iPaging = idx('[company-source] ingestion paging')
    assert(iHttp >= 0 && iFail === iHttp + 1, 'G1: right after the http line')
    assert(iPaging === -1 || iPaging > iFail, 'G2: before the paging line')
  }
} finally {
  process.chdir(os.tmpdir())
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}

if (failures) { console.error(`\n${failures} FAILED`); process.exit(1) }
console.log('\nall company-source-failure-log checks passed')
