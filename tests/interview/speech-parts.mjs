// Cutting one spoken line into a few short parts (services/interview/avatar/speech-parts.js).
//
// The point of the parts: the interviewer starts talking after about a second instead of waiting for a whole question to be
// made. The cost of getting it wrong is an interviewer who stops in the middle of a phrase, repeats a word, or loses one. So
// these tests check, over hundreds of generated lines and the real greetings and goodbyes, that:
//   - the parts, put back together, are exactly the words that were given (nothing lost, nothing added, nothing repeated);
//   - a part ends where a person would pause (the end of a sentence; at a comma only when one sentence is too long);
//   - the first part is short, the number of parts stays small, and a line that is already short is left whole.
//
// Pure module, plain node:  node --no-warnings tests/interview/speech-parts.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { splitSpeech, FIRST_PART_MAX_CHARS, LATER_PART_MAX_CHARS, MAX_SPEECH_PARTS } from '../../services/interview/avatar/speech-parts.js'
import { composeOpening, composeClosing, composeAck, composeBridge, spokenWithOpening } from '../../services/interview/opening.js'

const t = createSuite('speech-parts')
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const endsLikeASentence = (s) => /[.?!]["')]?$/.test(s)
const FIRST_CAP = Math.floor(FIRST_PART_MAX_CHARS * 1.35)   // the first part may run a little past its limit to end on a comma

// A small deterministic random source, so a failure can be reproduced.
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

// =========================================================================================================
t.section('1. the numbers the rest of the system relies on')
t.eq([FIRST_PART_MAX_CHARS, LATER_PART_MAX_CHARS, MAX_SPEECH_PARTS], [110, 280, 5], 'a short first part, longer later parts, at most five requests for one line')

// =========================================================================================================
t.section('2. nothing to say, and lines that are left whole')
for (const empty of ['', '   ', '\n\t ', null, undefined]) t.eq(splitSpeech(empty), [], `${JSON.stringify(empty)} gives no parts`)
t.eq(splitSpeech(42), ['42'], 'a number is spoken as its digits (callers pass strings, but nothing crashes)')
t.eq(splitSpeech('Tell me about yourself.'), ['Tell me about yourself.'], 'a short line is a single part')
t.eq(splitSpeech('  Tell   me\nabout\tyourself.  '), ['Tell me about yourself.'], 'spacing is tidied, the words are not touched')
{
  const oneSentence = 'Walk me through how you decided which of the three database options to pick for the new service.'
  t.ok(oneSentence.length <= FIRST_PART_MAX_CHARS, '(the sample sentence fits the first part)')
  t.eq(splitSpeech(oneSentence), [oneSentence], 'one sentence that fits the first part is a single part')
}
{
  const two = 'Thanks for that. Now tell me about the project you are proudest of.'
  t.ok(two.length <= FIRST_PART_MAX_CHARS, '(the sample fits the first part)')
  t.eq(splitSpeech(two), [two], 'two short sentences that fit together are one part: no pointless request')
}

// =========================================================================================================
t.section('3. cut at the end of a sentence')
{
  const text = 'Hi Priya, thanks for joining me today. I am Sara, and I will be taking you through the interview for the backend engineer role at Stripe. Think about the last on-call incident you owned. How did you work out what had actually broken?'
  const parts = splitSpeech(text)
  t.ok(parts.length >= 2 && parts.length <= MAX_SPEECH_PARTS, 'a greeting and a question are said in more than one part, but not in dozens', String(parts.length))
  t.ok(parts.every(endsLikeASentence), 'every part ends where a sentence ends, so the voice finishes a sentence each time', JSON.stringify(parts))
  t.ok(parts[0].length <= FIRST_CAP, 'the first part is short', String(parts[0].length))
  t.eq(parts.join(' '), squash(text), 'and the parts, said one after the other, are exactly the words given')
  t.ok(parts[0].startsWith('Hi Priya, thanks for joining me today.'), 'the first part starts the greeting')
}
{
  // sentences of about a hundred characters, eight of them
  const sentence = (n) => `This is sentence number ${n} and it goes on for a little while so that it reaches about a hundred characters.`
  const text = Array.from({ length: 8 }, (_, i) => sentence(i + 1)).join(' ')
  const parts = splitSpeech(text)
  t.ok(parts.length <= MAX_SPEECH_PARTS, 'a long line never needs more than the maximum number of requests', String(parts.length))
  t.eq(parts.join(' '), squash(text), 'even when the last parts had to be joined, nothing is lost')
  t.ok(parts[0].length <= FIRST_CAP, 'and the first part is still short', String(parts[0].length))
  t.eq(splitSpeech(text, { maxParts: 2 }).length, 2, 'the maximum can be lowered')
  t.eq(splitSpeech(text, { maxParts: 1 }), [squash(text)], 'and a maximum of one gives the line whole')
}

// =========================================================================================================
t.section('4. one long sentence is cut at a comma, never in the middle of a phrase')
{
  const long = 'Tell me about a time when a decision you made about the architecture of a system turned out to be wrong, and explain how you noticed, what you did about it, and what you would do differently if you were facing the same choice again today.'
  const parts = splitSpeech(long)
  t.ok(parts.length >= 2, 'a long single sentence is cut', String(parts.length))
  t.eq(parts.join(' '), squash(long), 'with nothing lost')
  t.ok(parts.slice(0, -1).every((p) => /[,;:]$/.test(p) || endsLikeASentence(p)), 'every cut falls after a comma (or other pause mark)', JSON.stringify(parts))
  t.ok(parts[0].length <= FIRST_CAP, 'the first part is short', String(parts[0].length))
  t.ok(parts.every((p) => p.length >= 20), 'and no part is a stub', JSON.stringify(parts))
}
{
  // no commas at all: cut at a space, so no word is ever broken
  const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
  const parts = splitSpeech(`${words}.`)
  t.ok(parts.length >= 2, 'a long sentence with no commas is still cut')
  t.eq(parts.join(' '), `${words}.`, 'at spaces, so the words are exactly the original words')
}
{
  // one enormous word: cut where it stands, finish, and keep every character
  const monster = 'x'.repeat(900)
  const parts = splitSpeech(monster)
  t.ok(parts.length >= 1 && parts.length <= MAX_SPEECH_PARTS, 'one huge word does not make an endless loop or a flood of requests', String(parts.length))
  t.eq(parts.join(' ').replace(/ /g, ''), monster, 'and every character is kept (a word with no spaces at all cannot be cut anywhere nicer; this is not natural speech)')
}

// =========================================================================================================
t.section('5. a tiny last piece is not worth its own request')
{
  const first = 'Walk me through how you decided which of the three database options to pick for the new service.'
  const withTail = `${first} And why?`
  t.eq(splitSpeech(withTail), [withTail], 'a three-word tail is said together with the sentence before it')
  const longTail = `${first} Then tell me what you would change about that decision looking back.`
  const parts = splitSpeech(longTail)
  t.eq(parts.join(' '), longTail, 'a proper second sentence keeps the words')
}
{
  // two parts only help when the first one is clearly shorter than the whole
  const a = 'I want to start with something about how you work with other people on your team every day.'   // ~90
  const b = 'What happened last time?'                                                                       // ~24, below the tail minimum
  t.eq(splitSpeech(`${a} ${b}`).length, 1, 'a short tail joins the sentence before it')
  const longFirst = `${'A'.repeat(100)}.`
  const fortyTail = `Then ${'b'.repeat(30)} ${'c'.repeat(5)}.`
  const joined = `${longFirst} ${fortyTail}`
  t.eq(splitSpeech(joined), [joined], 'when the first part would be most of the whole line, the line is made in one piece')
  const shortFirst = `${'A'.repeat(55)}.`
  const longSecond = `Then ${'b'.repeat(40)} ${'c'.repeat(40)}.`
  const parts = splitSpeech(`${shortFirst} ${longSecond}`)
  t.eq(parts, [shortFirst, longSecond], 'when the first part is clearly shorter, the line is cut in two')
}

// =========================================================================================================
t.section('6. odd options and odd text do not break it')
{
  const text = 'One short sentence here. And a second sentence that is a bit longer than the first one is, to be sure.'
  for (const options of [undefined, null, {}, { firstMax: NaN }, { firstMax: 'abc' }, { laterMax: 0 }, { maxParts: 0 }, { maxParts: -3 }, { maxParts: NaN }]) {
    const parts = splitSpeech(text, options ?? undefined)
    t.eq(parts.join(' '), squash(text), `options ${JSON.stringify(options)} still keep every word`)
  }
  t.ok(splitSpeech('Sentence one is here and quite long enough. Sentence two is here and also long enough too.', { firstMax: 5 }).every((p) => p.length > 0), 'a tiny first limit is raised to a sensible minimum, not obeyed to the letter')
}
{
  const emoji = 'Tell me about a time you led a team 😀. What did you learn from it? And what would you do differently, knowing what you know now, if the same situation came up again next quarter?'
  t.eq(splitSpeech(emoji).join(' '), squash(emoji), 'emoji and other unusual characters are kept')
  const quotes = '"Tell me more," she said. "What happened next?" It was a good question, and one that took a while to answer properly.'
  t.eq(splitSpeech(quotes).join(' '), squash(quotes), 'quotation marks are kept')
  const numbered = 'First, 3.5 million requests per day. Second, 99.9% uptime. Third, a p99 under 200 ms, measured at the edge, for every customer in every region.'
  t.eq(splitSpeech(numbered).join(' '), squash(numbered), 'numbers with decimal points are not mistaken for the ends of sentences')
}

// =========================================================================================================
t.section('7. the real greetings, questions and goodbyes')
{
  const questions = [
    'Think about the last on-call incident you owned on the payments path. How did you work out what had actually broken before you changed anything?',
    'Tell me about a time you disagreed with a teammate about a technical decision. What did you do, and how did it turn out?',
    'Suppose the service you own starts returning errors for about one request in fifty, but only for customers in a single region, and nothing was deployed today. Where would you begin, and what would you want to know in the first ten minutes?',
    'What is the most useful thing you have learned about writing code that other people have to maintain?',
  ]
  let checked = 0
  for (let i = 0; i < 160; i += 1) {
    const opening = composeOpening({ interviewerName: ['Sara Whitfield', 'Victor Hale', 'Tina Rao', 'Hank Moreno'][i % 4], candidateName: i % 3 === 0 ? undefined : 'Priya Nair', role: i % 5 === 0 ? undefined : 'Senior Backend Engineer', company: i % 7 === 0 ? 'Stripe' : undefined, type: ['behavioral', 'technical', 'situational'][i % 3], warmth: (i % 5) + 1, seed: `seed-${i}` })
    const text = spokenWithOpening({ question: questions[i % questions.length], opening })
    const parts = splitSpeech(text)
    checked += 1
    t.eq(parts.join(' '), squash(text), `greeting ${i}: the words are all there, in order`)
    if (parts.length < 2) t.ok(false, `greeting ${i}: a greeting and a question should be said in at least two parts`, JSON.stringify(parts))
    if (!(parts[0].length <= FIRST_CAP)) t.ok(false, `greeting ${i}: the first part is short`, String(parts[0].length))
    if (!parts.every(endsLikeASentence)) t.ok(false, `greeting ${i}: every part ends at the end of a sentence`, JSON.stringify(parts))
    if (parts.length > 4) t.ok(false, `greeting ${i}: no more parts than needed`, String(parts.length))
    if (parts.some((p) => p.length < 20)) t.ok(false, `greeting ${i}: no stub of a part`, JSON.stringify(parts))
    if (!parts[parts.length - 1].includes(questions[i % questions.length].split('. ').pop().replace(/[.?]$/, '').slice(-25))) t.ok(false, `greeting ${i}: the question's own last words end the final part`, parts[parts.length - 1])
  }
  t.eq(checked, 160, 'a hundred and sixty different greetings with a question were checked')
  // the question alone is cut in the same way when it is repeated
  for (const q of questions) {
    const parts = splitSpeech(q)
    t.eq(parts.join(' '), q, 'a question on its own keeps every word')
    t.ok(parts.length <= 3, 'and is said in at most three parts', String(parts.length))
  }
  for (let i = 0; i < 60; i += 1) {
    for (const candidateName of [undefined, 'Priya Nair']) {
      const text = composeClosing({ candidateName, seed: `bye-${i}` }).text
      const parts = splitSpeech(text)
      t.eq(parts.join(' '), squash(text), 'a goodbye keeps every word')
      if (!parts.every(endsLikeASentence)) t.ok(false, 'a goodbye is cut only at the ends of sentences', JSON.stringify(parts))
    }
  }
  // the little lines are never cut at all
  for (let turn = 0; turn < 12; turn += 1) {
    for (const line of [composeAck({ seed: 's', turn }).text, composeBridge({ seed: 's', turn }).text]) {
      t.eq(splitSpeech(line), [line], `"${line}" is one part`)
    }
  }
}

// =========================================================================================================
t.section('8. properties over generated text')
{
  const WORDS = 'a an the of to in on at for with and but or so because while when after before during about into over under between through across against among around is was were be been being have has had do does did will would can could should may might must tell me you your our their team system service design build ship debug review incident customer data model latency cost risk trade decision outcome learn change improve explain describe walk through example project problem approach result impact scale reliable simple complex'.split(' ')
  const ENDS = ['.', '.', '.', '?', '!']
  const MIDS = [',', ',', ';', ':', ' —', '']
  let casesRun = 0
  for (let seed = 1; seed <= 600; seed += 1) {
    const rand = rng(seed)
    const sentences = []
    const nSentences = 1 + Math.floor(rand() * 9)
    for (let s = 0; s < nSentences; s += 1) {
      const nWords = 2 + Math.floor(rand() * (rand() < 0.2 ? 70 : 22))
      let out = ''
      for (let w = 0; w < nWords; w += 1) {
        let word = WORDS[Math.floor(rand() * WORDS.length)]
        if (w === 0) word = word[0].toUpperCase() + word.slice(1)
        out += (w ? ' ' : '') + word
        if (w < nWords - 1 && rand() < 0.1) out += MIDS[Math.floor(rand() * MIDS.length)]
      }
      sentences.push(out + ENDS[Math.floor(rand() * ENDS.length)])
    }
    const text = sentences.join(rand() < 0.1 ? '  ' : ' ')
    const clean = squash(text)
    const parts = splitSpeech(text)
    casesRun += 1
    const bad = (why) => t.ok(false, `generated text #${seed}: ${why}`, JSON.stringify({ text: clean, parts }).slice(0, 700))
    if (parts.join(' ') !== clean) bad('the parts do not put back the same words')
    if (parts.length < 1 || parts.length > MAX_SPEECH_PARTS) bad(`${parts.length} parts`)
    if (parts.some((p) => !p || p !== p.trim() || /\s{2,}/.test(p))) bad('an empty or untidy part')
    if (parts.length >= 2 && parts[0].length > FIRST_CAP) bad(`the first part is ${parts[0].length} characters`)
    if (parts.length >= 2 && parts[0].length > clean.length * 0.7 + 0.5 && parts.length === 2) bad('two parts although the first is most of the line')
    if (parts.length >= 2 && parts[parts.length - 1].length < 30 && parts.length > 1) bad('a tiny last part')
    // a cut that is not at the end of a sentence must be at a comma-like mark, or at least at a space
    for (let i = 0; i < parts.length - 1; i += 1) {
      const p = parts[i]
      if (!(endsLikeASentence(p) || /[,;:—–-]$/.test(p) || /\w$/.test(p))) bad(`part ${i + 1} ends in an odd place`)
    }
    // deterministic: the same text gives the same parts (the page and the server must agree)
    if (JSON.stringify(splitSpeech(text)) !== JSON.stringify(parts)) bad('not repeatable')
    // a lone sentence of ordinary length is never cut in the middle of a phrase
    if (nSentences === 1 && clean.length <= FIRST_PART_MAX_CHARS && parts.length !== 1) bad('a short single sentence was cut')
  }
  t.eq(casesRun, 600, 'six hundred generated lines were checked')
}

// =========================================================================================================
t.section('9. the page and the server must agree: one function, used on both sides')
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const service = fs.readFileSync(path.join(root, 'services/interview/interview.service.js'), 'utf8')
  t.ok(/import \{ splitSpeech \} from '(@\/services\/interview\/avatar|\.\/avatar)\/speech-parts(\.js)?'/.test(service), 'the service imports the splitter')
  t.ok(/const pieces = splitSpeech\(plan\.text\)/.test(service), 'a part request cuts the line with it')
  t.ok(/for \(const text of splitSpeech\(plan\.text\)\) provider\.warmSpeechAudio\(/.test(service), 'and the speech made ahead of time is cut with the very same function, for every kind of line')
  const head = fs.readFileSync(path.join(root, 'services/interview/avatar/speech-parts.js'), 'utf8').split('\n').filter((l) => /^import /.test(l))
  t.eq(head, ["import { sentencesOf } from '../text-utils.js'"], 'the splitter depends on one small helper only, so it loads in plain node')
}

t.finish()
