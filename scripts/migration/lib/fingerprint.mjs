// Deterministic, value-free schema fingerprint — implements
// PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md section 11's "deterministic
// collection-level fingerprints without exposing document contents":
// hashes only field NAMES and TYPES, recursing exactly one level into
// nested plain objects, never a value, a name's *content*, or any
// ciphertext. Safe to log and to store in the migration manifest.
//
// No MongoDB dependency — pure functions, unit-testable in isolation.

import { createHash } from 'node:crypto'

function typeOf(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  if (value instanceof Date) return 'date'
  // BSON ObjectId (from the `mongodb` driver) without importing the driver
  // here — duck-typed on the well-known shape so this module stays
  // dependency-free and fast to unit test.
  if (typeof value === 'object' && typeof value.toHexString === 'function' && typeof value._bsontype === 'string') return 'objectid'
  if (typeof value === 'object') return 'object'
  return typeof value // 'string' | 'number' | 'boolean' | 'bigint' | 'function' | 'symbol'
}

function isPlainRecursable(value) {
  return typeOf(value) === 'object'
}

// Returns a sorted array of "field:type" strings (top-level fields) plus
// "field.subfield:type" for exactly one level of nested plain objects.
// Never includes a value, only names and types.
export function fieldShape(doc) {
  if (!doc || typeof doc !== 'object') return []
  const lines = []
  for (const key of Object.keys(doc)) {
    const value = doc[key]
    const t = typeOf(value)
    lines.push(`${key}:${t}`)
    if (isPlainRecursable(value)) {
      for (const subKey of Object.keys(value)) {
        lines.push(`${key}.${subKey}:${typeOf(value[subKey])}`)
      }
    }
  }
  return lines.sort()
}

// SHA-256 hex digest of one document's field shape.
export function fingerprintDocument(doc) {
  const shape = fieldShape(doc).join('|')
  return createHash('sha256').update(shape).digest('hex')
}

// A single collection-level fingerprint across a sample of documents:
// the sorted, de-duplicated set of every "field:type"/"field.subfield:type"
// line seen across the sample, hashed once. Two collections with the same
// schema shape (even with different documents, different sample order)
// produce the same hash. This is what the migration manifest stores.
export function fingerprintSample(docs) {
  const allLines = new Set()
  for (const doc of docs) {
    for (const line of fieldShape(doc)) allLines.add(line)
  }
  const sorted = [...allLines].sort()
  return {
    hash: createHash('sha256').update(sorted.join('|')).digest('hex'),
    fieldCount: sorted.length,
    sampleSize: docs.length,
  }
}
