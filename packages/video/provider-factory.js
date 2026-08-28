// Phase 9 — Video provider factory. Mirrors packages/voice/provider-factory.js.
//
// Reads NEXT_PUBLIC_VIDEO_PROVIDER (default: 'browser'). Business code
// (hooks/useNovaVideo.js and anything built on it) must only ever import
// getVideoProvider() from this file, never couple to a specific provider's
// API surface -- same discipline as the voice package.

import { getBrowserVideoProvider } from './browser-video-provider.js'

const PROVIDER_REGISTRY = {
  browser: () => getBrowserVideoProvider(),
  // Future (Phase 9.5+, only after the recording/storage decisions in
  // video-session-model.js's describeFutureVideoInterviewSessionShape() are
  // actually made): a provider that also supports MediaRecorder + upload
  // would register here, e.g.:
  // recorded: () => getRecordedVideoProvider(),
}

function currentProviderName() {
  const raw = (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_VIDEO_PROVIDER) || 'browser'
  return String(raw).toLowerCase()
}

export function getVideoProvider() {
  const name = currentProviderName()
  const factory = PROVIDER_REGISTRY[name] || PROVIDER_REGISTRY.browser
  return factory()
}

export function currentVideoProviderName() {
  return currentProviderName()
}

// Null-object interface so pages can render meaningful fallbacks even when
// the provider is unavailable (SSR, unsupported browser).
export const NULL_VIDEO_PROVIDER = {
  name: 'none',
  capabilities: () => ({ provider: 'none', canGetMedia: false, canEnumerateDevices: false, secureContext: false, free: true }),
  isSupported: () => false,
  requestAccess: async () => { const e = new Error('video-provider-unavailable'); e.code = 'unsupported'; e.userMessage = 'Camera/microphone access is not available in this environment.'; throw e },
  listDevices: async () => ({ cameras: [], microphones: [] }),
  stopStream() {},
  attachLevelMeter: () => ({ stop() {} }),
}
