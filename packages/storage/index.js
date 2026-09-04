// Phase E — public surface of the object-storage abstraction. Callers
// should only ever import from here, never reach into
// memory-storage-provider.js/provider-factory.js directly (mirrors
// packages/media/index.js's re-export discipline).
export { getStorageProvider, createFreshMemoryStorageProviderForTests } from './provider-factory.js'
