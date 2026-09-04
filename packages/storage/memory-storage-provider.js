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
    generateObjectKey({ userId, interviewSessionId }) {
      const rand = crypto.randomUUID()
      // Namespaced by userId/session so a future real object-storage
      // adapter (bucket-per-tenant or prefix-per-tenant) can enforce
      // isolation at the storage layer too, not just in Mongo.
      return `recordings/${userId}/${interviewSessionId}/${rand}.bin`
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
    // Step 3/11: "do not expose raw internal storage keys" and "no public
    // recording URLs" — this provider structurally cannot produce one.
    async getSignedReadUrl() { return null },

    // Test/debug only — never exposed through any API route.
    _debugSize() { return store.size },
    _debugClear() { store.clear() },
  }
}
