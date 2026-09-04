// Phase E.2 — Cloudflare R2 durable, private object-storage provider.
//
// R2's data-plane API is S3-compatible, so this is built on the same,
// well-trodden @aws-sdk/client-s3 client the entire ecosystem trusts —
// no bespoke HTTP-signing code, no reimplementation of AWS SigV4. Pointing
// that client at R2 is just a matter of endpoint + region 'auto' +
// R2-issued credentials (see createR2StorageProvider()'s config check
// below) — this is Cloudflare's own documented integration path, not a
// workaround.
//
// THIS IS A REAL PROVIDER, NOT A SIMULATION: every method below makes a
// real network call to whatever endpoint/bucket its config points at. It
// is never wired up to run automatically (see packages/storage/
// provider-factory.js — selecting STORAGE_PROVIDER=r2 without real R2_*
// env vars throws immediately, here, at construction time, not on first
// use), and this repo's own test suite never depends on it (see
// packages/storage/memory-storage-provider.js, still the sole default and
// the sole thing every Node/Playwright test in this repo actually runs
// against). The only code paths that exercise this file for real are:
//   - scripts/verify-real-r2-storage.mjs — a MANUAL, opt-in smoke test,
//     gated on R2_SMOKE_TEST_ENABLED=true + real R2_* credentials, never
//     run in CI, never run automatically (Step 11).
//   - a real Render deployment that has been given real R2_* env vars —
//     which does not exist yet; no R2 account has been created (Step 2's
//     decision note explains why R2 was chosen, not that it has been
//     provisioned).
//
// CONTRACT: implements the exact same shape recording.service.js already
// calls against packages/storage's provider-neutral interface
// (providerName, generateObjectKey, putObject, getObject, objectExists,
// deleteObject, getSignedReadUrl) — confirmed against memory-storage-
// provider.js during this phase's Step 1 audit. generateObjectKey's own
// argument shape ({recordingId, kind} rather than {userId,
// interviewSessionId}) was changed in THIS phase, in both providers
// together, for the security reason Step 4 spells out — see that method's
// own comment in memory-storage-provider.js.
//
// ---------------------------------------------------------------------
// STEP 5 — ENCRYPTION DECISION RECORD (Phase E.2)
// ---------------------------------------------------------------------
// Decision: rely on Cloudflare R2's PROVIDER-MANAGED encryption at rest.
// No application-level (client-side) encryption layer is added in this
// phase. This is a deliberate, documented decision, not an oversight.
//
// What R2 provides today: Cloudflare encrypts all R2 object data at rest
// using AES-256, server-side, with Cloudflare-managed keys, for every
// object in every bucket — this is always-on and requires no
// configuration (there is no "unencrypted bucket" option to accidentally
// pick). Data in transit to/from R2 is TLS-encrypted (the same S3Client
// this file uses talks to the `https://` R2 endpoint above).
//
// Why that is treated as sufficient for THIS phase:
//   - The threat this phase's storage redesign is actually addressing is
//     "durable, private, non-public object storage with a non-guessable
//     key" (Steps 4/6/7/8) — R2's private-bucket-by-default model plus
//     this provider's key design (random UUID leaves, server-generated,
//     no public ACL ever set — see putObject() below) already closes
//     that gap without needing a second encryption layer on top.
//   - Interview recordings are sensitive but this repo does not currently
//     classify them at the same tier as the resume-encryption use case
//     (RESUME_ENCRYPTION_KEY protects a narrower, already-encrypted-at-
//     rest-in-Mongo field). Extending that SAME key to a completely
//     different data class (large binary video/audio objects, streamed
//     to/from an S3-compatible API) is explicitly NOT done here — Step 5
//     forbids reusing the resume key, and reusing a key across unrelated
//     data classes is poor key-hygiene practice regardless.
//   - Adding application-level (client-side, envelope) encryption for
//     large streamed binary objects is a SUBSTANTIAL architecture change
//     (chunked encrypt-before-upload / decrypt-after-download, key
//     management for a new key, changed checksum semantics — the
//     checksum would need to be computed pre- or post-encryption
//     consistently on both ends). Step 5 explicitly says: if
//     application-level encryption is required, STOP and present that
//     design before implementing it. This decision record concludes that
//     it is NOT required for this phase, so that stop condition is not
//     triggered — but the decision itself, and the reasoning, is written
//     down here exactly as Step 5 requires either way.
//   - No new production secret was created and RESUME_ENCRYPTION_KEY was
//     neither read, rotated, nor referenced anywhere in this file or in
//     recording.service.js's storage code paths.
//
// This is a decision for THIS phase, not a permanent architectural
// ruling — if a future phase's data-classification review decides
// interview recordings need application-level encryption (e.g. for a
// specific compliance requirement), that would be a new, explicitly
// scoped design, following the same "STOP and present the design first"
// rule Step 5 sets out.
// ---------------------------------------------------------------------
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import crypto from 'node:crypto'

// Step 7 — "short-lived access", "do not expose permanent object URLs".
// Hard-capped server-side regardless of what a caller asks for, so a bug
// or a future caller can never accidentally mint a long-lived (or
// effectively permanent) signed URL. 5 minutes is enough for a client to
// start a single playback/download; nothing in this phase issues a URL
// meant to survive a page reload.
export const MAX_SIGNED_URL_TTL_SECONDS = 300
const DEFAULT_SIGNED_URL_TTL_SECONDS = 120

function fail(code, message, cause) {
  return Object.assign(new Error(message), { code, ...(cause ? { cause } : {}) })
}

async function streamToBuffer(stream) {
  // The S3 SDK's GetObjectCommand response Body is a Node Readable in this
  // runtime (Next.js/Node server, never the browser) — collected into one
  // Buffer the exact same way memory-storage-provider.js already hands
  // bytes to callers, so recording.service.js needs no provider-specific
  // branching.
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return Buffer.concat(chunks)
}

/**
 * Step 3 — fails CLEARLY, at construction time, if required configuration
 * is absent. Never falls back to a fake bucket, never silently no-ops —
 * the same honesty discipline provider-factory.js's buildUnconfiguredProvider
 * already applies for an unselected provider, applied here for a SELECTED
 * but incompletely-configured one.
 *
 * Expected environment (documented here; NEVER populated with real values
 * in this repo, in .env.example, or in any test):
 *   STORAGE_PROVIDER=r2
 *   R2_ACCOUNT_ID
 *   R2_ACCESS_KEY_ID
 *   R2_SECRET_ACCESS_KEY
 *   R2_BUCKET
 */
export function createR2StorageProvider({ env = process.env } = {}) {
  const accountId = env.R2_ACCOUNT_ID
  const accessKeyId = env.R2_ACCESS_KEY_ID
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY
  const bucket = env.R2_BUCKET

  const missing = [
    !accountId && 'R2_ACCOUNT_ID',
    !accessKeyId && 'R2_ACCESS_KEY_ID',
    !secretAccessKey && 'R2_SECRET_ACCESS_KEY',
    !bucket && 'R2_BUCKET',
  ].filter(Boolean)
  if (missing.length) {
    throw fail('storage-not-configured', `R2 storage provider selected (STORAGE_PROVIDER=r2) but missing required configuration: ${missing.join(', ')}. Set these before selecting r2, or use STORAGE_PROVIDER=memory.`)
  }

  const client = new S3Client({
    region: 'auto', // R2's own documented convention for the S3-compatible API — not a real AWS region
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  })

  return {
    get providerName() { return 'r2' },

    // Step 4 — server-generated, non-guessable, no user identity embedded.
    // Identical shape to memory-storage-provider.js's own (see that file's
    // comment for the full rationale) — kept as a literal duplicate rather
    // than a shared helper, since the two providers otherwise share no code
    // and a shared key-format helper would be one more thing to keep in
    // sync across files that already agree by inspection.
    generateObjectKey({ recordingId, kind }) {
      const rand = crypto.randomUUID()
      return `interviews/${recordingId}/${kind}/${rand}.bin`
    },

    // Step 6 — upload completes (bytes durably written) BEFORE this
    // resolves; a thrown error here means recording.service.js's own
    // try/catch marks the recording FAILED, never UPLOADED. Checksum is
    // computed from OUR OWN bytes with SHA-256 (not trusted from R2's ETag,
    // which is only an MD5 of the raw bytes for a single-part PUT and is
    // not a value this codebase treats as authoritative anywhere else) —
    // identical semantics to memory-storage-provider.js, so
    // recording.service.js's checksum-verification code in
    // transcribeRecording() needs no provider-specific branching.
    async putObject(objectKey, bytes, { contentType } = {}) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
      const checksum = crypto.createHash('sha256').update(buf).digest('hex')
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket,
          Key: objectKey,
          Body: buf,
          ContentType: contentType || 'application/octet-stream',
          // No ACL is ever set — R2 buckets are private by default and
          // this code never requests public-read, satisfying Step 4/7/12's
          // "no public object URLs" requirement structurally, not just by
          // convention.
        }))
      } catch (err) {
        throw fail('storage-put-failed', `Failed to upload object to R2: ${err?.message || err}`, err)
      }
      return { objectKey, sizeBytes: buf.length, checksum }
    },

    // Step 6/8 — server-side only. Never exposed raw to a browser; the
    // ONLY client-facing read path is getSignedReadUrl() below. Used
    // internally by transcribeRecording() (needs real bytes to hand the
    // transcription provider) and by the real-R2 smoke test (Step 11).
    async getObject(objectKey) {
      let response
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }))
      } catch (err) {
        if (err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) {
          throw fail('object-not-found', `Object not found: ${objectKey}`, err)
        }
        throw fail('storage-get-failed', `Failed to read object from R2: ${err?.message || err}`, err)
      }
      const bytes = await streamToBuffer(response.Body)
      const checksum = crypto.createHash('sha256').update(bytes).digest('hex')
      return { bytes, contentType: response.ContentType || 'application/octet-stream', checksum }
    },

    async objectExists(objectKey) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey }))
        return true
      } catch (err) {
        if (err?.name === 'NotFound' || err?.$metadata?.httpStatusCode === 404) return false
        // A real failure to even ASK (network/auth/bucket problem) must
        // never be conflated with "confirmed absent" — Step 14: every
        // state transition must be honest, and treating a check failure as
        // "doesn't exist" could let deleteRecording() wrongly report a
        // clean deletion when it never actually confirmed anything.
        throw fail('storage-exists-check-failed', `Failed to check object existence in R2: ${err?.message || err}`, err)
      }
    },

    // Step 8 — deterministic, honest deletion. HeadObject FIRST (so
    // `deleted` reports whether the object genuinely existed, the same
    // semantics memory-storage-provider.js's Map.has()-before-delete
    // gives), THEN DeleteObjectCommand. If the delete call itself fails,
    // this throws rather than returning {deleted:true} — recording.
    // service.js's deleteRecording() has no catch around this call, so a
    // real failure here correctly prevents the recording from being marked
    // DELETED (Step 8: "Do NOT silently report successful deletion when an
    // object remains").
    async deleteObject(objectKey) {
      const existed = await this.objectExists(objectKey)
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }))
      } catch (err) {
        throw fail('storage-delete-failed', `Failed to delete object from R2: ${err?.message || err}`, err)
      }
      return { deleted: existed }
    },

    // Step 7 — the ONLY client-facing read capability this provider offers:
    // a real, short-lived, ownership-gated (by the CALLER — see
    // recording.service.js#getRecordingAccess, which only ever calls this
    // AFTER _requireOwnedRecording) presigned GET URL. expiresInSeconds is
    // always clamped to MAX_SIGNED_URL_TTL_SECONDS — a caller cannot mint a
    // longer-lived (or permanent) URL by passing a larger value.
    async getSignedReadUrl(objectKey, { expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS } = {}) {
      const ttl = Math.max(1, Math.min(Number(expiresInSeconds) || DEFAULT_SIGNED_URL_TTL_SECONDS, MAX_SIGNED_URL_TTL_SECONDS))
      let url
      try {
        url = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: objectKey }), { expiresIn: ttl })
      } catch (err) {
        throw fail('storage-signed-url-failed', `Failed to generate a signed read URL: ${err?.message || err}`, err)
      }
      return { url, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() }
    },
  }
}
