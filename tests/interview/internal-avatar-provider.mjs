// Server side of the interviewer avatars: the in-house "internal" provider (illustrated, opt-in), how the
// provider is chosen (nothing by default, photoreal Simli or the illustrated faces only on an explicit
// switch), which face plays each character, and what the browser is told about it.
//
// Run: node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/internal-avatar-provider.mjs
import fs from 'node:fs'
import { createSuite } from './internal-avatar-test-kit.mjs'
import { InterviewAvatarProvider, NullAvatarProvider } from '../../services/interview/avatar/avatar-provider.js'
import { InternalAvatarProvider, internalFaceId } from '../../services/interview/avatar/internal/internal-provider.js'
import { resolveCharacterAsset, SIMLI_PRESET_FACES, customFaceEnvVar } from '../../services/interview/avatar/character-assets.js'
import { getAvatarProvider, avatarProviderMode, toPublicAvatarView } from '../../services/interview/avatar/index.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'

const t = createSuite('internal-avatar-provider')
const IDS = INTERVIEWER_CHARACTERS.map(c => c.id)

// ---------------------------------------------------------------------------------------------------
t.section('1. the internal provider')
{
  const p = new InternalAvatarProvider()
  t.ok(p instanceof InterviewAvatarProvider, 'it plugs into the same provider contract as Simli')
  t.eq(p.providerName, 'internal', 'it names itself "internal"')
  t.eq(p.isConfigured(), true, 'it needs no key, no account and no network, so it is always configured')
  const caps = p.capabilities()
  t.eq(caps, { realtimeLipSync: true, automaticIdleMotion: true, explicitEmotionControl: true, explicitGazeControl: true, textInput: true }, 'it honestly reports what it can do (lip-sync from text, idle motion, expressions, gaze)')

  const realFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = () => { fetchCalls++; throw new Error('no network allowed in the free avatar') }
  try {
    for (const id of IDS) {
      const handle = await p.createRealtimeSession({ faceId: internalFaceId(id), characterId: id, sessionAggregator: `interview:${id}` })
      t.eq(handle.provider, 'internal', `character ${id}: the session handle says who rendered it`)
      t.eq(handle.clientRendered, true, `character ${id}: the handle says the browser draws it`)
      t.eq(handle.characterId, id, `character ${id}: the handle names the character`)
      t.ok(!('sessionToken' in handle) || handle.sessionToken === null, `character ${id}: there is no token to leak`)
      t.ok(!JSON.stringify(handle).match(/key|secret|password/i), `character ${id}: nothing key-like is in the handle`)
    }
    await t.rejects(() => p.createRealtimeSession({ faceId: 'internal-00', characterId: 0 }), 'an unknown character is refused', 'avatar-unknown-character')
    await t.rejects(() => p.createRealtimeSession({ characterId: 10 }), 'character 10 is not in the roster', 'avatar-unknown-character')
    await t.rejects(() => p.createRealtimeSession({}), 'a call with no character is refused', 'avatar-unknown-character')
    await t.rejects(() => p.prepareSpeechAudio({ text: 'Tell me about yourself.', userId: 'u1' }), 'the server never makes audio: the browser speaks', 'avatar-client-rendered')
    await p.endSession({ sessionToken: 'whatever' })
    t.ok(true, 'endSession is a harmless no-op')
    t.eq(fetchCalls, 0, 'the whole provider never touched the network')
  } finally { globalThis.fetch = realFetch }

  const handleFromFaceId = await p.createRealtimeSession({ faceId: 'internal-07' })
  t.eq(handleFromFaceId.characterId, 7, 'the character can also be read back from the face id')
  t.eq(internalFaceId(3), 'internal-03', 'face ids are stable, zero-padded and never collide with Simli ids')
  t.eq(IDS.map(internalFaceId).length, new Set(IDS.map(internalFaceId)).size, 'every character has its own face id')
}

// ---------------------------------------------------------------------------------------------------
t.section('2. choosing the provider')
{
  t.eq(avatarProviderMode({}), 'none', 'nothing set -> no avatar: the plain voice orb, exactly as before')
  t.eq(avatarProviderMode(undefined), 'none', 'no env object -> still none (never a crash)')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: '' }), 'none', 'empty value -> none')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'auto' }), 'none', '"auto" means none: nothing is ever chosen implicitly')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'internal' }), 'internal', '"internal" is the explicit opt-in to the illustrated faces')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: '  INTERNAL ' }), 'internal', 'case and spaces do not matter')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'simli' }), 'simli', '"simli" is the explicit opt-in to the photoreal avatars')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'SIMLI' }), 'simli', 'case-insensitive opt-in')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: ' simli ' }), 'simli', 'stray spaces around the value do not break the opt-in')
  for (const off of ['none', 'off', 'null', 'disabled', 'false', '0', ' Off ']) t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: off }), 'none', `"${off}" turns the avatar off`)
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'intrnal' }), 'none', 'a typo means none, never the illustrated faces and never the paid provider')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'similli' }), 'none', 'a typo in "simli" never switches the paid provider on')

  t.eq(getAvatarProvider({}).providerName, 'null', 'default provider is the null provider (plain orb)')
  t.ok(getAvatarProvider({}).isConfigured() === false, 'and it reports itself unconfigured, so nothing tries to mint a session')
  t.ok(getAvatarProvider({}) === getAvatarProvider({}), 'the same instance is reused')
  t.eq(getAvatarProvider({ SIMLI_API_KEY: 'sk-live-123' }).providerName, 'null', 'a Simli key lying around does NOT switch on a paid avatar')
  t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'internal', SIMLI_API_KEY: 'sk-live-123' }).providerName, 'internal', 'explicit internal wins over a key')
  const simli = getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'sk-live-123' })
  t.eq(simli.providerName, 'simli', 'opting in with a key gives Simli')
  t.eq(simli.isConfigured(), true, 'and it is configured')
  t.eq(simli.hasBudgetGuard, true, 'the provider the factory builds always carries the monthly spending guard')
  t.ok(simli === getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'sk-live-123' }), 'Simli instance is reused for the same key')
  t.ok(simli !== getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'sk-live-123', SIMLI_MONTHLY_MINUTES_CAP: '900' }), 'a changed cap builds a new provider, so the new cap is honoured')
  t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli' }).providerName, 'null', 'opting in to Simli with no key degrades to "off", not to a surprise')
  t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: '__missing__' }).providerName, 'null', 'the registry "__missing__" sentinel counts as no key')
  const off = getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'none', SIMLI_API_KEY: 'sk-live-123' })
  t.ok(off instanceof NullAvatarProvider && off.isConfigured() === false, 'the kill switch beats everything, key included')
  t.eq(getAvatarProvider().providerName, getAvatarProvider(process.env).providerName, 'with no argument it reads the real environment')
}

// ---------------------------------------------------------------------------------------------------
t.section('3. which characters have a face')
{
  t.eq(IDS, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'sanity: the roster still has the nine interviewers')
  for (const id of IDS) {
    const a = resolveCharacterAsset(id, 'internal')
    t.eq(a.available, true, `character ${id} has an in-house face`)
    t.eq(a.characterId, id, `character ${id}: the asset names the character`)
    t.eq(a.faceId, internalFaceId(id), `character ${id}: the face id is the stable internal one`)
    t.ok(a.reason === undefined, `character ${id}: no excuse needed`)
  }
  for (const bad of [0, 10, -1, 1.5, '1', null, undefined, NaN]) {
    const a = resolveCharacterAsset(bad, 'internal')
    t.ok(a.available === false && a.reason === 'unknown_character' && a.faceId === null, `${String(bad)} is not a character`)
  }
  for (const id of IDS) t.eq(resolveCharacterAsset(id, 'null'), { characterId: id, available: false, faceId: null, reason: 'avatar_disabled' }, `character ${id} with the avatar off`)
  t.eq(resolveCharacterAsset(99, 'null').reason, 'unknown_character', 'an unknown character is still unknown when the avatar is off')

  // Simli: every character has a ready-made photoreal face, a custom face id overrides it
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  for (const id of IDS) {
    const a = resolveCharacterAsset(id, 'simli', {})
    t.eq(a.available, true, `Simli character ${id}: a ready-made face is available with nothing configured`)
    t.ok(UUID.test(a.faceId), `Simli character ${id}: the face id is a real id (${a.faceId})`)
    t.eq(a.faceId, SIMLI_PRESET_FACES[id].id, `Simli character ${id}: it is the preset ${SIMLI_PRESET_FACES[id].name}`)
  }
  t.eq(resolveCharacterAsset(1), { characterId: 1, available: true, faceId: SIMLI_PRESET_FACES[1].id }, 'with no provider argument and no env, character 1 has its ready-made face')
  t.eq(resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: 'face-abc' }), { characterId: 1, available: true, faceId: 'face-abc' }, 'a custom face id in the env replaces the preset')
  t.eq(resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: '  face-abc  ' }).faceId, 'face-abc', 'a custom face id is trimmed')
  t.eq(resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: '   ' }).faceId, SIMLI_PRESET_FACES[1].id, 'a blank custom value falls back to the preset instead of breaking the avatar')
  t.eq(resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: '' }).faceId, SIMLI_PRESET_FACES[1].id, 'an empty custom value falls back to the preset')
  t.eq(resolveCharacterAsset(3, 'simli', { SIMLI_CHARACTER_01_FACE_ID: 'face-abc' }).faceId, SIMLI_PRESET_FACES[3].id, "character 1's custom face never leaks onto character 3")
  for (const id of IDS) t.eq(resolveCharacterAsset(id, 'simli', { [customFaceEnvVar(id)]: `custom-${id}` }).faceId, `custom-${id}`, `character ${id}: its own env var (${customFaceEnvVar(id)}) overrides its preset`)
  t.eq(IDS.map(customFaceEnvVar), ['SIMLI_CHARACTER_01_FACE_ID', 'SIMLI_CHARACTER_02_FACE_ID', 'SIMLI_CHARACTER_03_FACE_ID', 'SIMLI_CHARACTER_04_FACE_ID', 'SIMLI_CHARACTER_05_FACE_ID', 'SIMLI_CHARACTER_06_FACE_ID', 'SIMLI_CHARACTER_07_FACE_ID', 'SIMLI_CHARACTER_08_FACE_ID', 'SIMLI_CHARACTER_09_FACE_ID'], 'the override env vars are numbered 01 to 09 (character 1 keeps its original name)')
  t.eq(new Set(IDS.map(id => SIMLI_PRESET_FACES[id].id)).size, 9, 'nine different faces: no two interviewers look alike')
  t.eq(Object.keys(SIMLI_PRESET_FACES).length, 9, 'the preset table has exactly the nine roster entries')
  t.ok(Object.isFrozen(SIMLI_PRESET_FACES) && IDS.every(id => Object.isFrozen(SIMLI_PRESET_FACES[id])), 'the preset table cannot be changed at runtime')
}

// ---------------------------------------------------------------------------------------------------
t.section('4. what the browser is told')
{
  const KEYS = ['character_id', 'available', 'reason', 'provider']
  const INTERNAL = { INTERVIEW_AVATAR_PROVIDER: 'internal' }
  for (const id of IDS) {
    const v = toPublicAvatarView(id, INTERNAL)
    t.eq(v, { character_id: id, available: true, provider: 'internal' }, `character ${id}: available, drawn in the browser (explicit opt-in)`)
    t.ok(Object.keys(JSON.parse(JSON.stringify(v))).every(k => KEYS.includes(k)), `character ${id}: only known, harmless fields`)
    t.eq(toPublicAvatarView(id, {}), { character_id: id, available: false, reason: 'avatar_disabled', provider: 'null' }, `character ${id}: by default no avatar is offered, the page keeps the plain orb`)
  }
  t.eq(toPublicAvatarView(0, {}), null, 'no character, no avatar block')
  t.eq(toPublicAvatarView(undefined, {}), null, 'missing character id gives null')
  t.eq(toPublicAvatarView(4, { INTERVIEW_AVATAR_PROVIDER: 'none' }), { character_id: 4, available: false, reason: 'avatar_disabled', provider: 'null' }, 'kill switch: the page falls back to the orb')
  t.eq(toPublicAvatarView(2, { INTERVIEW_AVATAR_PROVIDER: 'simli' }), { character_id: 2, available: false, reason: 'avatar_disabled', provider: 'null' }, 'Simli with no key: unavailable and honest')
  const SIMLI_ENV = { INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'view-test-key' }
  for (const id of IDS) {
    const v = toPublicAvatarView(id, SIMLI_ENV)
    t.eq(v, { character_id: id, available: true, provider: 'simli' }, `character ${id}: Simli opted in and keyed: offered with nothing else to configure`)
    t.ok(!JSON.stringify(v).includes(SIMLI_PRESET_FACES[id].id), `character ${id}: the face id stays on the server`)
  }
  const customView = toPublicAvatarView(1, { ...SIMLI_ENV, SIMLI_CHARACTER_01_FACE_ID: 'face-abc' })
  t.eq(customView, { character_id: 1, available: true, provider: 'simli' }, 'a custom face changes nothing the browser sees')
  t.ok(!JSON.stringify(customView).includes('face-abc'), 'a custom Simli face id is never sent to the browser')
  t.ok(!JSON.stringify(customView).includes('view-test-key'), 'the API key is never sent to the browser')
}

// ---------------------------------------------------------------------------------------------------
t.section('5. wiring and documentation')
{
  const svc = fs.readFileSync(new URL('../../services/interview/interview.service.js', import.meta.url), 'utf8')
  t.ok(svc.includes('toPublicAvatarView('), 'the session view uses the shared avatar view')
  t.ok(/resolveCharacterAsset\(characterId,\s*provider\.providerName/.test(svc), 'minting a session resolves the face for the provider in use')
  const env = fs.readFileSync(new URL('../../.env.example', import.meta.url), 'utf8')
  t.ok(/INTERVIEW_AVATAR_PROVIDER/.test(env), '.env.example documents the switch')
  t.ok(/^#\s+none\s+kill switch/m.test(env), '.env.example says how to turn the avatar off')
}

t.finish()
