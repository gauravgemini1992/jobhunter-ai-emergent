// Phase 8 — Audio Interview Reliability verification harness.
//
// Mounts the REAL, unmodified production code — hooks/useNovaVoice.js and
// packages/ui/nova/NovaVoiceControls.jsx's MicButton/VoiceRouteCleanup — in a
// jsdom environment, with a controllable fake SpeechRecognition standing in
// for the real Web Speech API (see scripts/verify-voice-lifecycle.mjs for
// why: headless-browser+localhost testing is not viable in this sandbox).
//
// This is invoked by scripts/verify-voice-lifecycle.mjs, which sets up the
// jsdom globals and fake APIs BEFORE this module (and therefore React/the
// hook) is ever imported.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { useNovaVoice } from '@/hooks/useNovaVoice'
import { MicButton, VoiceRouteCleanup } from '@/packages/ui/nova/NovaVoiceControls'

function Harness() {
  const voice = useNovaVoice()
  return (
    <div>
      <VoiceRouteCleanup voice={voice} />
      <MicButton voice={voice} onFinal={() => {}} />
      <div data-testid="status">{voice.isListening ? 'listening' : 'idle'}</div>
    </div>
  )
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

export async function run() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)

  await act(async () => { root.render(<Harness />) })
  // Let the post-mount hydration effect (supported/canListen/canSpeak) settle.
  await act(async () => { await sleep(20) })

  const micButton = container.querySelector('button')
  if (!micButton) throw new Error('MicButton did not render')
  if (micButton.disabled) throw new Error('MicButton rendered disabled — voice capability hydration did not resolve canListen=true against the fake SpeechRecognition')

  const stopCountBefore = window.__voiceTest.stopCount

  await act(async () => {
    micButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    // Real production timing this must survive: FakeSpeechRecognition's
    // onstart fires after 5ms; packages/voice/browser-provider.js's own
    // pre-start settle delay is 50ms; give ample margin for any spurious
    // re-render/cleanup cycle (the bug, when present, fires within a single
    // React commit — comfortably inside this window).
    await sleep(300)
  })

  const statusEl = container.querySelector('[data-testid="status"]')
  const isListeningNow = statusEl.textContent === 'listening'
  const stopCountAfter = window.__voiceTest.stopCount
  const startCountAfter = window.__voiceTest.startCount

  await act(async () => { root.unmount() })

  return {
    isListeningNow,
    startCountAfter,
    stopCountBefore,
    stopCountAfter,
    // The bug: VoiceRouteCleanup (or anything else) calling stopListen()
    // moments after startListen() began, before the user did anything.
    micWasSelfStopped: stopCountAfter > stopCountBefore,
  }
}
