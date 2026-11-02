// Nothing the candidate reads or hears on an interview asks them to wait (task #72: "right now it's still asking to wait").
// Two checks: (1) the words the screens and the interviewer's voice are built from are scanned for waiting phrases, and
// (2) every state of the status lines is rendered and read the same way.
// Plain node: node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/no-waiting-words.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createSuite } from './internal-avatar-test-kit.mjs'
import { conversationStatus, callStatus } from '../../lib/interview/conversation-turns.js'
import { answerControls } from '../../lib/interview/answer-flow.js'
import { interviewerIdentity } from '../../lib/interview/presence.js'
import { speechInstructions } from '../../services/interview/avatar/speech-style.js'

const t = createSuite('no-waiting-words')
const ROOT = new URL('../../', import.meta.url).pathname

// Phrases that ask for time or patience, however they are spelled. (Case-insensitive.)
const ASKS_TO_WAIT = /\b(?:please wait|please hold|please bear|please give|wait (?:a|for|while|until)|waiting for you|hold on|hang on|hang tight|bear with|stand by|give me (?:a|just a|one)\b|one (?:moment|second|sec)\b|just a (?:moment|second|sec)\b|a moment\b|moment please|let me think|be right back|be right with you|bear with me|thinking[….]|is thinking|are thinking|reading your answer|preparing the next|processing your)/i
// The old label, with a capital T, on its own (the lower-case word is also an internal name, such as a phase or a prop).
const THINKING_LABEL = /\bThinking\b/

/** The text inside quotes on each line of a source file, comments left out. Good enough for the files below (checked by hand). */
function quotedText(file) {
  const out = []
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
  let inBlock = false
  source.split('\n').forEach((raw, i) => {
    let line = raw
    if (inBlock) { const end = line.indexOf('*/'); if (end === -1) return; line = line.slice(end + 2); inBlock = false }
    line = line.replace(/\/\*.*?\*\//g, '')
    const open = line.indexOf('/*')
    if (open !== -1) { line = line.slice(0, open); inBlock = true }
    const trimmed = line.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('{/*')) return
    line = line.replace(/(^|\s)\/\/\s.*$/, '$1')   // a trailing "// comment"
    for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) out.push({ line: i + 1, text: m[2] })
    // JSX text between tags: ">Some words<"
    for (const m of line.matchAll(/>([^<>{}=]*[A-Za-z][^<>{}=]*)</g)) out.push({ line: i + 1, text: m[1] })
  })
  return out
}

const files = [
  'hooks/useInterviewAvatar.js',
  'lib/interview/presence.js',
  'lib/interview/answer-flow.js',
  'lib/interview/goodbye.js',
  'lib/interview/ack-kind.js',
  'services/interview/opening.js',
  'services/interview/avatar/speech-style.js',
  'app/(dashboard)/interview/page.jsx',
  ...fs.readdirSync(path.join(ROOT, 'packages/ui/interview')).filter((f) => /\.jsx?$/.test(f)).map((f) => `packages/ui/interview/${f}`),
]

t.section('1. the words the screens and the interviewer\'s voice are built from')
for (const file of files) {
  const hits = quotedText(file).filter((q) => ASKS_TO_WAIT.test(q.text) || THINKING_LABEL.test(q.text))
  t.eq(hits.map((h) => `${h.line}: ${h.text.slice(0, 80)}`), [], `${file}: nothing asks the candidate to wait`)
}
t.ok(quotedText('services/interview/opening.js').length > 20, 'the scan really reads the interviewer\'s spoken lines (a sanity check on the scanner)')
t.ok(quotedText('packages/ui/interview/AvatarCall.jsx').some((q) => /Noting your answer/.test(q.text)), 'and the call screen\'s words')
t.ok(ASKS_TO_WAIT.test('Give me a moment while I read that') && ASKS_TO_WAIT.test('One moment…') && ASKS_TO_WAIT.test('Please wait') && ASKS_TO_WAIT.test('Thinking…') && ASKS_TO_WAIT.test('Hold on a second') && ASKS_TO_WAIT.test('Reading your answer and preparing the next question…'), 'the check does catch the old wording')
t.ok(!ASKS_TO_WAIT.test('Noting your answer') && !ASKS_TO_WAIT.test('Mm-hm, thank you.') && !ASKS_TO_WAIT.test('Your turn'), 'and lets the new wording through')

t.section('2. every state of the status lines, read the same way')
const NAME = { askerName: 'Amara O.' }
const grid = []
for (const interviewerSpeaking of [false, true]) for (const listening of [false, true]) for (const hasDraft of [false, true]) {
  for (const evaluating of [false, true]) for (const completing of [false, true]) for (const paused of [false, true]) {
    for (const failures of [0, 1, 3]) for (const typing of [false, true]) {
      grid.push({ ...NAME, interviewerSpeaking, listening, hasDraft, evaluating, completing, paused, typing, sendFailures: failures, retrying: failures > 0 && evaluating })
    }
  }
}
let checked = 0
const bad = []
for (const input of grid) {
  const s = conversationStatus(input)
  for (const text of [s.label, s.hint]) {
    checked += 1
    if (text && (ASKS_TO_WAIT.test(text) || THINKING_LABEL.test(text))) bad.push(`${JSON.stringify(input)} -> ${text}`)
  }
  const c = callStatus(s, NAME)
  checked += 1
  if (c.label && (ASKS_TO_WAIT.test(c.label) || THINKING_LABEL.test(c.label))) bad.push(`call: ${c.label}`)
}
t.eq(bad.slice(0, 5), [], `${checked} labels and hints across ${grid.length} combinations: none asks anyone to wait`)
for (const phase of ['wrapping_up', 'paused', 'send_failed', 'mic_stalled', 'typing', 'thinking', 'interviewer_speaking', 'hearing_you', 'take_your_time', 'still_there', 'your_turn', 'getting_ready']) {
  const c = callStatus({ phase }, NAME)
  t.ok(!ASKS_TO_WAIT.test(c.label) && !THINKING_LABEL.test(c.label), `the call's "${phase}" reads "${c.label}"`)
}
t.eq(callStatus({ phase: 'thinking' }, NAME).label, 'Noting your answer', 'between an answer and the next question the call says what is happening, not "wait"')
t.eq(callStatus({ phase: 'thinking', retrying: true }, NAME).label, 'Trying again…', 'and when a send is repeated, that')
for (const state of [{ evaluating: true }, { completing: true }, { paused: true }, { textMode: true }, { listening: true, draft: 'x' }, {}]) {
  const a = answerControls(state)
  t.ok(!ASKS_TO_WAIT.test(a.hint) && !ASKS_TO_WAIT.test(a.submitLabel), `the answer box (${JSON.stringify(state)}): "${a.hint}"`)
}
t.eq(answerControls({ evaluating: true }).hint, 'Noting your answer before the next question…', 'while an answer goes out the box says what is happening')
t.ok(!ASKS_TO_WAIT.test(interviewerIdentity('Amara O.').display), 'the name and role label say nothing about time')

t.section('3. the interviewer\'s delivery asks for no time either')
for (const moment of ['opening', 'after_strong', 'after_weak', 'steady', 'closing', 'ack']) {
  const s = speechInstructions({ characterId: 1, moment }, {})
  t.ok(!ASKS_TO_WAIT.test(s.instructions), `${moment}: the delivery instructions do not ask for a pause to collect thoughts`)
}

t.finish()
