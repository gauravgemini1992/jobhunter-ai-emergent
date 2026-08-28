// Phase 9 — Public video API surface. Keep this file tiny — it is the ONLY
// import path business code should use (mirrors packages/voice/index.js).

export { getVideoProvider, currentVideoProviderName, NULL_VIDEO_PROVIDER } from './provider-factory.js'
export { translateMediaError } from './browser-video-provider.js'
