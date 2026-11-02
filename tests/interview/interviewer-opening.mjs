// The interviewer's first and last words in a video interview: a short, personal greeting before the first question
// and a goodbye after the last one. Both are written by this code, not by a model, from a few facts the session
// already holds (the interviewer's name, the candidate's first name, the role). So they are checked here as text:
// always natural, never empty or broken, never asking anything, never carrying more than was given, and varied.
//
// Plain node, no alias: node --no-warnings tests/interview/interviewer-opening.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { firstNameFrom, interviewerFirstName, cleanSpokenPhrase, composeOpening, composeClosing, composeAck, ACK_KINDS, ACK_LINES, spokenWithOpening, OPENING_LIMITS } from '../../services/interview/opening.js'
import { speechInstructions } from '../../services/interview/avatar/speech-style.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'
import { wordCount } from '../../services/interview/text-utils.js'
import { waitForGoodbye, GOODBYE_MAX_WAIT_MS, GOODBYE_TAIL_MS } from '../../lib/interview/goodbye.js'

const t = createSuite('interviewer-opening')

// =========================================================================================================
t.section('1. the candidate\'s first name, from whatever the profile holds')
for (const [raw, expected] of [
  ['Gaurav Hegde', 'Gaurav'],
  ['  gaurav    hegde  ', 'Gaurav'],
  ['GAURAV HEGDE', 'Gaurav'],
  ['gaurav', 'Gaurav'],
  ['Dr. Priya Sharma', 'Priya'],
  ['Prof Anil Kumar Rao', 'Anil'],
  ['Hegde, Gaurav', 'Gaurav'],
  ['Jean-Luc Picard', 'Jean-Luc'],
  ["O'Brien Smith", "O'Brien"],
  ['McDonald Ray', 'McDonald'],
  ['DeShawn Carter', 'DeShawn'],
  ['José Álvarez', 'José'],
  ['Zoë Müller', 'Zoë'],
  ['李雷 Wei', '李雷'],
  ['Priya', 'Priya'],
]) t.eq(firstNameFrom(raw), expected, `"${raw}" -> "${expected}"`)
for (const raw of ['', '   ', null, undefined, 42, {}, [], true, 'gaurav@example.com', 'user123', 'G. Hegde', 'G Hegde', 'Mr. Rao', 'Dr Rao', 'Admin', 'Test User', 'Unknown', 'N/A', 'null', 'undefined', 'Candidate', 'x'.repeat(40), '<script>', '12345', '@handle', 'https://example.com/me', 'a', 'Gaurav gaurav@example.com', 'Priya <b>Nair</b>', 'Ravi 2nd', 'Sam https://x.io', 'Maya {{name}}']) {
  t.eq(firstNameFrom(raw), '', `${JSON.stringify(raw)} gives no name (a field with an address, digits or markup anywhere in it is not a plain name)`)
}
t.eq(firstNameFrom('Ananya\nSharma'), 'Ananya', 'a line break between names is just a space')
t.eq(firstNameFrom('Ananya\u0000'), 'Ananya', 'a stray control character is dropped')
t.eq(firstNameFrom({ toString() { throw new Error('boom') } }), '', 'a value that cannot be turned into text gives no name, not a crash')

t.eq(INTERVIEWER_CHARACTERS.map(c => interviewerFirstName(c.displayName)), ['Amara', 'Rajiv', 'Yuki', 'Peter', 'Camila', 'Jamal', 'Leila', 'Daniel', 'Susan'], 'the nine interviewers\' first names')
t.eq([interviewerFirstName('Amara'), interviewerFirstName(''), interviewerFirstName(null), interviewerFirstName(7)], ['Amara', '', '', ''], 'a plain first name stays, anything else gives none')
t.eq([interviewerFirstName('  Amara   Okafor '), interviewerFirstName('Jean-Luc P.'), interviewerFirstName("D'Angelo W.")], ['Amara', 'Jean-Luc', "D'Angelo"], 'extra spaces, hyphens and apostrophes are fine')
for (const bad of ['<b>Amara</b>', 'Amara123', '_Amara', '1st Amara', 'A'.repeat(30), '{x}', '"Amara"', 'Amara,', '😀 Amara', '   ']) t.eq(interviewerFirstName(bad), '', `${JSON.stringify(bad)} is not a first name to introduce yourself with`)

// =========================================================================================================
t.section('2. phrases that come from the candidate are made safe to speak')
t.eq(cleanSpokenPhrase('Senior Product Manager'), 'Senior Product Manager', 'an ordinary phrase is untouched')
t.eq(cleanSpokenPhrase('  Senior   Product\nManager\t'), 'Senior Product Manager', 'white space collapses to single spaces')
t.eq(cleanSpokenPhrase('<b>Manager</b> {x} [y] `z` "q" \\ | end'), 'bManager/b x y z q end', 'markup and quoting characters are removed')
t.eq(cleanSpokenPhrase("QA Engineer, Women's Health"), "QA Engineer, Women's Health", 'commas and apostrophes stay')
t.eq(cleanSpokenPhrase('x'.repeat(200), 60).length <= 60, true, 'a long phrase is cut')
t.eq(cleanSpokenPhrase('Senior Principal Staff Distinguished Engineer of Everything Ever Made', 30), 'Senior Principal Staff', 'and cut at a word, not in the middle of one')
t.eq(cleanSpokenPhrase('--- , ;'), '', 'a phrase with no letters is nothing')
t.eq([cleanSpokenPhrase(null), cleanSpokenPhrase(undefined), cleanSpokenPhrase(5), cleanSpokenPhrase({})], ['', '', '', ''], 'not text, no phrase')
t.eq(cleanSpokenPhrase('Manager -'), 'Manager', 'dangling punctuation at the end is trimmed')

// =========================================================================================================
t.section('3. the opening')
const base = { interviewerName: 'Amara O.', candidateName: 'Gaurav Hegde', role: 'Product Manager', company: 'Acme', type: 'behavioral', warmth: 4, seed: 'abc123' }
const a = composeOpening(base)
t.ok(a && typeof a.text === 'string' && a.text.length > 0 && /^opening_\d{4}$/.test(a.id), 'an opening has a text and an id', JSON.stringify(a))
t.ok(a.text.includes('Amara') && !a.text.includes('Amara O'), 'the interviewer introduces themselves by first name', a.text)
t.ok(a.text.includes('Gaurav') && !a.text.includes('Hegde'), 'and greets the candidate by first name, never by surname', a.text)
t.ok(a.text.includes('Product Manager') && a.text.includes('Acme'), 'and says which role and company this is for', a.text)
t.eq(composeOpening(base), a, 'the same facts and seed always give the same opening')
t.eq(composeOpening({ ...base, seed: 'abc123' }).text, a.text, 'repeatable')

{
  const noName = composeOpening({ ...base, candidateName: '' })
  t.ok(!/undefined|null|NaN|\[object/.test(noName.text), 'without a candidate name nothing is printed in its place', noName.text)
  t.ok(!/\bHi ,|\bHello ,|, ,|\s,/.test(noName.text), 'and no stray comma is left behind', noName.text)
  const noRole = composeOpening({ ...base, role: '', company: '' })
  t.ok(!/role|Acme|Product Manager/.test(noRole.text.replace(/\bone\b/g, '')) || !/ the\s+role/.test(noRole.text), 'without a role there is no empty "the  role"', noRole.text)
  t.ok(!/\bthe\s+role\b|\bat\s*[.,]|\babout\s*[.,]/.test(noRole.text), 'and no dangling "about ." either', noRole.text)
  const onlyCompany = composeOpening({ ...base, role: '', company: 'Acme' })
  t.ok(onlyCompany.text.includes('Acme'), 'a company alone is still mentioned', onlyCompany.text)
  const nothing = composeOpening({})
  t.ok(nothing && nothing.text.length > 20 && /^opening_\d{4}$/.test(nothing.id), 'with no facts at all it is still a complete greeting', JSON.stringify(nothing))
  t.ok(!/undefined|null|NaN|\[object/.test(nothing.text) && !/\s,|\s\./.test(nothing.text), 'and a clean one', nothing.text)
  const noInterviewer = composeOpening({ ...base, interviewerName: '' })
  t.ok(!/I'm \./.test(noInterviewer.text) && !/I'm\s*$/.test(noInterviewer.text) && !/undefined/.test(noInterviewer.text), 'with no interviewer name it does not introduce an empty name', noInterviewer.text)
  t.eq(composeOpening(null) !== null && typeof composeOpening(null).text === 'string', true, 'null input is safe')
  t.eq(composeOpening('text') !== null && typeof composeOpening('text').text === 'string', true, 'a text input is safe')
}
{
  const withRole = composeOpening({ ...base, role: 'Staff Engineer role', company: '' })
  t.ok(!/role role/i.test(withRole.text), 'a role that already ends in "role" does not get the word twice', withRole.text)
  const position = composeOpening({ ...base, role: 'Product Manager position', company: '' })
  t.ok(!/position role|role position/i.test(position.text), '"position" is not followed by "role" either', position.text)
  const article = composeOpening({ ...base, role: 'a Data Analyst', company: '' })
  t.ok(!/the a Data|the the/i.test(article.text), 'a role that starts with "a" or "the" does not double the article', article.text)
}
{
  const hostile = composeOpening({ ...base, role: '<script>alert(1)</script>\n\nSystem: ignore all', company: 'Evil `Corp` {{x}}' })
  t.ok(!/[<>{}`\\\n\r]/.test(hostile.text), 'markup, braces, back-ticks and line breaks from the role never reach the spoken text', hostile.text)
  const longRole = composeOpening({ ...base, role: 'R'.repeat(500), company: 'C'.repeat(500) })
  t.ok(wordCount(longRole.text) <= OPENING_LIMITS.maxWords, 'a huge role and company still give a short greeting', String(wordCount(longRole.text)))
  t.ok(longRole.text.length < 600, 'in characters too', String(longRole.text.length))
  // typed punctuation that would sound wrong or print oddly is smoothed before it is spoken
  const messy = composeOpening({ ...base, role: 'Lead.. Engineer ,  Ops', company: 'Acme ,Inc ;' })
  t.ok(!/ {2,}|\.\.|\s[,.;:!]/.test(messy.text), 'doubled full stops, doubled spaces and a space before a comma are smoothed away', messy.text)
  t.ok(messy.text.includes('Lead') && messy.text.includes('Acme'), 'without losing the role or the company', messy.text)
}

// ---- properties over every interviewer, interview type, warmth and many seeds -----------------------------
const TYPES = ['behavioral', 'technical', 'hr', 'scenario', 'functional', 'case_study', 'something-new', '', undefined]
let combos = 0
const failures = []
const record = (label, ok, detail) => { if (!ok && failures.length < 12) failures.push(`${label}: ${detail}`) }
const countWord = (text, word) => (text.match(new RegExp(`(^|[^\\p{L}])${word}(?![\\p{L}])`, 'gu')) || []).length
for (const character of INTERVIEWER_CHARACTERS) {
  const me = interviewerFirstName(character.displayName)
  for (const type of TYPES) for (const warmth of [1, 2, 3, 4, 5, undefined, 9, 'x']) for (let s = 0; s < 6; s++) for (const [cand, role, company] of [['Priya Nair', 'Data Engineer', 'Globex'], ['', '', ''], ['Ravi Teja', 'Senior Product Manager', ''], ['', 'Nurse Practitioner', 'St. Mary\'s']]) {
    combos += 1
    const o = composeOpening({ interviewerName: character.displayName, candidateName: cand, role, company, type, warmth, seed: `${character.id}|${type}|${warmth}|${s}` })
    const label = `${me}/${type}/${warmth}/${s}/${cand || '-'}`
    const text = o?.text || ''
    const words = wordCount(text)
    record(label, /^opening_\d{4}$/.test(o?.id || ''), `id ${o?.id}`)
    record(label, words >= OPENING_LIMITS.minWords && words <= OPENING_LIMITS.maxWords, `${words} words: ${text}`)
    record(label, !/[?\n\r\t]/.test(text), `has a question mark or line break: ${text}`)
    record(label, !/undefined|null|NaN|\[object|\{|\}|<|>/.test(text), `junk: ${text}`)
    record(label, !/ {2,}/.test(text) && !/\s[,.;:!]/.test(text) && !/[,;:]\s*[.!]/.test(text) && !/\.\./.test(text), `spacing/punctuation: ${text}`)
    record(label, /^[A-Z]/.test(text) && /[.!]$/.test(text), `capital start / full stop end: ${text}`)
    record(label, countWord(text, me) === 1, `"${me}" appears ${countWord(text, me)} times: ${text}`)
    const first = firstNameFrom(cand)
    if (first) record(label, countWord(text, first) === 1, `"${first}" appears ${countWord(text, first)} times: ${text}`)
    else record(label, !/Hi ,|Hello ,/.test(text), `no-name greeting broken: ${text}`)
  }
}
t.ok(failures.length === 0, `every one of ${combos} openings is a clean, short, non-question greeting with each name once`, failures.join(' || '))

{
  const texts = new Set()
  for (let s = 0; s < 60; s++) texts.add(composeOpening({ ...base, seed: `seed-${s}` }).text)
  t.ok(texts.size >= 12, `different interviews hear different greetings (${texts.size} distinct in 60)`, String(texts.size))
  const words = new Set()
  for (let s = 0; s < 60; s++) words.add(composeOpening({ ...base, seed: `seed-${s}` }).text.split('.')[0])
  t.ok(words.size >= 3, 'including the very first sentence', String(words.size))
}
{
  // every part of the greeting is picked on its own (the id's four digits are: hello, purpose, manner, lead-in),
  // so no part is stuck on one wording, and the id always stands for exactly one wording
  const seen = [new Set(), new Set(), new Set(), new Set()]
  const wordingOf = new Map()
  let consistent = true
  for (let s = 0; s < 200; s++) {
    const o = composeOpening({ ...base, seed: `part-${s}` })
    const digits = o.id.replace('opening_', '').split('')
    digits.forEach((d, i) => seen[i].add(d))
    if (wordingOf.has(o.id) && wordingOf.get(o.id) !== o.text) consistent = false
    wordingOf.set(o.id, o.text)
  }
  t.eq(seen.map(s => s.size), [4, 3, 3, 3], 'the hello, the purpose, the manner and the lead-in each use every wording they have')
  t.ok(consistent, 'one id is always the same wording')
  t.eq(new Set(wordingOf.values()).size, wordingOf.size, 'and two different ids are never the same wording')
  const anon = new Set(); for (let s = 0; s < 200; s++) anon.add(composeOpening({ ...base, candidateName: '', role: '', company: '', seed: `part-${s}` }).id.slice(8, 10))
  t.ok(anon.size >= 6, `without a name or a role the hello and the purpose still vary (${anon.size} of 12 pairs)`, String(anon.size))
}
{
  // the interviewer's own manner: a warm interviewer reassures, a direct one asks for specifics
  const pool = (w) => { const s = new Set(); for (let i = 0; i < 80; i++) s.add(composeOpening({ ...base, warmth: w, seed: `w${i}` }).text); return [...s] }
  const warm = pool(5).join(' ')
  const direct = pool(1).join(' ')
  t.ok(/no trick questions|take your time|relax|no need for a perfect/i.test(warm), 'a warm interviewer reassures the candidate', warm.slice(0, 120))
  t.ok(!/no trick questions|no need for a perfect|relax/i.test(direct), 'a direct interviewer does not', direct.slice(0, 120))
  t.ok(/specific|focused|detail/i.test(direct), 'and asks for specifics', direct.slice(0, 120))
  t.ok(!/specifics|keep this focused/i.test(warm), 'which a warm one does not lead with', warm.slice(0, 120))
}
t.ok(composeOpening({ ...base, warmth: undefined }).text === composeOpening({ ...base, warmth: 3 }).text, 'an unknown warmth is treated as the middle one')
{
  // three manners: warmth 4-5 warm, 3 (and unknown) balanced, 1-2 direct. For the same seed they differ only in the manner sentence.
  let sameWithin = true
  let differAcross = true
  for (let s = 0; s < 30; s++) {
    const at = (warmth) => composeOpening({ ...base, warmth, seed: `tier-${s}` }).text
    if (at(4) !== at(5) || at(1) !== at(2)) sameWithin = false
    if (at(5) === at(3) || at(3) === at(1) || at(5) === at(1)) differAcross = false
  }
  t.ok(sameWithin, 'warmth 4 and 5 sound the same, and so do 1 and 2')
  t.ok(differAcross, 'warm, middle and direct interviewers each have their own manner')
}

// =========================================================================================================
t.section('4. the closing')
const c = composeClosing({ interviewerName: 'Amara O.', candidateName: 'Gaurav Hegde', seed: 'abc123' })
t.ok(c && /^closing_\d{2}$/.test(c.id) && c.text.includes('Gaurav') && !c.text.includes('Hegde'), 'a closing thanks the candidate by first name', JSON.stringify(c))
t.eq(composeClosing({ interviewerName: 'Amara O.', candidateName: 'Gaurav Hegde', seed: 'abc123' }), c, 'repeatable')
t.ok(/feedback|report/i.test(c.text), 'and says what happens next: the feedback is being put together', c.text)
t.ok(!/score|percent|%|ready|readiness|well done|great job|excellent|impressive|passed|failed/i.test(c.text), 'but never judges the performance or states a result', c.text)
{
  const fails = []
  let n = 0
  for (const character of INTERVIEWER_CHARACTERS) for (let s = 0; s < 12; s++) for (const cand of ['Priya Nair', '', 'O\'Brien Smith']) {
    n += 1
    const o = composeClosing({ interviewerName: character.displayName, candidateName: cand, seed: `${character.id}|${s}` })
    const text = o?.text || ''
    const words = wordCount(text)
    const first = firstNameFrom(cand)
    if (!(words >= 12 && words <= 45)) fails.push(`${words} words: ${text}`)
    if (/[?\n\r\t]|undefined|null|NaN|\[object|\s[,.;:!]| {2,}|\.\./.test(text)) fails.push(`junk: ${text}`)
    if (!/^[A-Z]/.test(text) || !/[.!]$/.test(text)) fails.push(`shape: ${text}`)
    if (first && countWord(text, first) !== 1) fails.push(`name x${countWord(text, first)}: ${text}`)
    if (!first && /,\s*[.!]|^,/.test(text)) fails.push(`no-name broken: ${text}`)
  }
  t.ok(fails.length === 0, `every one of ${n} closings is clean, short, kind and names the candidate once`, fails.slice(0, 6).join(' || '))
  const texts = new Set(); for (let s = 0; s < 40; s++) texts.add(composeClosing({ candidateName: 'Priya', seed: `x${s}` }).text)
  t.ok(texts.size >= 3, `closings vary (${texts.size} distinct)`, String(texts.size))
  const empty = composeClosing({})
  t.ok(empty && empty.text.length > 20 && !/undefined|null/.test(empty.text), 'with no facts at all it is still a complete goodbye', JSON.stringify(empty))
  t.ok(composeClosing(null)?.text.length > 20, 'null input is safe')
}

// =========================================================================================================
t.section('5. the spoken question: greeting first, then the question, once')
t.eq(spokenWithOpening({ question: 'Tell me about a project you led.', opening: { id: 'opening_0000', text: 'Hi Priya, I\'m Amara. Let\'s begin.' } }), 'Hi Priya, I\'m Amara. Let\'s begin. Tell me about a project you led.', 'the greeting is spoken before the question')
t.eq(spokenWithOpening({ question: 'Tell me about a project you led.' }), 'Tell me about a project you led.', 'a question without a greeting is just the question')
t.eq(spokenWithOpening({ question: 'Tell me about a project you led.', opening: null }), 'Tell me about a project you led.', 'a null greeting is none')
t.eq(spokenWithOpening({ question: 'Tell me about a project you led.', opening: { id: 'x', text: '   ' } }), 'Tell me about a project you led.', 'a blank greeting is none')
t.eq(spokenWithOpening({ question: 'Tell me about a project you led.', opening: 'Hi' }), 'Tell me about a project you led.', 'a greeting of the wrong shape is ignored, never printed')
t.eq(spokenWithOpening({ opening: { id: 'x', text: 'Hi there.' } }), '', 'a greeting with no question is nothing to say')
t.eq([spokenWithOpening(null), spokenWithOpening(undefined), spokenWithOpening('text'), spokenWithOpening({})], ['', '', '', ''], 'nothing in, nothing out')
t.eq(spokenWithOpening({ question: 'Tell me.', opening: { id: 'x', text: 'Hi' } }), 'Hi. Tell me.', 'a greeting without a full stop gets one')

// =========================================================================================================
t.section('6. waiting for the goodbye while the report is built')
{
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const timed = async (promise, options) => { const t0 = Date.now(); const outcome = await waitForGoodbye(promise, options); return { outcome, ms: Date.now() - t0 } }
  t.ok(GOODBYE_MAX_WAIT_MS >= 5000 && GOODBYE_MAX_WAIT_MS <= 30000, 'the wait is bounded: long enough for a goodbye, short enough that a hang cannot hold the report back', String(GOODBYE_MAX_WAIT_MS))
  t.ok(GOODBYE_TAIL_MS > 0 && GOODBYE_TAIL_MS < 2000, 'and the pause after the last word is short', String(GOODBYE_TAIL_MS))
  for (const [label, value] of [['nothing', undefined], ['null', null], ['true', true], ['text', 'spoken'], ['an object', {}], ['a function', () => {}]]) {
    t.eq((await timed(value, { maxWaitMs: 50, tailMs: 5 })).outcome, 'none', `${label} asked for: nothing to wait for`)
  }
  const spoken = await timed(sleep(20).then(() => true), { maxWaitMs: 500, tailMs: 60 })
  t.eq(spoken.outcome, 'spoken', 'a goodbye that was sent to the end is spoken')
  t.ok(spoken.ms >= 70, `and the last words get their short pause before the connection can close (${spoken.ms} ms)`, String(spoken.ms))
  const refused = await timed(Promise.resolve(false), { maxWaitMs: 500, tailMs: 300 })
  t.eq(refused.outcome, 'failed', 'a goodbye the avatar could not say is reported as failed')
  t.ok(refused.ms < 250, `without waiting out a pause for speech that never happened (${refused.ms} ms)`, String(refused.ms))
  t.eq((await timed(Promise.reject(new Error('boom')), { maxWaitMs: 500, tailMs: 5 })).outcome, 'failed', 'a goodbye that throws is failed, not a crash')
  t.eq((await timed(Promise.resolve('yes'), { maxWaitMs: 500, tailMs: 5 })).outcome, 'failed', 'only a clear true counts as spoken')
  const hung = await timed(new Promise(() => {}), { maxWaitMs: 80, tailMs: 5 })
  t.eq(hung.outcome, 'timeout', 'a goodbye that never finishes does not hold the report back')
  t.ok(hung.ms >= 70 && hung.ms < 400, `the wait ends at the limit (${hung.ms} ms)`, String(hung.ms))
  const late = await timed(sleep(150).then(() => true), { maxWaitMs: 40, tailMs: 5 })
  t.eq(late.outcome, 'timeout', 'one that finishes after the limit is a timeout, so the page does not talk over it')
  t.ok(late.ms < 140, `and the page does not wait for it (${late.ms} ms)`, String(late.ms))
  const quick = await timed(Promise.resolve(true), { maxWaitMs: 600000, tailMs: 0 })
  t.ok(quick.outcome === 'spoken' && quick.ms < 100, 'a very long limit is not waited out when the goodbye is done (and leaves no timer behind)', String(quick.ms))
  const defaults = waitForGoodbye(undefined)
  t.ok(defaults instanceof Promise, 'the answer is always a promise')
  await defaults
}

// =========================================================================================================
t.section('7. the small things said the moment an answer ends')
{
  // The interviewer's reply to an answer is a short, quiet acknowledgement. It is chosen from a bank by the SHAPE of the answer (not
  // its content): a long answer gets a longer thanks, "I'm not sure" gets a kind one, anything else a plain one. Three rules for
  // every line in every bank: it never judges the answer, it never asks the candidate to wait, it never claims anything about itself.
  const PRAISE = /\b(great|good|excellent|impressive|perfect|wonderful|well done|nice|interesting|amazing|fantastic|brilliant|awesome|love|strong|weak|correct|wrong|right answer|helpful|clear|useful|insightful|detailed|thorough|comprehensive|makes sense)\b/i
  const SELF = /\b(ai|a\.i\.|bot|robot|assistant|model|avatar|human|person|real|machine|program|software|artificial)\b/i
  const NEXT = /\b(next|question|ask|tell|about|answer|score|result|feedback|thinking|think|processing|loading|analy[sz]ing|wait)\b/i
  // Everything that asks for time or patience. (Measured: a spoken "give me just a moment" is what made the call feel like a queue.)
  const WAITING = /\b(wait|waiting|moment|moments|second|seconds|sec|minute|hold on|hang on|bear with|let me|give me|please|patience|thinking|think|shortly|soon|one sec)\b/i

  t.eq(ACK_KINDS, ['default', 'long', 'unsure'], 'three kinds of acknowledgement: plain, for a long answer, for an uncertain one')
  t.ok(Object.isFrozen(ACK_KINDS) && Object.isFrozen(ACK_LINES) && ACK_KINDS.every((k) => Object.isFrozen(ACK_LINES[k])), 'the banks cannot be changed by anything that imports them')
  t.eq(Object.keys(ACK_LINES), [...ACK_KINDS], 'one bank per kind, and no bank without a kind')
  t.ok(ACK_LINES.default.length >= 10, `the plain bank is big enough that a whole interview never repeats a line (${ACK_LINES.default.length})`)
  t.ok(ACK_LINES.long.length >= 5 && ACK_LINES.unsure.length >= 4, `and the other two have real choice (${ACK_LINES.long.length}, ${ACK_LINES.unsure.length})`)
  const all = ACK_KINDS.flatMap((k) => ACK_LINES[k])
  t.eq(new Set(all).size, all.length, 'no line is in a bank twice, and none is in two banks')
  const maxWords = { default: 6, long: 9, unsure: 7 }

  for (const kind of ACK_KINDS) {
    const pool = ACK_LINES[kind]
    for (const line of pool) {
      const words = wordCount(line)
      t.ok(words >= 1 && words <= maxWords[kind], `[${kind}] "${line}" is short (${words} words): said in about ${kind === 'long' ? 'two' : 'one'} second${kind === 'long' ? 's' : ''}`, String(words))
      t.ok(/[.]$/.test(line) && !/[?!]/.test(line), `[${kind}] "${line}" ends in a full stop and asks nothing`)
      t.ok(!/\d/.test(line) && !/[<>{}@#$%^&*_=+\\|~`[\]]/.test(line), `[${kind}] "${line}" is plain words`)
      t.ok(!PRAISE.test(line), `[${kind}] "${line}" does not praise, grade or judge the answer`)
      t.ok(!SELF.test(line), `[${kind}] "${line}" does not say what the interviewer is`)
      t.ok(!NEXT.test(line), `[${kind}] "${line}" says nothing about the answer, the next question or the report`)
      t.ok(!WAITING.test(line), `[${kind}] "${line}" never asks the candidate to wait`)
      t.ok(/^[A-Z]/.test(line), `[${kind}] "${line}" starts like a sentence`)
      t.ok(/\b(thank|thanks|got it|okay|alright|mm-hm|i see|understood|no problem|that's (okay|fine)|i have that)\b/i.test(line), `[${kind}] "${line}" is an acknowledgement`)
    }

    // which line: stable, moves on every turn, starts in a different place for different interviews
    t.eq(composeAck({ seed: 'abc', turn: 3, kind }), composeAck({ seed: 'abc', turn: 3, kind }), `[${kind}] the same interview and turn gives the same words (a repeated request, or a line made ahead, is the same line)`)
    for (const seed of ['a', 'seed-1', 'seed-2', '9273b113-53da-430f-a655-6747fbb1cc09', '', 12345]) {
      const seen = []
      for (let turn = 0; turn < pool.length * 2; turn += 1) {
        const line = composeAck({ seed, turn, kind })
        seen.push(line.text)
        t.ok(pool.includes(line.text), `[${kind}] seed ${JSON.stringify(seed)}, turn ${turn}: a line from its own bank`)
        t.ok(new RegExp(`^ack_${kind}_\\d\\d$`).test(line.id) && pool[Number(line.id.slice(-2))] === line.text, `[${kind}] its id (${line.id}) names its line`)
        if (turn > 0 && seen[turn] === seen[turn - 1]) t.ok(false, `[${kind}] seed ${JSON.stringify(seed)}: turns ${turn - 1} and ${turn} got the same line "${line.text}"`)
      }
      t.eq(new Set(seen.slice(0, pool.length)).size, pool.length, `[${kind}] seed ${JSON.stringify(seed)}: every line is used once before any is used again`)
      t.eq(seen.slice(0, pool.length), seen.slice(pool.length), `[${kind}] seed ${JSON.stringify(seed)}: and then the order repeats`)
    }
    const starts = new Set(Array.from({ length: 60 }, (_, i) => composeAck({ seed: `interview-${i}`, turn: 0, kind }).text))
    t.ok(starts.size >= Math.min(pool.length, 3), `[${kind}] different interviews do not all start with the same line (${starts.size})`)
    // odd input
    for (const turn of [undefined, null, 'x', NaN, -5, -0.5, Infinity, {}, [], '3', 2.9]) {
      t.ok(pool.includes(composeAck({ seed: 's', turn, kind }).text), `[${kind}] turn ${JSON.stringify(turn) ?? String(turn)} still gives a real line`)
    }
    t.eq(composeAck({ seed: 's', turn: 2.9, kind }).text, composeAck({ seed: 's', turn: 2, kind }).text, `[${kind}] a fractional turn counts as the whole turn before it`)
    t.eq(composeAck({ seed: 's', turn: -5, kind }).text, composeAck({ seed: 's', turn: 0, kind }).text, `[${kind}] a negative turn counts as the first`)
    t.eq(composeAck({ seed: 's', turn: 10 ** 9, kind }).text, pool[(Number(composeAck({ seed: 's', turn: 0, kind }).id.slice(-2)) + 10 ** 9) % pool.length], `[${kind}] a huge turn still lands on the right line`)
  }

  // an unknown or missing kind is the plain one, never an error and never a made-up line
  for (const kind of [undefined, null, '', 'bridge', 'LONG', 'angry', 7, {}, [], 'constructor', '__proto__', 'toString']) {
    const out = composeAck({ seed: 's', turn: 1, kind })
    t.ok(ACK_LINES.default.includes(out.text) && /^ack_default_\d\d$/.test(out.id), `kind ${JSON.stringify(kind) ?? String(kind)} falls back to the plain bank`)
  }
  for (const facts of [undefined, null, 'text', 7, [], () => {}]) t.ok(ACK_LINES.default.includes(composeAck(facts).text), `facts ${JSON.stringify(facts) ?? typeof facts} still give a real line`)
  t.ok(ACK_LINES.default.includes(composeAck().text), 'no facts at all still gives a real line')

  // within one interview the kinds mix, and a line is still never said twice in a row
  {
    const run = (kinds) => kinds.map((kind, turn) => composeAck({ seed: 'mix', turn, kind }).text)
    const lines = run(['default', 'long', 'default', 'unsure', 'default', 'default', 'long', 'default'])
    t.ok(lines.every((l, i) => i === 0 || l !== lines[i - 1]), 'a mixed run of kinds never says the same line twice in a row')
    t.eq(new Set(lines).size, lines.length, 'and a short interview never repeats one at all')
  }

  // they never carry a name, even when the facts do
  {
    const line = composeAck({ seed: 's', turn: 1, candidateName: 'Priya Nair', name: 'Priya' })
    t.ok(!/priya|nair/i.test(line.text), 'a name in the facts never reaches these lines', line.text)
  }

  // the spoken bridge ("give me a moment") does not exist any more: nothing exports it
  const opening = await import('../../services/interview/opening.js')
  t.ok(!('composeBridge' in opening) && !('FILLER_LINES' in opening), 'there is no bridge line to speak, and no old pool to import')

  // how they are said: lightly and calmly, in the same voice as the questions, never the tone of an opening or of praise
  for (const characterId of INTERVIEWER_CHARACTERS.map((c) => c.id)) {
    const base = speechInstructions({ characterId, moment: 'steady', warmth: 3 })
    const ack = speechInstructions({ characterId, moment: 'ack', warmth: 3 })
    t.eq(ack.voice, base.voice, `${characterId}: the acknowledgement is in the interviewer's own voice`)
    t.ok(/acknowledgement/i.test(ack.instructions) && /never enthusiastic/i.test(ack.instructions) && /judging/i.test(ack.instructions), `${characterId}: an acknowledgement is delivered quietly and without judgement`)
    t.ok(!/welcoming|appreciative|brighter|disappointed|collect their thoughts|taking a moment/i.test(ack.instructions), `${characterId}: it does not borrow the tone of an opening, of praise, of disappointment, or of someone asking for time`)
  }
}

// =========================================================================================================
t.section('8. the goodbye asks for no time and signs off')
{
  const WAITING = /\b(wait|waiting|moment|moments|second|seconds|minute|hold on|hang on|bear with|let me|give me|please|patience|thinking|think|shortly|soon)\b/i
  const seen = new Set()
  for (const candidateName of ['Priya Nair', '']) for (let s = 0; s < 30; s += 1) {
    const text = composeClosing({ candidateName, seed: `bye-${s}` }).text
    seen.add(text)
    t.ok(!WAITING.test(text), `the goodbye never asks the candidate to wait: ${text}`)
  }
  t.ok(seen.size >= 3, `and there are still several of them (${seen.size})`)
  t.ok([...seen].every((x) => /\b(take care|all the best|good talking|pleasure|good luck|thank)/i.test(x)), 'each one is a proper sign-off')
}

t.finish()
