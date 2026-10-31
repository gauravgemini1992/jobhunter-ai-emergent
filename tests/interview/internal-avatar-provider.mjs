// Server side of the free, in-house interviewer avatar: the "internal" provider, how the provider is
// chosen (zero-cost by default, paid Simli only on explicit opt-in, one switch to turn it all off),
// and what the browser is told about it.
//
// Run: node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/internal-avatar-provider.mjs
import fs from 'node:fs'
import { createSuite } from './internal-avatar-test-kit.mjs'
import { InterviewAvatarProvider, NullAvatarProvider } from '../../services/interview/avatar/avatar-provider.js'
import { InternalAvatarProvider, internalFaceId } from '../../services/interview/avatar/internal/internal-provider.js'
import { resolveCharacterAsset } from '../../services/interview/avatar/character-assets.js'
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
  t.eq(avatarProviderMode({}), 'internal', 'nothing set -> the free in-house avatar')
  t.eq(avatarProviderMode(undefined), 'internal', 'no env object -> still the free avatar (never a crash)')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: '' }), 'internal', 'empty value -> free avatar')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'auto' }), 'internal', '"auto" means free too: paid is never chosen implicitly')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'internal' }), 'internal', '"internal"')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: '  INTERNAL ' }), 'internal', 'case and spaces do not matter')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'simli' }), 'simli', '"simli" is the explicit paid opt-in')
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'SIMLI' }), 'simli', 'case-insensitive opt-in')
  for (const off of ['none', 'off', 'null', 'disabled', 'false', '0', ' Off ']) t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: off }), 'none', `"${off}" turns the avatar off`)
  t.eq(avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'intrnal' }), 'internal', 'a typo falls back to the free avatar rather than to nothing or to paid')

  t.eq(getAvatarProvider({}).providerName, 'internal', 'default provider is internal')
  t.ok(getAvatarProvider({}) === getAvatarProvider({}), 'the same instance is reused')
  t.eq(getAvatarProvider({ SIMLI_API_KEY: 'sk-live-123' }).providerName, 'internal', 'a Simli key lying around does NOT switch on a paid avatar')
  t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'internal', SIMLI_API_KEY: 'sk-live-123' }).providerName, 'internal', 'explicit internal wins over a key')
  const simli = getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'sk-live-123' })
  t.eq(simli.providerName, 'simli', 'opting in with a key gives Simli')
  t.eq(simli.isConfigured(), true, 'and it is configured')
  t.ok(simli === getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'sk-live-123' }), 'Simli instance is reused for the same key')
  t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli' }).providerName, 'null', 'opting in to Simli with no key degrades to "off", not to a surprise')
  t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: '__missing__' }).providerName, 'null', 'the registry "__missing__" sentinel counts as no key')
  const off = getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'none', SIMLI_API_KEY: 'sk-live-123' })
  t.ok(off instanceof NullAvatarProvider && off.isConfigured() === false, 'the kill switch beats everything, key included')
  t.eq(getAvatarProvider().providerName, process.env.INTERVIEW_AVATAR_PROVIDER ? getAvatarProvider(process.env).providerName : 'internal', 'with no argument it reads the real environment')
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

  // the pre-existing Simli behaviour is untouched
  t.eq(resolveCharacterAsset(1), { characterId: 1, available: false, faceId: null, reason: 'face_id_not_configured' }, 'Simli, one argument, no env: character 1 has no face id yet')
  t.eq(resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: 'face-abc' }), { characterId: 1, available: true, faceId: 'face-abc' }, 'Simli with a face id in the given env')
  for (let id = 2; id <= 9; id++) t.eq(resolveCharacterAsset(id, 'simli', {}).reason, 'asset_not_yet_created', `Simli character ${id} still has no paid face`)
}

// ---------------------------------------------------------------------------------------------------
t.section('4. what the browser is told')
{
  const KEYS = ['character_id', 'available', 'reason', 'provider']
  for (const id of IDS) {
    const v = toPublicAvatarView(id, {})
    t.eq(v, { character_id: id, available: true, provider: 'internal' }, `character ${id}: available, drawn in the browser`)
    t.ok(Object.keys(JSON.parse(JSON.stringify(v))).every(k => KEYS.includes(k)), `character ${id}: only known, harmless fields`)
  }
  t.eq(toPublicAvatarView(0, {}), null, 'no character, no avatar block')
  t.eq(toPublicAvatarView(undefined, {}), null, 'missing character id gives null')
  t.eq(toPublicAvatarView(4, { INTERVIEW_AVATAR_PROVIDER: 'none' }), { character_id: 4, available: false, reason: 'avatar_disabled', provider: 'null' }, 'kill switch: the page falls back to the orb')
  t.eq(toPublicAvatarView(2, { INTERVIEW_AVATAR_PROVIDER: 'simli' }), { character_id: 2, available: false, reason: 'avatar_disabled', provider: 'null' }, 'Simli with no key: unavailable and honest')
  const simliView = toPublicAvatarView(1, { INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'k', SIMLI_CHARACTER_01_FACE_ID: 'face-abc' })
  t.eq(simliView, { character_id: 1, available: true, provider: 'simli' }, 'Simli opted in and configured: the face id stays on the server')
  t.ok(!JSON.stringify(simliView).includes('face-abc'), 'the Simli face id is never sent to the browser')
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
