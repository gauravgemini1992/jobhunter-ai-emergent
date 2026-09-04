// Phase E — public surface of the object-storage abstraction. Callers
// should only ever import from here, never reach into
// memory-storage-provider.js/provider-factory.js directly (mirrors
// packages/media/index.js's re-export discipline).
export { getStorageProvider, createFreshMemoryStorageProviderForTests } from './provider-factory.js'
// Phase E.2 — exported for the opt-in real-R2 smoke test
// (scripts/verify-real-r2-storage.mjs) and for service-level tests that
// need to inject a REAL r2-provider instance under mocked env vars.
// Application code should still go through getStorageProvider() above.
export { createR2StorageProvider, MAX_SIGNED_URL_TTL_SECONDS } from './r2-provider.js'
