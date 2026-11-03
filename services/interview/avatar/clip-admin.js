// The admin side of the clip maker, behind the admin guard in app/api/[[...path]]/route.js (a signed-in admin, rate limited). This module never
// decides WHO may call it: the route does, and passes the signed-in admin's id as `actor`. It is the same shape as services/payments/admin-billing.js.
//
//   GET  /admin/interviewer-clips         the nine interviewers: line, voice, face, and whether a recording is made, being made, failed or out of date
//   POST /admin/interviewer-clips/make    { character_ids: [1..9] | "all", confirm: true }   starts the recordings and answers at once (202)
//
// Starting uses the studio's Simli account and the speech service, so it needs `confirm: true` in so many words, and the daily limit in
// clip-maker.js applies. Everything that starts something returns an `audit` entry for the route to write to the audit log. The Simli key is never
// in an answer, and neither is a face id.
import { INTERVIEWER_CHARACTERS } from '../interviewer-persona.js'
import { SimliAvatarProvider } from './simli-provider.js'
import { DEFAULT_BASE_URL, makeClip, planClip } from './clip-maker.js'
import { createClipMaker } from './clip-jobs.js'
import { log } from '@/lib/logger'
import { v4 as uuidv4 } from 'uuid'

const answer = (status, body, audit) => ({ status, body, ...(audit ? { audit } : {}) })
const refuse = (status, code, error, extra = {}) => answer(status, { ok: false, error, code, ...extra })

const simliKey = (env) => (typeof env?.SIMLI_API_KEY === 'string' && env.SIMLI_API_KEY && env.SIMLI_API_KEY !== '__missing__' ? env.SIMLI_API_KEY : null)

async function bodyOf(readBody) {
  try {
    const b = await readBody()
    return b && typeof b === 'object' && !Array.isArray(b) ? b : {}
  } catch {
    return {}
  }
}

/** "all", or a list of one to nine; anything else is not a request. */
function idsOf(value) {
  if (value === 'all') return INTERVIEWER_CHARACTERS.map((c) => c.id)
  if (Array.isArray(value) && value.length >= 1 && value.length <= INTERVIEWER_CHARACTERS.length) return value
  return null
}

// One maker per server process: the recordings are made one at a time in the background, and that only works if every request talks to the same one.
let shared = null
async function sharedMaker(env) {
  if (!shared) {
    const { createMongoClipStore } = await import('./clip-store.js')
    const key = simliKey(env)
    const make = async (characterId, { actor } = {}) => {
      if (!key) throw Object.assign(new Error('The Simli key is not set on the server.'), { code: 'clip-no-key' })
      const baseUrl = env.SIMLI_BASE_URL || DEFAULT_BASE_URL
      // The live call's own provider makes the speech (so it sounds as the interviewer does in the call); it is never asked for a session here.
      const provider = new SimliAvatarProvider({ apiKey: key, baseUrl, speechCache: null })
      return makeClip(planClip(characterId, env), { provider, apiKey: key, baseUrl, userId: actor })
    }
    shared = createClipMaker({ store: createMongoClipStore(), make, env, secrets: [key, env.OPENAI_API_KEY], log })
  }
  return shared
}

// Returns null when this is not a clip route, so the caller carries on with the rest of the admin routes.
export async function adminClipRoute({ route, method, readBody, actor, env = process.env, maker } = {}) {
  const key = `${method} ${route}`
  if (key !== 'GET /admin/interviewer-clips' && key !== 'POST /admin/interviewer-clips/make') return null
  try {
    const m = maker || await sharedMaker(env)
    if (method === 'GET') return answer(200, { ok: true, simli_configured: !!simliKey(env), ...(await m.status()) })

    const body = await bodyOf(readBody)
    if (body.confirm !== true) return refuse(400, 'CONFIRM_REQUIRED', 'This uses the Simli account and the speech service. Confirm in so many words (confirm: true).')
    const ids = idsOf(body.character_ids)
    if (!ids) return refuse(400, 'IDS_REQUIRED', 'character_ids must be "all" or a list of one to nine interviewer numbers.')
    if (!simliKey(env)) return refuse(503, 'SIMLI_NOT_CONFIGURED', 'The Simli key is not set on the server, so no recording can be made.')

    const r = await m.start({ characterIds: ids, actor })
    const details = { character_ids: ids, accepted: r.accepted, skipped: r.skipped, refused: r.refused || null }
    const audit = { action: 'interviewer_clips.make', resource: 'interviewer_clips', details }
    if (r.refused === 'daily_limit') {
      return answer(429, { ok: false, code: 'DAILY_LIMIT', error: `That would pass the limit of ${r.max_starts_per_day} recordings in 24 hours (${r.starts_today} already started). Try again later.`, accepted: [], skipped: r.skipped }, audit)
    }
    return answer(202, { ok: true, accepted: r.accepted, skipped: r.skipped }, audit)
  } catch (e) {
    const correlationId = uuidv4().slice(0, 8)
    log.error('[clip-maker] admin action failed', { route, correlation_id: correlationId, code: e?.code || null, error: String(e?.message || e).replace(simliKey(env) || '\u0000', '[hidden]').slice(0, 160) })
    return refuse(500, 'ADMIN_ACTION_FAILED', 'That did not go through. Look at the server log for the correlation id.', { correlation_id: correlationId })
  }
}
