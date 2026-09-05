// Migration manifest: the checkpoint/resume source of truth (runbook
// section 13). A single JSON file per run. Contains collection names,
// timestamps, counts, hashes, and status only — NEVER document contents,
// NEVER a connection string, NEVER a credential. Every write is atomic
// (write to a temp file in the same directory, then rename) so a process
// killed mid-write never leaves a corrupt/partial manifest behind — the
// rename is the only operation that can be interrupted destructively, and
// POSIX rename() is atomic, so the manifest is always either the old
// complete version or the new complete version, never a half-written one.

import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

export const STATUS = Object.freeze({
  PENDING: 'PENDING',
  STAGED: 'STAGED',
  VERIFIED: 'VERIFIED',
  PROMOTED: 'PROMOTED',
  RECONCILED: 'RECONCILED', // config collections' doc-level path, not a rename-promote
  FAILED: 'FAILED',
})

export function newManifest(runId, { sourceDbName, destDbName } = {}) {
  const now = new Date().toISOString()
  return {
    runId,
    sourceDbName: sourceDbName || null, // db NAMEs are not secrets; connection strings never appear here
    destDbName: destDbName || null,
    createdAt: now,
    updatedAt: now,
    collections: {},
  }
}

export function loadManifest(manifestPath) {
  if (!existsSync(manifestPath)) return null
  const raw = readFileSync(manifestPath, 'utf8')
  return JSON.parse(raw)
}

export function loadOrCreateManifest(manifestPath, runId, opts) {
  const existing = loadManifest(manifestPath)
  if (existing) return existing
  return newManifest(runId, opts)
}

export function saveManifest(manifestPath, manifest) {
  manifest.updatedAt = new Date().toISOString()
  const dir = path.dirname(manifestPath)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const tmpPath = `${manifestPath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8')
  renameSync(tmpPath, manifestPath) // atomic on POSIX filesystems
  return manifest
}

export function getCollectionState(manifest, name) {
  return manifest.collections[name] || { status: STATUS.PENDING, attempts: 0 }
}

export function setCollectionState(manifest, name, patch) {
  const prev = getCollectionState(manifest, name)
  manifest.collections[name] = { ...prev, ...patch }
  return manifest.collections[name]
}

export function isDone(manifest, name) {
  const s = getCollectionState(manifest, name).status
  return s === STATUS.PROMOTED || s === STATUS.RECONCILED
}

// A collection is safe to (re-)attempt if it has never been attempted, or
// its last attempt FAILED. PROMOTED/RECONCILED collections are skipped by
// default (idempotent resume); STAGED/VERIFIED-but-not-promoted are
// resumable from the verify/promote step without re-dumping.
export function needsWork(manifest, name) {
  const s = getCollectionState(manifest, name).status
  return s === STATUS.PENDING || s === STATUS.FAILED
}
