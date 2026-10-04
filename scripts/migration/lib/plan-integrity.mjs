// Tamper-evidence for a durable plan file, added (Sept 2026) alongside
// run-render-production-confirm.mjs no longer requiring a human to
// manually retrieve/paste --confirmation-token. That manual step never
// protected anything cryptographically on its own -- restore-token.mjs's
// deriveConfirmationToken(runId) is a deterministic, keyless SHA-256 hash,
// trivially computable by anyone (or anything) that knows the runId. Its
// only real value was procedural: forcing whoever ran `confirm` to have
// gone and read THIS run's plan output first. Removing that step (an
// explicit, informed operator decision -- see run-render-production-
// confirm.mjs's own header) doesn't open a new cryptographic hole, since
// the software already re-derives and re-checks the token independently
// either way -- but it does mean nothing was previously specifically
// checking "is the plan file on disk still exactly the bytes planRestore()
// actually wrote, or has it been modified since". This file closes that
// gap: a fresh HMAC-SHA256 record over the plan file's exact bytes, keyed
// by MONGO_URL (an existing secret already present in both the plan and
// confirm Render Shell sessions -- deliberately NOT a new secret Gaurav
// has to configure). HMAC's own security property means the digest this
// writes to disk cannot be used to recover MONGO_URL; MONGO_URL itself is
// never written anywhere by this file.
//
// This is a strictly ADDITIONAL, EARLIER check layered in front of the
// existing gate -- it does not replace, weaken, or duplicate any of
// migrate.mjs's authorizeProductionMigrationWrite() (still the sole
// authority on token/TTL/single-use/destination-binding, completely
// unmodified) or emergent-production-restore-gate.mjs's
// confirmAndExecuteRestore() (also completely unmodified). A run that
// fails this check never reaches those functions at all, so it can never
// consume the plan's single-use authorization -- exactly like every other
// wrapper-layer pre-check in this directory (see lib/render-export-
// persistence.mjs's loadAndVerifyPersistedExport() for the same pattern
// applied to the export archive instead of the plan file).
//
// Fails closed, always: a missing record, an unreadable/unparseable
// record, a runId mismatch, or a byte-level hash mismatch are all treated
// identically -- REFUSED. There is no "warn and continue" path anywhere in
// this file.
//
// KNOWN, ACCEPTED LIMIT (found by an adversarial review of this change,
// Sept 2026): this module reads the plan file ONCE, at Step 0a, and its
// {ok:true} result is not threaded forward -- migrate.mjs's
// authorizeProductionMigrationWrite() (deliberately unmodified, see above)
// independently re-reads the SAME path moments later to make its own
// sourceValid/TTL/destination-binding decision. Between those two reads,
// Step 0b (export re-resolution/extraction) does real, non-instantaneous
// disk I/O. So this does NOT prove the plan file is byte-identical at the
// exact instant the write is authorized -- only that it was, an instant
// earlier, when Step 0a itself ran. Closing that gap completely would mean
// either modifying authorizeProductionMigrationWrite() to accept
// pre-verified content instead of re-reading (rejected: run-render-
// production-confirm.mjs's own header is explicit that this wrapper
// should invoke that function unmodified, not change its shape), or
// serializing Step 0a immediately before it at the cost of losing the
// fail-fast property for the far more common case (a stale/never-recorded
// plan) -- also rejected as a worse trade. This residual window requires
// an actor with the SAME filesystem write access to the durable run-state
// directory as the operator running `confirm` -- a precondition
// lib/render-persistent-state.mjs's own design already treats as
// equally-trusted, not a new privilege boundary this file introduces.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHmac, timingSafeEqual } from 'node:crypto'
import path from 'node:path'

export function planIntegrityPath(stateDir, runId) {
  return path.join(stateDir, `plan-${runId}.integrity.json`)
}

function computeHmacHex(keyMaterial, contentBuffer) {
  return createHmac('sha256', keyMaterial).update(contentBuffer).digest('hex')
}

// Called by the PLAN side (run-render-production-restore.mjs's Step G),
// once, immediately after a fresh plan file has genuinely been written for
// runId -- never speculatively. Reads the plan file's OWN bytes fresh off
// disk (never trusts a copy held in memory from earlier in the process, in
// case anything touched it between writing and this call) and records an
// HMAC over them. keyMaterial is required and is never written to disk,
// logged, or included in the returned value -- only its HMAC digest is.
export function writePlanIntegrityRecord({ stateDir, runId, planFilePath, keyMaterial }) {
  if (!keyMaterial || typeof keyMaterial !== 'string') {
    throw new Error('cannot write a plan-integrity record: no key material available (MONGO_URL was not set in this environment).')
  }
  if (!existsSync(planFilePath)) {
    throw new Error(`cannot write a plan-integrity record: the plan file it should describe does not exist (${planFilePath}).`)
  }
  const content = readFileSync(planFilePath)
  const hmac = computeHmacHex(keyMaterial, content)
  const recordPath = planIntegrityPath(stateDir, runId)
  writeFileSync(recordPath, JSON.stringify({ runId, algorithm: 'hmac-sha256', hmac, recordedAt: new Date().toISOString() }, null, 2), 'utf8')
  return { path: recordPath, hmac }
}

// Called by the CONFIRM side, BEFORE confirmAndExecuteRestore() is ever
// invoked -- see run-render-production-confirm.mjs's Step 0a. Re-reads the
// plan file's CURRENT bytes fresh off disk (never a cached copy) and the
// integrity sidecar, recomputes the HMAC with the CURRENT keyMaterial, and
// compares with a constant-time comparison (never a plain === on secret-
// derived material, even though these digests are not secret themselves --
// matching this codebase's existing discipline elsewhere). Throws a
// specific, REFUSED Error on the very first check that fails -- missing
// plan, missing record, record bound to a different runId, or a hash
// mismatch -- never a soft warning, never a partial pass. Returns
// { ok: true } only when every check passes.
export function verifyPlanIntegrity({ stateDir, runId, planFilePath, keyMaterial }) {
  if (!keyMaterial || typeof keyMaterial !== 'string') {
    throw new Error('REFUSED: cannot verify plan integrity -- no key material available (MONGO_URL was not set in this environment).')
  }
  if (!existsSync(planFilePath)) {
    throw new Error(`REFUSED: no plan file found for runId '${runId}' at the expected location (${planFilePath}). Re-run \`plan\` for this run, or check --run-id for a typo.`)
  }
  const recordPath = planIntegrityPath(stateDir, runId)
  if (!existsSync(recordPath)) {
    throw new Error(`REFUSED: no integrity record found for runId '${runId}' (${recordPath}) -- this plan may predate the integrity mechanism, or the record is missing/was removed. Re-run \`plan\` to produce a fresh, recorded one.`)
  }
  let record
  try {
    record = JSON.parse(readFileSync(recordPath, 'utf8'))
  } catch (e) {
    throw new Error(`REFUSED: the integrity record for runId '${runId}' could not be read or parsed: ${e.message}`)
  }
  if (record.runId !== runId) {
    throw new Error(`REFUSED: the integrity record at ${recordPath} is bound to a different runId ('${record.runId}') than the one being confirmed ('${runId}') -- refusing to use it.`)
  }
  const currentContent = readFileSync(planFilePath)
  const expectedHex = computeHmacHex(keyMaterial, currentContent)
  const expectedBuf = Buffer.from(expectedHex, 'hex')
  const recordedBuf = Buffer.from(String(record.hmac || ''), 'hex')
  const matches = expectedBuf.length > 0 && expectedBuf.length === recordedBuf.length && timingSafeEqual(expectedBuf, recordedBuf)
  if (!matches) {
    throw new Error(`REFUSED: the plan file for runId '${runId}' does not match its recorded integrity hash -- it may have been modified since \`plan\` wrote it, or MONGO_URL changed since then. Refusing to use it. Re-run \`plan\` for a fresh, verifiable run.`)
  }
  return { ok: true }
}
