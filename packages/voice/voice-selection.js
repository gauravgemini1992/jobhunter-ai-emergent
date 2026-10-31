// Free interviewer voices -- pick a DISTINCT voice per interviewer from whatever the
// visitor's own browser / operating system already ships with (speechSynthesis).
//
// ZERO cost: nothing is synthesised on our servers, no API is called and no audio file is
// downloaded. All this module does is choose, deterministically, which of the installed
// voices a given interviewer should use, and how to pitch / pace it so that nine
// interviewers still sound like nine different people on a device that only has a handful
// of voices.
//
// Pure functions only (no window, no speechSynthesis), so they are unit-tested in plain
// node -- see tests/interview/internal-avatar-voice.mjs.
//
//   genderOfVoice(voice)                    'female' | 'male' | 'unknown'
//   scoreVoice(voice, { localeHint })       higher = nicer sounding / more dependable
//   pickVoice(voices, { gender, slot, localeHint })
//   resolveSpeechVoice(voices, profile, { localeHint })
//        -> { voice, pitch, rate, lang, voiceKey }
//
// How the choice is made:
//   1. English voices only (the interview is conducted in English; a French voice reading
//      English sounds broken).
//   2. Voices of the requested gender first; voices whose gender cannot be told (Android
//      lists many as just "English United States") fill the gaps; a voice of the other
//      gender is only a last resort.
//   3. Within a pool the best voices come first (neural / premium / locally installed,
//      never the macOS novelty voices) and the interviewer's `slot` indexes the top four,
//      so interviewers of the same gender get different voices when the device has them.
//   4. The result does not depend on the order the browser lists voices.

const CYCLE = 4 // slots wrap over the best four voices of a pool

const FEMALE_NAMES = new Set([
  'female', 'woman', 'samantha', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'veena', 'susan',
  'allison', 'ava', 'kate', 'serena', 'zira', 'hazel', 'aria', 'jenny', 'neerja', 'emma', 'michelle',
  'sonia', 'libby', 'natasha', 'clara', 'mia', 'sara', 'linda', 'heera', 'catherine', 'zoe', 'joanna',
  'salli', 'kimberly', 'kendra', 'ivy', 'nicole', 'amy', 'olivia', 'ellen', 'laura', 'lekha', 'paulina',
  'monica', 'kathy', 'princess', 'agnes', 'vicki', 'flo', 'sandy', 'shelley', 'grandma', 'nora', 'luciana',
  'ioana', 'sabina', 'jessa', 'ana', 'elsa', 'yelda', 'tracy', 'siri',
])
const MALE_NAMES = new Set([
  'male', 'man', 'alex', 'daniel', 'fred', 'tom', 'thomas', 'rishi', 'david', 'mark', 'guy', 'ryan',
  'prabhat', 'james', 'george', 'brian', 'eric', 'christopher', 'roger', 'steffan', 'davis', 'jason',
  'tony', 'matthew', 'joey', 'justin', 'kevin', 'russell', 'nathan', 'oliver', 'aaron', 'arthur',
  'gordon', 'jorge', 'diego', 'junior', 'ralph', 'bruce', 'albert', 'eddy', 'reed', 'rocko', 'grandpa',
  'hemant', 'ravi', 'liam', 'noah', 'sean', 'wayne', 'lee',
])

// macOS novelty voices -- never an interviewer.
const NOVELTY_RE = /\b(zarvox|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|deranged|hysterical|pipe organ)\b/
// legacy, clearly robotic voices -- only used when nothing else exists.
const ROBOTIC_RE = /\b(fred|junior|ralph|kathy|princess|agnes|bruce|vicki|albert)\b/
// voices known to sound natural on their platform.
const GOOD_RE = /\b(samantha|alex|daniel|karen|moira|tessa|victoria|allison|ava|susan|fiona|serena|oliver|tom|kate|veena|rishi|zira|david|mark|hazel|george|catherine|james)\b/

function tokensOf(text) {
  return String(text || '').toLowerCase().split(/[^a-z]+/).filter(Boolean)
}

function genderFromTokens(tokens) {
  // whole-token matching: "female" is never mistaken for "male".
  if (tokens.includes('female') || tokens.includes('woman')) return 'female'
  if (tokens.includes('male') || tokens.includes('man')) return 'male'
  for (const t of tokens) {
    if (FEMALE_NAMES.has(t)) return 'female'
    if (MALE_NAMES.has(t)) return 'male'
  }
  return 'unknown'
}

/** 'female' | 'male' | 'unknown'. Browsers do not expose a voice's gender, so it is inferred
 * from the voice name (and from the "#male"/"#female" hints Android puts in the voice URI).
 * "Google US English" is the one Google voice that carries no gender in its name; it is a
 * female voice. */
export function genderOfVoice(voice) {
  if (!voice || typeof voice !== 'object') return 'unknown'
  const name = String(voice.name || '')
  const byName = genderFromTokens(tokensOf(name))
  if (byName !== 'unknown') return byName
  if (/^google us english$/i.test(name.trim())) return 'female'
  return genderFromTokens(tokensOf(voice.voiceURI))
}

function normLocale(l) { return String(l || '').replace('_', '-').toLowerCase() }

const REGION_BONUS = { 'en-us': 6, 'en-gb': 5, 'en-au': 3, 'en-ca': 3, 'en-ie': 3, 'en-nz': 3, 'en-za': 3, 'en-in': 2 }

/** A quality score: higher is a nicer sounding, more dependable voice. Novelty voices are
 * strongly negative, robotic legacy voices mildly negative, neural / premium voices high.
 * `localeHint` (e.g. the visitor's navigator.language) gives a visitor's own regional
 * English a bonus that is smaller than any real quality difference. */
export function scoreVoice(voice, { localeHint } = {}) {
  const v = voice && typeof voice === 'object' ? voice : {}
  const name = String(v.name || '').toLowerCase()
  const uri = String(v.voiceURI || '').toLowerCase()
  const lang = normLocale(v.lang)
  let s = 0
  if (/natural|neural/.test(name) || /\bonline\b/.test(name)) s += 40
  if (/premium/.test(name)) s += 30
  else if (/enhanced/.test(name)) s += 20
  if (/\bsiri\b/.test(name) || /siri/.test(uri)) s += 25
  if (/\bgoogle\b/.test(name)) s += 15
  if (GOOD_RE.test(name)) s += 10
  if (v.localService) s += 8
  if (v.default) s += 3
  s += REGION_BONUS[lang] || 0
  const hint = normLocale(localeHint)
  if (hint && lang && lang === hint) s += 20
  if (NOVELTY_RE.test(name)) s -= 120
  if (ROBOTIC_RE.test(name)) s -= 40
  return Number.isFinite(s) ? s : 0
}

function isEnglish(v) {
  return !!v && typeof v === 'object' && /^en([-_]|$)/i.test(String(v.lang || ''))
}

function byScoreThenName(scoreOf) {
  return (a, b) => {
    const d = scoreOf(b) - scoreOf(a)
    if (d !== 0) return d
    const an = String(a.name || '') + '|' + String(a.voiceURI || '')
    const bn = String(b.name || '') + '|' + String(b.voiceURI || '')
    return an < bn ? -1 : an > bn ? 1 : 0
  }
}

/** Choose the voice for an interviewer. `slot` (0, 1, 2 ...) separates interviewers of the
 * same gender. Returns a SpeechSynthesisVoice-like object, or null when the device has no
 * English voice at all (the caller then lets the browser use its default voice). */
export function pickVoice(voices, { gender, slot, localeHint } = {}) {
  if (!Array.isArray(voices)) return null
  const english = voices.filter(isEnglish)
  if (!english.length) return null
  const s = Number.isInteger(slot) && slot >= 0 ? slot : 0
  const want = gender === 'male' || gender === 'female' ? gender : 'unknown'

  const score = new Map()
  const scoreOf = v => {
    if (!score.has(v)) score.set(v, scoreVoice(v, { localeHint }))
    return score.get(v)
  }
  const rank = list => list.slice().sort(byScoreThenName(scoreOf))
  const good = list => rank(list.filter(v => scoreOf(v) >= 0))

  const withGender = g => english.filter(v => genderOfVoice(v) === g)
  let ranked = []
  if (want !== 'unknown') {
    ranked = good(withGender(want))
    if (ranked.length < CYCLE) ranked = ranked.concat(good(withGender('unknown')))
  } else {
    ranked = good(english)
  }
  if (!ranked.length) ranked = rank(english) // nothing dependable: still return an English voice
  return ranked[s % Math.min(CYCLE, ranked.length)] || null
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const num = (n, d) => (typeof n === 'number' && Number.isFinite(n) ? n : d)

/** Everything `speechSynthesis` needs to speak as this interviewer:
 *   { voice, pitch, rate, lang, voiceKey }
 * When the chosen voice's gender is not known to match (an unlabeled Android voice, or no
 * voice at all) the profile's pitch is shifted -- male lower, female higher -- so the
 * interviewers stay distinguishable even on a device with a single voice. */
export function resolveSpeechVoice(voices, profile, { localeHint } = {}) {
  const p = profile && typeof profile === 'object' ? profile : {}
  const gender = p.gender === 'male' || p.gender === 'female' ? p.gender : 'unknown'
  const voice = pickVoice(voices, { gender, slot: p.slot, localeHint })
  let pitch = num(p.pitch, 1)
  const rate = num(p.rate, 1)
  const voiceGender = voice ? genderOfVoice(voice) : 'unknown'
  if (gender !== 'unknown' && voiceGender !== gender) pitch += gender === 'male' ? -0.14 : 0.1
  return {
    voice,
    pitch: clamp(pitch, 0.5, 1.5),
    rate: clamp(rate, 0.5, 1.5),
    lang: voice ? voice.lang : (p.lang || 'en-US'),
    voiceKey: voice ? String(voice.voiceURI || voice.name || 'voice') : 'default',
  }
}
