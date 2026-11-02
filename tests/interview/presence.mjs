// How the interviewer shows up on a call, as far as that can be shown honestly (lib/interview/presence.js).
// Plain node: node --no-warnings tests/interview/presence.mjs
import fs from 'node:fs'
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  ROLE_LABEL, ACK_BEAT_MIN_MS, ACK_BEAT_MAX_MS, OPENING_SETTLE_MS, interviewerIdentity, presenceMark, mayAcknowledge, ackBeatMs, candidateStillSpeaking, openingSettleMs,
} from '../../lib/interview/presence.js'
import { conversationStatus } from '../../lib/interview/conversation-turns.js'

const t = createSuite('presence')

t.section('1. the name and the role label on the call')
t.eq(interviewerIdentity('Amara O.'), { name: 'Amara O.', role: 'Interviewer', display: 'Amara O. · Interviewer' }, 'a name and a plain role label')
t.eq(ROLE_LABEL, 'Interviewer', 'the label says what the person on the screen does in this call: no human job title is invented')
t.eq(interviewerIdentity('').display, 'Interviewer', 'no name: the role label alone, never a made-up name')
t.eq(interviewerIdentity('  Sam   Lee  ').name, 'Sam Lee', 'spaces are tidied')
t.eq(interviewerIdentity('x'.repeat(500)).name.length, 60, 'and a long name is cut')
for (const junk of [undefined, null, 42, {}, [], true]) t.eq(interviewerIdentity(junk), { name: '', role: 'Interviewer', display: 'Interviewer' }, `${JSON.stringify(junk) ?? 'undefined'} -> the role alone`)

t.section('2. the quiet mark for each moment of the turn')
const st = (o) => conversationStatus(o)
t.eq(presenceMark(st({ interviewerSpeaking: true })), { kind: 'speaking', animated: true }, 'the interviewer is talking')
t.eq(presenceMark(st({ listening: true })), { kind: 'listening', animated: true }, 'the candidate\'s turn')
t.eq(presenceMark(st({ listening: true, hasDraft: true })), { kind: 'listening', animated: true }, 'the candidate is talking')
t.eq(presenceMark(st({ evaluating: true })), { kind: 'noting', animated: false }, 'the answer is being noted: still, not a spinner')
t.eq(presenceMark(st({ paused: true })), { kind: 'paused', animated: false }, 'paused')
t.eq(presenceMark(st({})), { kind: 'idle', animated: false }, 'getting ready')
t.eq(presenceMark({ indicator: 'thinking' }), { kind: 'noting', animated: false }, 'an older status that says "thinking" reads the same')
for (const junk of [undefined, null, {}, 'speaking', 7, { indicator: 'zzz' }]) t.eq(presenceMark(junk), { kind: 'idle', animated: false }, `${JSON.stringify(junk) ?? 'undefined'} -> idle`)

t.section('3. when the interviewer may say its acknowledgement')
const ready = { conversational: true, videoMode: true, avatarAvailable: true, avatarStatus: 'ready', muted: false, candidateSpeaking: false, interviewerBusy: false, alreadyAcknowledged: false }
t.eq(mayAcknowledge(ready), true, 'an answer that has ended, a connected interviewer: yes')
t.eq(mayAcknowledge({ ...ready, avatarStatus: 'speaking' }), true, 'also while the picture still reports speaking (the service says so for a moment after the last word; the interviewer\'s own queue is what says it is mid-line)')
for (const [what, patch] of [
  ['the candidate is still talking', { candidateSpeaking: true }],
  ['the interviewer is still saying something (a line is being spoken or waiting its turn)', { interviewerBusy: true }],
  ['the interviewer is muted', { muted: true }],
  ['this question was already acknowledged (a retried send)', { alreadyAcknowledged: true }],
  ['not a conversation (typing)', { conversational: false }],
  ['not a video interview', { videoMode: false }],
  ['no live interviewer', { avatarAvailable: false }],
  ['still connecting', { avatarStatus: 'connecting' }],
  ['the picture failed', { avatarStatus: 'error' }],
  ['no status at all', { avatarStatus: undefined }],
]) t.eq(mayAcknowledge({ ...ready, ...patch }), false, `not when ${what}`)
for (const junk of [undefined, null, 42, 'yes', [], {}]) t.eq(mayAcknowledge(junk), false, `${JSON.stringify(junk) ?? 'undefined'} -> no`)
for (const loose of [1, 'true', {}, []]) t.eq(mayAcknowledge({ ...ready, conversational: loose }), false, `only a real true counts (${JSON.stringify(loose)})`)
t.eq(mayAcknowledge({ ...ready, interviewerBusy: 'no' }), true, 'and only a real true for the interviewer being busy or the candidate speaking blocks it (a stray value does not silence the interviewer)')

// "Never over the candidate" has to rest on something the microphone really said. The page used to pass `false` (the answer was sent,
// so it must have ended); an answer can go out the instant the candidate starts again.
t.eq(candidateStillSpeaking({ micActivity: 'active', partial: 'and then we' }), true, 'sound on the microphone and words the recogniser has not finished: still talking')
t.eq(candidateStillSpeaking({ micActivity: 'active', partial: '' }), false, 'sound but no words (room noise, a cough, a loud room): not taken for speech')
t.eq(candidateStillSpeaking({ micActivity: 'active', partial: '   ' }), false, 'blank words count for nothing')
t.eq(candidateStillSpeaking({ micActivity: 'ready', partial: 'and then we' }), false, 'words left unfinished by the recogniser while the microphone is quiet: the answer has ended')
t.eq(candidateStillSpeaking({ micActivity: 'inactive', partial: 'x' }), false, 'a microphone that is not running hears nothing')
for (const junk of [undefined, null, 42, 'active', [], {}, { micActivity: 'active' }, { partial: 'x' }, { micActivity: true, partial: 'x' }, { micActivity: 'active', partial: 7 }]) t.eq(candidateStillSpeaking(junk), false, `${JSON.stringify(junk) ?? 'undefined'} -> not speaking`)

t.section('4. the beat after the acknowledgement: irregular, bounded, repeatable')
const seeds = Array.from({ length: 200 }, (_, i) => `question-${i}`)
const beats = seeds.map(ackBeatMs)
t.ok(beats.every((b) => Number.isInteger(b) && b >= ACK_BEAT_MIN_MS && b <= ACK_BEAT_MAX_MS), `200 questions: every beat is between ${ACK_BEAT_MIN_MS} and ${ACK_BEAT_MAX_MS} ms`)
t.ok(new Set(beats).size >= 40, `and they differ from one question to the next (${new Set(beats).size} different values in 200)`)
t.eq(ackBeatMs('q-abc'), ackBeatMs('q-abc'), 'the same question always gets the same beat')
t.eq(ackBeatMs(7), ackBeatMs('7'), 'a number and its text are the same seed')
for (const junk of [undefined, null, {}, [], NaN, true]) t.ok(ackBeatMs(junk) >= ACK_BEAT_MIN_MS && ackBeatMs(junk) <= ACK_BEAT_MAX_MS, `${String(junk)} still gives a sensible beat`)
t.ok(ACK_BEAT_MIN_MS >= 200 && ACK_BEAT_MAX_MS <= 500, 'always a short beat: long enough to sound like a person, short enough not to feel like a pause')

t.section('5. nothing here pretends: the module has no gaze, nod or filler')
const source = fs.readFileSync(new URL('../../lib/interview/presence.js', import.meta.url), 'utf8')
const code = source.split('\n').filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/**')).join('\n')
t.ok(!/gaze|glance|look(?:s|ing)? away|nod\b|blink|head ?turn|fidget/i.test(code), 'no function drives gaze, nods, blinks or a head turn')
t.ok(!/give me a moment|one moment|please wait|hold on|let me think/i.test(source.replace(/"give me a moment" is what made it feel like a queue/, '')), 'and no waiting words')
t.ok(!/senior|recruiter|manager|director|head of|hr\b/i.test(ROLE_LABEL), 'and the role label invents no human job title')
t.ok(/told to the candidate before the call starts/.test(source), 'the module says where the candidate is told the interview is AI-led (before the call), so the label is not mistaken for the disclosure')

t.section('the beat before the greeting')
t.eq(OPENING_SETTLE_MS, 700, 'the interviewer is on the screen for 700 ms before the hello (a person who has just joined a call looks up first)')
t.eq(openingSettleMs({ firstQuestion: true }), OPENING_SETTLE_MS, 'the first question of an interview (it carries the greeting) waits that beat')
t.eq(openingSettleMs({ firstQuestion: false }), 0, 'every later question follows at once')
for (const junk of [undefined, null, {}, 'true', 1, [], { firstQuestion: 'yes' }, { firstQuestion: 1 }]) t.eq(openingSettleMs(junk), 0, `${JSON.stringify(junk) ?? 'undefined'} -> no beat: only a plain "yes, the first question" waits`)
t.ok(OPENING_SETTLE_MS >= 400 && OPENING_SETTLE_MS < 1500, 'long enough to be a beat, far too short to be dead air (the 3.5 s fallback for an interviewer that never speaks is not reached)')

t.finish()
