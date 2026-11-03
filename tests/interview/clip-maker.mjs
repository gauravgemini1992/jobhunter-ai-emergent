// The admin clip maker: the tool that makes the nine short talking videos of the interviewers (services/interview/avatar/clip-maker.js,
// clip-jobs.js, clip-admin.js), run against a fake speech service, a fake Simli and an in-memory store. Nothing here calls a paid service.
//
// What has to hold, because each of these is a way to waste money, show the wrong person or leak the key:
//   - a clip says exactly the example line on the pages, in the voice and with the delivery of the live call, from the face the live call uses
//   - only a signed-in admin can start one (the route sits behind the admin guard), the key is never sent to the browser or into an error
//   - one clip at a time, never more than three full sets a day, nothing starts without an explicit confirmation
//   - a failed clip says why in plain words and never stops the others; a clip made for an older line or face is marked as out of date
//   - a restart in the middle of a clip does not leave it "making" for ever
//
// Plain node:  node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/clip-maker.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'
import { EXAMPLE_LINES } from '../../services/interview/interviewer-example-lines.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'
import { AVATAR_VOICES, speechInstructions } from '../../services/interview/avatar/speech-style.js'
import { SIMLI_PRESET_FACES, resolveCharacterAsset } from '../../services/interview/avatar/character-assets.js'
import { SimliAvatarProvider } from '../../services/interview/avatar/simli-provider.js'
import {
  CLIP_SIDE, MAX_CLIP_SECONDS, MAX_STARTS_PER_DAY, STALE_AFTER_MS, planClip, makeClip,
} from '../../services/interview/avatar/clip-maker.js'
import { createClipMaker, createMemoryClipStore } from '../../services/interview/avatar/clip-jobs.js'
import { adminClipRoute } from '../../services/interview/avatar/clip-admin.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8') } catch { return '' } }
const t = createSuite('clip-maker')

const KEY = 'sk-simli-SECRET-KEY-0123456789'
const MP4 = 'https://api.simli.ai/static/mp4/abc/clip-one.mp4'
const HLS = 'https://api.simli.ai/static/hls/abc/clip-one.m3u8'

// A made-up voice: a 220 Hz tone at 24 kHz, 16-bit, mono, loud enough to count as speech. `seconds` long.
function tone(seconds, rate = 24000) {
  const n = Math.round(seconds * rate)
  const buf = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i += 1) buf.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 220 * i) / rate)), i * 2)
  return buf
}

function fakeSpeech({ seconds = 7 } = {}) {
  const calls = []
  return {
    calls,
    name: 'fake-tts',
    supportsTTS: () => true,
    async synthesizeSpeech(args) { calls.push(args); return { bytes: tone(seconds), sampleRate: 24000 } },
  }
}

function fakeSimli({ answer, status = 200, delayMs = 0, onCall } = {}) {
  const calls = []
  let inFlight = 0
  let peak = 0
  const fn = async (url, init = {}) => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    const call = { url, method: init.method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null }
    calls.push(call)
    onCall?.(call)
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    inFlight -= 1
    const body = typeof answer === 'function' ? answer(call) : (answer === undefined ? { hls_url: HLS, mp4_url: MP4, warnings: [] } : answer)
    return { ok: status >= 200 && status < 300, status, json: async () => body }
  }
  fn.calls = calls
  fn.peak = () => peak
  return fn
}

const providerWith = (tts, fetchImpl) => new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts, fetchImpl, speechCache: null })
const BASE = 'https://api.simli.ai'

// =========================================================================================================
t.section('1. the plan for one clip: the words, the voice, the face')
for (const character of INTERVIEWER_CHARACTERS) {
  const plan = planClip(character.id, {})
  const tag = `${character.displayName}`
  t.eq(plan.line, EXAMPLE_LINES[character.id], `${tag}: the clip says exactly the example line on the pages`)
  t.eq(plan.voice, AVATAR_VOICES[character.id], `${tag}: the voice is the one the live interview gives this interviewer`)
  t.eq(plan.instructions, speechInstructions({ characterId: character.id, moment: 'opening', warmth: character.personality.baseWarmth }, {}).instructions, `${tag}: the delivery is the live call's opening delivery (welcoming, clear), with this interviewer's own warmth`)
  t.eq(plan.faceId, SIMLI_PRESET_FACES[character.id].id, `${tag}: the face is the one the live interview animates`)
  t.eq(plan.name, character.displayName, `${tag}: named as in the roster`)
}
t.eq(planClip(1, { SIMLI_CHARACTER_01_FACE_ID: 'custom-face-id-1' }).faceId, resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: 'custom-face-id-1' }).faceId, 'a custom face set for the live call is the face the clip animates')
t.eq(planClip(2, { INTERVIEW_TTS_VOICE_MAP: '{"2":"cedar"}' }).voice, 'cedar', 'a voice changed for the live call is the voice of the clip')
for (const bad of [0, 10, -1, 1.5, '1', null, undefined, NaN]) t.throws(() => planClip(bad, {}), `${JSON.stringify(bad)} is not an interviewer`)
t.eq((() => { try { planClip(12, {}) } catch (e) { return e.code } return null })(), 'clip-unknown-character', 'an unknown interviewer is refused with its own code')

// =========================================================================================================
t.section('2. making one clip: what is sent to the speech service and to Simli')
{
  const tts = fakeSpeech({ seconds: 7 })
  const simli = fakeSimli()
  const plan = planClip(5, {})
  const out = await makeClip(plan, { provider: providerWith(tts, simli), apiKey: KEY, baseUrl: BASE, fetchImpl: simli, userId: 'admin_1' })
  t.eq(tts.calls.length, 1, 'the speech is made once')
  t.eq(tts.calls[0].text, EXAMPLE_LINES[5], 'the speech service is given exactly the example line')
  t.eq(tts.calls[0].voice, AVATAR_VOICES[5], 'in the interviewer\'s voice')
  t.eq(tts.calls[0].instructions, plan.instructions, 'with the live call\'s delivery')
  t.eq(tts.calls[0].userId, 'admin_1', 'the speech is charged to the admin who asked, as the usage record shows')
  t.eq(simli.calls.length, 1, 'Simli is asked once')
  const call = simli.calls[0]
  t.eq(call.url, `${BASE}/static/audio`, 'to the static video address')
  t.eq(call.method, 'POST', 'with POST')
  t.eq(call.headers['x-simli-api-key'], KEY, 'the key travels in the header Simli asks for')
  t.ok(!JSON.stringify(call.body).includes(KEY), 'and never in the body')
  t.eq(call.body.faceId, SIMLI_PRESET_FACES[5].id, 'the face is the live call\'s face for this interviewer')
  t.eq([call.body.audioFormat, call.body.audioSampleRate, call.body.audioChannelCount], ['pcm16', 16000, 1], 'the sound is described as what it is: 16-bit, 16 kHz, one channel')
  t.eq([call.body.streaming_width, call.body.streaming_height], [CLIP_SIDE, CLIP_SIDE], 'the picture asked for is a square')
  const audio = Buffer.from(call.body.audioBase64, 'base64')
  t.inRange(audio.length / 2 / 16000, 6, 8, 'the sound sent is about the seven seconds that were spoken (24 kHz brought down to 16 kHz)')
  t.eq(out.mp4_url, MP4, 'the answer carries the address of the video')
  t.eq(out.hls_url, HLS, 'and of the streaming version')
  t.inRange(out.seconds, 6, 8, 'and how long the speech runs')
  t.eq([out.voice, out.line, out.face_id], [AVATAR_VOICES[5], EXAMPLE_LINES[5], SIMLI_PRESET_FACES[5].id], 'and what it was made from')
}
{
  // Simli refuses
  const simli = fakeSimli({ status: 422, answer: { detail: [{ msg: `audio is too short for key ${KEY}` }] } })
  let error = null
  try { await makeClip(planClip(1, {}), { provider: providerWith(fakeSpeech(), simli), apiKey: KEY, baseUrl: BASE, fetchImpl: simli, userId: 'a' }) } catch (e) { error = e }
  t.eq(error?.code, 'clip-simli-failed', 'a refusal from Simli is its own kind of failure')
  t.ok(/422/.test(error?.message || ''), 'it says the status Simli gave')
  t.ok(!(error?.message || '').includes(KEY), 'and never carries the key, even if Simli echoes it')
}
for (const [label, answer] of [
  ['no video address', { hls_url: HLS }],
  ['an empty answer', null],
  ['an address on another host', { mp4_url: 'https://evil.example.com/x.mp4' }],
  ['an address that is not https', { mp4_url: 'http://api.simli.ai/static/mp4/a/b.mp4' }],
  ['an address that only looks like Simli', { mp4_url: 'https://api.simli.ai.evil.example.com/static/mp4/a/b.mp4' }],
  ['an address with a login in front', { mp4_url: 'https://api.simli.ai@evil.example.com/static/mp4/a/b.mp4' }],
]) {
  const simli = fakeSimli({ answer })
  let error = null
  try { await makeClip(planClip(1, {}), { provider: providerWith(fakeSpeech(), simli), apiKey: KEY, baseUrl: BASE, fetchImpl: simli, userId: 'a' }) } catch (e) { error = e }
  t.eq(error?.code, 'clip-simli-bad-answer', `${label}: refused, so a clip is never "ready" without a video on Simli's own host`)
}
{
  // too long: nothing is sent to Simli
  const simli = fakeSimli()
  let error = null
  try { await makeClip(planClip(1, {}), { provider: providerWith(fakeSpeech({ seconds: MAX_CLIP_SECONDS + 5 }), simli), apiKey: KEY, baseUrl: BASE, fetchImpl: simli, userId: 'a' }) } catch (e) { error = e }
  t.eq(error?.code, 'clip-too-long', `speech longer than ${MAX_CLIP_SECONDS} seconds is refused`)
  t.eq(simli.calls.length, 0, 'before anything is sent to Simli')
}
{
  // no speech service
  const noSpeech = { name: 'none', supportsTTS: () => false }
  const simli = fakeSimli()
  let error = null
  try { await makeClip(planClip(1, {}), { provider: providerWith(noSpeech, simli), apiKey: KEY, baseUrl: BASE, fetchImpl: simli, userId: 'a' }) } catch (e) { error = e }
  t.ok(!!error && simli.calls.length === 0, 'with no speech service the clip fails and Simli is not asked')
}
{
  // the request has a time limit
  const slow = (url, init) => new Promise((resolve, reject) => { init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))) })
  let error = null
  const started = Date.now()
  try { await makeClip(planClip(1, {}), { provider: providerWith(fakeSpeech(), slow), apiKey: KEY, baseUrl: BASE, fetchImpl: slow, userId: 'a', timeoutMs: 60 }) } catch (e) { error = e }
  t.eq(error?.code, 'clip-simli-timeout', 'a Simli that never answers ends as a timeout')
  t.ok(Date.now() - started < 3000, 'after the time that was set, not after the server gives up')
}

// =========================================================================================================
t.section('3. the jobs: one at a time, recorded, honest about failure')
const tick = () => new Promise((r) => setTimeout(r, 5))
function deferred() { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const okResult = (id) => ({ mp4_url: `https://api.simli.ai/static/mp4/x/${id}.mp4`, hls_url: `https://api.simli.ai/static/hls/x/${id}.m3u8`, seconds: 6.5 + id / 10, warnings: [], voice: AVATAR_VOICES[id], line: EXAMPLE_LINES[id], face_id: SIMLI_PRESET_FACES[id].id })

{
  const store = createMemoryClipStore()
  const gates = new Map()
  const order = []
  let inFlight = 0
  let peak = 0
  const make = async (id) => {
    order.push(id); inFlight += 1; peak = Math.max(peak, inFlight)
    const gate = deferred(); gates.set(id, gate)
    try { await gate.promise } finally { inFlight -= 1 }
    return okResult(id)
  }
  let clock = new Date('2026-11-04T10:00:00Z')
  const maker = createClipMaker({ store, make, now: () => clock })
  const first = await maker.status()
  t.eq(first.clips.length, 9, 'the status lists all nine interviewers')
  t.eq(first.clips.map((c) => c.id), [1, 2, 3, 4, 5, 6, 7, 8, 9], 'in roster order')
  t.ok(first.clips.every((c) => c.status === 'none' && c.mp4_url === null), 'none made yet')
  t.eq(first.clips.map((c) => c.line), INTERVIEWER_CHARACTERS.map((c) => EXAMPLE_LINES[c.id]), 'each with the line it would say')
  t.eq(first.clips.map((c) => c.face_name), INTERVIEWER_CHARACTERS.map((c) => SIMLI_PRESET_FACES[c.id].name), 'and the name of the face that would say it')
  t.eq(first.starts_today, 0, 'no clip has been started today')
  t.eq(first.max_starts_per_day, MAX_STARTS_PER_DAY, 'and the limit is shown')

  const started = await maker.start({ characterIds: [3, 1], actor: 'admin_1' })
  t.eq(started.accepted, [3, 1], 'the two asked for are accepted, in the order asked')
  t.eq(started.skipped, [], 'none is skipped')
  const during = await maker.status()
  t.eq(during.clips.filter((c) => c.status === 'making').map((c) => c.id), [1, 3], 'both show as being made at once, before either is finished')
  t.eq(during.busy, true, 'and the maker is busy')
  t.eq(during.starts_today, 2, 'two starts are counted')
  await tick()
  t.eq(order, [3], 'only one is being made: the next waits for the first')
  gates.get(3).resolve()
  await tick(); await tick()
  t.eq(order, [3, 1], 'then the second begins')
  const mid = await maker.status()
  t.eq(mid.clips.find((c) => c.id === 3).status, 'ready', 'the first is ready')
  t.eq(mid.clips.find((c) => c.id === 3).mp4_url, okResult(3).mp4_url, 'with its video address')
  t.eq(mid.clips.find((c) => c.id === 1).status, 'making', 'while the second is still being made')
  gates.get(1).resolve()
  await maker.waitIdle()
  t.eq(peak, 1, 'never two at once')
  const done = await maker.status()
  t.eq(done.busy, false, 'when both are done the maker is idle')
  t.ok(done.clips.filter((c) => [1, 3].includes(c.id)).every((c) => c.status === 'ready' && c.up_to_date === true && typeof c.made_at === 'string' && c.seconds > 0), 'each is ready, up to date, dated and timed')
  t.eq(done.clips.find((c) => c.id === 1).voice, AVATAR_VOICES[1], 'and records the voice it was spoken in')

  // asking again for one that is being made
  const again = deferred()
  const maker2 = createClipMaker({ store: createMemoryClipStore(), make: async () => { await again.promise; return okResult(2) }, now: () => clock })
  await maker2.start({ characterIds: [2], actor: 'a' })
  const second = await maker2.start({ characterIds: [2], actor: 'a' })
  t.eq(second.accepted, [], 'a clip that is already being made is not started a second time')
  t.eq(second.skipped, [{ id: 2, reason: 'already_making' }], 'and the reason is given')
  t.eq((await maker2.status()).starts_today, 1, 'and costs no second start')
  again.resolve(); await maker2.waitIdle()
}

{
  // a failure does not stop the others, and says why
  const store = createMemoryClipStore()
  const make = async (id) => {
    if (id === 2) throw Object.assign(new Error(`Simli POST /static/audio failed with status 422: bad audio (key ${KEY})`), { code: 'clip-simli-failed' })
    return okResult(id)
  }
  const maker = createClipMaker({ store, make, now: () => new Date('2026-11-04T10:00:00Z'), secrets: [KEY] })
  await maker.start({ characterIds: [1, 2, 3], actor: 'a' })
  await maker.waitIdle()
  const s = await maker.status()
  t.eq(s.clips.slice(0, 3).map((c) => c.status), ['ready', 'failed', 'ready'], 'one failure leaves the other two made')
  const failed = s.clips[1]
  t.ok(/422/.test(failed.error) && failed.error.length <= 300, 'the failure says what Simli answered, in a line')
  t.ok(!failed.error.includes(KEY), 'without the key')
  t.eq(failed.mp4_url, null, 'and offers no video')
  // after a failure it can be started again
  const retry = await maker.start({ characterIds: [2], actor: 'a' })
  t.eq(retry.accepted, [2], 'a failed clip can be tried again')
}

{
  // a clip made for an older line or face is marked as out of date
  const store = createMemoryClipStore()
  await store.put({ character_id: 4, status: 'ready', line: 'An older line.', voice: AVATAR_VOICES[4], face_id: SIMLI_PRESET_FACES[4].id, mp4_url: MP4, hls_url: HLS, seconds: 6, made_at: '2026-11-01T10:00:00.000Z' })
  await store.put({ character_id: 5, status: 'ready', line: EXAMPLE_LINES[5], voice: AVATAR_VOICES[5], face_id: 'an-older-face-id', mp4_url: MP4, hls_url: HLS, seconds: 6, made_at: '2026-11-01T10:00:00.000Z' })
  await store.put({ character_id: 6, status: 'ready', line: EXAMPLE_LINES[6], voice: 'a-voice-that-was-changed', face_id: SIMLI_PRESET_FACES[6].id, mp4_url: MP4, hls_url: HLS, seconds: 6, made_at: '2026-11-01T10:00:00.000Z' })
  await store.put({ character_id: 7, status: 'ready', line: EXAMPLE_LINES[7], voice: AVATAR_VOICES[7], face_id: SIMLI_PRESET_FACES[7].id, mp4_url: MP4, hls_url: HLS, seconds: 6, made_at: '2026-11-01T10:00:00.000Z' })
  const maker = createClipMaker({ store, make: async () => okResult(1), now: () => new Date('2026-11-04T10:00:00Z') })
  const s = await maker.status()
  t.eq([4, 5, 6, 7].map((id) => s.clips.find((c) => c.id === id).up_to_date), [false, false, false, true], 'a different line, face or voice than today\'s marks the clip as out of date; the same does not')
}

{
  // a restart in the middle of a clip
  const store = createMemoryClipStore()
  await store.put({ character_id: 8, status: 'making', started_at: '2026-11-04T09:00:00.000Z' })
  await store.put({ character_id: 9, status: 'making', started_at: '2026-11-04T09:58:00.000Z' })
  const maker = createClipMaker({ store, make: async (id) => okResult(id), now: () => new Date('2026-11-04T10:00:00Z') })
  const s = await maker.status()
  t.eq(s.clips.find((c) => c.id === 8).status, 'failed', 'a clip that has been "making" for longer than the limit shows as failed')
  t.ok(/interrupted|restart/i.test(s.clips.find((c) => c.id === 8).error), 'and says it was interrupted')
  t.eq(s.clips.find((c) => c.id === 9).status, 'making', 'one started two minutes ago is still being made')
  t.eq(STALE_AFTER_MS, 10 * 60 * 1000, 'ten minutes is the limit')
  const restart = await maker.start({ characterIds: [8, 9], actor: 'a' })
  t.eq(restart.accepted, [8], 'the interrupted one can be started again, the recent one cannot')
  await maker.waitIdle()
}

{
  // the daily limit
  const store = createMemoryClipStore()
  const maker = createClipMaker({ store, make: async (id) => okResult(id), now: () => new Date('2026-11-04T10:00:00Z') })
  for (let i = 0; i < 3; i += 1) { const r = await maker.start({ characterIds: [1, 2, 3, 4, 5, 6, 7, 8, 9], actor: 'a' }); t.eq(r.accepted.length, 9, `full set ${i + 1} of the day is accepted`); await maker.waitIdle() }
  const over = await maker.start({ characterIds: [1], actor: 'a' })
  t.eq(over.accepted, [], 'a fourth full set in a day is refused')
  t.eq(over.refused, 'daily_limit', 'with the reason')
  t.eq((await maker.status()).starts_today, 27, 'twenty-seven starts today')
  // and it resets a day later
  const later = createClipMaker({ store, make: async (id) => okResult(id), now: () => new Date('2026-11-05T10:01:00Z') })
  t.eq((await later.status()).starts_today, 0, 'a day later the count is back to zero')
  t.eq((await later.start({ characterIds: [1], actor: 'a' })).accepted, [1], 'and a clip can be made again')
  await later.waitIdle()
}

{
  // bad ids
  const maker = createClipMaker({ store: createMemoryClipStore(), make: async (id) => okResult(id), now: () => new Date() })
  const r = await maker.start({ characterIds: [1, 1, 12, 'x', 2.5, 3], actor: 'a' })
  t.eq(r.accepted, [1, 3], 'an id given twice is made once, and anything that is not an interviewer is dropped')
  t.eq(r.skipped.map((s) => s.reason).sort(), ['unknown_character', 'unknown_character', 'unknown_character'], 'with the reason for each')
  await maker.waitIdle()
}

// =========================================================================================================
t.section('4. the admin route')
function routeWith(maker, { env = { SIMLI_API_KEY: KEY } } = {}) {
  return (route, method, body, query = '') => adminClipRoute({ route, method, url: `http://x${route}${query}`, readBody: async () => { if (body === 'bad-json') throw new Error('bad json'); return body }, actor: 'admin_1', env, maker })
}
{
  const maker = createClipMaker({ store: createMemoryClipStore(), make: async (id) => okResult(id), now: () => new Date('2026-11-04T10:00:00Z') })
  const call = routeWith(maker)
  t.eq(await call('/admin/payments', 'GET'), null, 'a route that is not about interviewer clips is left to the rest of the admin routes')
  t.eq(await call('/admin/interviewer-clips', 'DELETE'), null, 'so is a method it does not have')
  const view = await call('/admin/interviewer-clips', 'GET')
  t.eq(view.status, 200, 'the list answers')
  t.eq(view.body.clips.length, 9, 'with nine entries')
  t.eq(view.body.simli_configured, true, 'and says the Simli key is set')
  t.ok(!JSON.stringify(view.body).includes(KEY), 'without ever showing the key')
  t.ok(!JSON.stringify(view.body).includes(SIMLI_PRESET_FACES[1].id), 'or a face id')
  t.eq(view.audit, undefined, 'looking is not written to the audit log')

  for (const [label, body] of [['no body', undefined], ['an empty body', {}], ['confirm false', { character_ids: [1], confirm: false }], ['confirm as text', { character_ids: [1], confirm: 'true' }], ['a body that is not JSON', 'bad-json']]) {
    const r = await call('/admin/interviewer-clips/make', 'POST', body)
    t.ok(r.status === 400 && r.body.ok === false && r.body.code === 'CONFIRM_REQUIRED', `${label}: nothing starts without an explicit confirmation`)
  }
  t.eq((await maker.status()).starts_today, 0, 'and nothing was started')
  for (const [label, ids] of [['no ids', undefined], ['an empty list', []], ['a word that is not "all"', 'some'], ['an object', { 1: true }], ['ten of them', [1, 2, 3, 4, 5, 6, 7, 8, 9, 1]]]) {
    const r = await call('/admin/interviewer-clips/make', 'POST', { character_ids: ids, confirm: true })
    t.ok(r.status === 400 && r.body.code === 'IDS_REQUIRED', `${label}: refused, with a reason`)
  }
  const one = await call('/admin/interviewer-clips/make', 'POST', { character_ids: [4], confirm: true })
  t.eq(one.status, 202, 'a confirmed request is accepted, not finished: 202')
  t.eq(one.body.accepted, [4], 'and says what was accepted')
  t.eq(one.audit?.action, 'interviewer_clips.make', 'it is written to the audit log')
  t.eq(one.audit?.details?.character_ids, [4], 'with which interviewers')
  await maker.waitIdle()
  const all = await call('/admin/interviewer-clips/make', 'POST', { character_ids: 'all', confirm: true })
  t.eq(all.body.accepted, [1, 2, 3, 4, 5, 6, 7, 8, 9], '"all" means the nine')
  await maker.waitIdle()
  const over = await (async () => { const m = createClipMaker({ store: createMemoryClipStore(), make: async (id) => okResult(id), now: () => new Date('2026-11-04T10:00:00Z'), maxStartsPerDay: 2 }); const c = routeWith(m); return c('/admin/interviewer-clips/make', 'POST', { character_ids: [1, 2, 3], confirm: true }) })()
  t.eq([over.status, over.body.code], [429, 'DAILY_LIMIT'], 'over the daily limit the answer is 429, DAILY_LIMIT')
  t.eq(over.audit?.details?.refused, 'daily_limit', 'and the refusal is audited too')
}
{
  const maker = createClipMaker({ store: createMemoryClipStore(), make: async (id) => okResult(id), now: () => new Date() })
  const call = routeWith(maker, { env: {} })
  const view = await call('/admin/interviewer-clips', 'GET')
  t.eq(view.body.simli_configured, false, 'with no Simli key the list says so')
  const r = await call('/admin/interviewer-clips/make', 'POST', { character_ids: [1], confirm: true })
  t.eq([r.status, r.body.code], [503, 'SIMLI_NOT_CONFIGURED'], 'and a request is refused with 503 before anything starts')
  t.eq((await maker.status()).starts_today, 0, 'without using a start')
}
{
  // an unexpected failure is a plain 500 with a correlation id, never a stack trace
  const maker = { status: async () => { throw new Error(`database exploded near ${KEY}`) }, start: async () => { throw new Error('boom') } }
  const call = routeWith(maker)
  const r = await call('/admin/interviewer-clips', 'GET')
  t.eq(r.status, 500, 'an unexpected failure is a 500')
  t.ok(typeof r.body.correlation_id === 'string' && !JSON.stringify(r.body).includes('exploded') && !JSON.stringify(r.body).includes(KEY), 'with a correlation id, and nothing of the error or the key')
}

// =========================================================================================================
t.section('5. only an admin, only on the admin side, never from the public pages')
{
  const router = read('app/api/[[...path]]/route.js')
  const adminAt = router.indexOf("if (route.startsWith('/admin/'))")
  const forbiddenAt = router.indexOf("'Forbidden'", adminAt)
  const hookAt = router.indexOf('adminClipRoute', adminAt)
  t.ok(adminAt > 0 && forbiddenAt > adminAt && hookAt > forbiddenAt, 'the clip routes are reached only after the admin check has refused everyone else')
  const rateAt = router.indexOf("checkLimit(userId, 'admin')", adminAt)
  t.ok(rateAt > 0 && hookAt > rateAt, 'and after the admin rate limit')
  t.ok(/auditLog\(\{ userId, action: clipOp\.audit\.action/.test(router), 'the audit entry is written with the admin\'s id')
  t.ok(!/\/admin\/interviewer-clips/.test(router.slice(0, adminAt)), 'no clip route is defined before the admin check')
  t.ok(fs.existsSync(path.join(ROOT, 'app/(dashboard)/admin/interviewer-clips/page.jsx')), 'the admin page exists under the admin pages, which the admin layout guards')
  t.ok(/key: 'interviewer-clips'[^\n]*href: '\/admin\/interviewer-clips'/.test(read('packages/ui/admin/AdminShell.jsx')), 'and it is in the admin menu')
  const page = read('app/(dashboard)/admin/interviewer-clips/page.jsx')
  t.ok(!/\bconfirm\(|\balert\(|\bprompt\(/.test(page), 'the page asks "are you sure" on the page itself, never in a browser pop-up')
  t.ok(/\/api\/admin\/interviewer-clips/.test(page), 'the page uses the admin routes')
  // nothing public can reach the maker
  const hits = []
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      if (['node_modules', '.next', 'locations'].includes(ent.name)) continue
      const next = `${rel}/${ent.name}`
      if (ent.isDirectory()) walk(next)
      else if (/\.(jsx?|mjs)$/.test(ent.name) && /clip-maker|clip-jobs|clip-admin/.test(read(next))) hits.push(next)
    }
  }
  for (const dir of ['app', 'packages', 'components']) walk(dir)
  t.ok(hits.every((file) => file.startsWith('app/(dashboard)/admin/') || file === 'app/api/[[...path]]/route.js'), 'only the admin page and the API router mention the clip maker; no public page or shared piece does', hits.join(', '))
  const shared = ['packages/seo/video-interviewers.js', 'packages/seo/InterviewerStage.jsx', 'packages/seo/HomeInterviewer.jsx'].map(read).join('\n')
  t.ok(!/SIMLI_API_KEY|x-simli-api-key|api\.simli\.ai/.test(shared), 'the screens the public sees never mention the Simli key or its address')
}

t.finish()
