'use client'
// Minimal mic diagnostics page.
// Zero dependencies on Nova/interview code. Pure isolation test.
//
// If this works but /interview does not → bug is in the interview flow.
// If this doesn't work → it's a browser, CSP, permission, or hardware issue.
//
// Route: /mic-test  (authenticated dashboard route)

import { useEffect, useRef, useState } from 'react'

export default function MicTestPage() {
  const [log, setLog] = useState([])
  const [transcript, setTranscript] = useState('')
  const [partial, setPartial] = useState('')
  const [permState, setPermState] = useState('unknown')
  const [isRecording, setIsRecording] = useState(false)
  const [browserInfo, setBrowserInfo] = useState('')
  const [srAvailable, setSrAvailable] = useState('checking…')
  const [mdAvailable, setMdAvailable] = useState('checking…')
  const [secureContext, setSecureContext] = useState('checking…')
  const [pageOrigin, setPageOrigin] = useState('')
  const recRef = useRef(null)

  const appendLog = (msg, kind = 'info') => {
    const ts = new Date().toISOString().slice(11, 23)
    setLog((l) => [...l, { ts, kind, msg }])
    // eslint-disable-next-line no-console
    console.log(`[mic-test ${ts}] ${msg}`)
  }

  useEffect(() => {
    setBrowserInfo(navigator.userAgent)
    setPageOrigin(location.origin)
    setSecureContext(String(window.isSecureContext))
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    setSrAvailable(SR ? `yes (${SR.name || 'SpeechRecognition'})` : 'NO — this browser has no Web Speech API')
    setMdAvailable(navigator.mediaDevices?.getUserMedia ? 'yes' : 'NO — mediaDevices.getUserMedia missing')
    appendLog(`Page loaded. UA: ${navigator.userAgent}`)
    appendLog(`Origin: ${location.origin}  ·  secureContext=${window.isSecureContext}`)
    // Query permission state if the API is available
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'microphone' }).then((p) => {
        setPermState(p.state)
        appendLog(`navigator.permissions.query({name:"microphone"}) → ${p.state}`)
        p.onchange = () => { setPermState(p.state); appendLog(`Permission state changed → ${p.state}`) }
      }).catch((e) => appendLog(`permissions.query threw: ${e.message}`, 'err'))
    } else {
      appendLog('navigator.permissions.query unavailable in this browser')
    }
  }, [])

  const requestMic = async () => {
    appendLog('▶ requestMic() called (inside click handler)')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      appendLog(`✅ getUserMedia granted. Tracks: ${stream.getTracks().length}`)
      stream.getTracks().forEach((t) => { appendLog(`  track: kind=${t.kind} label=${t.label} state=${t.readyState}`); t.stop() })
      if (navigator.permissions?.query) {
        const p = await navigator.permissions.query({ name: 'microphone' })
        setPermState(p.state)
      }
    } catch (e) {
      appendLog(`❌ getUserMedia REJECTED: ${e.name}: ${e.message}`, 'err')
    }
  }

  const startRec = () => {
    appendLog('▶ startRec() called (inside click handler)')
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) { appendLog('SpeechRecognition unavailable', 'err'); return }
    const rec = new SR()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    rec.maxAlternatives = 1
    let finalBuf = ''
    rec.onstart  = () => { appendLog('SR event: onstart'); setIsRecording(true) }
    rec.onaudiostart = () => appendLog('SR event: onaudiostart')
    rec.onspeechstart = () => appendLog('SR event: onspeechstart')
    rec.onresult = (ev) => {
      let interim = ''
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i]
        if (r.isFinal) finalBuf += r[0].transcript
        else interim += r[0].transcript
      }
      if (interim) setPartial(interim)
      if (finalBuf) setTranscript(finalBuf)
      appendLog(`SR event: onresult  final="${finalBuf.slice(0, 60)}"  interim="${interim.slice(0, 60)}"`)
    }
    rec.onspeechend = () => appendLog('SR event: onspeechend')
    rec.onaudioend  = () => appendLog('SR event: onaudioend')
    rec.onerror = (e) => appendLog(`SR event: onerror  error=${e.error}  message=${e.message || ''}`, 'err')
    rec.onend   = () => { appendLog('SR event: onend'); setIsRecording(false) }
    try {
      rec.start()
      recRef.current = rec
      appendLog('rec.start() invoked (no throw)')
    } catch (e) {
      appendLog(`rec.start() THREW: ${e.name}: ${e.message}`, 'err')
    }
  }

  const stopRec = () => {
    appendLog('▶ stopRec() called')
    try { recRef.current?.stop() } catch (e) { appendLog(`stop() threw: ${e.message}`, 'err') }
  }

  const testTTS = () => {
    appendLog('▶ testTTS() called')
    if (!window.speechSynthesis) { appendLog('speechSynthesis unavailable', 'err'); return }
    const u = new SpeechSynthesisUtterance('Hello, this is Nova. If you can hear me, text to speech is working.')
    u.onstart = () => appendLog('TTS: onstart')
    u.onend   = () => appendLog('TTS: onend')
    u.onerror = (e) => appendLog(`TTS: onerror ${e.error}`, 'err')
    window.speechSynthesis.speak(u)
  }

  const copyLog = () => {
    const txt = log.map((l) => `[${l.ts}] ${l.msg}`).join('\n')
    const full = `=== ENVIRONMENT ===
User Agent: ${browserInfo}
Origin:     ${pageOrigin}
Secure ctx: ${secureContext}
SR avail:   ${srAvailable}
MD avail:   ${mdAvailable}
Perm state: ${permState}

=== LOG ===
${txt}

=== TRANSCRIPT ===
Final:   ${transcript}
Partial: ${partial}
`
    navigator.clipboard.writeText(full).then(() => alert('Diagnostic copied to clipboard. Paste into chat.'))
  }

  return (
    <div className="min-h-screen p-6 max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold mb-1">Mic Diagnostic Test</h1>
        <p className="text-sm text-muted-foreground">Isolated microphone test. If this works but /interview doesn't, the bug is in the interview flow.</p>
      </div>

      {/* Environment */}
      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-4 text-xs font-mono space-y-1">
        <div><span className="text-muted-foreground">User Agent:</span> {browserInfo}</div>
        <div><span className="text-muted-foreground">Origin:</span> {pageOrigin}</div>
        <div><span className="text-muted-foreground">Secure context (HTTPS):</span> <b className={secureContext === 'true' ? 'text-green-400' : 'text-red-400'}>{secureContext}</b></div>
        <div><span className="text-muted-foreground">SpeechRecognition available:</span> <b className={srAvailable.startsWith('yes') ? 'text-green-400' : 'text-red-400'}>{srAvailable}</b></div>
        <div><span className="text-muted-foreground">getUserMedia available:</span> <b className={mdAvailable === 'yes' ? 'text-green-400' : 'text-red-400'}>{mdAvailable}</b></div>
        <div><span className="text-muted-foreground">Permission state:</span> <b className={permState === 'granted' ? 'text-green-400' : permState === 'denied' ? 'text-red-400' : 'text-yellow-400'}>{permState}</b></div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <button onClick={requestMic} className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-sm">1. Request mic permission</button>
        <button onClick={startRec} disabled={isRecording} className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-sm disabled:opacity-40">2. Start recording</button>
        <button onClick={stopRec} disabled={!isRecording} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm disabled:opacity-40">3. Stop recording</button>
        <button onClick={testTTS} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm">4. Test TTS (hear Nova)</button>
        <button onClick={copyLog} className="px-4 py-2 rounded-lg border border-white/10 text-sm">Copy diagnostic</button>
      </div>

      {/* Transcript */}
      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs text-muted-foreground uppercase tracking-widest mb-2">Live transcript</div>
        <div className="min-h-[3em] text-sm">
          {transcript || <span className="text-muted-foreground italic">nothing captured yet</span>}
          {partial && <span className="text-muted-foreground italic"> {partial}</span>}
        </div>
      </div>

      {/* Event Log */}
      <div className="rounded-lg border border-white/10 bg-black/40 p-4 max-h-96 overflow-y-auto">
        <div className="text-xs text-muted-foreground uppercase tracking-widest mb-2">Event log</div>
        <div className="font-mono text-xs space-y-0.5">
          {log.map((l, i) => (
            <div key={i} className={l.kind === 'err' ? 'text-red-300' : 'text-muted-foreground'}>
              <span className="text-white/40">[{l.ts}]</span> {l.msg}
            </div>
          ))}
          {!log.length && <span className="text-muted-foreground italic">no events yet</span>}
        </div>
      </div>

      <div className="text-xs text-muted-foreground">
        <p><b>How to use:</b></p>
        <ol className="list-decimal list-inside mt-1 space-y-1">
          <li>Tap <b>Request mic permission</b> — should show a browser permission dialog.</li>
          <li>If it says "granted", tap <b>Start recording</b> and speak. Words should appear.</li>
          <li>Tap <b>Stop recording</b>.</li>
          <li>If any step fails, tap <b>Copy diagnostic</b> and paste it into chat.</li>
        </ol>
      </div>
    </div>
  )
}
