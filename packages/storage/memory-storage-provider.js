// Phase E — the ONLY storage provider this phase actually implements.
//
// This is a REAL, working object store — not a mock that merely records
// calls. It genuinely stores bytes, retrieves them, deletes them, and
// reports existence, all correctly, for the lifetime of the Node process
// that holds it. What it is NOT is durable across process restarts or
// shared across server instances — see the storage decision note in the
// final report for why that is an acceptable, explicit trade for this
// phase (no cloud account exists to build a live R2/S3/B2 adapter against,
// and creating one is explicitly out of scope).
//
// Server-side only — no browser API used, safe to import from a Next.js
// route handler or a plain Node test script.
import crypto from 'node:crypto'

export function createMemoryStorageProvider() {
  const store = new Map() // objectKey -> { bytes: Buffer, contentType, checksum, createdAt }

  return {
    get providerName() { return 'memory' },

    // Server generates the object identifier — Step 3: "generate
    // server-owned object identifiers", "prevent path traversal". The
    // client's filename is NEVER used to build this key (see
    // services/interview/recording-model.js#sanitizeClientFilename, which
    // is used only for a log label, never for a storage path).
    //
    // Phase E.2 — Step 4 changed this signature from
    // {userId, interviewSessionId} to {recordingId, kind}: once storage
    // becomes durable and real (see r2-provider.js), a key containing a raw
    // Clerk userId would be a "Clerk ID used as a public path" — exactly
    // what Step 4 says never to do, since it would let a leaked/logged key
    // reveal which user a recording belongs to without a database lookup.
    // recordingId is a server-generated identifier already required to
    // exist (this is only ever called from recording.service.js AFTER the
    // recording document itself was created), and carries no user identity
    // on its own. This provider's own storage is in-process and never
    // leaves the Node process, so the change is made here purely to keep
    // both providers implementing the identical contract, not because this
    // provider itself had a leak risk.
    generateObjectKey({ recordingId, kind }) {
      const rand = crypto.randomUUID()
      return `interviews/${recordingId}/${kind}/${rand}.bin`
    },

    async putObject(objectKey, bytes, { contentType } = {}) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
      const checksum = crypto.createHash('sha256').update(buf).digest('hex')
      store.set(objectKey, { bytes: buf, contentType: contentType || 'application/octet-stream', checksum, createdAt: new Date().toISOString() })
      return { objectKey, sizeBytes: buf.length, checksum }
    },

    async getObject(objectKey) {
      const entry = store.get(objectKey)
      if (!entry) { const e = new Error('Object not found'); e.code = 'object-not-found'; throw e }
      return { bytes: entry.bytes, contentType: entry.contentType, checksum: entry.checksum }
    },

    async objectExists(objectKey) { return store.has(objectKey) },

    async deleteObject(objectKey) {
      const existed = store.has(objectKey)
      store.delete(objectKey)
      return { deleted: existed }
    },

    // No real signed-URL concept for an in-process store — deliberately
    // returns null rather than fabricating a fake URL that would look real.
    // Step 3/11 (Phase E) / Step 7 (Phase E.2): "do not expose raw internal
    // storage keys" and "no public recording URLs" — this provider
    // structurally cannot produce one. Accepts the same (objectKey, opts)
    // shape r2-provider.js's real implementation does, purely so callers
    // never need to branch on which provider is active; both arguments are
    // ignored here.
    async getSignedReadUrl(_objectKey, _opts) { return null },

    // Test/debug only — never exposed through any API route.
    _debugSize() { return store.size },
    _debugClear() { store.clear() },
  }
}
