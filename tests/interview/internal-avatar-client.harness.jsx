// Mounts the REAL production hook and component of the free interviewer avatar -- hooks/useNovaVoice.js,
// hooks/useInternalAvatar.js, hooks/useInterviewAvatar.js and packages/ui/interview/InternalInterviewerFace.jsx --
// inside jsdom, against a fake speech engine. Driven by tests/interview/internal-avatar-client.mjs, which sets
// up the jsdom globals BEFORE this module (and so React) is imported.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useNovaVoice } from '@/hooks/useNovaVoice'
import { useInternalAvatar } from '@/hooks/useInternalAvatar'
import { useInterviewAvatar } from '@/hooks/useInterviewAvatar'
import { InternalInterviewerFace } from '@/packages/ui/interview/InternalInterviewerFace'

export const ctx = { voice: null, ia: null, simli: null, renders: 0, optionsIdentities: new Set() }

function Demo({ avatarMeta, enabled = true, text = 'Tell me about a time you led a team.', wire = true, face = true, thinking = false, expression, extraFaces = 0, characterIdOverride }) {
  const voice = useNovaVoice()
  const ia = useInternalAvatar({ avatarMeta, enabled })
  const simli = useInterviewAvatar({ sessionId: 's1', avatarMeta })
  ctx.voice = voice; ctx.ia = ia; ctx.simli = simli; ctx.renders++
  ctx.optionsIdentities.add(ia.optionsFor)
  ctx.speakAs = (t = text, extra = {}) => voice.speak(t, { ...(wire ? ia.optionsFor(t) : {}), ...extra })
  const id = characterIdOverride ?? ia.characterId
  const show = (ia.active || characterIdOverride !== undefined) && face
  return (
    <div>
      {show && (
        <InternalInterviewerFace
          characterId={id}
          controller={ia.controller}
          speaking={voice.isSpeaking}
          listening={voice.isListening}
          thinking={thinking}
          expression={expression}
          speechText={text}
          fallback={<div data-testid="fallback-orb">orb</div>}
        />
      )}
      {Array.from({ length: extraFaces }).map((_, i) => (
        <InternalInterviewerFace key={i} characterId={((i + 1) % 9) + 1} controller={ia.controller} speaking={false} fallback={<div />} />
      ))}
    </div>
  )
}

export function mount(props) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  return {
    container,
    async render(p = props) { await act(async () => { root.render(<Demo {...p} />) }); await act(async () => { await new Promise(r => setTimeout(r, 20)) }) },
    async unmount() { await act(async () => { root.unmount() }); container.remove() },
  }
}
export { act }
