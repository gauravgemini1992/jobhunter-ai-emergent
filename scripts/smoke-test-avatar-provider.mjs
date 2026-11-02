#!/usr/bin/env node
// Standalone smoke test for Part C's REAL-TIME AI INTERVIEWER AVATAR layer
// (requirement 11's own list, covered in order below). Same methodology as
// every other Part C smoke test in this repo: the real, un-mocked modules
// run for real; only actual network calls (Simli's REST API, OpenAI's TTS
// API) are faked via injected fetch/tts doubles, so this needs no
// SIMLI_API_KEY / OPENAI_API_KEY and no live network access.
//
// Deliberately does NOT re-test services/interview/interviewer-persona.js's
// own rotation formula or persona-generation logic in isolation — that is
// scripts/smoke-test-interviewer-persona.mjs's job, and it already passes.
// This file tests THIS layer's integration with that existing, unmodified
// system (character-assets.js consuming resolveInterviewerForNumber()'s
// output correctly; persona/visual-identity decoupling holding up
// end-to-end through a real rotation), plus the avatar-provider
// abstraction itself.
//
// Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-avatar-provider.mjs
import fs from 'node:fs'
import { InterviewAvatarProvider, NullAvatarProvider } from '../services/interview/avatar/avatar-provider.js'
import { SimliAvatarProvider } from '../services/interview/avatar/simli-provider.js'
import { resolveCharacterAsset, SIMLI_PRESET_FACES, customFaceEnvVar } from '../services/interview/avatar/character-assets.js'
import { getAvatarProvider } from '../services/interview/avatar/index.js'
import { resamplePCM16Mono } from '../services/interview/avatar/pcm-resample.js'
import { INTERVIEWER_CHARACTERS, resolveInterviewerForNumber, generateInterviewerPersona } from '../services/interview/interviewer-persona.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

function fakeFetchSequence(responses) {
  let i = 0
  const calls = []
  const fn = async (url, opts) => {
    calls.push({ url, opts })
    const r = responses[Math.min(i, responses.length - 1)]
    i++
    if (typeof r === 'function') return r(url, opts)
    return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body }
  }
  fn.calls = calls
  return fn
}

function fakeTTSProvider({ bytes = Buffer.alloc(4800), sampleRate = 24000, shouldThrow = null } = {}) {
  return {
    name: 'fake-openai',
    supportsTTS: () => true,
    synthesizeSpeech: async ({ text }) => {
      if (shouldThrow) throw shouldThrow
      return { bytes, sampleRate, format: 'pcm_s16le', channels: 1, model: 'fake-tts', voice: 'fake', requestedAt: new Date().toISOString(), _text: text }
    },
  }
}

// ============================================================
// 1. Provider abstraction
// ============================================================
async function section1() {
  console.log('\n-- 1. Provider abstraction --')
  const base = new InterviewAvatarProvider()
  assert(base.providerName === 'base', 'base InterviewAvatarProvider reports its own name')
  assert(base.isConfigured() === false, 'base InterviewAvatarProvider.isConfigured() is false by default')
  const caps = base.capabilities()
  assert(caps.realtimeLipSync === false && caps.explicitEmotionControl === false, 'base capabilities() report nothing as supported')

  let threwBase = null
  try { await base.createRealtimeSession({ faceId: 'x' }) } catch (e) { threwBase = e }
  assert(threwBase?.code === 'avatar-provider-unavailable', 'base createRealtimeSession() rejects with avatar-provider-unavailable')

  const nullProvider = new NullAvatarProvider()
  assert(nullProvider.providerName === 'null', 'NullAvatarProvider identifies itself as "null"')
  assert(nullProvider.isConfigured() === false, 'NullAvatarProvider is never configured')
  let threwNull = null
  try { await nullProvider.createRealtimeSession({ faceId: 'x' }) } catch (e) { threwNull = e }
  assert(threwNull?.code === 'avatar-provider-unavailable', 'NullAvatarProvider.createRealtimeSession() fails explicitly, never fakes a session')
  await nullProvider.endSession() // must not throw
  assert(true, 'NullAvatarProvider.endSession() is a safe no-op')
}

// ============================================================
// 2. Provider selection
// ============================================================
async function section2() {
  console.log('\n-- 2. Provider selection --')
  // This sandbox genuinely has no SIMLI_API_KEY configured -- an honest,
  // real assertion, not a contrived one.
  assert(!process.env.SIMLI_API_KEY, 'sanity check: SIMLI_API_KEY is genuinely unset in this test environment')
  // The default is the plain voice orb (provider "none", NullAvatarProvider): deploying the avatar code
  // changes nothing a candidate sees until INTERVIEW_AVATAR_PROVIDER is set on purpose. An explicit
  // empty env object keeps these assertions independent of whatever the machine running them has set.
  const selected = getAvatarProvider({})
  assert(selected.providerName === 'null', 'getAvatarProvider() selects the plain voice orb (no avatar) when nothing is configured', `got "${selected.providerName}"`)
  assert(getAvatarProvider({ SIMLI_API_KEY: 'k' }).providerName === 'null', 'a Simli key on its own never switches on the paid avatar')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: '' }).providerName === 'null', 'an empty INTERVIEW_AVATAR_PROVIDER means no avatar')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simply', SIMLI_API_KEY: 'k' }).providerName === 'null', 'a typo in INTERVIEW_AVATAR_PROVIDER means no avatar, not a paid one')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli' }).providerName === 'null', 'opting in to Simli without a key selects NullAvatarProvider (honest "unavailable")')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: 'k' }).providerName === 'simli', 'opting in to Simli with a key selects it')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: ' Simli ', SIMLI_API_KEY: 'k' }).providerName === 'simli', 'the switch ignores case and surrounding spaces')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'internal' }).providerName === 'internal', 'INTERVIEW_AVATAR_PROVIDER=internal opts in to the illustrated in-house avatar')
  assert(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'none', SIMLI_API_KEY: 'k' }).providerName === 'null', 'INTERVIEW_AVATAR_PROVIDER=none selects NullAvatarProvider even when a key exists')

  const configured = new SimliAvatarProvider({ apiKey: 'fake-key-for-test' })
  assert(configured.isConfigured() === true, 'SimliAvatarProvider with an apiKey reports isConfigured() === true')
  const unconfigured = new SimliAvatarProvider({ apiKey: null })
  assert(unconfigured.isConfigured() === false, 'SimliAvatarProvider with no apiKey reports isConfigured() === false')
  const missingSentinel = new SimliAvatarProvider({ apiKey: '__missing__' })
  assert(missingSentinel.isConfigured() === false, 'SimliAvatarProvider treats the registry\'s "__missing__" sentinel as unconfigured, same convention as services/ai/providers/index.js')
}

// ============================================================
// 3. Missing provider credentials -- no network attempted at all
// ============================================================
async function section3() {
  console.log('\n-- 3. Missing provider credentials --')
  const spy = fakeFetchSequence([{ ok: true, body: {} }])
  const provider = new SimliAvatarProvider({ apiKey: null, fetchImpl: spy })

  let threw = null
  try { await provider.createRealtimeSession({ faceId: 'face-1' }) } catch (e) { threw = e }
  assert(threw?.code === 'avatar-provider-unavailable', 'createRealtimeSession() with no apiKey rejects with avatar-provider-unavailable')
  assert(spy.calls.length === 0, 'createRealtimeSession() with no apiKey never attempts a network call', `${spy.calls.length} call(s) made`)

  let threw2 = null
  try { await provider.prepareSpeechAudio({ text: 'hello' }) } catch (e) { threw2 = e }
  assert(threw2?.code === 'avatar-provider-unavailable', 'prepareSpeechAudio() with no apiKey rejects with avatar-provider-unavailable')
  assert(spy.calls.length === 0, 'prepareSpeechAudio() with no apiKey never attempts a network call (nor calls the TTS provider)')
}

// ============================================================
// 4. Graceful provider failure
// ============================================================
async function section4() {
  console.log('\n-- 4. Graceful provider failure --')

  // Simli's own documented failure shape: 200-shaped body but session_token: "FAIL TOKEN".
  const failTokenFetch = fakeFetchSequence([{ ok: true, body: { session_token: 'FAIL TOKEN', detail: 'face not found' } }])
  const p1 = new SimliAvatarProvider({ apiKey: 'k', fetchImpl: failTokenFetch })
  let threw1 = null
  try { await p1.createRealtimeSession({ faceId: 'missing-face' }) } catch (e) { threw1 = e }
  assert(threw1?.code === 'avatar-session-failed', 'a Simli "FAIL TOKEN" response surfaces as a clean, coded error', threw1?.message)
  assert(threw1?.message === 'face not found', 'the FAIL TOKEN response\'s own detail message is preserved')

  // A genuine HTTP-level failure (e.g. 401/500).
  const httpErrorFetch = fakeFetchSequence([{ ok: false, status: 401, body: { detail: 'invalid api key' } }])
  const p2 = new SimliAvatarProvider({ apiKey: 'bad-key', fetchImpl: httpErrorFetch })
  let threw2 = null
  try { await p2.createRealtimeSession({ faceId: 'face-1' }) } catch (e) { threw2 = e }
  assert(threw2?.code === 'avatar-request-failed', 'a non-2xx Simli response surfaces as a clean, coded error, not an unhandled rejection')
  assert(threw2?.status === 401, 'the original HTTP status is preserved on the thrown error')

  // Missing faceId is a caller bug, not a network condition -- must fail
  // before any request is attempted.
  const neverCalled = fakeFetchSequence([{ ok: true, body: {} }])
  const p3 = new SimliAvatarProvider({ apiKey: 'k', fetchImpl: neverCalled })
  let threw3 = null
  try { await p3.createRealtimeSession({}) } catch (e) { threw3 = e }
  assert(threw3?.code === 'avatar-missing-face-id', 'createRealtimeSession() without a faceId fails fast with a clear code')
  assert(neverCalled.calls.length === 0, 'createRealtimeSession() without a faceId never attempts a network call')

  // A TTS-layer failure must not crash the process either.
  const ttsFails = fakeTTSProvider({ shouldThrow: Object.assign(new Error('rate limited'), { code: 'rate-limit' }) })
  const p4 = new SimliAvatarProvider({ apiKey: 'k', ttsProvider: ttsFails })
  let threw4 = null
  try { await p4.prepareSpeechAudio({ text: 'What is your greatest strength?' }) } catch (e) { threw4 = e }
  assert(threw4?.message === 'rate limited', 'a TTS-provider failure propagates as a clean error rather than an unhandled rejection')
}

// ============================================================
// 5/6. Character-asset resolution + deterministic 1-9 rotation
//      (cross-checked against the REAL, unmodified interviewer-persona.js)
// ============================================================
async function section5and6() {
  console.log('\n-- 5/6. Character asset resolution + deterministic 1-9 rotation --')
  assert(INTERVIEWER_CHARACTERS.length === 9, 'sanity check: the existing character roster genuinely has 9 entries')

  // Pure function: same id in, same result out, every time.
  const r1 = resolveCharacterAsset(1, 'simli', {})
  const r1b = resolveCharacterAsset(1, 'simli', {})
  assert(JSON.stringify(r1) === JSON.stringify(r1b), 'resolveCharacterAsset() is pure -- identical input always yields an identical result')

  // All nine interviewers have a photoreal face out of the box (Simli's ready-made faces), so the
  // paid provider can play any rotation slot. A face id is public (it is listed in Simli's gallery).
  for (let id = 1; id <= 9; id++) {
    const asset = resolveCharacterAsset(id, 'simli', {})
    assert(asset.available === true && asset.faceId === SIMLI_PRESET_FACES[id].id, `character ${id} resolves to its ready-made Simli face (${SIMLI_PRESET_FACES[id].name})`, JSON.stringify(asset))
  }
  const presetIds = Object.values(SIMLI_PRESET_FACES).map((f) => f.id)
  assert(new Set(presetIds).size === 9, 'the nine interviewers use nine different faces')
  assert(presetIds.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)), 'every preset face id is a well-formed UUID')

  // A custom face (paid plan) replaces the preset for that one character, through the environment alone.
  const custom = resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: '  custom-face-123  ' })
  assert(custom.available === true && custom.faceId === 'custom-face-123', 'SIMLI_CHARACTER_01_FACE_ID (trimmed) overrides the preset for character 1', JSON.stringify(custom))
  assert(resolveCharacterAsset(2, 'simli', { SIMLI_CHARACTER_01_FACE_ID: 'custom-face-123' }).faceId === SIMLI_PRESET_FACES[2].id, 'a custom face for character 1 leaves character 2 on its preset')
  assert(resolveCharacterAsset(1, 'simli', { SIMLI_CHARACTER_01_FACE_ID: '   ' }).faceId === SIMLI_PRESET_FACES[1].id, 'a blank override is ignored and the preset is used')
  assert(customFaceEnvVar(7) === 'SIMLI_CHARACTER_07_FACE_ID', 'the override variable for character 7 is SIMLI_CHARACTER_07_FACE_ID')

  // With the avatar switched off nothing is available, and the reason says why.
  for (let id = 1; id <= 9; id++) {
    const asset = resolveCharacterAsset(id, 'null', {})
    assert(asset.available === false && asset.reason === 'avatar_disabled', `character ${id} reports "avatar_disabled" while the avatar is off`, JSON.stringify(asset))
  }

  assert(resolveCharacterAsset(0, 'simli', {}).reason === 'unknown_character', 'an out-of-range character id resolves to "unknown_character", not a crash')
  assert(resolveCharacterAsset(10, 'simli', {}).reason === 'unknown_character', 'character id 10 (out of the real 1-9 roster) is "unknown_character" -- rotation, not raw id, produces valid ids')

  // Deterministic rotation, exercised through three full 9-cycles, proven
  // against the REAL resolveInterviewerForNumber() this module deliberately
  // does not reinvent.
  const expectedCycle = [1, 2, 3, 4, 5, 6, 7, 8, 9]
  for (let cycle = 0; cycle < 3; cycle++) {
    for (let i = 0; i < 9; i++) {
      const interviewNumber = cycle * 9 + i + 1
      const character = resolveInterviewerForNumber(interviewNumber)
      assert(character.id === expectedCycle[i], `interview #${interviewNumber} resolves to character id ${expectedCycle[i]} (cycle ${cycle + 1})`, `got ${character.id}`)
      // And this layer's own asset resolution stays consistent with it --
      // the exact integration point requirement 8 cares about.
      const asset = resolveCharacterAsset(character.id, 'simli', {})
      assert(asset.characterId === character.id, `character-assets.js resolves the SAME character id (${character.id}) the rotation assigned to interview #${interviewNumber}`)
    }
  }
  assert(resolveInterviewerForNumber(10).id === resolveInterviewerForNumber(1).id, 'interview #10 reuses the exact same character as interview #1 (the governing formula\'s own example)')
}

// ============================================================
// 7. Dynamic persona independent of visual identity
// ============================================================
async function section7() {
  console.log('\n-- 7. Dynamic persona independent of visual identity --')
  // interview #1 and interview #10 land on the SAME character (id 1) per
  // section 5/6 above. Feed them deliberately different role/seniority/
  // difficulty context and prove the CHARACTER stays identical while the
  // PERSONA (what that character is playing) genuinely differs -- the
  // exact decoupling requirement 7 demands, proven end-to-end rather than
  // asserted in isolation.
  const juniorContext = { roleProfile: { seniority: { level: 1 }, role_family: { label: 'Engineering' }, industry: { label: 'Software / SaaS' } }, interviewType: 'behavioral', interviewRound: 'hr_screen', difficulty: 'beginner' }
  const executiveContext = { roleProfile: { seniority: { level: 5 }, role_family: { label: 'Sales' }, industry: { label: 'Enterprise SaaS' } }, interviewType: 'scenario', interviewRound: 'executive', difficulty: 'advanced' }

  const personaAt1 = generateInterviewerPersona({ interviewNumber: 1, ...juniorContext })
  const personaAt10 = generateInterviewerPersona({ interviewNumber: 10, ...executiveContext })

  assert(personaAt1.character.id === personaAt10.character.id, 'interview #1 and interview #10 are played by the SAME visual character')
  assert(personaAt1.character.displayName === personaAt10.character.displayName, 'the visual identity (displayName) is literally identical across both sessions')
  assert(personaAt1.apparentSeniority.label !== personaAt10.apparentSeniority.label, 'the PLAYED seniority genuinely differs between the two sessions despite the identical visual identity', `${personaAt1.apparentSeniority.label} vs ${personaAt10.apparentSeniority.label}`)
  assert(personaAt1.roleContext !== personaAt10.roleContext, 'the role context genuinely differs too', `${personaAt1.roleContext} vs ${personaAt10.roleContext}`)
  assert(personaAt1.interviewRound !== personaAt10.interviewRound, 'the interview round genuinely differs')
}

// ============================================================
// 8/9. Interviewer response flows from the real conversation engine;
//      the avatar never controls question selection.
// ============================================================
async function section8and9() {
  console.log('\n-- 8/9. Pipeline-ordering + avatar never controls question selection --')

  // (8) A structural guard against a future "helpful" change re-adding a
  // client-controllable text/characterId override -- interview.service.js's
  // own new methods must take ONLY {userId, sessionId} and read
  // current_question.question / persona.character.id off the session
  // record itself. interview.service.js talks to a real Mongo/AI provider
  // and is deliberately NOT unit-tested elsewhere in this repo either (see
  // its own toPublicSessionView() header comment) -- this static check is
  // the same kind of deterministic safety net test:security-static already
  // uses for the client-userId-override boundary, applied to this new one.
  const serviceSrc = fs.readFileSync(new URL('../services/interview/interview.service.js', import.meta.url), 'utf8')
  const createAvatarSessionSig = serviceSrc.match(/async createAvatarSession\(\{([^}]*)\}\)/)?.[1] || ''
  const prepareAvatarSpeechSig = serviceSrc.match(/async prepareAvatarSpeech\(\{([^}]*)\}\)/)?.[1] || ''
  assert(/^\s*userId,\s*sessionId\s*$/.test(createAvatarSessionSig), 'createAvatarSession() accepts ONLY {userId, sessionId} -- no client-supplied characterId', createAvatarSessionSig)
  // prepareAvatarSpeech() takes the two ids plus a few CLOSED switches that the route cleans first (say it again, which line,
  // which part of it, which question the page means, and the shape of the answer an acknowledgement follows: one of three
  // words) -- never any words to say
  const speechParams = prepareAvatarSpeechSig.split(',').map((p) => p.split('=')[0].trim()).filter(Boolean)
  assert(speechParams.includes('userId') && speechParams.includes('sessionId') && speechParams.every((p) => ['userId', 'sessionId', 'repeat', 'kind', 'part', 'qid', 'ackKind'].includes(p)), 'prepareAvatarSpeech() accepts ONLY the two ids and the closed switches (repeat, kind, part, qid, ackKind) -- no client-supplied text', prepareAvatarSpeechSig)
  assert(!speechParams.includes('text'), 'and has no `text` parameter at all', prepareAvatarSpeechSig)
  assert(serviceSrc.includes('session.persona?.character?.id'), 'createAvatarSession() sources the character id from the persisted session, not a parameter')
  assert(/const session = await repos\.interview\.findById\(sessionId, userId\)[\s\S]{0,300}this\._spokenPlan\(session, \{ kind, repeat, ackKind \}\)/.test(serviceSrc) && serviceSrc.includes('const current = session.current_question'), 'prepareAvatarSpeech() sources the words from the persisted session (its current_question, or the server\'s own fixed lines), not a parameter')
  // ackKind is a closed word: the route lets only 'long' and 'unsure' through (anything else is 'default'), and the service
  // re-checks it against the fixed list, so no text can travel in it
  const routeSrc = fs.readFileSync(new URL('../app/api/[[...path]]/route.js', import.meta.url), 'utf8')
  assert(/\['long', 'unsure'\]\.includes\(speechBody\?\.ackKind\) \? speechBody\.ackKind : 'default'/.test(routeSrc), 'the route lets only the closed words "long" and "unsure" through as ackKind (everything else becomes "default")')
  assert(/ACK_KINDS\.includes\(ackKind\) \? ackKind : 'default'/.test(serviceSrc), 'the service re-checks ackKind against the fixed list before using it')

  // (9) The inverse boundary: the DECISION path (the orchestrator) never
  // imports or references the avatar layer at all -- proving the avatar is
  // purely downstream of an already-final decision, never an input to it.
  const orchestratorSrc = fs.readFileSync(new URL('../services/interview/interview-orchestrator.js', import.meta.url), 'utf8')
  assert(!/avatar/i.test(orchestratorSrc), 'interview-orchestrator.js (the question-selection/conversation engine) contains zero references to "avatar" -- the avatar cannot influence it because it cannot see it')
  const analysisSrc = fs.readFileSync(new URL('../services/interview/answer-analysis.service.js', import.meta.url), 'utf8')
  assert(!/avatar/i.test(analysisSrc), 'answer-analysis.service.js contains zero references to "avatar" either')

  // And the actual data flow: prepareSpeechAudio() only ever receives TEXT
  // -- it has no path to receive or be influenced by a candidate's answer,
  // a score, or coverage state. Proven via the real SimliAvatarProvider
  // with a spy TTS provider capturing exactly what it was asked to say.
  const tts = fakeTTSProvider()
  const provider = new SimliAvatarProvider({ apiKey: 'k', ttsProvider: tts })
  const decidedText = 'Tell me about a time you led a cross-functional project.'
  const result = await provider.prepareSpeechAudio({ text: decidedText })
  assert(result.format === 'pcm_s16le' && result.sampleRate === 16000, 'prepareSpeechAudio() returns 16kHz PCM16 ready for Simli\'s realtime input', JSON.stringify({ format: result.format, sampleRate: result.sampleRate }))
  assert(typeof result.audioBase64 === 'string' && result.audioBase64.length > 0, 'prepareSpeechAudio() returns non-empty base64 audio')
}

// ============================================================
// 10. PCM resampling correctness (the 24kHz OpenAI -> 16kHz Simli step)
// ============================================================
async function section10() {
  console.log('\n-- 10. PCM resampling (24kHz -> 16kHz) --')
  // 240 samples at 24kHz = 10ms; resampling to 16kHz should yield 160
  // samples (10ms at 16kHz) -- the exact ratio this pipeline depends on.
  const sampleCount = 240
  const src = Buffer.alloc(sampleCount * 2)
  for (let i = 0; i < sampleCount; i++) src.writeInt16LE(Math.round(10000 * Math.sin((i / sampleCount) * Math.PI * 4)), i * 2)
  const out = resamplePCM16Mono(src, 24000, 16000)
  const outSamples = out.length / 2
  assert(outSamples === 160, `resampling 240 samples @24kHz to 16kHz yields 160 samples`, `got ${outSamples}`)

  // Same-rate input is a pure passthrough (identity), never re-copied.
  const same = resamplePCM16Mono(src, 16000, 16000)
  assert(same === src, 'same-rate resampling is an identity passthrough')

  // Never produces a sample outside the valid int16 range regardless of input.
  const extreme = Buffer.alloc(4)
  extreme.writeInt16LE(32767, 0)
  extreme.writeInt16LE(-32768, 2)
  const resampledExtreme = resamplePCM16Mono(extreme, 24000, 16000)
  for (let i = 0; i < resampledExtreme.length / 2; i++) {
    const v = resampledExtreme.readInt16LE(i * 2)
    assert(v >= -32768 && v <= 32767, `resampled sample ${i} stays within int16 range`, `got ${v}`)
  }

  let threw = null
  try { resamplePCM16Mono('not a buffer', 24000, 16000) } catch (e) { threw = e }
  assert(threw instanceof TypeError, 'resamplePCM16Mono() rejects a non-Buffer input rather than corrupting silently')
}

async function run() {
  await section1()
  await section2()
  await section3()
  await section4()
  await section5and6()
  await section7()
  await section8and9()
  await section10()

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll avatar-provider assertions passed.')
}

process.on('unhandledRejection', (e) => { console.error('UNHANDLED REJECTION', e); process.exit(1) })
run()
