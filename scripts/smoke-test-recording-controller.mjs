// Phase D — Recording controller pure-logic smoke test.
//
// Node-only, DB-free, network-free — same discipline as
// scripts/smoke-test-media-controller.mjs. Most of Phase D's recording
// machinery genuinely needs a browser (MediaRecorder, canvas, real
// MediaStreamTrack objects) — see tests/e2e/recording.spec.js for that
// REAL BROWSER RECORDING VERIFIED coverage. What CAN be verified without a
// browser is buildRecordingComposition()'s §5 "verify required tracks exist
// BEFORE starting" gate: for all three recording modes, a missing required
// track must throw a typed 'missing-tracks' error immediately — before any
// MediaRecorder/canvas/DOM API is ever touched. That is exactly what this
// script proves, exercising the REAL exported function, not a re-implementation
// of its logic.
//
// Run: node scripts/smoke-test-recording-controller.mjs
// Exit code 0 = all checks passed, 1 = at least one failed.

import { createBrowserMediaController } from '../packages/media/browser-media-controller.js'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const controller = createBrowserMediaController()

// A fake "stream" shape sufficient for buildRecordingComposition's own track
// extraction (`.getAudioTracks()`/`.getVideoTracks()`) — deliberately NOT a
// real MediaStream (unavailable in plain Node), since these tests only need
// to prove the presence/absence CHECK, never the actual composition, which
// requires a real browser (see the file header).
function fakeStream({ video, audio } = {}) {
  return {
    getVideoTracks: () => (video ? [{ kind: 'video', readyState: 'live' }] : []),
    getAudioTracks: () => (audio ? [{ kind: 'audio', readyState: 'live' }] : []),
  }
}

function throwsMissingTracks(fn) {
  try {
    fn()
    return { threw: false }
  } catch (e) {
    return { threw: true, code: e?.code, userMessage: e?.userMessage }
  }
}

// ---- camera_mic mode ----
{
  const both = fakeStream({ video: true, audio: true })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'camera_mic', cameraMicStream: both, screenStream: null }))
  // camera_mic's success path performs NO composition (returns the existing
  // stream as-is — see buildRecordingComposition's own doc comment), so
  // unlike screen_mic/camera_screen_mic this genuinely doesn't touch any
  // browser-only API and is safe to assert fully in Node.
  record('camera_mic: camera+mic both present does not throw at all', r.threw === false, r.threw ? `unexpectedly threw ${JSON.stringify(r)}` : undefined)
}
{
  const cameraOnly = fakeStream({ video: true, audio: false })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'camera_mic', cameraMicStream: cameraOnly, screenStream: null }))
  record('camera_mic: missing mic throws a typed missing-tracks error', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
  record('camera_mic: missing-tracks error carries a human userMessage, never a raw code', r.threw && typeof r.userMessage === 'string' && r.userMessage.length > 10, JSON.stringify(r))
}
{
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'camera_mic', cameraMicStream: null, screenStream: null }))
  record('camera_mic: no stream at all throws a typed missing-tracks error, never a null-pointer crash', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
}

// ---- screen_mic mode ----
// NOTE: the "both required tracks present" success path for screen_mic and
// camera_screen_mic is NOT exercised here — it calls bundleTracks()/
// composeScreenAndCameraCanvas(), which construct a real `MediaStream` /
// `<canvas>`, neither of which exists in plain Node (confirmed: `typeof
// MediaStream === 'undefined'` here). Asserting anything about that path
// without a real DOM would either skip the real code or mask a genuine
// crash as a pass — see tests/e2e/recording.spec.js for the REAL BROWSER
// coverage of those success paths instead. Only the missing-tracks GATE
// (which returns before touching any browser API) is Node-safe, and that is
// exactly what's covered below for every mode.
{
  const cameraMic = fakeStream({ video: false, audio: true })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'screen_mic', cameraMicStream: cameraMic, screenStream: null }))
  record('screen_mic: missing screen share throws a typed missing-tracks error', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
}
{
  const screen = fakeStream({ video: true, audio: false })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'screen_mic', cameraMicStream: null, screenStream: screen }))
  record('screen_mic: missing mic throws a typed missing-tracks error', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
}

// ---- camera_screen_mic mode ----
{
  const cameraMic = fakeStream({ video: true, audio: true })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'camera_screen_mic', cameraMicStream: cameraMic, screenStream: null }))
  record('camera_screen_mic: missing screen share throws a typed missing-tracks error', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
}
{
  const cameraMicNoCam = fakeStream({ video: false, audio: true })
  const screen = fakeStream({ video: true, audio: false })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'camera_screen_mic', cameraMicStream: cameraMicNoCam, screenStream: screen }))
  record('camera_screen_mic: missing camera throws a typed missing-tracks error', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
}
{
  const cameraOnly = fakeStream({ video: true, audio: false })
  const screen = fakeStream({ video: true, audio: false })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'camera_screen_mic', cameraMicStream: cameraOnly, screenStream: screen }))
  record('camera_screen_mic: missing mic throws a typed missing-tracks error', r.threw && r.code === 'missing-tracks', JSON.stringify(r))
}

// ---- unknown mode ----
{
  const cameraMic = fakeStream({ video: true, audio: true })
  const r = throwsMissingTracks(() => controller.buildRecordingComposition({ mode: 'holographic_mic', cameraMicStream: cameraMic, screenStream: null }))
  record('an unrecognized mode throws a typed error rather than silently doing nothing', r.threw && r.code === 'unsupported', JSON.stringify(r))
}

// ---- RECORDING_MIME_CANDIDATES shape sanity (via getSupportedRecordingMimeType in a Node environment, where hasWindow() is false) ----
record('getSupportedRecordingMimeType() returns null outside a browser (never throws, never fakes support)', (() => {
  try { return controller.getSupportedRecordingMimeType() === null } catch { return false }
})())
record('isRecordingSupported() returns false outside a browser (never fakes support)', controller.isRecordingSupported() === false)

const failed = results.filter((r) => !r.pass)
console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed ===`)
if (failed.length) {
  console.log('FAILURES:')
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail || ''}`)
  process.exitCode = 1
} else {
  process.exitCode = 0
}
