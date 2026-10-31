// Internal interviewer avatar -- FREE VOICES. Each of the 9 interviewers gets a distinct
// voice from whatever the visitor's own browser/OS already provides (speechSynthesis).
// Nothing is synthesised on our servers and nothing is paid for. These tests cover the pure
// voice-selection logic with realistic voice lists from macOS, Windows/Edge, Chrome and
// Android.
//
//   node tests/interview/internal-avatar-voice.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { genderOfVoice, scoreVoice, pickVoice, resolveSpeechVoice } from '../../packages/voice/voice-selection.js'
import { voiceProfileForCharacter } from '../../services/interview/avatar/internal/voice-profile.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'

const t = createSuite('internal-avatar-voice')
const v = (name, lang, extra = {}) => ({ name, lang, voiceURI: extra.voiceURI || name, localService: extra.localService ?? true, default: !!extra.default })

const MAC = [
  v('Samantha', 'en-US', { default: true }), v('Alex', 'en-US'), v('Daniel', 'en-GB'), v('Karen', 'en-AU'),
  v('Moira', 'en-IE'), v('Tessa', 'en-ZA'), v('Rishi', 'en-IN'), v('Veena', 'en-IN'), v('Victoria', 'en-US'),
  v('Fred', 'en-US'), v('Zarvox', 'en-US'), v('Bad News', 'en-US'), v('Thomas', 'fr-FR'), v('Anna', 'de-DE'), v('Kyoko', 'ja-JP'),
]
const WINDOWS = [
  v('Microsoft David - English (United States)', 'en-US'), v('Microsoft Zira - English (United States)', 'en-US'), v('Microsoft Mark - English (United States)', 'en-US'),
  v('Microsoft Aria Online (Natural) - English (United States)', 'en-US', { localService: false }),
  v('Microsoft Guy Online (Natural) - English (United States)', 'en-US', { localService: false }),
  v('Microsoft Jenny Online (Natural) - English (United States)', 'en-US', { localService: false }),
  v('Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB', { localService: false }),
  v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', { localService: false }),
  v('Microsoft Prabhat Online (Natural) - English (India)', 'en-IN', { localService: false }),
  v('Microsoft Hemant - Hindi (India)', 'hi-IN'),
]
const CHROME = [
  v('Google US English', 'en-US', { localService: false, default: true }), v('Google UK English Female', 'en-GB', { localService: false }),
  v('Google UK English Male', 'en-GB', { localService: false }), v('Google हिन्दी', 'hi-IN', { localService: false }), v('Google español', 'es-ES', { localService: false }),
]
const ANDROID = [
  v('English United States', 'en-US', { voiceURI: 'en-us-x-iol-local' }), v('English United States', 'en-US', { voiceURI: 'en-us-x-tpd-network', localService: false }),
  v('English United States', 'en-US', { voiceURI: 'en-us-x-sfg#male_1-local' }), v('English United States', 'en-US', { voiceURI: 'en-us-x-sfg#female_2-local' }),
]

t.section('1. gender of a voice')
t.eq(genderOfVoice(v('Samantha', 'en-US')), 'female', 'Samantha is female')
t.eq(genderOfVoice(v('Daniel', 'en-GB')), 'male', 'Daniel is male')
t.eq(genderOfVoice(v('Google UK English Female', 'en-GB')), 'female', '"Female" in the name wins')
t.eq(genderOfVoice(v('Google UK English Male', 'en-GB')), 'male', '"Male" in the name wins (and is not confused with "Female")')
t.eq(genderOfVoice(v('Google US English', 'en-US')), 'female', 'Google US English is a female voice')
t.eq(genderOfVoice(v('Microsoft Zira - English (United States)', 'en-US')), 'female', 'Zira is female')
t.eq(genderOfVoice(v('Microsoft Guy Online (Natural) - English (United States)', 'en-US')), 'male', 'Guy is male')
t.eq(genderOfVoice(v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN')), 'female', 'Neerja is female')
t.eq(genderOfVoice(v('Microsoft Prabhat Online (Natural) - English (India)', 'en-IN')), 'male', 'Prabhat is male')
t.eq(genderOfVoice(v('English United States', 'en-US', { voiceURI: 'en-us-x-iol-local' })), 'unknown', 'Android voices without a hint are unknown')
t.eq(genderOfVoice(v('English United States', 'en-US', { voiceURI: 'en-us-x-sfg#male_1-local' })), 'male', 'Android "#male" hint in the voice URI is used')
t.eq(genderOfVoice(v('English United States', 'en-US', { voiceURI: 'en-us-x-sfg#female_2-local' })), 'female', 'Android "#female" hint in the voice URI is used')
t.eq(genderOfVoice({}), 'unknown', 'an empty object is unknown')
t.eq(genderOfVoice(null), 'unknown', 'null is unknown')

t.section('2. voice quality score')
{
  const natural = scoreVoice(v('Microsoft Aria Online (Natural) - English (United States)', 'en-US', { localService: false }))
  const plain = scoreVoice(v('Microsoft Zira - English (United States)', 'en-US'))
  t.ok(natural > plain, 'a "Natural" neural voice outranks a plain desktop voice')
  t.ok(scoreVoice(v('Samantha', 'en-US')) > scoreVoice(v('Zarvox', 'en-US')), 'novelty voices (Zarvox) rank far below normal ones')
  t.ok(scoreVoice(v('Bad News', 'en-US')) < 0, 'novelty voices score below zero so they are never preferred')
  t.ok(scoreVoice(v('Samantha', 'en-US')) > scoreVoice(v('Fred', 'en-US')), 'robotic legacy voices (Fred) rank lower')
  t.ok(scoreVoice(v('Veena', 'en-IN'), { localeHint: 'en-IN' }) > scoreVoice(v('Veena', 'en-IN')), 'a matching region gets a small bonus')
  t.ok(Number.isFinite(scoreVoice({})), 'a voice with no fields still gets a finite score')
}

t.section('3. picking a voice')
{
  const female0 = pickVoice(MAC, { gender: 'female', slot: 0 })
  t.eq(genderOfVoice(female0), 'female', 'macOS: a female interviewer gets a female voice')
  t.ok(/^en/i.test(female0.lang), 'macOS: the voice is English')
  const male0 = pickVoice(MAC, { gender: 'male', slot: 0 })
  t.eq(genderOfVoice(male0), 'male', 'macOS: a male interviewer gets a male voice')
  for (const list of [MAC, WINDOWS, CHROME, ANDROID]) {
    for (const g of ['female', 'male']) for (let s = 0; s < 5; s++) {
      const p = pickVoice(list, { gender: g, slot: s })
      t.ok(p && /^en/i.test(p.lang), `${g} slot ${s}: always an English voice`)
    }
  }
  t.ok(!['Zarvox', 'Bad News', 'Fred'].includes(pickVoice(MAC, { gender: 'male', slot: 0 }).name), 'novelty/robotic voices are not chosen first')
  for (let s = 0; s < 6; s++) t.ok(!['Zarvox', 'Bad News'].includes(pickVoice(MAC, { gender: 'male', slot: s }).name), `slot ${s} never lands on a novelty voice`)

  const femaleNames = new Set([0, 1, 2, 3].map(s => pickVoice(MAC, { gender: 'female', slot: s }).name))
  t.ok(femaleNames.size >= 3, `macOS: four female interviewers get at least 3 different voices (${[...femaleNames].join(', ')})`)
  const maleNames = new Set([0, 1, 2, 3].map(s => pickVoice(WINDOWS, { gender: 'male', slot: s }).name))
  t.ok(maleNames.size >= 3, `Windows: four male interviewers get at least 3 different voices (${[...maleNames].join(', ')})`)

  t.ok(/Natural/.test(pickVoice(WINDOWS, { gender: 'male', slot: 0 }).name), 'Windows/Edge: slot 0 uses a Natural voice when one exists')
  t.eq(pickVoice(CHROME, { gender: 'male', slot: 0 }).name, 'Google UK English Male', 'Chrome: the male interviewer gets the male Google voice')
  t.ok(/female|US English/i.test(pickVoice(CHROME, { gender: 'female', slot: 0 }).name), 'Chrome: a female interviewer gets a female Google voice')

  const shuffled = [...MAC].reverse()
  t.eq(pickVoice(shuffled, { gender: 'female', slot: 1 }).name, pickVoice(MAC, { gender: 'female', slot: 1 }).name, 'the pick does not depend on the order the browser lists voices')
  t.eq(pickVoice(MAC, { gender: 'male', slot: 2 }).name, pickVoice(MAC, { gender: 'male', slot: 2 }).name, 'the pick is deterministic')

  t.eq(pickVoice(WINDOWS, { gender: 'female', slot: 0, localeHint: 'en-IN' }).name, 'Microsoft Neerja Online (Natural) - English (India)', 'a visitor in India hears the Indian-English voice first')
  t.ok(/Prabhat/.test(pickVoice(WINDOWS, { gender: 'male', slot: 0, localeHint: 'en-IN' }).name), '...for the male voice too')

  t.eq(pickVoice([], { gender: 'female' }), null, 'no voices -> null (the caller keeps the browser default)')
  t.eq(pickVoice(null, { gender: 'female' }), null, 'null list -> null')
  t.eq(pickVoice([v('Thomas', 'fr-FR'), v('Anna', 'de-DE')], { gender: 'female' }), null, 'only non-English voices -> null, never a French voice reading English')
  t.ok(pickVoice([v('Samantha', 'en-US')], { gender: 'male', slot: 0 }), 'if only the other gender exists, an English voice is still returned')
  t.ok(pickVoice([v('Samantha', 'en-US')], { gender: 'female', slot: 7 }).name === 'Samantha', 'a high slot wraps around the available voices')
  t.ok(pickVoice(MAC, {}) !== null && pickVoice(MAC) !== null, 'a missing profile still picks something sensible')
  t.ok(pickVoice([null, undefined, {}, v('Samantha', 'en-US')], { gender: 'female' }).name === 'Samantha', 'junk entries in the list are skipped')
}

t.section('4. resolving voice + pitch + rate')
{
  const base = { gender: 'male', slot: 0, pitch: 0.92, rate: 0.96 }
  const known = resolveSpeechVoice(WINDOWS, base)
  t.eq(known.pitch, 0.92, 'when the voice\'s gender is known the profile pitch is used as is')
  t.eq(known.rate, 0.96, '...and the profile rate')
  t.ok(known.voice && known.lang === known.voice.lang, 'the utterance language follows the chosen voice')
  const unknown = resolveSpeechVoice([v('English United States', 'en-US', { voiceURI: 'en-us-x-iol-local' })], base)
  t.ok(unknown.pitch < base.pitch, 'a male profile on an unlabeled voice is pitched lower to keep the interviewers apart')
  const fUnknown = resolveSpeechVoice([v('English United States', 'en-US', { voiceURI: 'en-us-x-iol-local' })], { gender: 'female', slot: 0, pitch: 1, rate: 1 })
  t.ok(fUnknown.pitch > 1, '...and a female profile higher')
  const none = resolveSpeechVoice([], base)
  t.eq(none.voice, null, 'no voices -> no voice object')
  t.ok(none.pitch >= 0.5 && none.pitch <= 1.5 && none.rate >= 0.5 && none.rate <= 1.5, 'pitch and rate stay in a safe range')
  t.ok(typeof known.voiceKey === 'string' && known.voiceKey.length > 0, 'a stable voice key is returned for speed calibration')
  const extreme = resolveSpeechVoice([v('English United States', 'en-US', { voiceURI: 'x' })], { gender: 'male', slot: 0, pitch: 0.1, rate: 9 })
  t.ok(extreme.pitch >= 0.5 && extreme.rate <= 1.5, 'out-of-range profile values are clamped')
}

t.section('5. the nine interviewer voice profiles')
{
  const profiles = INTERVIEWER_CHARACTERS.map(c => voiceProfileForCharacter(c.id))
  t.ok(profiles.every(Boolean), 'every interviewer has a voice profile')
  t.eq(voiceProfileForCharacter(0), null, 'unknown id 0 -> null')
  t.eq(voiceProfileForCharacter(10), null, 'unknown id 10 -> null')
  t.eq(voiceProfileForCharacter('3'), null, 'a non-numeric id -> null')
  for (const c of INTERVIEWER_CHARACTERS) {
    const p = voiceProfileForCharacter(c.id)
    t.eq(p.gender, c.visual.genderPresentation === 'woman' ? 'female' : 'male', `${c.displayName}: the voice gender follows the character\'s presentation`)
    t.ok(p.pitch >= 0.8 && p.pitch <= 1.2, `${c.displayName}: pitch is natural (0.8-1.2)`)
    t.ok(p.rate >= 0.9 && p.rate <= 1.1, `${c.displayName}: rate is natural (0.9-1.1)`)
    t.ok(Number.isInteger(p.slot) && p.slot >= 0, `${c.displayName}: slot is a non-negative integer`)
  }
  const sig = profiles.map(p => `${p.gender}/${p.slot}`)
  t.eq(new Set(sig).size, sig.length, 'no two interviewers share the same gender + voice slot')
  const byGender = g => profiles.filter(p => p.gender === g)
  for (const g of ['female', 'male']) {
    const pitches = byGender(g).map(p => p.pitch)
    t.ok(new Set(pitches).size >= Math.ceil(pitches.length / 2), `${g} interviewers differ in pitch so they stay distinguishable on a device with few voices`)
  }
}

t.finish()
