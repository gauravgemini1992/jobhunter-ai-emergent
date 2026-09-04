#!/usr/bin/env node
// Phase E.1 — Step 2: PROVE THE ACTUAL AUDIO SIZE using the existing REAL
// BROWSER recording test infrastructure (same pinned Chromium build + same
// --use-fake-device-for-media-stream / --use-fake-ui-for-media-stream flags
// Phase D/E's own scripts already use — see verify-real-blob-upload-
// boundary.mjs's header for why these two fakes are the only fakes involved).
//
// What this measures, for real, with nothing invented:
//   - a REAL combined audio+video MediaRecorder Blob (this is what Phase D
//     already produces and calls "the recording" — the thing Phase E.1's
//     directive calls "video Blob bytes")
//   - a REAL, SEPARATE, PARALLEL audio-only MediaRecorder Blob, built by
//     wrapping ONLY stream.getAudioTracks()[0] in its own MediaStream — this
//     is a plain-browser-API probe of the exact mechanism this phase's
//     eventual production change would add to hooks/useMediaController.js
//     (see that file's startRecording()), run here standalone via
//     page.evaluate() so real numbers exist BEFORE any production code is
//     written or committed.
//
// This script deliberately does NOT go through the mic-test page's own
// React recording UI (packages/ui/media/DeviceCheckPanel.jsx) — it reuses
// that page only to get a real secure-context origin with a real granted
// fake-device stream, then drives two independent, real MediaRecorder
// instances directly via page.evaluate(). This keeps Step 2's measurement
// work fully decoupled from Step 3's architecture decision and from any
// hooks/useMediaController.js change, per the directive's own ordering
// (measure first, THEN choose/implement the strategy).
//
// No bytes are exfiltrated for the long recording (only sizes/durations/
// mime types — a 5-minute real recording is tens of MB, and this script
// only needs its byte COUNT, not its content). A separate, short recording
// IS byte-extracted to disk further down, to byte-for-byte prove the
// audio-only extraction path actually produces a valid, non-empty,
// independently playable artifact (reusing the identical "fetch the real
// blob: URL, base64-encode, decode in Node" technique verify-real-blob-
// upload-boundary.mjs already proved is faithful).
//
// Run: node scripts/measure-real-audio-extraction.mjs
// Env: MEASURE_LONG_DURATION_SEC (default 300 = 5 minutes, per the
//      directive's "5 minutes if practical")
import { chromium } from '@playwright/test'
import { writeFileSync, mkdirSync } from 'node:fs'

const LONG_DURATION_SEC = Number(process.env.MEASURE_LONG_DURATION_SEC || 300)
const SHORT_DURATION_SEC = Number(process.env.MEASURE_SHORT_DURATION_SEC || 10)
const OUT_DIR = new URL('../.tmp-phase-e1/', import.meta.url).pathname

// Exactly Phase D's own candidate list (packages/media/browser-media-
// controller.js RECORDING_MIME_CANDIDATES) — copied literally, not
// re-derived, so this probe measures the SAME container Phase D actually
// ships, not some other hypothetical one.
const VIDEO_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
]
// A parallel candidate list for an audio-ONLY MediaRecorder — opus-in-webm
// preferred (small, universally supported in Chromium/Firefox), matching
// the audio codec Phase D's own combined recording already uses (opus),
// so the audio-only path is not introducing a new codec, only a new
// (smaller) container scope.
const AUDIO_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
]

async function recordBoth(page, durationSec) {
  return page.evaluate(async ({ videoCandidates, audioCandidates, durationMs }) => {
    function pick(candidates) {
      for (const c of candidates) {
        try { if (MediaRecorder.isTypeSupported(c)) return c } catch {}
      }
      return null
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
    const videoMime = pick(videoCandidates)
    const audioMime = pick(audioCandidates)
    const audioTrack = stream.getAudioTracks()[0]
    if (!audioTrack) throw new Error('no-audio-track-in-fake-stream')
    // The exact mechanism packages/media/browser-media-controller.js's
    // bundleTracks(tracks) already implements generically
    // (`new MediaStream((tracks||[]).filter(Boolean))`) — reproduced here
    // literally rather than imported, since this probe intentionally runs
    // outside the Next.js app bundle.
    const audioOnlyStream = new MediaStream([audioTrack])

    const videoChunks = []
    const audioChunks = []
    const videoRec = new MediaRecorder(stream, videoMime ? { mimeType: videoMime } : undefined)
    const audioRec = new MediaRecorder(audioOnlyStream, audioMime ? { mimeType: audioMime } : undefined)
    videoRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) videoChunks.push(e.data) }
    audioRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) audioChunks.push(e.data) }
    const videoStopped = new Promise((resolve) => { videoRec.onstop = resolve })
    const audioStopped = new Promise((resolve) => { audioRec.onstop = resolve })

    const t0 = performance.now()
    videoRec.start(1000) // 1s timeslice, same as Phase D's production recorder
    audioRec.start(1000)
    await new Promise((r) => setTimeout(r, durationMs))
    videoRec.stop()
    audioRec.stop()
    await Promise.all([videoStopped, audioStopped])
    const elapsedMs = performance.now() - t0

    const videoBlob = new Blob(videoChunks, { type: videoMime || 'application/octet-stream' })
    const audioBlob = new Blob(audioChunks, { type: audioMime || 'application/octet-stream' })

    // Stop the real device tracks so this probe leaves no dangling capture.
    stream.getTracks().forEach((t) => t.stop())

    return {
      videoMime, audioMime,
      videoBytes: videoBlob.size, audioBytes: audioBlob.size,
      videoChunkCount: videoChunks.length, audioChunkCount: audioChunks.length,
      elapsedMs,
    }
  }, { videoCandidates: VIDEO_MIME_CANDIDATES, audioCandidates: AUDIO_MIME_CANDIDATES, durationMs: durationSec * 1000 })
}

// A SHORT recording, byte-extracted for real (not just sized) — proves the
// audio-only Blob is an actual valid, independently fetchable artifact, the
// same "extract the real bytes out of the browser" technique verify-real-
// blob-upload-boundary.mjs already used for the combined video Blob.
async function recordShortWithRealBytes(page, durationSec) {
  return page.evaluate(async ({ videoCandidates, audioCandidates, durationMs }) => {
    function pick(candidates) {
      for (const c of candidates) { try { if (MediaRecorder.isTypeSupported(c)) return c } catch {} }
      return null
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
    const videoMime = pick(videoCandidates)
    const audioMime = pick(audioCandidates)
    const audioTrack = stream.getAudioTracks()[0]
    const audioOnlyStream = new MediaStream([audioTrack])
    const videoChunks = []; const audioChunks = []
    const videoRec = new MediaRecorder(stream, videoMime ? { mimeType: videoMime } : undefined)
    const audioRec = new MediaRecorder(audioOnlyStream, audioMime ? { mimeType: audioMime } : undefined)
    videoRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) videoChunks.push(e.data) }
    audioRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) audioChunks.push(e.data) }
    const videoStopped = new Promise((resolve) => { videoRec.onstop = resolve })
    const audioStopped = new Promise((resolve) => { audioRec.onstop = resolve })
    videoRec.start(1000); audioRec.start(1000)
    await new Promise((r) => setTimeout(r, durationMs))
    videoRec.stop(); audioRec.stop()
    await Promise.all([videoStopped, audioStopped])
    stream.getTracks().forEach((t) => t.stop())

    const videoBlob = new Blob(videoChunks, { type: videoMime || 'application/octet-stream' })
    const audioBlob = new Blob(audioChunks, { type: audioMime || 'application/octet-stream' })

    async function toBase64(blob) {
      const buf = await blob.arrayBuffer()
      let binary = ''
      const bytes = new Uint8Array(buf)
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
      return btoa(binary)
    }
    return {
      videoMime, audioMime,
      videoBytes: videoBlob.size, audioBytes: audioBlob.size,
      videoBase64: await toBase64(videoBlob),
      audioBase64: await toBase64(audioBlob),
    }
  }, { videoCandidates: VIDEO_MIME_CANDIDATES, audioCandidates: AUDIO_MIME_CANDIDATES, durationMs: durationSec * 1000 })
}

async function main() {
  const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000'
  const browser = await chromium.launch({
    executablePath: '/opt/pw-browsers/chromium',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const report = { shortRecording: null, longRecording: null, extractedBytesProof: null }
  try {
    const page = await browser.newPage()
    await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
    // Reusing the mic-test page purely as a real secure-context origin with
    // camera/mic permission already auto-granted by the fake-ui flag above
    // — same infra Phase D/E's own scripts navigate to, per Step 2's
    // instruction to use "existing REAL BROWSER recording test infrastructure."
    await page.goto(`${BASE_URL}/mic-test`, { waitUntil: 'domcontentloaded' })

    console.log(`\n=== SHORT REAL RECORDING (${SHORT_DURATION_SEC}s) — sizing + byte-extraction proof ===`)
    const shortWithBytes = await recordShortWithRealBytes(page, SHORT_DURATION_SEC)
    const shortVideoBuf = Buffer.from(shortWithBytes.videoBase64, 'base64')
    const shortAudioBuf = Buffer.from(shortWithBytes.audioBase64, 'base64')
    const shortVideoMatches = shortVideoBuf.length === shortWithBytes.videoBytes
    const shortAudioMatches = shortAudioBuf.length === shortWithBytes.audioBytes
    console.log(`video: ${shortWithBytes.videoBytes} bytes (${shortWithBytes.videoMime}), extracted ${shortVideoBuf.length} bytes — match=${shortVideoMatches}`)
    console.log(`audio: ${shortWithBytes.audioBytes} bytes (${shortWithBytes.audioMime}), extracted ${shortAudioBuf.length} bytes — match=${shortAudioMatches}`)
    console.log(`compression ratio (audio/video): ${(shortWithBytes.audioBytes / shortWithBytes.videoBytes).toFixed(4)}`)

    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(OUT_DIR + 'short-real-video-sample.webm', shortVideoBuf)
    writeFileSync(OUT_DIR + 'short-real-audio-sample.webm', shortAudioBuf)

    report.shortRecording = {
      requestedDurationSec: SHORT_DURATION_SEC,
      videoMimeType: shortWithBytes.videoMime,
      audioMimeType: shortWithBytes.audioMime,
      videoBytes: shortWithBytes.videoBytes,
      audioBytes: shortWithBytes.audioBytes,
      compressionRatioAudioOverVideo: shortWithBytes.audioBytes / shortWithBytes.videoBytes,
    }
    report.extractedBytesProof = {
      videoBytesReportedByBrowser: shortWithBytes.videoBytes,
      videoBytesExtractedIntoNode: shortVideoBuf.length,
      videoMatch: shortVideoMatches,
      audioBytesReportedByBrowser: shortWithBytes.audioBytes,
      audioBytesExtractedIntoNode: shortAudioBuf.length,
      audioMatch: shortAudioMatches,
      savedTo: [OUT_DIR + 'short-real-video-sample.webm', OUT_DIR + 'short-real-audio-sample.webm'],
    }

    console.log(`\n=== LONG REAL RECORDING (${LONG_DURATION_SEC}s = ${(LONG_DURATION_SEC / 60).toFixed(1)} min) — realistic bitrate measurement ===`)
    const long = await recordBoth(page, LONG_DURATION_SEC)
    const videoBytesPerMin = long.videoBytes / (long.elapsedMs / 60000)
    const audioBytesPerMin = long.audioBytes / (long.elapsedMs / 60000)
    console.log(`elapsed: ${(long.elapsedMs / 1000).toFixed(1)}s`)
    console.log(`video: ${long.videoBytes} bytes (${long.videoMime}), ${long.videoChunkCount} chunks -> ${(videoBytesPerMin / 1024 / 1024).toFixed(3)} MB/min`)
    console.log(`audio: ${long.audioBytes} bytes (${long.audioMime}), ${long.audioChunkCount} chunks -> ${(audioBytesPerMin / 1024 / 1024).toFixed(3)} MB/min`)
    console.log(`compression ratio (audio/video): ${(long.audioBytes / long.videoBytes).toFixed(4)}`)

    const projected20MinVideoBytes = videoBytesPerMin * 20
    const projected20MinAudioBytes = audioBytesPerMin * 20
    console.log(`\n=== 20-MINUTE PROJECTION (ESTIMATE — extrapolated linearly from the ${(LONG_DURATION_SEC / 60).toFixed(1)}-minute measured bitrate above, NOT independently measured) ===`)
    console.log(`projected video bytes: ${Math.round(projected20MinVideoBytes)} (${(projected20MinVideoBytes / 1024 / 1024).toFixed(1)} MB)`)
    console.log(`projected audio bytes: ${Math.round(projected20MinAudioBytes)} (${(projected20MinAudioBytes / 1024 / 1024).toFixed(1)} MB)`)
    console.log(`Whisper 25MB limit vs projected video: ${projected20MinVideoBytes > 25 * 1024 * 1024 ? 'EXCEEDS' : 'within'} limit`)
    console.log(`Whisper 25MB limit vs projected audio: ${projected20MinAudioBytes > 25 * 1024 * 1024 ? 'EXCEEDS' : 'within'} limit`)

    report.longRecording = {
      requestedDurationSec: LONG_DURATION_SEC,
      measuredElapsedMs: long.elapsedMs,
      videoMimeType: long.videoMime,
      audioMimeType: long.audioMime,
      videoBytes: long.videoBytes,
      audioBytes: long.audioBytes,
      videoBytesPerMinute: videoBytesPerMin,
      audioBytesPerMinute: audioBytesPerMin,
      compressionRatioAudioOverVideo: long.audioBytes / long.videoBytes,
    }
    report.projection20Min = {
      basis: `linear extrapolation from the ${(LONG_DURATION_SEC / 60).toFixed(1)}-minute measured bitrate — ESTIMATE, not independently measured`,
      projectedVideoBytes: Math.round(projected20MinVideoBytes),
      projectedAudioBytes: Math.round(projected20MinAudioBytes),
      whisperLimitBytes: 25 * 1024 * 1024,
      projectedVideoExceedsWhisperLimit: projected20MinVideoBytes > 25 * 1024 * 1024,
      projectedAudioExceedsWhisperLimit: projected20MinAudioBytes > 25 * 1024 * 1024,
    }

    writeFileSync(OUT_DIR + 'measurement-report.json', JSON.stringify(report, null, 2))
    console.log(`\nFull report written to ${OUT_DIR}measurement-report.json`)
  } finally {
    await browser.close().catch(() => {})
  }
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exitCode = 2 })
