#!/usr/bin/env node
// Sept 2026 production-readiness audit — regression test for finding #23
// ("failure/retry on upload failure"): a transient network blip during
// interview-recording upload used to be indistinguishable from a permanent
// one — a single attempt, then app/(dashboard)/interview/page.jsx's
// complete() unconditionally called recording.reset() in a .finally(),
// which revokes the Blob URL the (now-failed) upload would have needed to
// retry. Net effect: any upload hiccup permanently destroyed the
// candidate's only copy of their interview recording, with just a toast.
//
// The fix (hooks/useInterviewRecording.js):
//   - uploadArtifacts() now retries the whole attempt once via a new,
//     dependency-free withOneRetry() helper before giving up.
//   - page.jsx now only calls the full reset() (hardware release + Blob
//     revocation) on a SUCCESSFUL upload. On failure, it calls the new
//     releaseStream() (hardware release only — same privacy guarantee,
//     never leave the camera light on) and deliberately leaves the Blob
//     URL / recording state untouched.
//
// This file proves the retry mechanism and the upload-attempt shape
// directly — withOneRetry() and performUpload() are both plain,
// dependency-free functions (no React, no hook state), exported from
// hooks/useInterviewRecording.js specifically so they're testable here
// without a browser or a React render tree. The page.jsx outcome-based
// cleanup itself (reset() vs releaseStream()) is a thin, one-line-per-branch
// wiring change best exercised by a real browser — see
// tests/e2e/interview-recording-integration.spec.js (self-skips in this
// sandbox: no CLERK_TESTING_TOKEN — see that file's own header).
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/interview/interview-recording-upload.mjs

import { withOneRetry, performUpload, UPLOAD_RETRY_DELAY_MS } from '../../hooks/useInterviewRecording.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ---------------- Section 1: withOneRetry() in isolation ----------------
async function section1() {
  console.log('\n-- Section 1: withOneRetry() --')

  // 1) Succeeds first try -> resolves immediately, called exactly once.
  let calls = 0
  const result1 = await withOneRetry(async () => { calls++; return 'ok-first-try' }, { delayMs: 5 })
  assert(result1 === 'ok-first-try', 'a function that succeeds on the first call resolves with its value')
  assert(calls === 1, 'a function that succeeds on the first call is invoked exactly once (no wasted retry)')

  // 2) Fails once, then succeeds -> resolves with the retry's value, called
  //    exactly twice, with the real delay actually elapsing in between.
  calls = 0
  const start = Date.now()
  const result2 = await withOneRetry(async () => {
    calls++
    if (calls === 1) throw new Error('transient failure')
    return 'ok-on-retry'
  }, { delayMs: 30 })
  const elapsed = Date.now() - start
  assert(result2 === 'ok-on-retry', 'a function that fails once then succeeds resolves with the retry\'s value')
  assert(calls === 2, 'a function that fails once then succeeds is invoked exactly twice')
  assert(elapsed >= 25, `the retry actually waits ~delayMs before trying again (waited ${elapsed}ms for a 30ms delay)`)

  // 3) Fails twice -> rejects with the SECOND error, annotated so a caller
  //    can tell "failed twice" apart from "failed once, no retry attempted."
  calls = 0
  let threw = null
  try {
    await withOneRetry(async () => {
      calls++
      throw new Error(`failure #${calls}`)
    }, { delayMs: 5 })
  } catch (e) { threw = e }
  assert(calls === 2, 'a function that always fails is invoked exactly twice (one retry, then give up)')
  assert(threw?.message === 'failure #2', 'the rejection is the SECOND attempt\'s error, not the first')
  assert(threw?.retried === true, 'the final error is annotated retried:true so a caller can distinguish it from a non-retried failure')
  assert(threw?.firstError?.message === 'failure #1', 'the final error carries the first attempt\'s error too, for diagnostics')

  assert(UPLOAD_RETRY_DELAY_MS > 0 && Number.isFinite(UPLOAD_RETRY_DELAY_MS), 'UPLOAD_RETRY_DELAY_MS (the real, production delay) is a sane positive number')
}

// ---------------- Section 2: performUpload() + withOneRetry() together --
// Fakes global.fetch to control both the blob: URL reads (the recorded
// artifacts) and the real upload POSTs, proving the RETRY genuinely
// re-attempts the real network call — not just a re-read of the local Blob.
function fakeVideoBlob() { return { type: 'video/webm', size: 1234 } }
function fakeAudioBlob() { return { type: 'audio/webm', size: 567 } }

async function section2() {
  console.log('\n-- Section 2: performUpload() + withOneRetry() (faked network) --')
  const originalFetch = global.fetch

  const finalizedVideoOnly = {
    ok: true,
    video: { blobUrl: 'blob:video-1', mimeType: 'video/webm', durationMs: 42000, compositionUsed: false, endedEarlyReason: null },
    audio: null,
  }

  // 2a) Upload fails once (simulated network blip), succeeds on retry ->
  //     overall result ok:true, and the REAL upload endpoint was hit twice.
  {
    let uploadPostCalls = 0
    global.fetch = async (url) => {
      if (url === 'blob:video-1') return { blob: async () => fakeVideoBlob() }
      if (url === '/api/interview/recordings/upload') {
        uploadPostCalls++
        if (uploadPostCalls === 1) return { ok: false, status: 503, json: async () => ({ error: 'temporarily unavailable' }) }
        return { ok: true, status: 200, json: async () => ({ id: 'rec-1' }) }
      }
      throw new Error(`unexpected fetch: ${url}`)
    }
    const result = await withOneRetry(() => performUpload(finalizedVideoOnly, { interviewSessionId: 'sess-1' }), { delayMs: 10 })
    assert(result.ok === true && result.recording?.id === 'rec-1', '2a: a video upload that fails once then succeeds on retry reports ok:true with the real uploaded record')
    assert(uploadPostCalls === 2, '2a: the retry actually re-POSTs to the real upload endpoint (not just re-reading the local Blob) — called exactly twice')
  }

  // 2b) Upload fails BOTH times -> rejects, annotated retried:true, and the
  //     caller (uploadArtifacts' own try/catch, exercised via the same
  //     shape here) would report {ok:false, retried:true} — never a false
  //     success, and never silently swallowed.
  {
    let uploadPostCalls = 0
    global.fetch = async (url) => {
      if (url === 'blob:video-1') return { blob: async () => fakeVideoBlob() }
      if (url === '/api/interview/recordings/upload') { uploadPostCalls++; return { ok: false, status: 500, json: async () => ({ error: 'server error' }) } }
      throw new Error(`unexpected fetch: ${url}`)
    }
    let threw = null
    try { await withOneRetry(() => performUpload(finalizedVideoOnly, { interviewSessionId: 'sess-1' }), { delayMs: 10 }) }
    catch (e) { threw = e }
    assert(threw != null, '2b: an upload that fails on both attempts rejects rather than reporting a false success')
    assert(threw?.retried === true, '2b: the final rejection is annotated retried:true — this is what page.jsx uses to decide releaseStream() vs reset()')
    assert(uploadPostCalls === 2, '2b: exactly 2 real upload attempts were made — one initial + one retry, never a silent extra retry loop')
  }

  // 2c) Video succeeds; a present audio artifact fails to upload -> the
  //     audio failure is SOFT (does not undo/retry the already-successful
  //     video upload) — this behavior predates this fix and must not
  //     regress from the refactor into performUpload().
  {
    const finalizedWithAudio = {
      ok: true,
      video: { blobUrl: 'blob:video-2', mimeType: 'video/webm', durationMs: 10000, compositionUsed: false, endedEarlyReason: null },
      audio: { state: 'ready', blobUrl: 'blob:audio-2', mimeType: 'audio/webm' },
    }
    global.fetch = async (url) => {
      if (url === 'blob:video-2') return { blob: async () => fakeVideoBlob() }
      if (url === 'blob:audio-2') return { blob: async () => fakeAudioBlob() }
      if (url === '/api/interview/recordings/upload') return { ok: true, status: 200, json: async () => ({ id: 'rec-2' }) }
      if (url === '/api/interview/recordings/rec-2/audio') return { ok: false, status: 500, json: async () => ({ error: 'audio upload failed' }) }
      throw new Error(`unexpected fetch: ${url}`)
    }
    // Import RecordingState indirectly via the audio.state string 'ready' —
    // performUpload only compares against RecordingState.READY, so this
    // must match that constant's real value for the audio branch to engage.
    const { RecordingState } = await import('../../hooks/useMediaController.js')
    finalizedWithAudio.audio.state = RecordingState.READY
    const result = await performUpload(finalizedWithAudio, { interviewSessionId: 'sess-2' })
    assert(result.ok === true && result.recording?.id === 'rec-2', '2c: video upload success is preserved even when the additive audio upload fails')
    assert(result.audio === null && result.audioError != null, '2c: a failed audio upload is reported as audio:null + audioError, never thrown into the overall result')
  }

  global.fetch = originalFetch
}

// ---------------- Section 3: automatic transcription trigger ------------
// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 4:
// services/interview/transcription.service.js + recordingService.
// transcribeRecording() (already fully implemented, already covered by
// scripts/smoke-test-recording-service.mjs, and already reachable via the
// existing POST /interview/recordings/:id/transcribe route) was never
// called from anywhere in the actual product — a genuinely dormant
// capability. performUpload() now fires that EXISTING route automatically
// once the video (and any audio artifact) upload succeeds. These tests
// prove that trigger fires in exactly the right cases, targets the right
// recording id, and — critically — can never affect uploadArtifacts()'s own
// success/failure result even when transcription itself fails, since a
// candidate's interview report must never be held hostage to a transcript.
async function section3() {
  console.log('\n-- Section 3: automatic transcription trigger (Section 4 fix) --')
  const originalFetch = global.fetch

  // 3a) Video-only upload succeeds -> the existing transcribe route is
  //     called exactly once, against the just-uploaded recording's real id,
  //     as a real POST (not e.g. a GET or a differently-shaped call).
  {
    const finalized = {
      ok: true,
      video: { blobUrl: 'blob:video-3a', mimeType: 'video/webm', durationMs: 15000, compositionUsed: false, endedEarlyReason: null },
      audio: null,
    }
    const transcribeCalls = []
    global.fetch = async (url, opts) => {
      if (url === 'blob:video-3a') return { blob: async () => fakeVideoBlob() }
      if (url === '/api/interview/recordings/upload') return { ok: true, status: 200, json: async () => ({ id: 'rec-3a' }) }
      if (url === '/api/interview/recordings/rec-3a/transcribe') { transcribeCalls.push({ url, method: opts?.method }); return { ok: true, status: 200, json: async () => ({ id: 'rec-3a', status: 'TRANSCRIBING' }) } }
      throw new Error(`unexpected fetch: ${url}`)
    }
    const result = await performUpload(finalized, { interviewSessionId: 'sess-3a' })
    assert(result.ok === true, '3a: the upload itself still succeeds')
    assert(transcribeCalls.length === 1, `3a: the transcribe route is called exactly once after a successful video-only upload (got ${transcribeCalls.length})`)
    assert(transcribeCalls[0]?.method === 'POST', '3a: the transcribe call is a real POST')
  }

  // 3b) Video + audio both succeed -> transcribe is still called exactly
  //     ONCE (never once per artifact), against the shared recording id both
  //     uploads report.
  {
    const finalized = {
      ok: true,
      video: { blobUrl: 'blob:video-3b', mimeType: 'video/webm', durationMs: 15000, compositionUsed: false, endedEarlyReason: null },
      audio: { state: (await import('../../hooks/useMediaController.js')).RecordingState.READY, blobUrl: 'blob:audio-3b', mimeType: 'audio/webm' },
    }
    const transcribeCalls = []
    global.fetch = async (url) => {
      if (url === 'blob:video-3b') return { blob: async () => fakeVideoBlob() }
      if (url === 'blob:audio-3b') return { blob: async () => fakeAudioBlob() }
      if (url === '/api/interview/recordings/upload') return { ok: true, status: 200, json: async () => ({ id: 'rec-3b' }) }
      if (url === '/api/interview/recordings/rec-3b/audio') return { ok: true, status: 200, json: async () => ({ id: 'rec-3b' }) }
      if (url === '/api/interview/recordings/rec-3b/transcribe') { transcribeCalls.push(url); return { ok: true, status: 200, json: async () => ({}) } }
      throw new Error(`unexpected fetch: ${url}`)
    }
    const result = await performUpload(finalized, { interviewSessionId: 'sess-3b' })
    assert(result.ok === true && result.audio != null, '3b: both video and audio uploads succeed')
    assert(transcribeCalls.length === 1, `3b: transcribe fires exactly once (not once per artifact) even when both video and audio uploaded (got ${transcribeCalls.length})`)
  }

  // 3c) Video succeeds but the additive audio upload fails -> transcribe
  //     STILL fires against the video's id. transcribeRecording() already
  //     falls back to the raw video bytes when no audio artifact is
  //     attached, so a failed audio upload is never a reason to leave
  //     transcription dormant too.
  {
    const finalized = {
      ok: true,
      video: { blobUrl: 'blob:video-3c', mimeType: 'video/webm', durationMs: 15000, compositionUsed: false, endedEarlyReason: null },
      audio: { state: (await import('../../hooks/useMediaController.js')).RecordingState.READY, blobUrl: 'blob:audio-3c', mimeType: 'audio/webm' },
    }
    const transcribeCalls = []
    global.fetch = async (url) => {
      if (url === 'blob:video-3c') return { blob: async () => fakeVideoBlob() }
      if (url === 'blob:audio-3c') return { blob: async () => fakeAudioBlob() }
      if (url === '/api/interview/recordings/upload') return { ok: true, status: 200, json: async () => ({ id: 'rec-3c' }) }
      if (url === '/api/interview/recordings/rec-3c/audio') return { ok: false, status: 500, json: async () => ({ error: 'audio upload failed' }) }
      if (url === '/api/interview/recordings/rec-3c/transcribe') { transcribeCalls.push(url); return { ok: true, status: 200, json: async () => ({}) } }
      throw new Error(`unexpected fetch: ${url}`)
    }
    const result = await performUpload(finalized, { interviewSessionId: 'sess-3c' })
    assert(result.ok === true && result.audio === null, '3c: the video upload result is unaffected by the failed audio artifact (unchanged from Section 2c)')
    assert(transcribeCalls.length === 1, `3c: transcribe still fires using the video recording's id even though the additive audio upload failed (got ${transcribeCalls.length})`)
  }

  // 3d) The video upload itself fails on both attempts (withOneRetry gives
  //     up) -> no recording was ever created, so transcribe must NEVER
  //     fire. Extends Section 2b's exact scenario with the new assertion.
  {
    const finalized = {
      ok: true,
      video: { blobUrl: 'blob:video-3d', mimeType: 'video/webm', durationMs: 15000, compositionUsed: false, endedEarlyReason: null },
      audio: null,
    }
    const transcribeCalls = []
    global.fetch = async (url) => {
      if (url === 'blob:video-3d') return { blob: async () => fakeVideoBlob() }
      if (url === '/api/interview/recordings/upload') return { ok: false, status: 500, json: async () => ({ error: 'server error' }) }
      if (String(url).includes('/transcribe')) transcribeCalls.push(url)
      throw new Error(`unexpected fetch: ${url}`)
    }
    let threw = null
    try { await withOneRetry(() => performUpload(finalized, { interviewSessionId: 'sess-3d' }), { delayMs: 5 }) }
    catch (e) { threw = e }
    assert(threw != null, '3d: the upload still fails end-to-end (unchanged from Section 2b)')
    assert(transcribeCalls.length === 0, `3d: transcribe is NEVER called when no recording was ever successfully created (got ${transcribeCalls.length})`)
  }

  // 3e) The transcribe call itself fails (simulated network error) -> this
  //     must NEVER surface as a failure of the upload it rides on. A
  //     candidate's interview report and saved recording must never be put
  //     at risk by a transcription hiccup — the whole point of firing it
  //     fire-and-forget rather than awaiting it.
  {
    const finalized = {
      ok: true,
      video: { blobUrl: 'blob:video-3e', mimeType: 'video/webm', durationMs: 15000, compositionUsed: false, endedEarlyReason: null },
      audio: null,
    }
    global.fetch = async (url) => {
      if (url === 'blob:video-3e') return { blob: async () => fakeVideoBlob() }
      if (url === '/api/interview/recordings/upload') return { ok: true, status: 200, json: async () => ({ id: 'rec-3e' }) }
      if (url === '/api/interview/recordings/rec-3e/transcribe') throw new Error('simulated network failure calling transcribe')
      throw new Error(`unexpected fetch: ${url}`)
    }
    let threw = null
    let result = null
    try { result = await performUpload(finalized, { interviewSessionId: 'sess-3e' }) }
    catch (e) { threw = e }
    assert(threw === null, '3e: performUpload() never throws because the (unawaited) transcribe call failed')
    assert(result?.ok === true && result?.recording?.id === 'rec-3e', '3e: the upload result is reported as a full success regardless of the transcribe failure')

    // Give the fire-and-forget transcribe call's own rejection a tick to
    // settle so its .catch(() => {}) runs before this process's normal exit
    // — proves it is truly swallowed, never an unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  global.fetch = originalFetch
}

async function run() {
  await section1()
  await section2()
  await section3()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll interview-recording-upload assertions passed.')
}

process.on('unhandledRejection', (err) => {
  failures++
  console.error(`FAIL: unhandled promise rejection — the Section 4 transcription trigger must always be caught internally: ${err?.message || err}`)
})

run()
