// The indexes of the `applications` collection, and the one-time repair of the duplicate-protection index.
//
// THE PROBLEM (found by Release 17's admin Applications work, reproduced on MongoDB 7.0): the duplicate guard for the Apply button
// was created as a UNIQUE + SPARSE index on { userId, job_key }. "Sparse" does not help a compound index whose first field always
// exists: every document is indexed, a missing or null job_key counts as the value null, and so a user could keep exactly ONE
// application without a job_key. A manually added application (the "Add application" form stores job_key: null) therefore made the
// user's SECOND manual application fail with E11000, and so did any Apply on a job that had no source/id to build a key from.
//
// THE FIX: a UNIQUE index that is PARTIAL on job_key being a string. Records without a job identity are simply not in it (no limit on
// how many a person can add by hand); two Apply clicks on the same job still cannot both insert (the loser gets E11000 and
// applyToJob() returns the existing record, as before). A partial index cannot be created under the old name, so the new one is called
// uniq_userId_jobKey_str and the old one is retired once the new one exists:
//   * A server that accepts a second index on the same keys while the old one exists (MongoDB 7.0.14 does: measured by this release's
//     real-server test): the new index is built first, then the old one is dropped, so the guard is never absent.
//   * A server that refuses it (error 85 or 86; no such server was at hand to measure, so this branch is covered by a fake-driver
//     test only): the old index is dropped and the new one built straight away. The guard is absent for a few milliseconds at boot
//     (applyToJob() still checks for an existing record first), and if the new index then cannot be built the old one is put back,
//     so the collection is never left without a guard.
// Nothing is deleted or rewritten in any document. A failure is returned (and swallowed by the caller): the site keeps running and
// the next boot tries again. Running it again when everything is in place does nothing.
export const APPLICATIONS_JOB_KEY_INDEX = Object.freeze({
  name: 'uniq_userId_jobKey_str',
  legacyName: 'uniq_userId_jobKey',
  key: Object.freeze({ userId: 1, job_key: 1 }),
  options: Object.freeze({ unique: true, partialFilterExpression: Object.freeze({ job_key: Object.freeze({ $type: 'string' }) }) }),
})

// The other two indexes of the collection (plain, non-unique).
export const APPLICATIONS_PLAIN_INDEXES = Object.freeze([{ userId: 1, createdAt: -1 }, { userId: 1, status: 1 }])

function isIndexConflict(e) {
  const code = e?.code
  if (code === 85 || code === 86) return true // IndexOptionsConflict / IndexKeySpecsConflict
  return /IndexOptionsConflict|IndexKeySpecsConflict|already exists with a different name|same key pattern/i.test(String(e?.message || ''))
}

async function listIndexes(col) {
  try { return await col.indexes() } catch { return [] } // the collection does not exist yet
}

/** Ensure the job_key duplicate guard is the partial one. Resolves to { action, ... } and never throws. */
export async function ensureApplicationsJobKeyIndex(db) {
  const spec = APPLICATIONS_JOB_KEY_INDEX
  try {
    const col = db.collection('applications')
    // Fresh objects each time: the driver is handed plain, unfrozen copies of the frozen spec.
    const create = () => col.createIndex({ ...spec.key }, { unique: spec.options.unique, partialFilterExpression: { job_key: { $type: 'string' } }, name: spec.name })
    const before = await listIndexes(col)
    const legacy = before.find((i) => i.name === spec.legacyName)
    const current = before.find((i) => i.name === spec.name)

    if (!current) {
      try {
        await create()
      } catch (e) {
        if (!legacy || !isIndexConflict(e)) return { action: 'create_failed', error: String(e?.message || e) }
        // A server that refuses two indexes on the same keys: the legacy index has to go before the new one can be built.
        await col.dropIndex(spec.legacyName)
        try {
          await create()
        } catch (e2) {
          // Never leave the collection without any guard: put the old one back (best effort; the next boot tries the swap again).
          try { await col.createIndex({ ...spec.key }, { unique: true, sparse: true, name: spec.legacyName }) } catch { /* nothing more to do */ }
          return { action: 'replace_failed', error: String(e2?.message || e2) }
        }
        return { action: 'replaced_legacy_first' }
      }
    }
    if (legacy) {
      await col.dropIndex(spec.legacyName)
      return { action: current ? 'dropped_legacy' : 'created_then_dropped_legacy' }
    }
    return { action: current ? 'already_in_place' : 'created' }
  } catch (e) {
    return { action: 'failed', error: String(e?.message || e) }
  }
}

/** All indexes of the applications collection. Each step is independent; one failing never stops the others. */
export async function ensureApplicationsIndexes(db) {
  for (const key of APPLICATIONS_PLAIN_INDEXES) {
    try { await db.collection('applications').createIndex({ ...key }) } catch { /* already there, or the next boot retries */ }
  }
  return ensureApplicationsJobKeyIndex(db)
}
