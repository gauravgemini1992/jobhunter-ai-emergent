'use client'
// Phase F.1 — Canonical Interview Media Integration.
//
// Thin, upload-aware wrapper around the already-proven, already-tested
// hooks/useMediaController.js (Phases B–E.1), giving the canonical
// /interview page exactly the four operations it needs to record a
// video-mode session and hand the finished artifacts to the already-proven,
// already-tested services/interview/recording.service.js upload routes:
//
//   requestAndStart({ interviewSessionId })  → opens a SECOND, independent
//     camera+mic MediaStream (via useMediaController's own requestAccess())
//     and starts a real MediaRecorder (mode: camera_mic) plus a parallel,
//     independent audio-only extraction. Deliberately independent of
//     hooks/useNovaVideo.js's own preview stream — see this repo's Phase F.1
//     plan for why (useNovaVideo/browser-video-provider.js/
//     NovaVideoPresence.jsx are never modified or shared with this hook).
//   setMuted(muted)                          → mutes/unmutes THIS hook's own
//     tracks directly (there is no pause API on useMediaController — muting
//     via track.enabled is its own documented, watcher-safe pattern; see
//     that file's header).
//   stopAndFinalize()                        → stops the recorder(s) and
//     resolves once the underlying hook has genuinely finished producing a
//     Blob (RecordingState.READY) or given up (RecordingState.ERROR) for
//     both the video and (if used) the parallel audio-only artifact.
//   uploadArtifacts(finalized, opts)          → uploads the finalized video
//     (and, if present, audio) Blob through the EXISTING, unmodified
//     provider-neutral routes (/interview/recordings/upload,
//     /interview/recordings/:id/audio) — never a new upload path, never a
//     new storage provider, and MemoryStorageProvider stays the default
//     (STORAGE_PROVIDER is never read or set here). Retries the whole
//     attempt once on failure (withOneRetry(), below) before giving up.
//     Sept 2026 Section 4 fix: once the video (and any audio artifact)
//     upload succeeds, this also fires the EXISTING, already-tested
//     POST /interview/recordings/:id/transcribe route (see
//     triggerTranscription() below) — previously implemented server-side
//     but never called from anywhere in the product. That call is
//     deliberately fire-and-forget: transcribing a multi-minute recording
//     can take a while, and it must never delay uploadArtifacts()'s own
//     resolution or hold this hook's camera/mic hardware open a moment
//     longer than the upload itself needs (see releaseStream()/reset()
//     below). app/(dashboard)/interview/page.jsx's FinalReport polls the
//     recording's own GET route independently to pick up the result.
//   reset()                                  → releases this hook's own
//     stream AND clears its recording state (revokes the Blob URL). Used by
//     the interview page's restart() for hygiene, and after a SUCCESSFUL
//     upload, where nothing is left worth preserving. restart() is never
//     reachable while a recording could be active (see the Phase F.1 plan's
//     call-site analysis), so this is never an emergency teardown.
//   releaseStream()                          → releases ONLY the camera/mic
//     hardware (same privacy guarantee as reset() — never leave the light
//     on), WITHOUT revoking the Blob URL or clearing recording state. Used
//     when uploadArtifacts() ultimately fails even after its retry: the
//     candidate's only copy of the recording must not be destroyed by a
//     network hiccup (Sept 2026 production-readiness audit finding #23).
//
// SAFETY / SCOPE (Phase F.1, user-confirmed):
//   - Recording only ever starts when the interview page explicitly calls
//     requestAndStart() — that happens only in videoMode. Audio/text-mode
//     interviews never call any function in this file.
//   - No fake/mock recording: every Blob here comes from a real
//     getUserMedia() stream and a real MediaRecorder, via the same,
//     unmodified packages/media/browser-media-controller.js Phase D/E.1
//     code already covered by scripts/smoke-test-recording-service.mjs and
//     the media-controller/recording-controller/recording-model test suites.
//   - Upload failures are ALWAYS soft: they are reported back to the caller
//     (so the page can show a toast) but never thrown into the interview's
//     own completion flow — a broken recording upload must never prevent a
//     candidate from finishing or seeing their interview report.
//   - This file never talks to Mongo, never reads/sets STORAGE_PROVIDER or
//     any R2_* variable, and never constructs a storage provider directly —
//     it only calls the existing authenticated fetch() routes, which already
//     enforce ownership and ignore any client-supplied userId
//     (services/interview/recording.service.js never reads req.body.userId).

import { useCallback, useRef } from 'react'
import { useMediaController, RECORDING_MODES, RecordingState } from '@/hooks/useMediaController'

// How long stopAndFinalize() will wait for MediaRecorder's real `onstop` to
// fire and produce a Blob before giving up. Generous relative to real
// measured finalize latency (near-instant in practice — onstop fires as soon
// as the browser flushes the final chunk) but bounded so a pathological
// browser/tab-state can never hang the interview-completion flow forever.
const FINALIZE_POLL_MS = 50
const FINALIZE_TIMEOUT_MS = 8000

// Sept 2026 production-readiness audit finding #23 ("failure/retry on
// upload failure"): a transient network blip during upload used to be
// indistinguishable from a permanent failure — one attempt, then the
// caller (app/(dashboard)/interview/page.jsx's complete()) unconditionally
// called reset(), which revokes the Blob URL this function needs to retry.
// A single automatic retry after a short delay covers the common transient
// case with zero new UI. Exported (not just a local constant) so the delay
// is directly visible to, and overridable by,
// tests/interview/interview-recording-upload.mjs without needing to
// re-derive it.
export const UPLOAD_RETRY_DELAY_MS = 2000

const TERMINAL_STATES = new Set([RecordingState.READY, RecordingState.ERROR, RecordingState.IDLE])

async function postMultipart(url, fields) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue
    form.append(key, value)
  }
  const res = await fetch(url, { method: 'POST', body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data?.error || `upload failed (${res.status})`)
    err.code = data?.code || 'upload-failed'
    err.status = res.status
    throw err
  }
  return data
}

// Runs `fn` once; on failure, waits `delayMs` and runs it exactly once more
// before giving up. Deliberately generic and dependency-free (no React, no
// hook state) so it is directly unit-testable in plain Node — see the file
// header note on UPLOAD_RETRY_DELAY_MS. The final error is annotated with
// `retried: true` and `firstError` so a caller/log can tell "failed twice"
// apart from "failed once, no retry attempted."
export async function withOneRetry(fn, { delayMs = UPLOAD_RETRY_DELAY_MS } = {}) {
  try {
    return await fn()
  } catch (firstErr) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    try {
      return await fn()
    } catch (secondErr) {
      if (secondErr && typeof secondErr === 'object') {
        secondErr.retried = true
        secondErr.firstError = firstErr
      }
      throw secondErr
    }
  }
}

// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 4 — the
// server-side transcription pipeline (services/interview/transcription.
// service.js + recordingService.transcribeRecording(), already fully
// implemented and covered by scripts/smoke-test-recording-service.mjs) was
// reachable only by a direct API call; nothing in the actual product ever
// triggered it, leaving it permanently dormant. This fires it automatically
// once a video recording finishes uploading, through the SAME existing,
// unmodified route and the SAME existing OpenAI-backed provider (no new AI
// provider, no config change — transcription.service.js already forces the
// 'openai' provider regardless of DEFAULT_AI_PROVIDER). Deliberately
// fire-and-forget: never awaited by performUpload() below, so a slow
// transcription (a real Whisper call on a multi-minute recording) can never
// delay this hook's own upload resolution or the camera/mic hardware release
// that follows it. Any failure (rate limit, oversized artifact, provider
// error, an already-transcribed recording from a prior attempt) is swallowed
// here exactly like every other soft-failure in this file — the recording
// itself is already safely uploaded either way, and this is best-effort
// enrichment on top, not a required step.
function triggerTranscription(recordingId) {
  if (!recordingId) return
  fetch(`/api/interview/recordings/${recordingId}/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  }).catch(() => {})
}

// The actual upload attempt — extracted as a plain function (no useCallback,
// no closure over hook state) so withOneRetry() above can call it twice
// without any React involvement, and so it too is directly unit-testable
// (exported for exactly that reason — see
// tests/interview/interview-recording-upload.mjs). Reads
// finalized.video.blobUrl fresh on every call (never revoked between
// attempts — see uploadArtifacts() below), so a retry re-fetches the same
// still-valid Blob rather than reusing a cached read.
export async function performUpload(finalized, { interviewSessionId, endedEarlyReason } = {}) {
  const videoBlob = await fetch(finalized.video.blobUrl).then((r) => r.blob())
  const uploaded = await postMultipart('/api/interview/recordings/upload', {
    file: new File([videoBlob], 'interview-recording', { type: finalized.video.mimeType || videoBlob.type }),
    interviewSessionId,
    mode: RECORDING_MODES.CAMERA_MIC,
    compositionUsed: finalized.video.compositionUsed,
    mimeType: finalized.video.mimeType || videoBlob.type,
    durationMs: finalized.video.durationMs,
    endedEarlyReason: endedEarlyReason || finalized.video.endedEarlyReason,
  })

  let audioUploaded = null
  if (finalized.audio?.state === RecordingState.READY && finalized.audio.blobUrl) {
    try {
      const audioBlob = await fetch(finalized.audio.blobUrl).then((r) => r.blob())
      audioUploaded = await postMultipart(`/api/interview/recordings/${uploaded.id}/audio`, {
        file: new File([audioBlob], 'interview-audio', { type: finalized.audio.mimeType || audioBlob.type }),
        mimeType: finalized.audio.mimeType || audioBlob.type,
        durationMs: finalized.video.durationMs,
      })
    } catch (audioErr) {
      // The audio artifact is additive — a failure here never undoes or
      // blocks the already-successful video upload (mirrors
      // useMediaController's own "audio extraction never affects the video
      // recording" discipline). Never retried on its own: the video is
      // already safely uploaded, so there is no data-loss risk left to
      // justify retrying just the additive audio artifact.
      // transcribeRecording() already falls back to the raw video bytes when
      // no audio artifact is attached, so a failed audio upload is never a
      // reason to skip transcription too.
      triggerTranscription(uploaded.id)
      return { ok: true, recording: uploaded, audio: null, audioError: audioErr }
    }
  }
  triggerTranscription((audioUploaded || uploaded).id)
  return { ok: true, recording: audioUploaded || uploaded, audio: audioUploaded }
}

export function useInterviewRecording() {
  const media = useMediaController()

  // Kept in sync on every render so the polling loop in stopAndFinalize()
  // (which runs outside of React's render cycle) can read the LATEST
  // recording state without a stale closure.
  const recordingRef = useRef(media.recording)
  recordingRef.current = media.recording

  const streamRef = useRef(media.stream)
  streamRef.current = media.stream

  // Returns true on success, false on ANY failure (permission denied, no
  // device, unsupported browser, recorder start failure). Callers must
  // treat false as "continue the interview without recording" — never as a
  // reason to block or fail the interview itself.
  const requestAndStart = useCallback(async () => {
    try {
      await media.requestAccess({ video: true, audio: true })
      await media.startRecording(RECORDING_MODES.CAMERA_MIC, { extractAudio: true })
      return true
    } catch (e) {
      return false
    }
  }, [media])

  // Mutes/unmutes this hook's OWN stream directly. Safe to call even if no
  // recording ever started (stream is null → no-op).
  const setMuted = useCallback((muted) => {
    const stream = streamRef.current
    if (!stream) return
    stream.getTracks().forEach((t) => { t.enabled = !muted })
  }, [])

  // Stops the recorder(s) and waits for real finalization. Resolves with a
  // snapshot of the finalized artifacts (never rejects — a finalize failure
  // is reported via `ok: false` / `error`, not a thrown exception, so callers
  // never need a try/catch around this to keep the interview moving).
  const stopAndFinalize = useCallback(() => {
    const startingState = recordingRef.current
    if (!startingState || startingState.state === RecordingState.IDLE) {
      return Promise.resolve({ ok: false, reason: 'not-recording', video: null, audio: null })
    }

    media.stopRecording()

    return new Promise((resolve) => {
      const startedAt = Date.now()
      const check = () => {
        const r = recordingRef.current
        const videoTerminal = TERMINAL_STATES.has(r.state)
        // Audio extraction is only "in play" if it was ever started
        // (mimeType gets set once startAudioExtraction() runs); if it was
        // never used, treat it as trivially done.
        const audioInPlay = r.audio?.mimeType != null
        const audioTerminal = !audioInPlay || TERMINAL_STATES.has(r.audio.state)
        const timedOut = Date.now() - startedAt > FINALIZE_TIMEOUT_MS

        if ((videoTerminal && audioTerminal) || timedOut) {
          resolve({
            ok: r.state === RecordingState.READY,
            timedOut: timedOut && !(videoTerminal && audioTerminal),
            video: {
              state: r.state,
              blobUrl: r.blobUrl,
              mimeType: r.mimeType,
              durationMs: r.durationMs,
              compositionUsed: r.compositionUsed,
              endedEarlyReason: r.endedEarlyReason,
              error: r.error,
            },
            audio: audioInPlay ? {
              state: r.audio.state,
              blobUrl: r.audio.blobUrl,
              mimeType: r.audio.mimeType,
              error: r.audio.error,
            } : null,
          })
          return
        }
        setTimeout(check, FINALIZE_POLL_MS)
      }
      check()
    })
  }, [media])

  // Uploads a finalized snapshot (as returned by stopAndFinalize()) through
  // the EXISTING recording.service.js routes. Never throws — every failure
  // is captured on the returned result so the caller can show a soft
  // warning without disrupting the interview-completion flow. Retries the
  // whole attempt (video + audio) exactly once on failure via withOneRetry()
  // — see that function and UPLOAD_RETRY_DELAY_MS above for why.
  const uploadArtifacts = useCallback(async (finalized, { interviewSessionId, endedEarlyReason } = {}) => {
    if (!finalized?.ok || !finalized.video?.blobUrl) {
      return { ok: false, reason: 'no-finalized-video' }
    }
    try {
      return await withOneRetry(() => performUpload(finalized, { interviewSessionId, endedEarlyReason }))
    } catch (e) {
      return { ok: false, error: e, retried: !!e?.retried }
    }
  }, [])

  // Releases this hook's own stream/recording state — the FULL cleanup.
  // Used by the interview page's restart() (never reachable mid-recording —
  // see the Phase F.1 plan) for hygiene, and after a SUCCESSFUL upload,
  // where there is nothing left worth preserving.
  const reset = useCallback(() => {
    media.stop()
    media.resetRecording()
  }, [media])

  // Sept 2026 production-readiness audit finding #23: releases only the
  // camera/mic HARDWARE (media.stop() — same privacy guarantee as reset(),
  // never leave the light on) without touching recording state or revoking
  // the Blob URL. Used when an upload ultimately fails (after the automatic
  // retry above): the candidate's only copy of the recording must not be
  // destroyed by a network hiccup that today has no retry-button/UI path,
  // even though the hardware itself must still be released immediately.
  const releaseStream = useCallback(() => {
    media.stop()
  }, [media])

  return {
    active: !!media.stream,
    recording: media.recording,
    requestAndStart,
    setMuted,
    stopAndFinalize,
    uploadArtifacts,
    reset,
    releaseStream,
  }
}
