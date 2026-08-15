// v4.1.0 — OpenAI Realtime provider.
//
// Mints ephemeral client secrets via `POST https://api.openai.com/v1/realtime/client_secrets`.
// Never touches user audio directly — the browser negotiates SDP directly with
// OpenAI using the ephemeral key returned here.
//
// Requires env var: OPENAI_API_KEY (with Realtime access, `gpt-4o-realtime-preview` enabled).

import crypto from 'node:crypto'
import { VoiceProvider, VoiceCapability } from './provider.interface.js'

const DEFAULT_MODEL = process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview'
const DEFAULT_VOICE = process.env.OPENAI_REALTIME_VOICE || 'marin'
const CALL_URL = 'https://api.openai.com/v1/realtime/calls'

function safetyIdentifier(userId) {
  return crypto
    .createHash('sha256')
    .update(`${process.env.OPENAI_SAFETY_SALT || 'notcookedjobs-safety-salt'}:${userId}`)
    .digest('hex')
}

export class OpenAIRealtimeProvider extends VoiceProvider {
  get id() { return 'openai' }
  get capabilities() {
    return [
      VoiceCapability.REALTIME_WEBRTC,
      VoiceCapability.FUNCTION_CALLING,
      VoiceCapability.SPEECH_TO_TEXT,
    ]
  }

  isAvailable() { return !!process.env.OPENAI_API_KEY }

  async createEphemeralSession({ userId, instructions, tools = [], voice, model, maxSessionSeconds }) {
    if (!this.isAvailable()) { const e = new Error('OPENAI_API_KEY missing'); e.code = 'PROVIDER_UNAVAILABLE'; throw e }
    const body = {
      session: {
        type: 'realtime',
        model: model || DEFAULT_MODEL,
        instructions,
        audio: {
          input: {
            turn_detection: {
              type: 'server_vad',
              threshold: 0.5,
              prefix_padding_ms: 300,
              silence_duration_ms: 500,
              create_response: true,
              interrupt_response: true,
            },
            transcription: { model: 'gpt-4o-transcribe' },
          },
          output: { voice: voice || DEFAULT_VOICE },
        },
        ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
        ...(maxSessionSeconds ? { max_response_output_tokens: undefined } : {}),
      },
    }
    const res = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
        'OpenAI-Safety-Identifier': safetyIdentifier(userId),
      },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const e = new Error(data?.error?.message || `OpenAI Realtime error ${res.status}`)
      e.code = 'REALTIME_MINT_FAILED'
      e.status = res.status
      throw e
    }
    return {
      value: data.value,
      expires_at: data.expires_at,
      model: DEFAULT_MODEL,
      provider: this.id,
      callUrl: CALL_URL,
      raw: undefined, // never expose full payload to callers
    }
  }

  async healthCheck() { return { ok: this.isAvailable(), provider: this.id, reason: this.isAvailable() ? null : 'OPENAI_API_KEY missing' } }
}
