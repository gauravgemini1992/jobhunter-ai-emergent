'use client'
// v4.1 Phase 8 — Comprehensive Mic Diagnostic Suite.
//
// Isolated, dependency-free voice diagnostics. Checks EVERY layer that
// Browser-Native Voice depends on:
//   1. Secure context (HTTPS)
//   2. SpeechRecognition + webkitSpeechRecognition detection
//   3. speechSynthesis + selected voice
//   4. navigator.mediaDevices.getUserMedia
//   5. Microphone permission state (query + change events)
//   6. Actual permission dialog (grant flow)
//   7. Live recording — every SR lifecycle event logged with timestamps
//   8. Transcript capture (partial + final)
//   9. Recognition latency (onstart delta from start() call)
//   10. Recognition errors, translated to human-readable causes
//   11. TTS playback + latency
//   12. Verdict: ✅ Fully Supported / ⚠ Partially Supported / ❌ Unsupported
//
// Everything is copy-diagnostic-able so users can paste output into support.

import { useEffect, useRef, useState } from 'react'
import { DeviceCheckPanel } from '@/packages/ui/media/DeviceCheckPanel'

function detectOS(ua) {
  if (/iPad|iPhone|iPod/.test(ua)) return 'iOS'
  if (/Android/.test(ua)) return 'Android'
  if (/Mac OS X/.test(ua)) return 'macOS'
  if (/Windows NT/.test(ua)) return 'Windows'
  if (/Linux/.test(ua)) return 'Linux'
  return 'Unknown'
}
function detectBrowser(ua) {
  if (/Edg\//.test(ua))     return 'Microsoft Edge'
  if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) return 'Google Chrome'
  if (/Firefox\//.test(ua)) return 'Mozilla Firefox'
  if (/Safari\//.test(ua) && !/Chrome/.test(ua)) return 'Safari'
  if (/Opera|OPR\//.test(ua)) return 'Opera'
  return 'Unknown'
}
function translateSRError(code) {
  const c = String(code || '').toLowerCase()
  if (c === 'not-allowed' || c === 'notallowederror' || c === 'securityerror')
    return 'Microphone permission denied. Click the mic icon in the address bar → Allow, then reload.'
  if (c === 'service-not-allowed')
    return 'Speech service blocked (private window / org policy). Try a normal Chrome or Edge window.'
  if (c === 'audio-capture' || c === 'notfounderror' || c === 'devicesnotfounderror')
    return 'No microphone detected on this device.'
  if (c === 'network')
    return 'Speech Recognition needs internet — check your connection.'
  if (c === 'no-speech')
    return 'No speech detected — speak louder or check your mic.'
  if (c === 'aborted')
    return 'Recording was interrupted.'
  if (c === 'invalidstateerror')
    return 'Recognition already running. Wait a moment and retry.'
  return `Unknown recognition error: ${code}`
}

export default function MicTestPage() {
  const [log,        setLog]        = useState([])
  const [transcript, setTranscript] = useState('')
  const [partial,    setPartial]    = useState('')
  const [permState,  setPermState]  = useState('unknown')
  const [isRecording, setIsRecording] = useState(false)
  const [selectedVoice, setSelectedVoice] = useState(null)

  // Environment
  const [ua,      setUA]      = useState('')
  const [browser, setBrowser] = useState('')
  const [os,      setOS]      = useState('')
  const [origin,  setOrigin]  = useState('')
  const [secure,  setSecure]  = useState(false)
  const [srCtor,  setSRCtor]  = useState(null)
  const [webkitSRAvail, setWebkitSRAvail] = useState(false)
  const [standardSRAvail, setStandardSRAvail] = useState(false)
  const [mdAvail, setMdAvail]   = useState(false)
  const [ttsAvail,setTTSAvail]  = useState(false)

  // Recording metrics
  const [startedAtMs, setStartedAtMs] = useState(null)
  const [onStartLatencyMs, setOnStartLatencyMs] = useState(null)
  const [firstResultLatencyMs, setFirstResultLatencyMs] = useState(null)
  const [lastError, setLastError] = useState(null)
  const [ttsLatencyMs, setTTSLatencyMs] = useState(null)

  const recRef = useRef(null)
  const startTsRef = useRef(0)

  const appendLog = (msg, kind = 'info') => {
    const ts = new Date().toISOString().slice(11, 23)
    setLog((l) => [...l, { ts, kind, msg }])
    if (typeof console !== 'undefined') {
      // eslint-disable-next-line no-console
      console.log(`[mic-test ${ts}] ${msg}`)
    }
  }

  // ─── Initial environment probe ────────────────────────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return
    const _ua = navigator.userAgent
    setUA(_ua)
    setBrowser(detectBrowser(_ua))
    setOS(detectOS(_ua))
    setOrigin(location.origin)
    setSecure(!!window.isSecureContext)

    const std = 'SpeechRecognition' in window
    const wk  = 'webkitSpeechRecognition' in window
    setStandardSRAvail(std); setWebkitSRAvail(wk)
    setSRCtor(std ? 'SpeechRecognition' : wk ? 'webkitSpeechRecognition' : null)

    setMdAvail(!!navigator.mediaDevices?.getUserMedia)
    setTTSAvail(typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined')

    appendLog(`Environment probed. Browser=${detectBrowser(_ua)} OS=${detectOS(_ua)} secureContext=${window.isSecureContext}`)
    appendLog(`SpeechRecognition: ${std ? 'yes' : 'no'}, webkitSpeechRecognition: ${wk ? 'yes' : 'no'}, getUserMedia: ${!!navigator.mediaDevices?.getUserMedia}, speechSynthesis: ${typeof window.speechSynthesis !== 'undefined'}`)

    // Voice discovery
    if (typeof window.speechSynthesis !== 'undefined') {
      const applyVoices = () => {
        const list = window.speechSynthesis.getVoices() || []
        if (list.length) {
          const best = list.find((v) => /en-us/i.test(v.lang)) || list[0]
          setSelectedVoice(best ? `${best.name} (${best.lang})` : null)
          appendLog(`Discovered ${list.length} synthesis voices. Selected: ${best?.name}`)
        }
      }
      applyVoices()
      window.speechSynthesis.addEventListener('voiceschanged', applyVoices, { once: true })
    }

    // Permission state (query API)
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'microphone' }).then((p) => {
        setPermState(p.state)
        appendLog(`Initial permission state: ${p.state}`)
        p.onchange = () => { setPermState(p.state); appendLog(`Permission state changed → ${p.state}`) }
      }).catch((e) => appendLog(`permissions.query failed: ${e.message}`, 'err'))
    }
  }, [])

  // ─── Action: request mic permission ───────────────────────────────────
  const requestMic = async () => {
    appendLog('▶ requestMic() clicked')
    if (!navigator.mediaDevices?.getUserMedia) {
      appendLog('getUserMedia unavailable', 'err')
      setLastError('getUserMedia-unavailable')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      appendLog(`✅ getUserMedia granted (${stream.getTracks().length} track(s))`)
      stream.getTracks().forEach((t) => {
        appendLog(`  track: kind=${t.kind} label="${t.label}" state=${t.readyState}`)
        t.stop()
      })
      if (navigator.permissions?.query) {
        const p = await navigator.permissions.query({ name: 'microphone' })
        setPermState(p.state)
      }
    } catch (e) {
      appendLog(`❌ getUserMedia REJECTED: ${e.name}: ${e.message}`, 'err')
      setLastError(`getUserMedia:${e.name}`)
    }
  }

  // ─── Action: start recording ──────────────────────────────────────────
  const startRec = () => {
    appendLog('▶ startRec() clicked')
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) { appendLog('SpeechRecognition unavailable', 'err'); setLastError('sr-unavailable'); return }
    setPartial(''); setTranscript(''); setLastError(null); setFirstResultLatencyMs(null); setOnStartLatencyMs(null)
    const rec = new SR()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    rec.maxAlternatives = 1
    let finalBuf = ''
    startTsRef.current = performance.now()
    setStartedAtMs(startTsRef.current)

    rec.onstart      = () => { const dt = Math.round(performance.now() - startTsRef.current); setOnStartLatencyMs(dt); appendLog(`SR onstart (latency ${dt}ms)`); setIsRecording(true) }
    rec.onaudiostart = () => appendLog('SR onaudiostart')
    rec.onsoundstart = () => appendLog('SR onsoundstart')
    rec.onspeechstart= () => appendLog('SR onspeechstart')
    rec.onresult     = (ev) => {
      let interim = ''
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i]
        if (r.isFinal) finalBuf += r[0].transcript
        else interim += r[0].transcript
      }
      if (interim) setPartial(interim)
      if (finalBuf) setTranscript(finalBuf)
      if (firstResultLatencyMs == null) {
        const dt = Math.round(performance.now() - startTsRef.current)
        setFirstResultLatencyMs(dt)
        appendLog(`SR first onresult @ ${dt}ms — final="${finalBuf.slice(0,60)}" interim="${interim.slice(0,60)}"`)
      } else {
        appendLog(`SR onresult — final="${finalBuf.slice(0,60)}" interim="${interim.slice(0,60)}"`)
      }
    }
    rec.onspeechend = () => appendLog('SR onspeechend')
    rec.onsoundend  = () => appendLog('SR onsoundend')
    rec.onaudioend  = () => appendLog('SR onaudioend')
    rec.onnomatch   = () => appendLog('SR onnomatch', 'warn')
    rec.onerror     = (e) => {
      appendLog(`SR onerror: ${e.error} — ${translateSRError(e.error)}`, 'err')
      setLastError(e.error)
    }
    rec.onend       = () => { appendLog('SR onend'); setIsRecording(false) }
    try {
      rec.start()
      recRef.current = rec
      appendLog('rec.start() invoked (no throw)')
    } catch (e) {
      appendLog(`rec.start() THREW: ${e.name}: ${e.message}`, 'err')
      setLastError(`start:${e.name}`)
    }
  }

  const stopRec = () => {
    appendLog('▶ stopRec() clicked')
    try { recRef.current?.stop() } catch (e) { appendLog(`stop() threw: ${e.message}`, 'err') }
  }

  // ─── Action: test TTS ─────────────────────────────────────────────────
  const testTTS = () => {
    appendLog('▶ testTTS() clicked')
    if (typeof window.speechSynthesis === 'undefined') { appendLog('speechSynthesis unavailable', 'err'); return }
    setTTSLatencyMs(null)
    const t0 = performance.now()
    const u = new SpeechSynthesisUtterance('Hello, this is Nova. If you can hear me, text to speech is working correctly.')
    u.onstart = () => { const dt = Math.round(performance.now() - t0); setTTSLatencyMs(dt); appendLog(`TTS onstart (latency ${dt}ms)`) }
    u.onend   = () => appendLog('TTS onend')
    u.onerror = (e) => appendLog(`TTS onerror: ${e.error}`, 'err')
    try { window.speechSynthesis.cancel() } catch {}
    window.speechSynthesis.speak(u)
  }

  // ─── Verdict computation ──────────────────────────────────────────────
  const verdict = (() => {
    if (!secure) return { icon: '❌', level: 'unsupported', color: 'text-red-300', label: 'Unsupported', reason: 'Insecure context (HTTP). Web Speech APIs require HTTPS.' }
    if (!srCtor)  return { icon: '❌', level: 'unsupported', color: 'text-red-300', label: 'Unsupported', reason: 'Neither SpeechRecognition nor webkitSpeechRecognition is available. Use Chrome, Edge, or Safari 14.5+.' }
    if (!mdAvail) return { icon: '❌', level: 'unsupported', color: 'text-red-300', label: 'Unsupported', reason: 'navigator.mediaDevices.getUserMedia is missing.' }
    if (!ttsAvail)return { icon: '⚠', level: 'partial',     color: 'text-amber-300', label: 'Partially Supported', reason: 'Recognition works but speech synthesis is missing. Nova will not speak questions aloud.' }
    if (permState === 'denied') return { icon: '⚠', level: 'partial', color: 'text-amber-300', label: 'Blocked by permission', reason: 'Microphone permission is denied. Re-enable via the address-bar mic icon and reload.' }
    if (browser === 'Mozilla Firefox') return { icon: '⚠', level: 'partial', color: 'text-amber-300', label: 'Partially Supported', reason: 'Firefox does not implement SpeechRecognition. TTS works but recording will fail.' }
    return { icon: '✅', level: 'full', color: 'text-emerald-300', label: 'Fully Supported', reason: 'All required APIs are present. Grant mic permission below and run a recording test to confirm end-to-end.' }
  })()

  // ─── Copy diagnostic ──────────────────────────────────────────────────
  const copyDiagnostic = () => {
    const summary = `=== NOT COOKED · VOICE DIAGNOSTIC ===
Browser:                ${browser}
OS:                     ${os}
User Agent:             ${ua}
Origin:                 ${origin}
Secure Context (HTTPS): ${secure}

SpeechRecognition:        ${standardSRAvail}
webkitSpeechRecognition:  ${webkitSRAvail}
Selected SR constructor:  ${srCtor || 'none'}
getUserMedia:             ${mdAvail}
speechSynthesis:          ${ttsAvail}
Selected voice:           ${selectedVoice || 'n/a'}

Microphone permission:    ${permState}
Last error:               ${lastError || 'none'}

onstart latency:          ${onStartLatencyMs == null ? 'n/a' : onStartLatencyMs + 'ms'}
first onresult latency:   ${firstResultLatencyMs == null ? 'n/a' : firstResultLatencyMs + 'ms'}
TTS latency:              ${ttsLatencyMs == null ? 'n/a' : ttsLatencyMs + 'ms'}

Transcript final:  ${transcript}
Transcript partial: ${partial}

VERDICT: ${verdict.icon} ${verdict.label} — ${verdict.reason}

=== EVENT LOG ===
${log.map((l) => `[${l.ts}] ${l.msg}`).join('\n')}
`
    navigator.clipboard.writeText(summary).then(() => appendLog('✅ Diagnostic copied to clipboard.'))
  }

  return (
    <div className="min-h-screen p-6 max-w-4xl mx-auto space-y-6 text-foreground">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Voice &amp; Media Diagnostic Suite</h1>
        <p className="text-sm text-muted-foreground mt-1">
          A complete, isolated test of every layer of the browser-native voice pipeline, plus the
          camera/microphone/screen-sharing/recording foundation. Nothing else on the site runs — if
          this page passes, /interview will work.
        </p>
      </div>

      {/* Phase B — Camera + Microphone Foundation, Phase C — Screen Sharing,
          Phase D — Recording + Playback (LOCAL ONLY, never uploaded). A new,
          separate check from the Speech-Recognition-specific diagnostics
          below: this exercises hooks/useMediaController.js directly (real
          getUserMedia/getDisplayMedia/MediaRecorder, real MediaStream, no
          fakes), independent of whether SpeechRecognition itself is
          supported. */}
      <DeviceCheckPanel requestVideo requestAudio allowScreenShare allowRecording />

      {/* Verdict */}
      <div className={`rounded-xl border p-4 md:p-5 ${verdict.level === 'full' ? 'border-emerald-500/40 bg-emerald-500/10'
                    : verdict.level === 'partial' ? 'border-amber-500/40 bg-amber-500/10'
                    : 'border-red-500/40 bg-red-500/10'}`}>
        <div className="flex items-start gap-3">
          <div className="text-3xl leading-none">{verdict.icon}</div>
          <div className="flex-1">
            <div className={`text-lg font-semibold ${verdict.color}`}>{verdict.label}</div>
            <div className="text-sm text-foreground/85 mt-1">{verdict.reason}</div>
          </div>
        </div>
      </div>

      {/* Environment */}
      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-4 text-xs font-mono space-y-1">
        <Row label="Browser"                        value={browser} />
        <Row label="Operating System"               value={os} />
        <Row label="Origin"                         value={origin} />
        <Row label="Secure context (HTTPS)"         value={String(secure)}         good={secure} />
        <Row label="SpeechRecognition"              value={String(standardSRAvail)} good={standardSRAvail} warn={!standardSRAvail && webkitSRAvail} />
        <Row label="webkitSpeechRecognition"        value={String(webkitSRAvail)}  good={webkitSRAvail} warn={!webkitSRAvail && standardSRAvail} />
        <Row label="Selected SR constructor"        value={srCtor || 'none'}        good={!!srCtor} />
        <Row label="getUserMedia"                   value={String(mdAvail)}         good={mdAvail} />
        <Row label="speechSynthesis"                value={String(ttsAvail)}        good={ttsAvail} />
        <Row label="Selected voice"                 value={selectedVoice || 'n/a'} />
        <Row label="Microphone permission"          value={permState}
             good={permState === 'granted'} warn={permState === 'prompt' || permState === 'unknown'} />
        <Row label="onstart latency"                value={onStartLatencyMs == null ? '—' : `${onStartLatencyMs} ms`} />
        <Row label="First onresult latency"         value={firstResultLatencyMs == null ? '—' : `${firstResultLatencyMs} ms`} />
        <Row label="TTS latency"                    value={ttsLatencyMs == null ? '—' : `${ttsLatencyMs} ms`} />
        <Row label="Last error"                     value={lastError || 'none'}     warn={!!lastError} />
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        <button onClick={requestMic}  className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-sm">1. Request mic permission</button>
        <button onClick={startRec} disabled={isRecording} className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-sm disabled:opacity-40">2. Start recording</button>
        <button onClick={stopRec}  disabled={!isRecording} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm disabled:opacity-40">3. Stop recording</button>
        <button onClick={testTTS}  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm">4. Test TTS (hear Nova)</button>
        <button onClick={copyDiagnostic} className="px-4 py-2 rounded-lg border border-white/20 text-sm">Copy diagnostic</button>
      </div>

      {/* Transcript */}
      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs text-muted-foreground uppercase tracking-widest mb-2">Live transcript</div>
        <div className="min-h-[3em] text-sm">
          {transcript || <span className="text-muted-foreground italic">nothing captured yet</span>}
          {partial && <span className="text-muted-foreground italic"> {partial}</span>}
        </div>
      </div>

      {/* Event log */}
      <div className="rounded-lg border border-white/10 bg-black/40 p-4 max-h-96 overflow-y-auto">
        <div className="text-xs text-muted-foreground uppercase tracking-widest mb-2">Event log</div>
        <div className="font-mono text-xs space-y-0.5">
          {log.map((l, i) => (
            <div key={i} className={l.kind === 'err' ? 'text-red-300' : l.kind === 'warn' ? 'text-amber-300' : 'text-muted-foreground'}>
              <span className="text-white/40">[{l.ts}]</span> {l.msg}
            </div>
          ))}
          {!log.length && <span className="text-muted-foreground italic">no events yet</span>}
        </div>
      </div>

      {/* Guidance */}
      <div className="text-xs text-muted-foreground space-y-2">
        <div><b>How to use:</b></div>
        <ol className="list-decimal list-inside space-y-1">
          <li>Look at the verdict at the top. If it's ✅, you're good. If ⚠ or ❌, read the reason and fix it.</li>
          <li>Tap <b>Request mic permission</b> — should show the browser mic dialog. Grant it.</li>
          <li>Tap <b>Start recording</b>, speak a sentence, wait 1-2 seconds, then tap <b>Stop</b>. Your words should appear in the transcript.</li>
          <li>Tap <b>Test TTS</b>. You should hear Nova say a sentence.</li>
          <li>If anything fails, tap <b>Copy diagnostic</b> and paste it in support.</li>
        </ol>
      </div>
    </div>
  )
}

function Row({ label, value, good, warn }) {
  const color = good ? 'text-emerald-400' : warn ? 'text-amber-400' : good === false ? 'text-red-400' : 'text-foreground'
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}:</span>
      <span className={color}>{value}</span>
    </div>
  )
}
