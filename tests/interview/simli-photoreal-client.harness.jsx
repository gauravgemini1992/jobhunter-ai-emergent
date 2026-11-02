// Mounts the REAL production hook hooks/useInterviewAvatar.js in jsdom, with the `simli-client` package
// replaced by tests/interview/simli-photoreal-client.fake-simli.mjs. Driven by
// tests/interview/simli-photoreal-client.mjs, which sets up the jsdom globals BEFORE this module (and so
// React) is imported.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useInterviewAvatar } from '@/hooks/useInterviewAvatar'

export { registry } from './simli-photoreal-client.fake-simli.mjs'
export { PART_GAP_MS, ACK_GAP_MS } from '@/hooks/useInterviewAvatar'
export const ctx = { api: null, renders: 0 }

function Demo({ avatarMeta, sessionId = 's1', connectTimeoutMs, speechTimeoutMs, speakingGraceMs, ackLateMs, ackGapMs, pacerSettings, onSpeechStart }) {
  const api = useInterviewAvatar({ sessionId, avatarMeta, connectTimeoutMs, speechTimeoutMs, speakingGraceMs, ackLateMs, ackGapMs, pacerSettings, onSpeechStart })
  ctx.api = api
  ctx.renders++
  return (
    <div>
      <video ref={api.videoRef} data-testid="video" />
      <audio ref={api.audioRef} data-testid="audio" />
      <span data-testid="status">{api.status}</span>
    </div>
  )
}

export function mount(props) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  return {
    container,
    async render(p = props) { await act(async () => { root.render(<Demo {...p} />) }); await act(async () => { await new Promise(r => setTimeout(r, 10)) }) },
    async unmount() { await act(async () => { root.unmount() }); container.remove() },
  }
}
export { act }
