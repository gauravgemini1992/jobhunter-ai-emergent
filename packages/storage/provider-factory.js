// Phase E — provider-neutral object-storage registry, same pattern as
// services/ai/providers/index.js and packages/media/provider-factory.js:
// one place that picks a concrete implementation by env var, with a safe,
// honest fallback when nothing real is configured.
//
// STORAGE_PROVIDER is left unset in every environment today (dev, this
// sandbox, and — per the Phase D/E rules — production too, since no cloud
// storage account has been created). 'memory' is therefore always what
// actually runs right now. 's3'/'b2' remain named here ONLY so the
// registry shape is ready to receive a real adapter later without any
// caller code changing — selecting one today throws a clear
// 'storage-not-configured' error rather than pretending to talk to a cloud
// provider that was never wired up.
//
// Phase E.2 — 'r2' graduated from that same stub to a REAL implementation
// (r2-provider.js), per the Step 2 decision (S3-compatible API, zero
// egress — see the final report's cost analysis). It is real code, but it
// is not "live" anywhere: STORAGE_PROVIDER stays unset in this sandbox and
// in production today, so getStorageProvider() still returns the memory
// provider by default. Selecting r2 without real R2_* env vars throws
// immediately at construction (createR2StorageProvider's own config
// check) — the same honesty rule Phase D's testing was held to (never
// claim REAL BROWSER/REAL PROVIDER verification for something that was
// never actually exercised) extended to this provider: it is exercised for
// real only by the opt-in scripts/verify-real-r2-storage.mjs smoke test,
// gated on R2_SMOKE_TEST_ENABLED=true and real credentials (Step 11).
import { createMemoryStorageProvider } from './memory-storage-provider.js'
import { createR2StorageProvider } from './r2-provider.js'

let singleton = null

function notConfigured(name) {
  return () => {
    const e = new Error(`Storage provider "${name}" is not configured in this deployment. No cloud storage account exists yet — see the Phase E storage decision note. Falling back is not automatic; set STORAGE_PROVIDER=memory explicitly, or configure ${name} credentials before selecting it.`)
    e.code = 'storage-not-configured'
    throw e
  }
}

function buildUnconfiguredProvider(name) {
  const stub = notConfigured(name)
  return {
    providerName: name,
    generateObjectKey: stub, putObject: stub, getObject: stub,
    objectExists: stub, deleteObject: stub, getSignedReadUrl: stub,
  }
}

export function getStorageProvider() {
  const name = (process.env.STORAGE_PROVIDER || 'memory').toLowerCase()
  if (name === 'memory') {
    // Singleton so uploads and later reads within the same server process
    // see the same in-memory Map. A real adapter would not need this
    // (S3/R2/B2 clients are stateless and cheap to construct per call).
    if (!singleton) singleton = createMemoryStorageProvider()
    return singleton
  }
  if (name === 'r2') return createR2StorageProvider() // throws 'storage-not-configured' if R2_* env vars are absent — see that file's own header
  if (['s3', 'b2'].includes(name)) return buildUnconfiguredProvider(name)
  const e = new Error(`Unknown STORAGE_PROVIDER: ${name}`)
  e.code = 'unknown-storage-provider'
  throw e
}

// Test-only escape hatch — lets a test get a FRESH provider instance
// instead of the shared singleton, so tests never leak state into each
// other. Never used by application code.
export function createFreshMemoryStorageProviderForTests() {
  return createMemoryStorageProvider()
}
