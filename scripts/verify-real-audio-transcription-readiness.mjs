#!/usr/bin/env node
// Phase E.1 — Step 8: REAL Phase D recording -> REAL AUDIO EXTRACTION ->
// REAL TRANSCRIPTION INPUT readiness proof.
//
// Chain actually exercised, end to end, mirroring scripts/verify-real-blob-
// upload-boundary.mjs's own discipline (same header conventions, same
// "what this proves / what this does not" split):
//   REAL BROWSER              -> real headless Chromium (Phase B/C/D's
//                                 pinned build)
//   REAL PHASE D RECORDING    -> the actual production
//                                 hooks/useMediaController.js#startRecording()
//                                 code, driven through the real
//                                 packages/ui/media/DeviceCheckPanel.jsx UI
//                                 on /mic-test (NOT a standalone probe —
//                                 this is the shipped feature)
//   REAL AUDIO EXTRACTION     -> the same hook's opt-in parallel audio-only
//                                 MediaRecorder (extractAudio: true),
//                                 producing a real, independent, non-empty
//                                 Blob (Phase E.1's own new capability)
//   REAL BYTES OUT OF BROWSER -> the identical fetch(blob:URL) ->
//                                 arrayBuffer() -> base64 -> Buffer
//                                 technique verify-real-blob-upload-
//                                 boundary.mjs already proved faithful
//   REAL TRANSCRIPTION INPUT  -> the actual, unmodified
//                                 recording.service.js#uploadRecording() +
//                                 #uploadAudioArtifact() methods, given the
//                                 REAL MemoryStorageProvider and a fake
//                                 interview-session repo (no MONGO_URL in
//                                 this sandbox)
//   REAL PROVIDER CALL        -> BLOCKED. No OPENAI_API_KEY exists in this
//                                 sandbox. This script attempts
//                                 transcribeRecording() and reports BLOCKED
//                                 rather than skipping silently or
//                                 fabricating a transcript.
//
// Run: node --import ./scripts/lib/register-at-alias.mjs scripts/verify-real-audio-transcription-readiness.mjs
import { chromium } from '@playwright/test'
import { RecordingService, toPublicRecordingView } from '../services/interview/recording.service.js'
import { RECORDING_STATUS, MAX_TRANSCRIBABLE_BYTES } from '../services/interview/recording-model.js'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

class FakeInterviewRepo {
  constructor(session) { this.session = session }
  async findById(id, userId) { return (id === this.session.id && userId === this.session.userId) ? this.session : null }
}
class InMemoryRecordingRepo {
  constructor() { this.docs = new Map(); this.seq = 0 }
  async create({ userId, ...data }) { const id = `real_${++this.seq}`; const doc = { ...data, id, userId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; this.docs.set(id, doc); return { ...doc } }
  async findById(id, userId) { const d = this.docs.get(id); return (d && d.userId === userId) ? { ...d } : null }
  async update(id, userId, patch) { const d = this.docs.get(id); if (!d || d.userId !== userId) return null; const u = { ...d, ...patch, updatedAt: new Date().toISOString() }; this.docs.set(id, u); return { ...u } }
}

async function main() {
  const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000'
  const browser = await chromium.launch({
    executablePath: '/opt/pw-browsers/chromium',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    const page = await browser.newPage()
    await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
    await page.goto(`${BASE_URL}/mic-test`, { waitUntil: 'domcontentloaded' })

    await page.getByTestId('device-check-start').click()
    await page.waitForFunction(() => document.querySelector('[data-testid="device-check-camera-status"]')?.textContent?.includes('Camera ready'), { timeout: 10000 })
    record('REAL BROWSER: a real fake-camera+mic stream was granted', true)

    // Drive the ACTUAL production extractAudio toggle + start/stop flow.
    await page.getByTestId('device-check-recording-extract-audio-toggle').check()
    await page.getByTestId('device-check-recording-start').click()
    await page.waitForFunction(() => document.querySelector('[data-testid="device-check-recording-status"]')?.textContent?.includes('RECORDING'), { timeout: 10000 })
    await page.waitForTimeout(2200)
    await page.getByTestId('device-check-recording-stop').click()
    await page.waitForFunction(() => document.querySelector('[data-testid="device-check-recording-status"]')?.textContent?.includes('Ready'), { timeout: 10000 })
    await page.waitForFunction(() => document.querySelector('[data-testid="device-check-recording-audio-meta"]')?.getAttribute('data-state') === 'ready', { timeout: 10000 })
    record('REAL PHASE D RECORDING + REAL AUDIO EXTRACTION: both the video recorder and the parallel audio-only recorder reached READY', true)

    const videoMeta = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="device-check-recording-meta"]')
      return { sizeBytes: Number(el.getAttribute('data-size-bytes')), mimeType: el.getAttribute('data-mime-type'), durationMs: Number(el.getAttribute('data-duration-ms')) }
    })
    const audioMeta = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="device-check-recording-audio-meta"]')
      return { sizeBytes: Number(el.getAttribute('data-size-bytes')), mimeType: el.getAttribute('data-mime-type'), blobUrl: el.getAttribute('data-blob-url') }
    })
    record('REAL AUDIO EXTRACTION: a real, non-empty, independent audio Blob was produced', audioMeta.sizeBytes > 0, JSON.stringify(audioMeta))
    record('REAL AUDIO EXTRACTION: the audio artifact is well within the 25MB transcription limit', audioMeta.sizeBytes < MAX_TRANSCRIBABLE_BYTES, `${audioMeta.sizeBytes} bytes`)

    // Pull the ACTUAL video AND audio Blob bytes out of the browser.
    async function extractBlob(selector) {
      const base64 = await page.evaluate(async (sel) => {
        const el = document.querySelector(sel)
        const src = sel.includes('audio') ? el.getAttribute('data-blob-url') : el.src
        const res = await fetch(src)
        const buf = await res.arrayBuffer()
        let binary = ''
        const bytes = new Uint8Array(buf)
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
        return btoa(binary)
      }, selector)
      return Buffer.from(base64, 'base64')
    }
    const realVideoBytes = await extractBlob('[data-testid="device-check-recording-video"]')
    const realAudioBytes = await extractBlob('[data-testid="device-check-recording-audio-meta"]')
    record('REAL BYTES OUT OF BROWSER: extracted video bytes match the browser-reported size', realVideoBytes.length === videoMeta.sizeBytes, `${realVideoBytes.length} vs ${videoMeta.sizeBytes}`)
    record('REAL BYTES OUT OF BROWSER: extracted audio bytes match the browser-reported size', realAudioBytes.length === audioMeta.sizeBytes, `${realAudioBytes.length} vs ${audioMeta.sizeBytes}`)

    await browser.close()

    // ---- REAL transcription-input boundary — the actual, unmodified
    // recording.service.js code (uploadRecording + uploadAudioArtifact) ----
    const USER = 'real_audio_readiness_user'
    const session = { id: 'real_session_e1', userId: USER }
    const svc = new RecordingService({
      recordingRepo: new InMemoryRecordingRepo(),
      interviewRepo: new FakeInterviewRepo(session),
      // Real default MemoryStorageProvider wiring, same as verify-real-blob-
      // upload-boundary.mjs's own deliberate choice for this one path.
    })
    const uploaded = await svc.uploadRecording({
      userId: USER, interviewSessionId: session.id, mode: 'camera_mic', compositionUsed: 'none',
      mimeType: videoMeta.mimeType, durationMs: videoMeta.durationMs, bytes: realVideoBytes, clientFilename: 'real-e1-recording.webm',
    })
    record('REAL TRANSCRIPTION INPUT: the real video Blob was accepted by the real recording.service.js', uploaded.status === RECORDING_STATUS.UPLOADED, uploaded.status)

    const withAudio = await svc.uploadAudioArtifact({
      userId: USER, recordingId: uploaded.id, mimeType: audioMeta.mimeType, durationMs: videoMeta.durationMs, bytes: realAudioBytes,
    })
    record('REAL TRANSCRIPTION INPUT: the real audio artifact was accepted by the real recording.service.js#uploadAudioArtifact()', !!withAudio.audio_artifact, JSON.stringify(toPublicRecordingView(withAudio).audio_artifact))
    record('REAL TRANSCRIPTION INPUT: the audio artifact\'s checksum was computed for real, from the real bytes', typeof withAudio.audio_artifact.checksum === 'string' && withAudio.audio_artifact.checksum.length === 64)
    record('REAL TRANSCRIPTION INPUT: the ORIGINAL video recording is unchanged after attaching the audio artifact', withAudio.storage_reference.object_key === uploaded.storage_reference.object_key && withAudio.recording_metadata.checksum === uploaded.recording_metadata.checksum)

    // ---- REAL transcription attempt — expected BLOCKED in this sandbox ----
    if (!process.env.OPENAI_API_KEY) {
      record('REAL PROVIDER transcription: BLOCKED — no OPENAI_API_KEY configured in this sandbox (not attempted, not fabricated)', false, 'BLOCKED (documented, not a failure of the implementation)')
    } else {
      try {
        const transcribed = await svc.transcribeRecording({ userId: USER, recordingId: withAudio.id, language: 'en' })
        record('REAL PROVIDER transcription: a live OpenAI transcription call succeeded using the AUDIO artifact', transcribed.status === RECORDING_STATUS.TRANSCRIBED, transcribed.status)
      } catch (e) {
        record('REAL PROVIDER transcription: attempted with a live key but failed', false, e.message)
      }
    }
  } finally {
    await browser.close().catch(() => {})
  }

  const failed = results.filter((r) => !r.pass)
  console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed (BLOCKED items count as not-passed by design) ===`)
  for (const r of results) if (!r.pass) console.log(`  - NOT PASSED: ${r.name}: ${r.detail || ''}`)
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exitCode = 2 })
