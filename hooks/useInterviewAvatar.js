'use client'
// Part C — REAL-TIME AI INTERVIEWER AVATAR, frontend half.
//
// Owns the browser-side Simli WebRTC connection lifecycle ONLY. Everything
// about WHAT the interviewer says or WHEN comes from the server — see
// services/interview/interview.service.js's createAvatarSession()/
// prepareAvatarSpeech(): both source their inputs exclusively from the
// persisted session record (persona.character.id, current_question.question),
// never a parameter this file could influence. This hook:
//   1. mints a short-lived, browser-safe Simli session token via OUR OWN
//      server route (never talks to Simli's API directly, never sees
//      SIMLI_API_KEY — requirement 13),
//   2. drives the simli-client SDK's WebRTC connection with that token,
//   3. fetches already-synthesized interviewer speech audio from our own
//      server (already resolved TTS + resampled to Simli's required 16kHz —
//      see services/interview/avatar/simli-provider.js) and streams it into
//      the SDK.
//
// package.json pins simli-client to EXACTLY 3.0.1, not the newer 3.0.2 —
// deliberately, not an oversight. 3.0.2's published package is broken on
// any case-sensitive filesystem (Linux — i.e. this repo's real Next.js
// build, including Render's): its compiled dist/index.js does
// require("./Client") (capital C) but the file it ships is dist/client.js
// (lowercase), so `next build` fails with "Module not found: Can't resolve
// './Client'". Confirmed by downloading and diffing both published
// tarballs directly: the only other differences in 3.0.2 are an added
// listenToAudioElement() method and a private initializeAudioWorklet ->
// attachSourceToWorklet rename — neither used anywhere in this file — so
// 3.0.1 has the exact same public contract this file is written against,
// without the packaging bug. Re-check this the next time an upgrade is
// considered; don't just bump to "latest".
//
// Ground-truthed against the REAL published simli-client@3.0.1 package (its
// shipped dist/*.d.ts and compiled dist/Client.js, not assumed from memory
// or from a docs page, which can drift from what actually ships) on
// 2026-09-14:
//   - SimliClient's constructor takes POSITIONAL args:
//     (session_token, videoElement, audioElement, iceServers, logLevel?,
//      transport_mode?, signaling?, SimliWSURL?, audioBufferSize?).
//     transport_mode's compiled default is "p2p" (read directly out of the
//     compiled constructor, not just docs prose) — matching this feature's
//     server side, which mints a session_token + ICE servers via Simli's
//     REST API for a direct WebRTC connection, no LiveKit SFU/room server
//     of our own. Passed explicitly below anyway for clarity/future-proofing.
//   - Events (SimliClientEvents): start, stop, error(detail), ack,
//     connection_info(info), video_info(info), destination(info), speaking,
//     silent, unknown(message), startup_error(message).
//   - sendAudioData(Uint8Array) takes raw PCM16 bytes. There is no
//     documented chunk-size/pacing contract for THIS direction (the SDK's
//     own internal AudioWorklet buffering is for the opposite direction —
//     listenToMediastreamTrack()'s mic capture). Absent that contract, this
//     file paces sends at roughly real-time (20ms / 640-byte frames) as the
//     safest interpretation of a "realtime" API — flagged here as an
//     interpretation, not a verified Simli requirement.
//   - generateSimliSessionToken()/generateIceServers() (also exported by the
//     package) take an apiKey directly and are NEVER used here — that would
//     put SIMLI_API_KEY in the browser, violating requirement 13. The only
//     Simli credential this file ever touches is the short-lived
//     session_token + iceServers array our OWN server mints (POST
//     /api/interview/:id/avatar/session).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SimliClient, LogLevel } from 'simli-client'
import { getCharacterById } from '@/services/interview/interviewer-persona.js'

const PACE_CHUNK_BYTES = 640 // 20ms @ 16kHz mono 16-bit PCM (16000 * 2 * 0.02)
const PACE_CHUNK_MS = 20

// How long a connection may take, from asking our server for a session until the avatar service says it is
// up. A normal connection needs a few seconds. The interview page holds the first question back while the
// status is 'connecting' (so the face and the voice begin together), so a connection that never resolves
// would leave the candidate in silence; when this runs out the status becomes 'error', which is exactly what
// makes the page speak the question in the normal voice instead.
export const AVATAR_CONNECT_TIMEOUT_MS = 15_000
const CONNECT_TIMEOUT_MESSAGE = 'The interviewer avatar took too long to connect.'
// How many different problems one interview may report to our server (see `report` in the hook).
export const MAX_PROBLEM_REPORTS = 6

function base64ToUint8Array(base64) {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/**
 * @param {{ sessionId: string|undefined, avatarMeta: { available: boolean, character_id?: number, reason?: string, provider?: string }|null|undefined, connectTimeoutMs?: number }} params
 */
export function useInterviewAvatar({ sessionId, avatarMeta, connectTimeoutMs = AVATAR_CONNECT_TIMEOUT_MS } = {}) {
  const [supported, setSupported] = useState(false)
  // idle | connecting | ready | speaking | error
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState(null)

  const videoRef = useRef(null)
  const audioRef = useRef(null)
  const clientRef = useRef(null)
  const connectingRef = useRef(false)
  // True only while WE are closing the connection (disconnect(), unmount, page hide). A 'stop' that
  // arrives without this flag means the avatar service ended the stream by itself (session length or
  // idle limit reached, monthly cap, network loss), and the interview must then carry on with the
  // normal voice instead of going silent.
  const closingRef = useRef(false)
  // Guards an in-flight speakActiveQuestion() pacing loop so a second call
  // (e.g. two rapid question changes, or a manual "replay") never interleaves
  // audio chunks from two different utterances into the same connection.
  const speechTokenRef = useRef(0)
  // Every connection attempt gets a number. disconnect(), unmounting and the time limit move the counter on,
  // so an attempt still waiting on the network can tell it has been given up on and must not create a client
  // or change the status when its answer finally arrives.
  const attemptRef = useRef(0)
  const connectTimerRef = useRef(null)

  useEffect(() => {
    setSupported(typeof window !== 'undefined' && !!window.RTCPeerConnection)
  }, [])

  // This hook is the PAID Simli path only. When the session's avatar is the free in-house one
  // (provider 'internal' -- see hooks/useInternalAvatar.js) the browser draws it itself, so there is
  // nothing to connect to and `available` stays false: every Simli-specific branch in the
  // interview page stays inert and the browser's own voice speaks, exactly as without an avatar.
  const available = !!avatarMeta?.available && avatarMeta?.provider !== 'internal'
  // The interviewer's name for the caption under the face ("Amara O. is asking..."). Comes from the same
  // roster the server used to assign this session's interviewer, never from anything the client sends.
  const displayName = useMemo(
    () => (available && avatarMeta?.character_id ? getCharacterById(avatarMeta.character_id)?.displayName || null : null),
    [available, avatarMeta?.character_id],
  )

  const clearConnectTimer = useCallback(() => {
    if (connectTimerRef.current !== null) { clearTimeout(connectTimerRef.current); connectTimerRef.current = null }
  }, [])

  // Tells OUR server when the avatar fails on this side of the wire: a connection that never opened, a stream
  // that ended, speech that could not be fetched. Only the browser sees most of those, so without this the
  // server's log shows nothing for them and a failure on a candidate's screen could only be found by asking
  // them to open the browser console. Best effort and never throws; bounded: the same problem is reported
  // once, and an interview reports at most MAX_PROBLEM_REPORTS different ones. Nothing about the candidate
  // goes with it, only the stage, the error's own text and code.
  const reportedRef = useRef(new Set())
  const report = useCallback((stage, err) => {
    if (!sessionId) return
    const message = String(err?.message || err || '').slice(0, 300)
    const key = `${sessionId}|${stage}|${message}`
    if (reportedRef.current.has(key) || reportedRef.current.size >= MAX_PROBLEM_REPORTS) return
    reportedRef.current.add(key)
    try {
      const sent = fetch(`/api/interview/${sessionId}/avatar/report`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ stage, message, code: err?.code, status: err?.status }),
      })
      sent?.catch?.(() => {})
    } catch { /* best-effort */ }
  }, [sessionId])

  const teardownClient = useCallback(() => {
    closingRef.current = true
    clearConnectTimer()
    try { clientRef.current?.stop?.() } catch { /* best-effort */ }
    clientRef.current = null
  }, [clearConnectTimer])

  const disconnect = useCallback(() => {
    speechTokenRef.current += 1 // invalidate any in-flight speech loop
    attemptRef.current += 1     // and any connection attempt still waiting on the network
    teardownClient()
    connectingRef.current = false
    setStatus('idle')
  }, [teardownClient])

  const connect = useCallback(async () => {
    if (!supported || !available || !sessionId) return false
    if (connectingRef.current || clientRef.current) return true // already connecting/connected — idempotent
    if (!videoRef.current || !audioRef.current) return false
    connectingRef.current = true
    closingRef.current = false
    const attempt = ++attemptRef.current
    const abandoned = () => attemptRef.current !== attempt
    setStatus('connecting'); setError(null)

    // The time limit covers the WHOLE connection: our server's answer, the client starting, and the service
    // saying it is up (the 'start' event clears it). See AVATAR_CONNECT_TIMEOUT_MS.
    let giveUp
    const gaveUp = new Promise((resolve) => { giveUp = resolve })
    clearConnectTimer()
    connectTimerRef.current = setTimeout(() => {
      connectTimerRef.current = null
      if (abandoned()) return
      attemptRef.current += 1   // anything this attempt still receives is ignored
      connectingRef.current = false
      teardownClient()          // stops a half-open client; its 'stop' event is ours, not a problem
      const timeoutError = new Error(CONNECT_TIMEOUT_MESSAGE)
      setError(timeoutError)
      setStatus('error')
      report('connect', timeoutError)
      giveUp(false)
    }, connectTimeoutMs)

    const work = (async () => {
      const res = await fetch(`/api/interview/${sessionId}/avatar/session`, { method: 'POST' })
      const d = await res.json().catch(() => null)
      if (abandoned()) return false
      if (!res.ok) throw Object.assign(new Error(d?.error || 'Could not start the interviewer avatar.'), { code: d?.code, status: res.status })

      const client = new SimliClient(
        d.sessionToken,
        videoRef.current,
        audioRef.current,
        d.iceServers || [],
        LogLevel.ERROR,
        'p2p',
      )
      client.on('start', () => { clearConnectTimer(); setStatus((s) => (s === 'error' ? s : 'ready')) })
      client.on('speaking', () => setStatus((s) => (s === 'error' ? s : 'speaking')))
      client.on('silent', () => setStatus((s) => (s === 'error' ? s : 'ready')))
      client.on('stop', () => {
        // We closed it ourselves (leaving the page, ending the interview): that is not a problem.
        if (closingRef.current) { setStatus((s) => (s === 'error' ? s : 'idle')); return }
        // An older connection finishing after a newer one has already begun: not this one's business.
        if (clientRef.current !== client) return
        // The service ended the stream mid-interview: hand over to the normal voice (status 'error' is
        // what the interview page already treats as "avatar unavailable, speak the question normally").
        clearConnectTimer()
        clientRef.current = null
        const endedError = new Error('The interviewer avatar session ended.')
        setError(endedError)
        setStatus('error')
        report('runtime', endedError)
      })
      client.on('error', (detail) => {
        clearConnectTimer()
        const streamError = new Error(typeof detail === 'string' && detail ? detail : 'Interviewer avatar connection error.')
        setError(streamError)
        setStatus('error')
        report('runtime', streamError)
      })
      client.on('startup_error', (message) => {
        clearConnectTimer()
        const startError = new Error(typeof message === 'string' && message ? message : 'Interviewer avatar failed to start.')
        setError(startError)
        setStatus('error')
        report('connect', startError)
      })

      clientRef.current = client
      await client.start()
      // Given up on while it was starting: the teardown already stopped this client.
      return !abandoned()
    })()
    // Its failures are handled through the race below. This only keeps an attempt that already timed out
    // from reporting a late failure as an unhandled rejection.
    work.catch(() => {})

    try {
      return await Promise.race([work, gaveUp])
    } catch (e) {
      if (abandoned()) return false
      clearConnectTimer()
      setError(e)
      setStatus('error')
      report('connect', e)
      teardownClient()
      return false
    } finally {
      if (!abandoned()) connectingRef.current = false
    }
  }, [supported, available, sessionId, teardownClient, clearConnectTimer, connectTimeoutMs, report])

  // Fetches the already-decided interviewer speech from OUR server (never
  // accepts text as a parameter — see this file's header) and streams it
  // into the connected Simli client. A quiet, honest no-op if the client
  // isn't connected; never throws into the caller (same soft-fail spirit as
  // every other media hook in this codebase — a voice/avatar problem must
  // never block the interview itself).
  const speakActiveQuestion = useCallback(async () => {
    if (!clientRef.current || !sessionId) return false
    const myToken = ++speechTokenRef.current
    try {
      const res = await fetch(`/api/interview/${sessionId}/avatar/speech`, { method: 'POST' })
      const d = await res.json().catch(() => null)
      if (!res.ok) throw Object.assign(new Error(d?.error || 'Could not prepare interviewer speech.'), { code: d?.code, status: res.status })
      if (speechTokenRef.current !== myToken || !clientRef.current) return false // superseded or disconnected meanwhile

      const bytes = base64ToUint8Array(d.audioBase64)
      clientRef.current.ClearBuffer?.()
      for (let offset = 0; offset < bytes.length; offset += PACE_CHUNK_BYTES) {
        if (speechTokenRef.current !== myToken || !clientRef.current) return false
        clientRef.current.sendAudioData(bytes.subarray(offset, offset + PACE_CHUNK_BYTES))
        await new Promise((resolve) => setTimeout(resolve, PACE_CHUNK_MS))
      }
      return true
    } catch (e) {
      if (speechTokenRef.current === myToken) { setError(e); report('speech', e) }
      return false
    }
  }, [sessionId, report])

  // Sept 2026 fix: a candidate manually starting their answer (clicking the
  // mic) must stop the INTERVIEWER's voice regardless of which pipeline is
  // speaking — the pre-existing voice.cancelSpeak() call only ever covered
  // browser TTS. Without this, starting to talk while the avatar was still
  // mid-utterance left the avatar's audio playing under the candidate's own
  // recording (a real double-audio/no-interruption gap, found by code
  // review, not by a report). Reuses the exact same speechTokenRef
  // supersession mechanism speakActiveQuestion() already uses between
  // questions, plus the same ClearBuffer() call already used there before
  // starting a new utterance. Deliberately does NOT call disconnect() — an
  // interruption should not cost the rest of the interview a whole new,
  // separately-billed Simli session.
  const interrupt = useCallback(() => {
    speechTokenRef.current += 1
    try { clientRef.current?.ClearBuffer?.() } catch { /* best-effort */ }
  }, [])

  // Cleanup — never leave a Simli WebRTC connection open.
  useEffect(() => () => { speechTokenRef.current += 1; attemptRef.current += 1; teardownClient() }, [teardownClient])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onBeforeUnload = () => teardownClient()
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onBeforeUnload)
    }
  }, [teardownClient])

  return useMemo(() => ({
    supported, available, displayName, status, error,
    speaking: status === 'speaking',
    videoRef, audioRef,
    connect, disconnect, speakActiveQuestion, interrupt,
  }), [supported, available, displayName, status, error, connect, disconnect, speakActiveQuestion, interrupt])
}
