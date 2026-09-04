// Phase B — Public Media Controller API surface. Keep this file tiny — it is
// the ONLY import path business code should use (mirrors packages/voice/
// index.js and packages/video/index.js).

export { getMediaController, currentMediaProviderName, NULL_MEDIA_CONTROLLER } from './provider-factory.js'
export { translateMediaError, classifyMediaError, translateScreenShareError, classifyScreenShareError, AUDIO_MIME_CANDIDATES } from './browser-media-controller.js'
