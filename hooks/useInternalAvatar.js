'use client'
// The free, in-house interviewer avatar -- the page-facing hook.
//
// The server decides WHO plays the interviewer and whether an avatar is offered at all
// (session.avatar, built by services/interview/avatar/index.js: provider 'internal' means "the
// browser draws it"). This hook turns that into what the page needs:
//
//   active        true only for a session whose avatar is the in-house one
//   characterId   1-9, the interviewer assigned to this session
//   displayName   e.g. "Amara O."
//   look          the portrait description (services/interview/avatar/internal/looks.js)
//   controller    the lip-sync clock the face reads every frame (see lipsync.js createSpeechSync)
//   optionsFor(text)
//                 options for useNovaVoice().speak(text, ...) that make the browser speak AS this
//                 interviewer (their own voice, pitch and pace) and keep the face in time with it.
//                 Returns undefined when the avatar is not active, so
//                     voice.speak(text, internalAvatar.optionsFor(text))
//                 is always safe, and plain Nova speech is untouched. Its identity never changes, so
//                 it can be used inside an effect without adding a dependency.
//
// Nothing here talks to a server, a vendor or a paid API: the voice is the browser's own
// text-to-speech and the face is drawn in code.
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { getInternalLook } from '@/services/interview/avatar/internal/looks.js'
import { createSpeechSync } from '@/services/interview/avatar/internal/lipsync.js'
import { voiceProfileForCharacter } from '@/services/interview/avatar/internal/voice-profile.js'
import { getCharacterById } from '@/services/interview/interviewer-persona.js'

/**
 * @param {{ avatarMeta?: { available?: boolean, provider?: string, character_id?: number } | null, enabled?: boolean }} [params]
 *   avatarMeta is session.avatar; `enabled` lets the page limit the avatar to video interviews.
 */
export function useInternalAvatar({ avatarMeta, enabled = true } = {}) {
  const wantedId = enabled && avatarMeta?.available === true && avatarMeta?.provider === 'internal' ? avatarMeta.character_id : null
  const look = useMemo(() => (wantedId ? getInternalLook(wantedId) : null), [wantedId])
  const characterId = look ? look.id : null
  const profile = useMemo(() => (characterId ? voiceProfileForCharacter(characterId) : null), [characterId])
  const displayName = useMemo(() => (characterId ? getCharacterById(characterId)?.displayName || null : null), [characterId])
  const controller = useMemo(() => createSpeechSync(), [])

  const profileRef = useRef(profile)
  useEffect(() => { profileRef.current = profile }, [profile])

  const optionsFor = useCallback((text) => {
    const p = profileRef.current
    if (!p) return undefined
    return {
      voiceProfile: p,
      onStart: (info) => { controller.beginSpeech({ text, rate: info?.rate ?? p.rate, voiceKey: info?.voiceKey }) },
      onBoundary: (e) => { if (typeof e?.charIndex === 'number') controller.boundary(e.charIndex) },
      onEnd: () => controller.endSpeech(),
      onError: () => controller.cancel(),
    }
  }, [controller])

  // Leaving the page (or switching interviewer) must not leave a mouth moving.
  useEffect(() => () => controller.cancel(), [controller, characterId])

  return useMemo(() => ({
    active: !!look, characterId, displayName, look, controller, optionsFor,
  }), [look, characterId, displayName, controller, optionsFor])
}
