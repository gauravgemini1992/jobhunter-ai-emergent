// Phase B — Media controller factory. Mirrors packages/video/provider-factory.js
// and packages/voice/provider-factory.js's established pattern exactly.
//
// Reads NEXT_PUBLIC_MEDIA_PROVIDER (default: 'browser'). Business code (
// hooks/useMediaController.js and anything built on it) must only ever
// import getMediaController() from this file, never couple to a specific
// controller's implementation — same discipline as the voice/video packages.

import { getBrowserMediaController } from './browser-media-controller.js'

const PROVIDER_REGISTRY = {
  browser: () => getBrowserMediaController(),
  // Future: a native/embedded provider (e.g. a desktop-agent bridge) would
  // register here. Not needed for Phase B — the browser IS the only
  // supported environment for the interview product today.
}

function currentProviderName() {
  const raw = (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_MEDIA_PROVIDER) || 'browser'
  return String(raw).toLowerCase()
}

export function getMediaController() {
  const name = currentProviderName()
  const factory = PROVIDER_REGISTRY[name] || PROVIDER_REGISTRY.browser
  return factory()
}

export function currentMediaProviderName() {
  return currentProviderName()
}

// Null-object interface so pages can render meaningful fallbacks even when
// the controller is unavailable (SSR, unsupported browser).
export const NULL_MEDIA_CONTROLLER = {
  name: 'none',
  capabilities: () => ({ provider: 'none', canGetMedia: false, canEnumerateDevices: false, canQueryPermissions: false, canShareScreen: false, canRecord: false, secureContext: false, free: true }),
  isSupported: () => false,
  queryPermission: async () => 'unavailable',
  watchPermission: () => ({ stop() {} }),
  requestAccess: async () => { const e = new Error('media-controller-unavailable'); e.code = 'unsupported'; e.userMessage = 'Camera/microphone access is not available in this environment.'; throw e },
  listDevices: async () => ({ cameras: [], microphones: [] }),
  stopStream() {},
  attachLevelMeter: () => ({ stop() {} }),
  watchTrackEnded: () => ({ stop() {} }),
  watchDeviceChange: () => ({ stop() {} }),
  requestScreenShare: async () => { const e = new Error('media-controller-unavailable'); e.code = 'unsupported'; e.userMessage = 'Screen sharing is not available in this environment.'; throw e },
  isRecordingSupported: () => false,
  getSupportedRecordingMimeType: () => null,
  createMediaRecorder: () => { const e = new Error('media-controller-unavailable'); e.code = 'unsupported'; e.userMessage = 'Recording is not available in this environment.'; throw e },
  bundleTracks: () => null,
  composeScreenAndCameraCanvas: () => { const e = new Error('media-controller-unavailable'); e.code = 'unsupported'; e.userMessage = 'Recording is not available in this environment.'; throw e },
  buildRecordingComposition: () => { const e = new Error('media-controller-unavailable'); e.code = 'unsupported'; e.userMessage = 'Recording is not available in this environment.'; throw e },
}
