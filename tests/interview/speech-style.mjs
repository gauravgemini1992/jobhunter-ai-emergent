// How the interviewer sounds, and the operator's switches for it (services/interview/avatar/speech-style.js).
// Plain node: node --no-warnings tests/interview/speech-style.mjs
import fs from 'node:fs'
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  AVATAR_VOICES, FALLBACK_VOICE, CLARITY_LINE, voiceForCharacter, voiceMapFromEnv, extraInstructionsFromEnv, speechInstructions,
} from '../../services/interview/avatar/speech-style.js'

const t = createSuite('speech-style')
const LAST_LINE = 'Say exactly the words given; do not add, skip or read out punctuation.'
const MOMENTS = ['opening', 'after_strong', 'after_weak', 'steady', 'closing', 'ack']

t.section('1. with nothing set, today\'s voices and today\'s fallback')
for (let id = 1; id <= 9; id += 1) t.eq(voiceForCharacter(id, {}), AVATAR_VOICES[id], `interviewer ${id}: their own voice`)
t.eq(voiceForCharacter(99, {}), FALLBACK_VOICE, 'an interviewer who is not in the roster: the fallback voice (alloy)')
t.eq(FALLBACK_VOICE, 'alloy', 'and the fallback is the one used before this change')
t.eq(voiceForCharacter(99, { INTERVIEW_TTS_VOICE: ' sage ' }), 'sage', 'INTERVIEW_TTS_VOICE changes the fallback only')
t.eq(voiceForCharacter(3, { INTERVIEW_TTS_VOICE: 'sage' }), AVATAR_VOICES[3], 'a rostered interviewer keeps their own voice whatever the fallback is')
t.eq(voiceForCharacter(undefined, undefined), FALLBACK_VOICE, 'no id and no environment given: still a voice')
t.eq(speechInstructions({ characterId: 2 }, {}).voice, AVATAR_VOICES[2], 'speechInstructions reports the same voice')

t.section('2. INTERVIEW_TTS_VOICE_MAP re-voices individual interviewers, entry by entry')
t.eq(voiceMapFromEnv({ INTERVIEW_TTS_VOICE_MAP: '{"1":"marin","3":"cedar"}' }), { 1: 'marin', 3: 'cedar' }, 'a plain map is read')
t.eq(voiceForCharacter(1, { INTERVIEW_TTS_VOICE_MAP: '{"1":"marin"}' }), 'marin', 'and wins over the roster voice')
t.eq(voiceForCharacter(2, { INTERVIEW_TTS_VOICE_MAP: '{"1":"marin"}' }), AVATAR_VOICES[2], 'while the interviewers it does not name keep theirs')
t.eq(voiceForCharacter(1, { INTERVIEW_TTS_VOICE_MAP: '{"1":" Marin "}' }), 'marin', 'spaces and capitals are tidied')
t.eq(speechInstructions({ characterId: 1 }, { INTERVIEW_TTS_VOICE_MAP: '{"1":"cedar"}' }).voice, 'cedar', 'the speech step gets the mapped voice')
t.eq(voiceMapFromEnv({ INTERVIEW_TTS_VOICE_MAP: '{"1":"marin","x":"cedar","0":"echo","2":"bad name","3":7,"4":"","10000":"ash","5":"a"}' }), { 1: 'marin' }, 'bad ids, bad names and non-text values are dropped one by one, the good entry stays')
for (const junk of [undefined, null, '', '   ', 'not json', '[1,2]', '"marin"', '7', 'null', '{', '{"__proto__":"x"}', '{"constructor":"x"}', 42, {}, []]) {
  t.eq(voiceMapFromEnv({ INTERVIEW_TTS_VOICE_MAP: junk }), {}, `${JSON.stringify(junk) ?? 'undefined'} -> no change`)
}
t.eq(voiceMapFromEnv(undefined), {}, 'no environment at all -> no change')
t.ok(Object.getPrototypeOf(voiceMapFromEnv({ INTERVIEW_TTS_VOICE_MAP: '{"1":"marin"}' })) === Object.prototype && ({}).marin === undefined, 'reading the map pollutes nothing')
{
  const saved = process.env.INTERVIEW_TTS_VOICE_MAP
  try {
    process.env.INTERVIEW_TTS_VOICE_MAP = '{"4":"cedar"}'
    t.eq(voiceForCharacter(4), 'cedar', 'the real environment is read when none is passed')
    t.eq(speechInstructions({ characterId: 4 }).voice, 'cedar', 'also by speechInstructions')
  } finally {
    if (saved === undefined) delete process.env.INTERVIEW_TTS_VOICE_MAP; else process.env.INTERVIEW_TTS_VOICE_MAP = saved
  }
}

t.section('3. INTERVIEW_TTS_INSTRUCTIONS adds guidance and never replaces the rules')
const plain = speechInstructions({ characterId: 1, moment: 'steady', warmth: 3 }, {})
const extra = speechInstructions({ characterId: 1, moment: 'steady', warmth: 3 }, { INTERVIEW_TTS_INSTRUCTIONS: '  Speak a little\nslower.  ' })
t.eq(extraInstructionsFromEnv({}), '', 'unset: nothing is added')
t.eq(speechInstructions({ characterId: 1, moment: 'steady', warmth: 3 }, { INTERVIEW_TTS_INSTRUCTIONS: '' }).instructions, plain.instructions, 'empty: exactly the same text as unset')
t.ok(extra.instructions.includes(' Speak a little slower. '), 'the extra text is added, on one line')
t.ok(extra.instructions.startsWith(plain.instructions.slice(0, plain.instructions.indexOf(CLARITY_LINE))), 'after the usual instructions')
t.ok(extra.instructions.endsWith(LAST_LINE) && plain.instructions.endsWith(LAST_LINE), 'and "say exactly the words given" always stays last')
t.eq(extraInstructionsFromEnv({ INTERVIEW_TTS_INSTRUCTIONS: 'a\u0000b\u0007c\td\u007fe' }), 'a b c d e', 'control characters are replaced by spaces')
t.eq(extraInstructionsFromEnv({ INTERVIEW_TTS_INSTRUCTIONS: 'x'.repeat(2000) }).length, 300, 'and it is cut at 300 characters')
for (const junk of [undefined, null, 42, {}, [], true]) t.eq(extraInstructionsFromEnv({ INTERVIEW_TTS_INSTRUCTIONS: junk }), '', `${JSON.stringify(junk) ?? 'undefined'} -> nothing`)
t.eq(extraInstructionsFromEnv(undefined), '', 'no environment -> nothing')
t.eq(extra.voice, plain.voice, 'the extra text does not change the voice')
{
  const saved = process.env.INTERVIEW_TTS_INSTRUCTIONS
  try {
    process.env.INTERVIEW_TTS_INSTRUCTIONS = 'Keep each sentence short.'
    t.ok(speechInstructions({ characterId: 1 }).instructions.includes('Keep each sentence short.'), 'the real environment is read when none is passed')
  } finally {
    if (saved === undefined) delete process.env.INTERVIEW_TTS_INSTRUCTIONS; else process.env.INTERVIEW_TTS_INSTRUCTIONS = saved
  }
}

t.section('4. every line is asked to be clear and at a steady pace')
t.ok(/crisp consonants/.test(CLARITY_LINE) && /full word endings/.test(CLARITY_LINE) && /even volume/.test(CLARITY_LINE), 'the clarity line asks for crisp consonants, full endings and an even level')
t.ok(/150 to 160 words a minute/.test(CLARITY_LINE) && /neither rushed nor dragging/.test(CLARITY_LINE), 'at 150 to 160 words a minute, neither rushed nor dragging')
for (let id = 1; id <= 9; id += 1) {
  for (const moment of MOMENTS) {
    const s = speechInstructions({ characterId: id, moment, warmth: 3 }, {})
    t.ok(s.instructions.includes(CLARITY_LINE), `interviewer ${id}, ${moment}: clear and steady`)
    t.ok(s.instructions.endsWith(LAST_LINE), `interviewer ${id}, ${moment}: the words are never changed`)
    t.inRange(s.instructions.length, 200, 900, `interviewer ${id}, ${moment}: a sensible length (${s.instructions.length})`)
  }
}
t.inRange(speechInstructions({ characterId: 5, moment: 'after_weak', warmth: 5 }, { INTERVIEW_TTS_INSTRUCTIONS: 'x'.repeat(400) }).instructions.length, 200, 1400, 'even with the longest extra text the instructions stay modest')

t.section('5. no moment asks for time: there is no "give me a moment" tone any more')
t.eq(speechInstructions({ characterId: 1, moment: 'bridge' }, {}).moment, 'steady', 'an old caller asking for the "bridge" moment gets the ordinary steady one')
for (const moment of MOMENTS) {
  const s = speechInstructions({ characterId: 1, moment }, {})
  t.ok(!/collect their thoughts|taking a moment|give me|hold on|one moment|please wait|let me think/i.test(s.instructions), `${moment}: nothing about taking a moment`)
}
const source = fs.readFileSync(new URL('../../services/interview/avatar/speech-style.js', import.meta.url), 'utf8')
t.ok(!/^\s*bridge:/m.test(source), 'and no tone entry for it is left in the file')

t.finish()
