// The admin clip maker's bookkeeping: which recordings have been made, are being made, or failed, and the rules that keep it from wasting money.
//
//   - ONE recording at a time. A page request never waits for Simli: starting returns at once and the recordings are made in the background, one
//     after the other, by the server that took the request (a single long-lived process; see docs/interviewer-clips.md for what a restart does).
//   - At most MAX_STARTS_PER_DAY starts in any 24 hours (three full sets), counted from the stored record, so a restart does not reset it.
//   - A recording that is already being made is not started a second time.
//   - A failure is written down in plain words (never with a key in it), does not stop the recordings after it, and can be tried again.
//   - A recording that was "being made" when the server restarted is shown as failed after STALE_AFTER_MS, and can be started again.
//   - A finished recording remembers the line, voice and face it was made from, so the list can say "out of date" when any of them has changed
//     since (an example line was reworded, an interviewer got another face).
//
// The store is a small interface (list, get, put, recordStart, startsSince): MongoDB in production (clip-store.js), memory in tests.
import { INTERVIEWER_CHARACTERS } from '../interviewer-persona.js'
import { SIMLI_PRESET_FACES } from './character-assets.js'
import { MAX_STARTS_PER_DAY, STALE_AFTER_MS, hideSecrets, planClip } from './clip-maker.js'

const DAY_MS = 24 * 60 * 60 * 1000
const INTERRUPTED = 'This recording was interrupted, most likely because the server restarted while it was being made. Make it again.'

/** A store that keeps everything in memory. For tests. */
export function createMemoryClipStore() {
  const docs = new Map()
  const starts = []
  return {
    async list() { return [...docs.values()].map((d) => ({ ...d })) },
    async get(characterId) { const d = docs.get(characterId); return d ? { ...d } : null },
    async put(doc) { docs.set(doc.character_id, { ...doc }); return { ...doc } },
    async recordStart(entry) { starts.push({ ...entry }) },
    async startsSince(date) { return starts.filter((s) => s.at >= date).length },
  }
}

const textOf = (value) => (typeof value === 'string' ? value : null)
const numberOf = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * @param {object} options
 * @param {ReturnType<typeof createMemoryClipStore>} options.store
 * @param {(characterId: number, ctx: { actor?: string }) => Promise<object>} options.make makes one recording (clip-admin.js wires the real one)
 * @param {() => Date} [options.now]
 * @param {number} [options.maxStartsPerDay]
 * @param {number} [options.staleAfterMs]
 * @param {Record<string, string | undefined>} [options.env] read for the face and voice a recording would be made with today
 * @param {Array<string | undefined>} [options.secrets] removed from anything that is kept or shown
 * @param {{ info?: Function, error?: Function }} [options.log]
 */
export function createClipMaker({ store, make, now = () => new Date(), maxStartsPerDay = MAX_STARTS_PER_DAY, staleAfterMs = STALE_AFTER_MS, env = process.env, secrets = [], log = {} } = {}) {
  const queue = []
  let loop = null

  const errorLine = (error) => hideSecrets(String(error?.message || error || 'It failed for a reason that was not given.'), secrets).replace(/\s+/g, ' ').trim().slice(0, 240)

  const isStale = (doc) => doc?.status === 'making' && !(now().getTime() - new Date(doc.started_at || 0).getTime() <= staleAfterMs)

  async function runOne(characterId, actor) {
    const doc = (await store.get(characterId)) || { character_id: characterId }
    try {
      const result = await make(characterId, { actor })
      await store.put({
        ...doc, status: 'ready', error: null, finished_at: now().toISOString(), made_at: now().toISOString(),
        mp4_url: result.mp4_url, hls_url: result.hls_url || null, seconds: result.seconds, warnings: result.warnings || [],
        line: result.line, voice: result.voice, face_id: result.face_id,
      })
      log.info?.('[clip-maker] recording made', { character_id: characterId, seconds: result.seconds })
    } catch (error) {
      await store.put({ ...doc, status: 'failed', error: errorLine(error), finished_at: now().toISOString(), mp4_url: null, hls_url: null }).catch(() => {})
      log.error?.('[clip-maker] recording failed', { character_id: characterId, code: error?.code || null, error: errorLine(error) })
    }
  }

  function kick() {
    if (loop) return
    loop = (async () => {
      try {
        while (queue.length) {
          const next = queue.shift()
          try { await runOne(next.characterId, next.actor) } catch { /* runOne reports its own failures */ }
        }
      } finally { loop = null }
    })()
  }

  return {
    /** Resolves when nothing is being made and nothing is waiting. */
    async waitIdle() { while (loop) await loop },

    async status() {
      const docs = new Map((await store.list()).map((d) => [d.character_id, d]))
      const startsToday = await store.startsSince(new Date(now().getTime() - DAY_MS))
      const clips = INTERVIEWER_CHARACTERS.map((character) => {
        const id = character.id
        let plan = null
        try { plan = planClip(id, env) } catch { /* no face or no line: shown as out of date */ }
        const stored = docs.get(id) || null
        const stale = isStale(stored)
        const status = !stored ? 'none' : stale ? 'failed' : stored.status
        const ready = status === 'ready'
        return {
          id,
          name: character.displayName,
          first_name: String(character.displayName).split(/\s+/)[0].replace(/\.$/, ''),
          face_name: SIMLI_PRESET_FACES[id]?.name || null,
          photo: `/interviewers/${character.slug}-512.jpg`,
          line: plan?.line || null,
          voice: plan?.voice || null,
          status,
          up_to_date: ready ? !!plan && stored.line === plan.line && stored.face_id === plan.faceId && stored.voice === plan.voice : null,
          mp4_url: ready ? textOf(stored.mp4_url) : null,
          seconds: ready ? numberOf(stored.seconds) : null,
          made_at: ready ? textOf(stored.made_at) : null,
          started_at: textOf(stored?.started_at),
          error: status === 'failed' ? (stale ? INTERRUPTED : textOf(stored.error)) : null,
        }
      })
      return { busy: !!loop || queue.length > 0, starts_today: startsToday, max_starts_per_day: maxStartsPerDay, clips }
    },

    /**
     * Starts the recordings for these interviewers. Returns at once: { accepted, skipped, refused? }.
     * `refused: 'daily_limit'` means nothing was started because it would pass the limit for the day.
     */
    async start({ characterIds, actor } = {}) {
      const known = new Set(INTERVIEWER_CHARACTERS.map((c) => c.id))
      const wanted = []
      const skipped = []
      for (const id of Array.isArray(characterIds) ? characterIds : []) {
        if (typeof id === 'number' && Number.isInteger(id) && known.has(id)) { if (!wanted.includes(id)) wanted.push(id) } else skipped.push({ id, reason: 'unknown_character' })
      }
      const accepted = []
      for (const id of wanted) {
        const existing = await store.get(id)
        if (existing?.status === 'making' && !isStale(existing)) skipped.push({ id, reason: 'already_making' })
        else accepted.push(id)
      }
      if (accepted.length) {
        const startsToday = await store.startsSince(new Date(now().getTime() - DAY_MS))
        if (startsToday + accepted.length > maxStartsPerDay) return { accepted: [], skipped, refused: 'daily_limit', starts_today: startsToday, max_starts_per_day: maxStartsPerDay }
      }
      for (const id of accepted) {
        let plan = null
        try { plan = planClip(id, env) } catch { /* the recording itself will fail and say why */ }
        await store.recordStart({ at: now(), character_id: id, actor: actor || null })
        await store.put({ character_id: id, status: 'making', started_at: now().toISOString(), requested_by: actor || null, line: plan?.line || null, voice: plan?.voice || null, face_id: plan?.faceId || null, error: null, mp4_url: null, hls_url: null })
        queue.push({ characterId: id, actor })
      }
      if (accepted.length) kick()
      return { accepted, skipped }
    },
  }
}
