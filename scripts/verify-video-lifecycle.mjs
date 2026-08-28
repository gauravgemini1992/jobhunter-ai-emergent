#!/usr/bin/env node
// Phase 9 — Video Interview: real-code lifecycle verification.
//
// WHY THIS EXISTS INSTEAD OF A PLAYWRIGHT E2E TEST (same reasoning, and same
// fallback pattern, as scripts/verify-voice-lifecycle.mjs from Phase 8):
// a headless browser in this sandbox cannot reach a localhost dev server
// this same session started, so the natural "drive a real browser against
// `next dev`" approach for camera/mic UX is not runnable here. On top of
// that constraint, NO environment — here or in ordinary CI — has real
// camera/mic hardware for getUserMedia to actually exercise, so even a
// working Playwright setup would still need to fake the MediaDevices API at
// some layer. A real Playwright spec (tests/e2e/video-presence.spec.js) is
// still checked in for a normal dev/CI environment, using Playwright's own
// browser-context camera/mic fake-device flags.
//
// This script mounts the REAL, unmodified hooks/useNovaVideo.js in jsdom
// with a controllable fake navigator.mediaDevices, and exercises the
// permission-granted/denied, device-switch, network online/offline, and
// cleanup-stops-every-track scenarios from the Phase 9 test plan against
// the actual production hook logic — not a reimplementation of it.
//
// Run with: node scripts/verify-video-lifecycle.mjs
import { JSDOM } from 'jsdom'
import * as esbuild from 'esbuild'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

// ---- 1. jsdom environment (same setup as verify-voice-lifecycle.mjs) ----
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
const { window } = dom
global.window = window
global.document = window.document
Object.defineProperty(global, 'navigator', { value: window.navigator, configurable: true, writable: true })
global.HTMLElement = window.HTMLElement
global.Element = window.Element
global.Node = window.Node
global.Event = window.Event
global.IS_REACT_ACT_ENVIRONMENT = true
global.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0)
global.cancelAnimationFrame = (id) => clearTimeout(id)
if (!window.requestAnimationFrame) window.requestAnimationFrame = global.requestAnimationFrame
if (!window.cancelAnimationFrame) window.cancelAnimationFrame = global.cancelAnimationFrame

// ---- 2. Fake MediaDevices / AudioContext (window AND global) ----
window.__videoTest = {
  nextError: null,
  devices: [],
  lastConstraints: null,
  reset() { this.nextError = null; this.devices = []; this.lastConstraints = null },
}

function makeTrack(kind) {
  return {
    kind,
    enabled: true,
    stopped: false,
    stop() { this.stopped = true; this.enabled = false },
  }
}

window.navigator.mediaDevices = {
  async getUserMedia(constraints) {
    window.__videoTest.lastConstraints = constraints
    if (window.__videoTest.nextError) {
      const spec = window.__videoTest.nextError
      window.__videoTest.nextError = null
      const e = new Error(spec.message || spec.name)
      e.name = spec.name
      throw e
    }
    const tracks = []
    if (constraints.video) tracks.push(makeTrack('video'))
    if (constraints.audio) tracks.push(makeTrack('audio'))
    return {
      getTracks: () => tracks,
      getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
      getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    }
  },
  async enumerateDevices() { return window.__videoTest.devices || [] },
}
global.navigator.mediaDevices = window.navigator.mediaDevices

window.AudioContext = class FakeAudioContext {
  createMediaStreamSource() { return { connect() {}, disconnect() {} } }
  createAnalyser() {
    return {
      fftSize: 512,
      frequencyBinCount: 256,
      getByteTimeDomainData(arr) { arr.fill(128) },
      connect() {}, disconnect() {},
    }
  }
  close() { return Promise.resolve() }
}
global.AudioContext = window.AudioContext

// navigator.permissions.query is intentionally left UNDEFINED here — jsdom
// doesn't implement it either, and the hook must degrade to 'unknown'
// rather than throwing (verified implicitly: every scenario below mounts
// successfully with no permissions.query present).

// ---- 3. Bundle the real production hook with esbuild (react kept external) ----
const tmpDir = path.join(repoRoot, '.tmp-test-bundles')
fs.mkdirSync(tmpDir, { recursive: true })
const outfile = path.join(tmpDir, `video-lifecycle-harness-${Date.now()}.mjs`)
await esbuild.build({
  entryPoints: [path.join(repoRoot, 'tests/video-lifecycle/harness.jsx')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client'],
  alias: { '@': repoRoot },
  logLevel: 'warning',
})

try {
  const { run } = await import(pathToFileURL(outfile).href)
  const result = await run()
  console.log(JSON.stringify(result, null, 2))

  let failures = 0
  function assert(cond, label) {
    if (!cond) { failures++; console.error(`FAIL: ${label}`) }
    else console.log(`ok — ${label}`)
  }

  // Scenario 1 — grant both
  assert(result.grantBoth.streamActive, 'granting camera+mic produces an active preview stream')
  assert(result.grantBoth.cameraOn === true && result.grantBoth.micOn === true, 'camera and mic tracks start enabled after a successful grant')
  assert(result.grantBoth.permissionCamera === 'granted' && result.grantBoth.permissionMicrophone === 'granted', 'permission state reflects the successful grant')
  assert(!result.grantBoth.error, 'no error is set after a successful grant')

  // Scenario 2 — camera denied
  assert(result.denyCamera.threw, 'requestAccess() rejects when getUserMedia denies permission (callers can catch and show the consent gate error state)')
  assert(!result.denyCamera.streamActive, 'no stream exists after a denied grant')
  assert(result.denyCamera.permissionCamera === 'denied', 'permission state flips to denied on NotAllowedError')
  assert(result.denyCamera.errorCode === 'NotAllowedError', 'the hook surfaces the real error code for the UI to translate into a human message')

  // Scenario 3 — both denied
  assert(result.denyBoth.permissionCamera === 'denied' && result.denyBoth.permissionMicrophone === 'denied', 'both permissions flip to denied when the combined request is denied')

  // Scenario 4 — toggle camera/mic without tearing down the stream
  assert(result.toggle.cameraOnAfterToggle === false, 'toggleCamera() flips cameraOn off')
  assert(result.toggle.micOnAfterToggle === false, 'toggleMic() flips micOn off')
  assert(result.toggle.streamStillActive, 'toggling camera/mic does NOT tear down the underlying preview stream (mute is a track-enabled flip, not a stream restart)')
  assert(result.toggle.liveTrackEnabledMatchesState, 'the actual MediaStreamTrack.enabled flags match the hook’s cameraOn/micOn state after toggling')

  // Scenario 5 — device switch
  assert(result.deviceSwitch.firstRequestHadNoExplicitDevice, 'the initial grant does not pin a specific camera deviceId (uses the OS/browser default)')
  assert(result.deviceSwitch.secondRequestUsedNewDevice, 'selecting a different camera re-requests getUserMedia with that exact deviceId')
  assert(result.deviceSwitch.streamStillActiveAfterSwitch, 'switching devices leaves a live stream in place (no dangling null state)')

  // Scenario 6 — network status
  assert(result.network.initiallyOnline === true, 'online defaults to true on mount (navigator.onLine)')
  assert(result.network.afterOffline === false, 'the offline browser event flips online to false')
  assert(result.network.afterOnline === true, 'the online browser event flips it back to true (reconnect is observable)')

  // Scenario 7 — cleanup (the privacy-critical one: camera light must turn off)
  assert(result.cleanupStopsTracks.allTracksStopped, 'unmounting the hook stops EVERY live track — the camera/mic indicator light in a real browser must turn off')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll video-lifecycle verification assertions passed.')
} finally {
  fs.rm(outfile, { force: true }, () => {})
}
