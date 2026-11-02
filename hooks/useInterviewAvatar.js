'use client'
// Part C — REAL-TIME AI INTERVIEWER AVATAR, frontend half.
//
// Owns the browser-side Simli WebRTC connection AND the interviewer's voice queue. Everything about WHAT the interviewer
// says or WHEN comes from the server — see services/interview/interview.service.js's createAvatarSession()/
// prepareAvatarSpeech(): both source their inputs exclusively from the persisted session record (persona.character.id,
// current_question.question) and from the server's own fixed wording pools (services/interview/opening.js), never from a
// parameter this file could influence. This hook:
//   1. mints a short-lived, browser-safe Simli session token via OUR OWN server route (never talks to Simli's API
//      directly, never sees SIMLI_API_KEY — requirement 13),
//   2. drives the simli-client SDK's WebRTC connection with that token,
//   3. fetches already-synthesized interviewer speech from our own server (already resolved TTS + resampled to Simli's
//      required 16kHz — see services/interview/avatar/simli-provider.js) and hands it to the SDK at speaking pace
//      (lib/interview/speech-pacer.js).
//
// What it says, and how it sounds like a conversation rather than a recording:
//   - A line is fetched in PARTS (services/interview/avatar/speech-parts.js cuts it at sentence ends): the first part is
//     asked for alone, and when it comes back it says how many there are, so the rest are asked for together at once.
//     The first words start as soon as the first part is ready instead of when the whole question is. That first part is
//     asked for the moment the line is queued, so while "mm-hm, thank you" is still being spoken the question's first
//     words are already on their way.
//   - Lines are QUEUED: the quick acknowledgement ("mm-hm, thank you") the moment an answer is sent, then the question. They
//     follow each other on one clock, with a short natural gap after an acknowledgement. There is no spoken "give me a moment"
//     any more: it was what made the call feel like a queue. The acknowledgement is fetched ahead of time (prefetchAck), so it
//     is ready the instant the answer ends; its bank (plain, for a long answer, for "I'm not sure") is chosen by the shape of
//     the answer, and a bank that was not fetched ahead is never waited for: the plain one is used instead.
//   - Anything that interrupts (the candidate starts talking, asks to hear the question again, the interview moves on)
//     starts a new "epoch": the queue is emptied, what is still being fetched is cancelled, and the picture service is
//     told to drop the sound it has not played yet. An old line can never talk over a new one.
//   - If the question could not be spoken (or only part of it), `speechProblem` says so, and the page shows the question
//     as text so the candidate is never left without it.
//   - A few numbers about what the browser actually did (did the picture play at the wide size, did the sound start, did
//     the mouth move) go to the server once or twice per interview (stage 'health'), so a problem on a candidate's screen
//     can be read from the server's log.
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
//     silent, unknown(message), startup_error(message). 'start' comes with the first drawn frame.
//   - sendAudioData(Uint8Array) takes raw PCM16 bytes (16 kHz, mono) over the service's websocket and THROWS when that
//     socket is not open. Simli documents the contract (https://docs.simli.com/api-reference/audio-info): chunks of
//     about 6000 bytes work well and always whole samples; its own client's AudioWorklet (audioBufferSize 3000 samples,
//     listenToMediastreamTrack()) sends exactly 6000-byte messages. The sound is therefore handed over in 6000-byte
//     pieces at speaking pace, a quarter of a second ahead of the clock (speech-pacer.js, LEAD_MS); the earlier
//     20 ms / 640-byte pieces a tenth of a second ahead left the buffer thin whenever the page was busy. ClearBuffer()
//     drops whatever the service has been given and not yet played. NOT SEEN FROM HERE (no live Simli session is
//     available to the build): how much sound the service accepts ahead of its speaking clock, and how quickly
//     ClearBuffer() silences what it holds when the candidate presses mute or talks over the interviewer. So the lead is
//     kept short on purpose, so that little is left to drop, and it is a setting to prove on a live call, not a fact
//     (docs/interview-realism.md, "What only a live session can show").
//   - generateSimliSessionToken()/generateIceServers() (also exported by the
//     package) take an apiKey directly and are NEVER used here — that would
//     put SIMLI_API_KEY in the browser, violating requirement 13. The only
//     Simli credential this file ever touches is the short-lived
//     session_token + iceServers array our OWN server mints (POST
//     /api/interview/:id/avatar/session).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SimliClient, LogLevel } from 'simli-client'
import { getCharacterById } from '@/services/interview/interviewer-persona.js'
import { createPacer } from '@/lib/interview/speech-pacer.js'

// How long a connection may take, from asking our server for a session until the avatar service says it is
// up. A normal connection needs a few seconds. The interview page holds the first question back while the
// status is 'connecting' (so the face and the voice begin together), so a connection that never resolves
// would leave the candidate in silence; when this runs out the status becomes 'error', which is exactly what
// makes the page speak the question in the normal voice instead.
export const AVATAR_CONNECT_TIMEOUT_MS = 15_000
const CONNECT_TIMEOUT_MESSAGE = 'The interviewer avatar took too long to connect.'
// How many different problems one interview may report to our server (see `report` in the hook).
export const MAX_PROBLEM_REPORTS = 6
// How long one piece of speech may take to come back from our server (making it is normally 1-4 seconds).
export const AVATAR_SPEECH_TIMEOUT_MS = 20_000
const SPEECH_TIMEOUT_MESSAGE = 'Preparing the interviewer speech took too long.'
// The short silence a person leaves between "mm-hm, thank you" and what comes next.
export const ACK_GAP_MS = 300
// The beat between two parts of one line (the server cuts a question at the ends of sentences). The voice is trimmed to about 130 ms of
// silence at each join (services/interview/avatar/pcm-polish.js), shorter than the pause a person leaves between two sentences; this is
// added to it. It counts only while the part before is still being spoken (a part that arrives after that is a real silence already).
export const PART_GAP_MS = 200
// The banks of acknowledgements the server has (services/interview/opening.js); the page picks one by the shape of the answer
// (lib/interview/ack-kind.js). Anything else is the plain one.
export const ACK_BANKS = Object.freeze(['default', 'long', 'unsure'])
const cleanAckKind = (value) => (typeof value === 'string' && ACK_BANKS.includes(value) ? value : 'default')
// A line is never cut into more parts than this (the server cuts it into five at most).
export const MAX_SPEECH_PARTS = 8
// The page's health report: at most this many per interview.
export const MAX_HEALTH_REPORTS = 2
// A quick acknowledgement fetched ahead of time is used within this long, or asked for again.
export const ACK_PREFETCH_FRESH_MS = 90_000
// An acknowledgement whose words have not arrived this long after the answer was sent is dropped (it is only worth saying at once).
export const ACK_LATE_MS = 1500
// The picture service says when it starts and stops talking. If it said "speaking" and never says "silent" (a lost message), the
// interviewer would stay "speaking" for ever and the candidate's microphone would never open. So: once everything we handed over
// has been spoken, and this long has passed, it is not speaking any more, whatever the service said last.
export const SPEAKING_GRACE_MS = 3000

const JSON_HEADERS = { 'Content-Type': 'application/json' }
// Which line a request is for, as closed switches (never words). The plain acknowledgement sends no bank at all (the server's
// default), so the request for it is the same one an older page made.
const requestFor = (item) => {
  if (item.kind === 'question') return { qid: item.qid, repeat: item.repeat ? true : undefined }
  if (item.kind === 'ack' && item.ackKind && item.ackKind !== 'default') return { kind: 'ack', ackKind: item.ackKind }
  return { kind: item.kind }
}
const QID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const cleanQid = (value) => (typeof value === 'string' && QID_PATTERN.test(value) ? value : undefined)
const clockNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())

function base64ToUint8Array(base64) {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function newStats() {
  return {
    connectStartedAt: 0, firstFrameAt: 0, firstSpeechAt: 0,
    chunksSent: 0, partsPlayed: 0, acksPlayed: 0, speakingEvents: 0, silentEvents: 0,
    speakingSeen: false, audioBlocked: false,
    // How often the picture service spoke up before its first picture was drawn, and which kind of line the interviewer said first:
    // the two numbers that tell, from the server's log, whether a candidate was greeted (see the handlers in connect()).
    earlyEvents: 0, firstKind: '',
  }
}

function trackCount(element, method) {
  try { return element?.srcObject?.[method]?.().length } catch { return undefined }
}

/**
 * @param {{ sessionId: string|undefined, avatarMeta: { available: boolean, character_id?: number, reason?: string, provider?: string }|null|undefined, connectTimeoutMs?: number, speechTimeoutMs?: number, speakingGraceMs?: number, ackLateMs?: number, ackGapMs?: number|(() => number), pacerSettings?: { leadMs?: number, maxBehindMs?: number, chunkBytes?: number }, onSpeechStart?: (info: { kind: string, at: number, repeat: boolean }) => void }} params
 *   `pacerSettings` is a seam for tests (the real settings are the defaults of lib/interview/speech-pacer.js). `onSpeechStart` is
 *   told, once per line, WHEN IT WILL BE HEARD (`at` is performance.now(): the moment its first piece is handed to the picture
 *   service plus whatever is still to be spoken ahead of it, such as the acknowledgement and the beat); `repeat` is true for a
 *   question said again on request. The interview page uses it to time the pause between an answer and the interviewer's reply.
 */
export function useInterviewAvatar({ sessionId, avatarMeta, connectTimeoutMs = AVATAR_CONNECT_TIMEOUT_MS, speechTimeoutMs = AVATAR_SPEECH_TIMEOUT_MS, speakingGraceMs = SPEAKING_GRACE_MS, ackLateMs = ACK_LATE_MS, ackGapMs, pacerSettings, onSpeechStart } = {}) {
  const [supported, setSupported] = useState(false)
  // idle | connecting | ready | speaking | error
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState(null)
  // A line is waiting, being fetched, or still being spoken (it covers the gaps where the face is not "speaking" yet).
  const [busy, setBusy] = useState(false)
  // The browser refused to start the sound until the candidate taps (see resumeAudio).
  const [audioBlocked, setAudioBlocked] = useState(false)
  // The question could not be spoken (or only the first part of it): { qid, kind, partial }. Null otherwise.
  const [speechProblem, setSpeechProblem] = useState(null)

  const videoRef = useRef(null)
  const audioRef = useRef(null)
  const clientRef = useRef(null)
  const connectingRef = useRef(false)
  // True from the picture service's 'start' until the connection ends: sound may be sent only then.
  const readyRef = useRef(false)
  // True only while WE are closing the connection (disconnect(), unmount, page hide). A 'stop' that
  // arrives without this flag means the avatar service ended the stream by itself (session length or
  // idle limit reached, monthly cap, network loss), and the interview must then carry on with the
  // normal voice instead of going silent.
  const closingRef = useRef(false)
  // Every connection attempt gets a number. disconnect(), unmounting and the time limit move the counter on,
  // so an attempt still waiting on the network can tell it has been given up on and must not create a client
  // or change the status when its answer finally arrives.
  const attemptRef = useRef(0)
  const connectTimerRef = useRef(null)

  // ---- the voice queue ----
  // An "epoch" is one stretch of uninterrupted speaking. Anything that interrupts starts a new one: the queue is emptied,
  // pieces still being fetched are cancelled, and whatever was running notices (its epoch is no longer the current one)
  // and stops without sending another byte.
  const epochRef = useRef(0)
  const queueRef = useRef([])        // items waiting, the one at the front is the one being played
  const runnerEpochRef = useRef(null)
  const currentRef = useRef(null)    // the item being played
  const pacerWakersRef = useRef(new Set())   // woken by an interruption (pacer waits)
  const idleWakersRef = useRef(new Set())    // woken by an interruption or by a new line (the runner's wait for more)
  const inflightRef = useRef(new Set())      // speech requests that belong to the current epoch
  const ackPrefetchRef = useRef(new Map())   // acknowledgement bank -> { handle, at }: lines fetched before the answer ended
  const onSpeechStartRef = useRef(onSpeechStart)
  onSpeechStartRef.current = onSpeechStart
  // The beat between "mm-hm, thank you" and what follows: a number, or a function the page gives so it can differ a little from one
  // question to the next (lib/interview/presence.js, ackBeatMs). Anything else is ACK_GAP_MS.
  const ackGapRef = useRef(ackGapMs)
  ackGapRef.current = ackGapMs
  const statsRef = useRef(newStats())
  const healthSentRef = useRef(0)
  const reportSessionRef = useRef(null)    // which interview the two report counters above and below belong to
  // The picture service's last word on whether it is talking, and the guard that stops a lost "silent" from lasting (see SPEAKING_GRACE_MS).
  const speakingRef = useRef(false)
  const speakingGuardRef = useRef(null)
  // The current question: has it been said to the end, and was the sound blocked while it was? { qid, repeat, complete, silent }.
  // A question that was cut short (paused, muted, interrupted, failed) or said into a blocked speaker was not heard; the page asks
  // for it again when the candidate is back (replayIfUnheard).
  const questionRef = useRef({ qid: null, repeat: false, complete: false, silent: false })
  // Lets a failure that happens while connecting end that attempt at once (see failStream).
  const giveUpRef = useRef(null)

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
        method: 'POST', headers: JSON_HEADERS, keepalive: true,
        body: JSON.stringify({ stage, message, code: err?.code, status: err?.status }),
      })
      sent?.catch?.(() => {})
    } catch { /* best-effort */ }
  }, [sessionId])

  // What the browser actually did, in numbers and yes/no answers (the server keeps only the known fields, see
  // services/interview/avatar/avatar-problem.js). Sent at the end of the first stretch of speech, and once more after a
  // few more lines; never more than MAX_HEALTH_REPORTS per interview, and never anything the candidate said.
  const sendHealth = useCallback((moment) => {
    if (!sessionId || healthSentRef.current >= MAX_HEALTH_REPORTS) return
    healthSentRef.current += 1
    try {
      const s = statsRef.current
      const v = videoRef.current
      const a = audioRef.current
      const health = {
        moment,
        chunks_sent: s.chunksSent, parts_played: s.partsPlayed, acks_played: s.acksPlayed,
        speaking_events: s.speakingEvents, silent_events: s.silentEvents,
        speaking_seen: s.speakingSeen, audio_blocked: s.audioBlocked,
        tab_visible: typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true,
      }
      health.early_events = s.earlyEvents
      if (s.firstKind) health.first_kind = s.firstKind
      if (s.firstFrameAt && s.connectStartedAt) health.connect_ms = s.firstFrameAt - s.connectStartedAt
      if (s.firstSpeechAt && s.firstFrameAt) health.first_speech_ms = s.firstSpeechAt - s.firstFrameAt
      if (v) {
        health.video_w = v.videoWidth; health.video_h = v.videoHeight
        health.video_ready_state = v.readyState
        health.video_playing = !v.paused && !v.ended && v.readyState > 2
        if (v.videoWidth > 0) health.wide_picture = v.videoWidth > v.videoHeight
        const tracks = trackCount(v, 'getVideoTracks'); if (tracks !== undefined) health.video_tracks = tracks
      }
      if (a) {
        health.audio_paused = !!a.paused; health.audio_muted = !!a.muted
        health.audio_ready_state = a.readyState
        const tracks = trackCount(a, 'getAudioTracks'); if (tracks !== undefined) health.audio_tracks = tracks
      }
      const sent = fetch(`/api/interview/${sessionId}/avatar/report`, {
        method: 'POST', headers: JSON_HEADERS, keepalive: true,
        body: JSON.stringify({ stage: 'health', health }),
      })
      sent?.catch?.(() => {})
    } catch { /* best-effort */ }
  }, [sessionId])

  const maybeSendHealth = useCallback(() => {
    const s = statsRef.current
    if (s.chunksSent === 0) return
    if (healthSentRef.current === 0) sendHealth('first_speech')
    else if (healthSentRef.current < MAX_HEALTH_REPORTS && s.partsPlayed >= 6) sendHealth('later')
  }, [sendHealth])

  // ---- starting the picture and the sound -------------------------------------------------------------------
  // The picture element is muted (the sound comes through the audio element) so it may always start; the audio element
  // may be refused by the browser until the candidate has tapped something. That is noted (and shown by the page as a
  // "tap to hear" button) instead of leaving a candidate watching a face talk in silence.
  const startMedia = useCallback(() => {
    try { const p = videoRef.current?.play?.(); p?.catch?.(() => {}) } catch { /* best-effort */ }
    try {
      const p = audioRef.current?.play?.()
      // (one handler pair: a rejection that has a handler on only one of two chained promises is still an unhandled one)
      p?.then?.(
        () => { statsRef.current.audioBlocked = false; setAudioBlocked(false) },
        (e) => { if (e?.name === 'NotAllowedError') { statsRef.current.audioBlocked = true; setAudioBlocked(true) } },
      )
    } catch { /* best-effort */ }
  }, [])

  /** Called from a tap or click: starts the sound the browser refused to start on its own. Resolves true when it plays. */
  const resumeAudio = useCallback(async () => {
    try { await videoRef.current?.play?.() } catch { /* the picture is muted: not the point */ }
    const audio = audioRef.current
    if (!audio || typeof audio.play !== 'function') return false
    try {
      await audio.play()
      statsRef.current.audioBlocked = false
      setAudioBlocked(false)
      return true
    } catch {
      return false
    }
  }, [])

  // ---- stopping the voice -----------------------------------------------------------------------------------
  // Starts a new epoch: the queue is emptied (everyone waiting is told "not spoken"), requests still on their way are
  // cancelled, waits are cut short, and, unless the connection itself is ending, the picture service is told to drop what
  // it has not played yet.
  const clearSpeakingGuard = useCallback(() => {
    if (speakingGuardRef.current !== null) { clearTimeout(speakingGuardRef.current); speakingGuardRef.current = null }
  }, [])

  // Arms the guard that ends a "speaking" the picture service never ended. It only counts once nothing is going out any more:
  // while a line is still being handed over, the interviewer really is speaking (the runner arms it again when it finishes).
  const armSpeakingGuard = useCallback(() => {
    clearSpeakingGuard()
    speakingGuardRef.current = setTimeout(() => {
      speakingGuardRef.current = null
      if (runnerEpochRef.current !== null || queueRef.current.length > 0) return
      speakingRef.current = false
      setStatus((s) => (s === 'speaking' ? 'ready' : s))
    }, speakingGraceMs)
  }, [clearSpeakingGuard, speakingGraceMs])

  const stopSpeech = useCallback(({ clear = true } = {}) => {
    maybeSendHealth()   // (a first stretch of speech cut short still tells us whether the picture and the sound worked)
    epochRef.current += 1
    const dropped = queueRef.current.splice(0)
    for (const item of dropped) item.resolve(false)
    currentRef.current = null
    for (const wake of [...pacerWakersRef.current]) wake()
    for (const wake of [...idleWakersRef.current]) wake()
    for (const request of [...inflightRef.current]) request.abort()
    inflightRef.current.clear()
    if (clear) {
      try { clientRef.current?.ClearBuffer?.() } catch { /* best-effort */ }
      // What was left to say has been dropped, so the interviewer is not speaking any more, whatever the service has not yet
      // said about it. (If it still reports "speaking" a moment later, the guard ends that too.)
      clearSpeakingGuard()
      speakingRef.current = false
      setStatus((s) => (s === 'speaking' ? 'ready' : s))
    }
    setBusy(false)
  }, [maybeSendHealth, clearSpeakingGuard])

  const teardownClient = useCallback(() => {
    closingRef.current = true
    readyRef.current = false
    clearConnectTimer()
    clearSpeakingGuard()
    speakingRef.current = false
    const client = clientRef.current
    try { client?.stop?.() } catch { /* best-effort */ }
    // simli-client opens an AudioContext in its constructor and never closes it (its stop() only ends the connection), so one would be
    // left running every time an interview connects, and a browser allows only a few. We never send sound through it (the sound goes to
    // the service over the socket), so it is closed with the client. Best-effort, and only once.
    try {
      const audioContext = client?.audioContext
      if (audioContext && audioContext.state !== 'closed' && typeof audioContext.close === 'function') Promise.resolve(audioContext.close()).catch(() => {})
    } catch { /* best-effort */ }
    clientRef.current = null
  }, [clearConnectTimer, clearSpeakingGuard])

  const disconnect = useCallback(() => {
    stopSpeech({ clear: false })  // invalidate any speech still going
    attemptRef.current += 1       // and any connection attempt still waiting on the network
    teardownClient()
    connectingRef.current = false
    setStatus('idle')
  }, [stopSpeech, teardownClient])

  // The stream failed (the service ended it, an error came, it could not start): carry on with the normal voice.
  const failStream = useCallback((err, stage) => {
    clearConnectTimer()
    if (connectingRef.current) {
      // It failed before it was up: that attempt is over (whatever it still receives is ignored, and the call that is waiting on
      // it is let go).
      attemptRef.current += 1
      connectingRef.current = false
      try { giveUpRef.current?.(false) } catch { /* nobody is waiting */ }
    }
    stopSpeech({ clear: false })
    // Stop the client too. One that is left running can go on retrying by itself (the picture service's own client tries a failed
    // start again up to ten times), and every try is a metered session that nobody can see.
    teardownClient()
    setError(err)
    setStatus('error')
    report(stage, err)
  }, [clearConnectTimer, stopSpeech, teardownClient, report])

  const connect = useCallback(async () => {
    if (!supported || !available || !sessionId) return false
    if (connectingRef.current || clientRef.current) return true // already connecting/connected — idempotent
    if (!videoRef.current || !audioRef.current) return false
    connectingRef.current = true
    closingRef.current = false
    readyRef.current = false
    statsRef.current = newStats()
    statsRef.current.connectStartedAt = clockNow()
    // The limits on what one interview may report belong to one interview: a page that goes on to another one starts afresh.
    if (reportSessionRef.current !== sessionId) {
      reportSessionRef.current = sessionId
      reportedRef.current = new Set()
      healthSentRef.current = 0
    }
    const attempt = ++attemptRef.current
    const abandoned = () => attemptRef.current !== attempt
    setStatus('connecting'); setError(null)

    // The time limit covers the WHOLE connection: our server's answer, the client starting, and the service
    // saying it is up (the 'start' event clears it). See AVATAR_CONNECT_TIMEOUT_MS.
    let giveUp
    const gaveUp = new Promise((resolve) => { giveUp = resolve })
    giveUpRef.current = giveUp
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
      // Only the connection this hook holds right now is listened to. An older one finishing late (its first picture, a "silent") must not
      // make the new one look ready: `readyRef` is shared by the two, and sound sent towards a face that is not up is thrown away.
      const isCurrent = () => clientRef.current === client
      // The FIRST PICTURE is what makes the interviewer ready, not anything the service says before it. The service announces itself
      // over its control channel ("silent": nothing to say yet) a moment before its first picture is drawn, and its client emits 'start' only
      // when that picture is on the screen. This hook used to turn the early "silent" into "ready"; the page, seeing "ready", asked for the
      // greeting and the first question while no sound could be sent, the request was dropped quietly, and the candidate got an interviewer
      // who just sat there (the first live interviews, 1 Nov 2026). Counted, so the server's log shows whether it still happens.
      client.on('start', () => {
        if (!isCurrent()) return
        clearConnectTimer()
        statsRef.current.firstFrameAt = clockNow()
        readyRef.current = true
        setStatus((s) => (s === 'error' ? s : 'ready'))
        startMedia()
      })
      client.on('speaking', () => {
        if (!isCurrent()) return
        if (!readyRef.current) { statsRef.current.earlyEvents += 1; return }
        statsRef.current.speakingEvents += 1; statsRef.current.speakingSeen = true
        speakingRef.current = true
        // (while a line is still going out the runner arms the guard when it ends; a "speaking" with nothing going out needs it now)
        if (runnerEpochRef.current === null && queueRef.current.length === 0) armSpeakingGuard()
        setStatus((s) => (s === 'error' ? s : 'speaking'))
      })
      client.on('silent', () => {
        if (!isCurrent()) return
        if (!readyRef.current) { statsRef.current.earlyEvents += 1; return }
        statsRef.current.silentEvents += 1
        speakingRef.current = false
        clearSpeakingGuard()
        setStatus((s) => (s === 'error' ? s : 'ready'))
      })
      client.on('stop', () => {
        // We closed it ourselves (leaving the page, ending the interview): that is not a problem.
        if (closingRef.current) { setStatus((s) => (s === 'error' ? s : 'idle')); return }
        // An older connection finishing after a newer one has already begun: not this one's business.
        if (clientRef.current !== client) return
        // The service ended the stream mid-interview: hand over to the normal voice (status 'error' is
        // what the interview page already treats as "avatar unavailable, speak the question normally").
        clientRef.current = null
        failStream(new Error('The interviewer avatar session ended.'), 'runtime')
      })
      client.on('error', (detail) => {
        failStream(new Error(typeof detail === 'string' && detail ? detail : 'Interviewer avatar connection error.'), 'runtime')
      })
      client.on('startup_error', (message) => {
        failStream(new Error(typeof message === 'string' && message ? message : 'Interviewer avatar failed to start.'), 'connect')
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
  }, [supported, available, sessionId, teardownClient, clearConnectTimer, connectTimeoutMs, report, failStream, startMedia, armSpeakingGuard, clearSpeakingGuard])

  // ---- getting the speech from our server ---------------------------------------------------------------------
  // Asks for ONE piece of speech. `request` holds closed switches only, never words: { kind?: 'closing'|'ack',
  // ackKind?, repeat?, qid?, part }. `bound` pieces belong to the current epoch and are cancelled with it; an acknowledgement
  // fetched ahead of time is not (it is for the next answer, whoever interrupts what in between).
  const fetchPart = useCallback((request, bound) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller?.abort() }, speechTimeoutMs)
    const handle = { abort: () => controller?.abort(), promise: null }
    if (bound) inflightRef.current.add(handle)
    handle.promise = (async () => {
      try {
        const res = await fetch(`/api/interview/${sessionId}/avatar/speech`, {
          method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request), signal: controller?.signal,
        })
        const d = await res.json().catch(() => null)
        if (!res.ok) throw Object.assign(new Error(d?.error || 'Could not prepare interviewer speech.'), { code: d?.code, status: res.status })
        if (!d || typeof d.audioBase64 !== 'string' || !d.audioBase64) throw Object.assign(new Error('The interviewer speech came back empty.'), { code: 'speech-empty' })
        return { bytes: base64ToUint8Array(d.audioBase64), parts: Number.isInteger(d.parts) ? d.parts : 1 }
      } catch (e) {
        if (timedOut) throw Object.assign(new Error(SPEECH_TIMEOUT_MESSAGE), { code: 'speech-timeout' })
        throw e
      } finally {
        clearTimeout(timer)
        inflightRef.current.delete(handle)
      }
    })()
    // Whoever needs the answer awaits it; this only keeps a piece nobody is waiting for any more (cancelled, superseded)
    // from showing up as an unhandled rejection.
    handle.promise.catch(() => {})
    return handle
  }, [sessionId, speechTimeoutMs])

  // The quick acknowledgement for the NEXT answer, asked for ahead of time so it is ready the instant the answer is sent. One
  // per bank: the plain one is fetched as soon as the question is asked, the longer and the kinder one when the page sees the
  // answer going that way (the server keeps every acknowledgement it has made for hours, so asking again costs nothing).
  const prefetchAck = useCallback((bank) => {
    if (!sessionId) return false
    const kind = cleanAckKind(bank)
    const existing = ackPrefetchRef.current.get(kind)
    if (existing && Date.now() - existing.at < ACK_PREFETCH_FRESH_MS) return true
    const handle = fetchPart(kind === 'default' ? { kind: 'ack', part: 0 } : { kind: 'ack', ackKind: kind, part: 0 }, false)
    const entry = { handle, at: Date.now(), ready: false }
    ackPrefetchRef.current.set(kind, entry)
    handle.promise.then(
      () => { entry.ready = true },
      () => { if (ackPrefetchRef.current.get(kind) === entry) ackPrefetchRef.current.delete(kind) },
    )
    return true
  }, [sessionId, fetchPart])

  // The acknowledgement for the answer that has just ended, from the ones fetched ahead of time. In order: the bank that fits the
  // answer if it is already here; the plain one if it is (a perfectly good thing to say after any answer); then the plain one still
  // on its way (it was asked for first, when the question was); then the other still on its way. Never a wait for a line that has
  // to be made now: the reply must come the moment the answer ends. Takes it out of the store: each is used once.
  const takeAckPrefetch = useCallback((bank) => {
    const store = ackPrefetchRef.current
    const wanted = cleanAckKind(bank)
    const usable = (kind) => { const entry = store.get(kind); return entry && Date.now() - entry.at < ACK_PREFETCH_FRESH_MS ? entry : null }
    for (const [kind, needsReady] of [[wanted, true], ['default', true], ['default', false], [wanted, false]]) {
      const entry = usable(kind)
      if (entry && (!needsReady || entry.ready)) {
        store.delete(kind)
        return { handle: entry.handle, ackKind: kind }
      }
    }
    return null
  }, [])

  const abortAckPrefetches = useCallback(() => {
    for (const entry of ackPrefetchRef.current.values()) entry.handle?.abort?.()
    ackPrefetchRef.current.clear()
  }, [])

  // The first part of a line is asked for the moment the line is queued, not when it reaches the front. While "mm-hm, thank
  // you" is still being spoken, the question's first words are already on their way, so they follow without waiting for speech
  // to be made after the earlier line has finished. (An acknowledgement fetched ahead of time is used as it is; if the bank the
  // page wanted was not fetched ahead, the plain one that was is used, and the item says which it is.)
  const startHead = useCallback((item) => {
    if (item.kind === 'ack') {
      const taken = takeAckPrefetch(item.ackKind)
      if (taken) { item.ackKind = taken.ackKind; return { handle: taken.handle, prefetched: true } }
      item.ackKind = 'default'   // nothing was fetched ahead: ask for the plain line, which the server has made already
    }
    return { handle: fetchPart({ ...requestFor(item), part: 0 }, true), prefetched: false }
  }, [fetchPart, takeAckPrefetch])

  // A line that could not be spoken. A stale request (the interview moved on while it was on its way) is not a problem;
  // a missing extra (the acknowledgement) is reported but costs the interview nothing; a question that was not spoken
  // (or only in part) is what the page must make up for by showing it as text.
  const noteSpeechProblem = useCallback((item, e) => {
    if (e?.code === 'avatar-stale') return
    report('speech', e)
    if (item.kind === 'ack') return
    setError(e)
    setSpeechProblem({ qid: item.qid ?? null, kind: item.kind, partial: (item.played || 0) > 0 })
  }, [report])

  // ---- the runner: plays the queue, one line after the other, on one clock ----------------------------------------
  const pump = useCallback(() => {
    const epoch = epochRef.current
    if (runnerEpochRef.current === epoch) return    // a runner for this stretch is already going; it will find the new line
    runnerEpochRef.current = epoch
    const stale = () => epochRef.current !== epoch
    const sleepWith = (wakers) => (ms) => new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); wakers.delete(wake); resolve() }
      const timer = setTimeout(wake, ms)
      wakers.add(wake)
    })
    const pacer = createPacer({
      send: (chunk) => {
        const client = clientRef.current
        if (!client || !readyRef.current) throw Object.assign(new Error('The interviewer is not connected.'), { code: 'not-connected' })
        client.sendAudioData(chunk)
        const s = statsRef.current
        s.chunksSent += 1
        if (!s.firstSpeechAt) { s.firstSpeechAt = clockNow(); s.firstKind = currentRef.current?.kind || '' }
      },
      sleep: sleepWith(pacerWakersRef.current),
      isStale: stale,
      ...(pacerSettings && typeof pacerSettings === 'object' ? pacerSettings : {}),
    })
    const idleSleep = sleepWith(idleWakersRef.current)

    const playItem = async (item, previousKind) => {
      const request = requestFor(item)
      // The first part alone (asked for when the line was queued): when it comes back it says how many parts the line has.
      const handles = [item.head.handle]
      const getFirst = async () => {
        try { return await item.head.handle.promise } catch (e) { if (!item.head.prefetched) throw e }   // a failed head start is just asked for again
        const again = fetchPart({ ...request, part: 0 }, true)
        handles.push(again)
        return again.promise
      }
      let first = null
      if (item.kind === 'ack') {
        // "Mm-hm, thank you" is worth saying only at once. If its words have not arrived within ackLateMs (a slow server, a head start
        // that failed), it is dropped and so is its request: the question is nearly ready, and a late acknowledgement would only hold it back.
        let timer
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ackLateMs) })
        try { first = await Promise.race([getFirst(), late]) } finally { clearTimeout(timer) }
        if (!first) {
          if (stale()) return false
          item.cancelled = true
          for (const handle of handles) handle.abort()
          return false
        }
      } else {
        first = await getFirst()
      }
      if (stale()) return false
      const total = Math.max(1, Math.min(MAX_SPEECH_PARTS, first.parts || 1))
      const rest = []
      for (let k = 1; k < total; k += 1) rest.push(fetchPart({ ...request, part: k }, true))
      try {
        for (let k = 0; k < total; k += 1) {
          const got = k === 0 ? first : await rest[k - 1].promise
          if (stale()) return false
          // After "mm-hm, thank you" a person leaves a beat before going on (it only counts while that is still being spoken).
          if (k === 0 && previousKind === 'ack' && item.kind !== 'ack') {
            let gap = ACK_GAP_MS
            try { const g = typeof ackGapRef.current === 'function' ? ackGapRef.current() : ackGapRef.current; if (Number.isFinite(g)) gap = Math.max(0, Math.min(1000, g)) } catch { /* the default beat */ }
            pacer.pause(gap)
          } else if (k > 0) {
            pacer.pause(PART_GAP_MS)   // (a beat between two sentences of one line)
          }
          // A line is HEARD after whatever is still to be spoken ahead of it (the acknowledgement, the beat), not when its first piece is
          // handed over, which is earlier by that much plus the lead. The page's turn timing is about when the candidate hears it.
          if (k === 0) { try { onSpeechStartRef.current?.({ kind: item.kind, at: clockNow() + pacer.pendingMs, repeat: item.repeat === true }) } catch { /* the page's timing is never the interview's problem */ } }
          if (!(await pacer.play(got.bytes))) return false
          item.played = k + 1
          // Said into a speaker the browser has not let play yet: the face moved, the candidate heard nothing.
          if (item.tracker && statsRef.current.audioBlocked) item.tracker.silent = true
          if (item.kind === 'ack') statsRef.current.acksPlayed += 1
          else if (item.kind === 'question' || item.kind === 'closing') statsRef.current.partsPlayed += 1
        }
        if (item.tracker) item.tracker.complete = true
        return true
      } finally {
        // Ended early (a part failed, the speech was cut off): the parts still on their way are not needed any more.
        for (const handle of rest) handle.abort()
      }
    }

    void (async () => {
      let previousKind = null
      try {
        for (;;) {
          if (stale()) return
          const item = queueRef.current[0]
          if (!item) {
            // Nothing waiting. Stay until what was handed over has been spoken: a line queued meanwhile joins it with no gap.
            const pending = pacer.pendingMs
            if (pending <= 0) break
            await idleSleep(Math.min(pending, 60))
            continue
          }
          currentRef.current = item
          let ok = false
          try {
            ok = await playItem(item, previousKind)
          } catch (e) {
            if (stale()) return
            if (!item.cancelled) noteSpeechProblem(item, e)   // (a line dropped on purpose is not a problem)
          }
          if (stale()) return
          queueRef.current.shift()
          currentRef.current = null
          previousKind = item.kind
          item.resolve(ok)
        }
        pacer.reset()
        setBusy(false)
        maybeSendHealth()
      } finally {
        if (runnerEpochRef.current === epoch) runnerEpochRef.current = null
      }
      // Everything has been spoken. If the service still thinks it is speaking after a moment, it is wrong (see SPEAKING_GRACE_MS).
      if (!stale() && speakingRef.current) armSpeakingGuard()
    })()
  }, [fetchPart, noteSpeechProblem, maybeSendHealth, armSpeakingGuard, pacerSettings, ackLateMs])

  /** Puts a line in the queue. Resolves true once all of it has been handed over, false if it was dropped or failed. */
  const enqueue = useCallback((fields) => {
    let item
    const promise = new Promise((resolve) => { item = { ...fields, played: 0, headReady: false, cancelled: false, resolve } })
    item.promise = promise
    // A question is followed from here to its last word (see questionRef): it is "heard" only if all of it was said, aloud.
    if (fields.kind === 'question') {
      item.tracker = { qid: fields.qid ?? null, repeat: fields.repeat === true, complete: false, silent: !!statsRef.current.audioBlocked }
      questionRef.current = item.tracker
    }
    // (asked for now, see startHead; `headReady` says whether its words have arrived)
    item.head = startHead(item)
    item.head.handle.promise.then(() => { item.headReady = true }, () => {})
    queueRef.current.push(item)
    clearSpeakingGuard()   // (the runner arms it again when it has said everything)
    setBusy(true)
    for (const wake of [...idleWakersRef.current]) wake()
    pump()
    return promise
  }, [pump, startHead, clearSpeakingGuard])

  const canSpeak = useCallback(() => !!sessionId && !!clientRef.current && readyRef.current, [sessionId])
  // The connection is on its way but its first picture has not been drawn yet.
  const comingUp = useCallback(() => !!sessionId && !readyRef.current && (connectingRef.current || !!clientRef.current), [sessionId])

  // The current question (the first one comes with the interviewer's greeting). `repeat: true` says it again without the
  // greeting and cuts off whatever is being said. `qid` is the id the server gave the question: it lets the server refuse a
  // line that has been overtaken. Anything else in the argument (a click event passed by mistake, say) is ignored.
  const speakActiveQuestion = useCallback((options) => {
    if (!canSpeak()) {
      // Asked before the face is up: the sound cannot be sent yet. (The interview page waits for the first picture before it asks, so this
      // is not meant to happen; but a question dropped quietly is the worst thing this call can do, an interviewer who just sits there.)
      // So it is not quiet: the page is told the question was not spoken (it shows it as text), and the server's log gets a line.
      if (comingUp() && options?.repeat !== true) {
        const e = Object.assign(new Error('The interviewer was asked to speak before the picture was up.'), { code: 'not-ready' })
        report('speech', e)
        setSpeechProblem({ qid: cleanQid(options?.qid) ?? null, kind: 'question', partial: false })
      }
      return Promise.resolve(false)
    }
    const repeat = options?.repeat === true
    const qid = cleanQid(options?.qid)
    setSpeechProblem(null)
    if (repeat) {
      stopSpeech()   // the candidate asked to hear it again: whatever was being said gives way
    } else {
      // A question already on its way for this id is not asked for twice...
      const same = qid ? queueRef.current.find((item) => item.kind === 'question' && item.qid === qid) : null
      if (same) return same.promise
      // ...and a question for another id (or one that cannot be told apart) is out of date.
      if (queueRef.current.some((item) => item.kind === 'question')) stopSpeech()
    }
    return enqueue({ kind: 'question', qid, repeat })
  }, [canSpeak, comingUp, report, stopSpeech, enqueue])

  // Says the current question again when the candidate has not heard it to the end: it was cut off (the call was paused, the
  // interviewer muted, something interrupted it), it could not be spoken, or it was spoken while the browser kept the sound
  // off. It is said the way it was meant to be said the first time (so the first question comes with the greeting again; a
  // question the candidate had asked to hear again comes as just the question). A question that was never started is left to
  // the normal path, one that was heard in full needs nothing, and one that is still being said aloud is not said twice.
  const replayIfUnheard = useCallback((qid) => {
    const id = cleanQid(qid)
    const q = questionRef.current
    if (!id || q.qid !== id) return Promise.resolve(false)
    if (q.complete && !q.silent) return Promise.resolve(false)
    const onItsWay = queueRef.current.some((item) => item.kind === 'question' && item.qid === id)
    if (onItsWay && !q.silent) return Promise.resolve(false)
    if (!q.repeat) stopSpeech()   // (what is left of the first attempt gives way; a repeat does this by itself)
    return speakActiveQuestion({ repeat: q.repeat, qid: id })
  }, [speakActiveQuestion, stopSpeech])

  // The goodbye, spoken when the interview has ended while the report is being put together.
  const speakClosing = useCallback(() => {
    if (!canSpeak()) return Promise.resolve(false)
    const existing = queueRef.current.find((item) => item.kind === 'closing')
    if (existing) return existing.promise
    return enqueue({ kind: 'closing' })
  }, [canSpeak, enqueue])

  // "Mm-hm, thank you": the instant an answer is sent. Says nothing about the answer; it only shows the interviewer heard it.
  // `ackKind` ('default' | 'long' | 'unsure') is the SHAPE of the answer (lib/interview/ack-kind.js); the line itself is the server's.
  const speakAck = useCallback((options) => {
    if (!canSpeak()) return Promise.resolve(false)
    return enqueue({ kind: 'ack', ackKind: cleanAckKind(options?.ackKind) })
  }, [canSpeak, enqueue])

  // Sept 2026 fix: a candidate manually starting their answer (clicking the
  // mic) must stop the INTERVIEWER's voice regardless of which pipeline is
  // speaking — the pre-existing voice.cancelSpeak() call only ever covered
  // browser TTS. Without this, starting to talk while the avatar was still
  // mid-utterance left the avatar's audio playing under the candidate's own
  // recording (a real double-audio/no-interruption gap, found by code
  // review, not by a report). Deliberately does NOT call disconnect() — an
  // interruption should not cost the rest of the interview a whole new,
  // separately-billed Simli session.
  //
  // It does something only if there is something to interrupt: a microphone that opens by itself (the browser restarting its
  // recogniser, say) must leave the picture and the speech queue alone when the interviewer is not saying anything.
  const interrupt = useCallback(() => {
    const idle = !speakingRef.current && queueRef.current.length === 0 && runnerEpochRef.current === null && inflightRef.current.size === 0
    if (idle) return
    stopSpeech()
  }, [stopSpeech])

  // Cleanup — never leave a Simli WebRTC connection open.
  useEffect(() => () => {
    stopSpeech({ clear: false })
    abortAckPrefetches()
    attemptRef.current += 1
    teardownClient()
  }, [teardownClient, stopSpeech, abortAckPrefetches])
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
    busy, audioBlocked, speechProblem,
    videoRef, audioRef,
    connect, disconnect, interrupt, resumeAudio,
    speakActiveQuestion, replayIfUnheard, speakClosing, speakAck, prefetchAck,
  }), [supported, available, displayName, status, error, busy, audioBlocked, speechProblem, connect, disconnect, interrupt, resumeAudio, speakActiveQuestion, replayIfUnheard, speakClosing, speakAck, prefetchAck])
}
