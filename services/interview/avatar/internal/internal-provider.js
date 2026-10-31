// Free, in-house interviewer avatar -- the server's side of it.
//
// The portraits, the lip-sync and the voice all run in the candidate's browser (see
// services/interview/avatar/internal/*.js and packages/voice), so there is deliberately almost
// nothing to do here: no avatar vendor, no API key, no per-minute bill, no audio produced on the
// server. This class exists so the avatar layer keeps ONE contract (InterviewAvatarProvider) and the
// rest of the code never has to special-case "which avatar is it".
//
// Same boundary as every provider (see avatar-provider.js): it only ever presents text that the
// conversation engine already decided. It never sees an answer, a score or the coverage state.
//
// Self-contained: depends only on the base class and the roster of looks (no network, no env).
import { InterviewAvatarProvider } from '../avatar-provider.js'
import { getInternalLook } from './looks.js'

/** Stable id for a character's in-house portrait. Zero-padded so it can never be mistaken for a Simli face id. */
export const internalFaceId = characterId => `internal-${String(characterId).padStart(2, '0')}`

const characterIdFromFaceId = faceId => {
  const m = /^internal-(\d{1,2})$/.exec(String(faceId ?? ''))
  return m ? Number(m[1]) : null
}

export class InternalAvatarProvider extends InterviewAvatarProvider {
  get providerName() { return 'internal' }

  capabilities() {
    return {
      realtimeLipSync: true, // mouth shapes are derived from the spoken text, in the browser
      automaticIdleMotion: true, // blinks, gaze drifts, breathing, small nods
      explicitEmotionControl: true, // the interview's expression names map straight onto the face
      explicitGazeControl: true,
      textInput: true, // it takes text, not audio
    }
  }

  isConfigured() { return true }

  /**
   * There is no remote session to open. This hands back a small, secret-free description so a client
   * that asks for one learns that the browser draws this avatar itself.
   * @param {{ faceId?: string, characterId?: number, sessionAggregator?: string }} [params]
   */
  async createRealtimeSession({ faceId, characterId } = {}) {
    const id = characterId ?? characterIdFromFaceId(faceId)
    const look = getInternalLook(id)
    if (!look) throw Object.assign(new Error('That interviewer has no in-house avatar.'), { code: 'avatar-unknown-character' })
    return { provider: 'internal', clientRendered: true, characterId: look.id, faceId: internalFaceId(look.id), sessionToken: null, iceServers: [] }
  }

  /** The browser's own text-to-speech speaks the question, so the server never produces audio. */
  async prepareSpeechAudio() {
    throw Object.assign(new Error('The in-house avatar speaks in the browser; the server produces no audio.'), { code: 'avatar-client-rendered' })
  }
}
