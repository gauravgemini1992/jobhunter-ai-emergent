// Shared, dependency-free runId / confirmationToken / plan-file-path
// primitives — Phase 6D capability-authorization support.
//
// WHY THIS MODULE EXISTS: emergent-production-restore-gate.mjs (which
// mints runIds and writes plan files) imports migrate.mjs
// (`import * as Migrate from './migrate.mjs'`). migrate.mjs's own
// authorizeProductionMigrationWrite() (see migrate.mjs) needs to
// independently re-derive a confirmation token and re-read a plan file
// from disk, using the EXACT SAME algorithm and path convention — but it
// cannot import them from emergent-production-restore-gate.mjs without
// creating a circular import (A imports B imports A). A circular import in
// an ordinary module is merely fragile; in a module that gates real
// production writes, a partially-initialized binding is exactly the kind
// of subtle bug an adversarial review would need to rule out by hand every
// single time either file changes. Extracting the shared contract here
// removes the possibility structurally instead of relying on discipline.
//
// Nothing in this file makes any decision about whether a write is
// allowed — it only provides primitives both files agree on. The actual
// decision is made in migrate.mjs's authorizeProductionMigrationWrite()
// and enforced in its assertNotProduction().

import { randomBytes, createHash } from 'node:crypto'
import path from 'node:path'

export function generateRunId() {
  return `emergent-restore-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`
}

// Deterministic FROM the runId, but not guessable without having seen the
// `plan` step's own output — this is what makes the confirmation
// meaningful (proof a human read THIS run's plan) rather than a static
// value that could be copy-pasted from an old runbook forever.
export function deriveConfirmationToken(runId) {
  return createHash('sha256').update(`emergent-prod-restore:${runId}`).digest('hex').slice(0, 20)
}

// The one, single, shared convention for where a given run's plan file
// lives — both planRestore() (writer) and authorizeProductionMigrationWrite()
// (reader) call this instead of each hard-coding the naming scheme, so the
// two can never silently drift apart.
export function planFilePath(outDir, runId) {
  return path.join(outDir, `plan-${runId}.json`)
}

// Sibling marker file created (exclusive-create, i.e. "wx") the moment a
// plan's confirmation token is actually spent by
// authorizeProductionMigrationWrite(). Its existence is what makes a
// confirmation token single-use: a second attempt to authorize the same
// runId fails atomically at the filesystem level (EEXIST), not via an
// in-memory flag that a second process, or a retried CLI invocation,
// would never see.
export function consumedMarkerPath(outDir, runId) {
  return path.join(outDir, `plan-${runId}.consumed.json`)
}

// A plan is only valid for authorization purposes for this long after
// planRestore() generated it — long enough for a human to read a real
// plan and act on it in one sitting, short enough that a plan file found
// on disk hours or days later (an old outDir, something copied out by
// accident, a stale CI artifact) can never be replayed as if it were
// fresh. Not read from an env var or CLI flag, by the same discipline as
// the boolean gate below — it must not be settable from outside this
// file's own source.
export const CONFIRMATION_TTL_MS = 60 * 60 * 1000 // 1 hour

// ---------------------------------------------------------------------------
// GATE #1 OF 3. Lives HERE — not in emergent-production-restore-gate.mjs,
// where it conceptually "belongs" — specifically so migrate.mjs's
// authorizeProductionMigrationWrite() can import and independently
// re-check it directly, without creating the circular import this
// module's own header explains avoiding. An adversarial review of an
// earlier version of this change (Sept 2026) correctly flagged that gate
// #1 was enforced only by its sole caller and never re-checked by the
// function that actually mints a production-write authorization — this
// is the fix: both gates are now independently re-verified in the one
// place that matters, and neither trusts the other's say-so.
//
// Re-exported from emergent-production-restore-gate.mjs unchanged, so
// every existing import of this name from that file keeps working.
// Never read from an env var or CLI flag — it must not be settable from
// outside this file's own source code.
//
// Set to `true` by a dedicated, isolated commit per explicit operator
// authorization (Sept 2026).
// ---------------------------------------------------------------------------
export const EMERGENT_PRODUCTION_RESTORE_ENABLED = true
