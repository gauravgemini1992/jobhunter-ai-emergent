// Makes ONE short talking video of an interviewer: the interviewer says their example line (the words shown on the home page, /video-interview and
// /pricing) in the voice and delivery of the live video interview, and Simli animates the same face the live interview uses. The recordings are
// made once, by an admin, from the clip maker page (app/(dashboard)/admin/interviewer-clips); they are never made for a visitor, so a visit to the
// public pages costs nothing and sends nothing anywhere. See docs/interviewer-clips.md.
//
// How it works, in the order it happens:
//   1. planClip: who is speaking, which words, which voice and delivery, which face. Everything is read from the same places the live call reads
//      it (the roster, services/interview/interviewer-example-lines.js, speech-style.js, character-assets.js), so a recording can never be of a
//      different person, voice or line than the call and the pages.
//   2. the speech is made with the live call's own routine (SimliAvatarProvider.prepareSpeechAudio: OpenAI text-to-speech, brought down to 16 kHz
//      and polished), so the clip sounds exactly as the interviewer sounds in the call.
//   3. the sound is sent to Simli's static video service (POST /static/audio), which answers, when the video is ready, with its address. That can
//      take a while, so the caller (clip-jobs.js) never waits for it on a page request.
//
// Never trust what comes back: the address of the video must be https on Simli's own host, with no login in front of it, or the clip counts as
// failed. The key is only ever sent in the header Simli asks for, and is removed from any message that is kept or shown.
import { EXAMPLE_LINES } from '../interviewer-example-lines.js'
import { INTERVIEWER_CHARACTERS } from '../interviewer-persona.js'
import { speechInstructions } from './speech-style.js'
import { resolveCharacterAsset } from './character-assets.js'

/** The picture Simli draws: a square this many pixels on a side (its default; the smallest it accepts is 512). The site shrinks it afterwards. */
export const CLIP_SIDE = 768
/** Speech longer than this is refused before Simli is asked, so a wrong line cannot become a long, paid video. */
export const MAX_CLIP_SECONDS = 15
/** Three full sets of nine in 24 hours: room for one set and two corrections, and a stop for any loop that goes wrong. */
export const MAX_STARTS_PER_DAY = 27
/** A recording that has been "being made" for longer than this was lost to a restart. */
export const STALE_AFTER_MS = 10 * 60 * 1000
/** Simli answers when the video is ready; this is how long we wait for it. */
export const DEFAULT_TIMEOUT_MS = 4 * 60 * 1000
export const DEFAULT_BASE_URL = 'https://api.simli.ai'

const MAX_REASON_CHARS = 240

const coded = (code, message) => Object.assign(new Error(message), { code })

/**
 * Who says what, in which voice, with which face.
 * @param {number} characterId 1 to 9
 * @param {Record<string, string | undefined>} [env] changes to the live call's voices and faces apply to the clip too
 * @returns {{ characterId: number, name: string, line: string, voice: string, instructions: string, faceId: string }}
 */
export function planClip(characterId, env = process.env) {
  const character = Number.isInteger(characterId) ? INTERVIEWER_CHARACTERS.find((c) => c.id === characterId) : null
  if (!character) throw coded('clip-unknown-character', `There is no interviewer ${JSON.stringify(characterId)}.`)
  const line = EXAMPLE_LINES[characterId]
  if (!line) throw coded('clip-no-line', `${character.displayName} has no example line.`)
  const asset = resolveCharacterAsset(characterId, 'simli', env)
  if (!asset.available || !asset.faceId) throw coded('clip-no-face', `${character.displayName} has no face to animate.`)
  // The opening moment: welcoming and relaxed, which is how an interviewer greets (the live call opens with it too). The interviewer's own
  // warmth from the roster shapes it, as it does in the call.
  const speech = speechInstructions({ characterId, moment: 'opening', warmth: character.personality?.baseWarmth }, env)
  return { characterId, name: character.displayName, line, voice: speech.voice, instructions: speech.instructions, faceId: asset.faceId }
}

/** Simli's own reason for a refusal, in one short line, with every secret removed. */
function reasonLine(parsed, secrets) {
  let text = ''
  if (parsed && typeof parsed === 'object') {
    for (const field of [parsed.detail, parsed.error, parsed.message]) {
      if (typeof field === 'string' && field.trim()) { text = field.trim(); break }
      if (Array.isArray(field)) {
        const parts = field.map((item) => (typeof item === 'string' ? item : typeof item?.msg === 'string' ? item.msg : '').trim()).filter(Boolean)
        if (parts.length) { text = parts.join('; '); break }
      }
    }
  }
  return hideSecrets(text, secrets).replace(/\s+/g, ' ').trim().slice(0, MAX_REASON_CHARS)
}

/** Replaces every secret in a text with [hidden]. */
export function hideSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('[hidden]')
  return out
}

/** Is this a video address we may keep and show: https, on Simli's own host, with no login in front of it? */
export function isSimliVideoUrl(value, baseUrl = DEFAULT_BASE_URL) {
  if (typeof value !== 'string' || value.length > 600) return false
  let url
  let base
  try { url = new URL(value); base = new URL(baseUrl) } catch { return false }
  return url.protocol === 'https:' && url.hostname === base.hostname && !url.username && !url.password && !url.search.includes('\n')
}

/**
 * Makes one recording and returns where Simli put it.
 * @param {ReturnType<typeof planClip>} plan
 * @param {{ provider: { prepareSpeechAudio: Function }, apiKey: string, baseUrl?: string, fetchImpl?: typeof fetch, userId?: string, timeoutMs?: number }} ctx
 *   `provider` is the live call's Simli provider: it makes the speech exactly as the call does.
 * @returns {Promise<{ mp4_url: string, hls_url: string | null, seconds: number, warnings: string[], voice: string, line: string, face_id: string }>}
 */
export async function makeClip(plan, { provider, apiKey, baseUrl = DEFAULT_BASE_URL, fetchImpl = fetch, userId, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const secrets = [apiKey]
  const audio = await provider.prepareSpeechAudio({ text: plan.line, userId, voice: plan.voice, instructions: plan.instructions })
  const seconds = audio.durationMs / 1000
  if (!(seconds > 0 && seconds <= MAX_CLIP_SECONDS)) {
    throw coded('clip-too-long', `The speech runs ${Number.isFinite(seconds) ? seconds.toFixed(1) : '?'} seconds and a recording may run at most ${MAX_CLIP_SECONDS}.`)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res
  let parsed = null
  try {
    res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/static/audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-simli-api-key': apiKey },
      body: JSON.stringify({
        faceId: plan.faceId,
        audioBase64: audio.audioBase64,
        audioFormat: 'pcm16',
        audioSampleRate: audio.sampleRate,
        audioChannelCount: 1,
        streaming_width: CLIP_SIDE,
        streaming_height: CLIP_SIDE,
      }),
      signal: controller.signal,
    })
    try { parsed = await res.json() } catch { /* an empty or non-JSON answer */ }
  } catch (error) {
    if (error?.name === 'AbortError') throw coded('clip-simli-timeout', `Simli did not finish the video within ${Math.round(timeoutMs / 1000)} seconds.`)
    throw coded('clip-simli-unreachable', `Simli could not be reached: ${hideSecrets(error?.message || 'no reason given', secrets).slice(0, MAX_REASON_CHARS)}`)
  } finally {
    clearTimeout(timer)
  }

  if (!res.ok) {
    const reason = reasonLine(parsed, secrets)
    throw coded('clip-simli-failed', `Simli POST /static/audio failed with status ${res.status}${reason ? `: ${reason}` : '.'}`)
  }
  if (!parsed || !isSimliVideoUrl(parsed.mp4_url, baseUrl)) throw coded('clip-simli-bad-answer', 'Simli answered, but not with the address of a video on its own service.')
  return {
    mp4_url: parsed.mp4_url,
    hls_url: isSimliVideoUrl(parsed.hls_url, baseUrl) ? parsed.hls_url : null,
    seconds: Math.round(seconds * 100) / 100,
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings.slice(0, 5).map((w) => hideSecrets(String(w), secrets).slice(0, MAX_REASON_CHARS)) : [],
    voice: plan.voice,
    line: plan.line,
    face_id: plan.faceId,
  }
}
