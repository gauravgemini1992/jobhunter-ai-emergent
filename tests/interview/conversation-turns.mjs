// Video mode is a conversation, not a form: the rules behind "no Record button, no Submit button", as plain functions.
//
// Background: the interviewer's video mode showed "Answer by voice", "Recording. Press Submit when you are done" and a
// Submit button, which is a voice-memo form, not a conversation with an interviewer. The page now listens by itself and
// decides when the answer is finished. These tests pin the rules it follows (lib/interview/conversation-turns.js):
// when a pause means "finished talking", what the candidate sees, which controls exist, and when the microphone opens
// and comes back. The real-browser behaviour is covered by tests/e2e/interview-video-conversation.spec.js.
import { createSuite } from './internal-avatar-test-kit.mjs'
import { createSilenceSubmitter } from '../../lib/interview/answer-flow.js'
import {
  TURN_PAUSE_BASE_MS, TURN_PAUSE_EXTRA_MS, TURN_PAUSE_LONG_ANSWER_MS, TURN_PAUSE_MIN_MS, TURN_PAUSE_MAX_MS, LONG_ANSWER_WORDS,
  TURN_MIN_CHARS, MAX_AUTO_SEND_FAILURES, TAKE_YOUR_TIME_AFTER_S, STILL_THERE_AFTER_S,
  MIC_OPEN_AFTER_SPEECH_MS, MIC_OPEN_FALLBACK_MS, MIC_RESTART_DELAY_MS, MAX_MIC_RESTARTS_PER_QUESTION,
  isSubmittableDraft, isThinkingAloud, isOnlyThinking, hasAnswerContent, soundsUnfinished, endOfTurnPlan, endOfTurnDelayMs,
  captionTail, retryDelayPenaltyMs, conversationStatus, conversationControls, isTerminalVoiceError, nextMicAction, joinSpeech,
} from '../../lib/interview/conversation-turns.js'

const t = createSuite('conversation-turns')
const never = (ms) => ms === Infinity

// A fake clock: timers only run when the test advances time.
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
    setTimer(fn, ms) { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id },
    clearTimer(id) { timers.delete(id) },
    advance(ms) {
      const end = now + ms
      for (;;) {
        let pick = null; let at = Infinity
        for (const [id, tm] of timers) if (tm.at <= end && tm.at < at) { at = tm.at; pick = id }
        if (pick === null) break
        const tm = timers.get(pick); timers.delete(pick); now = tm.at; tm.fn()
      }
      now = end
    },
    pending: () => timers.size,
  }
}
// The exact wiring the video page uses: the submitter asks endOfTurnDelayMs how long to wait for each draft.
function conversationSubmitter() {
  const clock = fakeClock()
  const fired = []
  const s = createSilenceSubmitter({
    onFire: (d) => fired.push(d), delayMs: endOfTurnDelayMs, minChars: TURN_MIN_CHARS,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  })
  return { clock, fired, s }
}

t.section('constants hang together')
t.ok(TURN_PAUSE_MIN_MS <= TURN_PAUSE_LONG_ANSWER_MS && TURN_PAUSE_LONG_ANSWER_MS < TURN_PAUSE_BASE_MS, 'a long clean answer waits less than a normal pause, never less than the floor')
t.ok(TURN_PAUSE_BASE_MS + TURN_PAUSE_EXTRA_MS <= TURN_PAUSE_MAX_MS, 'an unfinished sentence stays under the ceiling')
t.ok(TURN_PAUSE_MIN_MS >= 1800 && TURN_PAUSE_MAX_MS <= 6000, 'between 1.8 s and 6 s, always')
t.ok(TURN_MIN_CHARS < 8, 'a conversation accepts short answers that voice mode (8 characters) would not')
t.ok(LONG_ANSWER_WORDS >= 30, 'a "long answer" is a real paragraph')
t.ok(MAX_AUTO_SEND_FAILURES >= 2 && MAX_AUTO_SEND_FAILURES <= 5, 'a failed send is retried a few times, not forever')

t.section('isSubmittableDraft: short real answers go, noise and fillers do not')
for (const ok of ['Yes.', 'yes', 'No', 'no', 'ok', '12', 'Kafka', 'We did.', 'I have.', 'yes I have']) t.ok(isSubmittableDraft(ok), `"${ok}" is an answer`)
for (const bad of ['', '   ', 'n', 'um', 'uh huh', 'um, uh', 'Hmm...', 'the', 'a', 'and so', 'I', 'I I', 'so the', null, undefined]) t.ok(!isSubmittableDraft(bad), `${JSON.stringify(bad)} is not an answer`)
t.ok(isSubmittableDraft('माइक्रोसर्विसेज़ का इस्तेमाल किया'), 'an answer in another script counts (words are not just a-z)')
t.ok(isSubmittableDraft('Café latency was the bottleneck'), 'accented words count')

t.section('thinking aloud: "let me think" is not an answer')
for (const s of ['Let me think about that', 'Let me think about that...', 'Give me a second', 'hold on', 'Hmm, good question, let me think', 'Good question.', "That's a great question", 'one moment please', 'Um, let me think.', 'Bear with me', 'How do I put this', 'I need a moment']) {
  t.ok(isThinkingAloud(s), `"${s}" is stalling`)
  t.ok(isOnlyThinking(s), `"${s}" has no answer in it yet`)
  t.ok(!hasAnswerContent(s), `"${s}" is not worth sending`)
}
for (const s of ['We retried after a second', 'Hold on to the connection pool until the transaction commits.', "I'm thinking about using Kafka for this", 'Let me think about how we handled retries in the payments service', 'The second moment is when the cache expires', 'We should hold on to the lock']) {
  t.ok(!isThinkingAloud(s), `"${s}" is a real statement`)
  t.ok(hasAnswerContent(s), `"${s}" has content`)
}
{
  const mid = 'I would start with an outbox table, then a relay that publishes to Kafka, hold on, let me think'
  t.ok(isThinkingAloud(mid), 'stalling at the END of a real answer is still stalling')
  t.ok(!isOnlyThinking(mid), 'but the answer so far is real')
  t.ok(hasAnswerContent(mid), 'so there is content, and the page waits the longest pause before it sends')
  t.ok(!isThinkingAloud('Let me think about that. We used an outbox table and a relay.'), 'the stalling was at the start; the last thing said is the answer')
}

t.section('soundsUnfinished')
for (const s of ['I led the migration of the billing system and', 'I led the migration of the billing system and then,', 'I led the migration of the billing system...', 'I led the migration of the billing system…', 'We used a circuit breaker because', 'It depends on the consistency requirements, which', 'I think', 'we did', 'I would say no', 'Kafka', 'It was fast -', 'The options were: ']) {
  t.ok(soundsUnfinished(s), `"${s}" sounds unfinished`)
}
for (const s of ['I led the migration of the billing system.', 'Kafka.', 'No', 'yes I have', 'yes, we did', 'sure', 'I led the migration of the billing system', 'It scaled to forty thousand requests per second', 'We moved the job to a queue and it worked', 'Is it done?']) {
  t.ok(!soundsUnfinished(s), `"${s}" sounds finished`)
}
t.ok(!soundsUnfinished(''), 'nothing is not unfinished')
t.ok(soundsUnfinished('yes but'), '"yes but" is clearly going on')
t.ok(soundsUnfinished('we owned the rollback and then we'), 'a trailing "we" is a lead-in')
t.ok(soundsUnfinished('the cache was warmed before the release and the deploy was'), 'a trailing "was" in a long sentence is unfinished')

t.section('endOfTurnPlan: how long a pause must be, and why')
{
  const cases = [
    ['Yes.', TURN_PAUSE_BASE_MS, 'normal'],
    ['no', TURN_PAUSE_BASE_MS, 'normal'],
    ['I led the migration of the billing system.', TURN_PAUSE_BASE_MS, 'normal'],
    ['I led the migration of the billing system', TURN_PAUSE_BASE_MS, 'normal'],
    ['I led the migration of the billing system and', TURN_PAUSE_BASE_MS + TURN_PAUSE_EXTRA_MS, 'unfinished'],
    ['I led the migration of the billing system...', TURN_PAUSE_BASE_MS + TURN_PAUSE_EXTRA_MS, 'unfinished'],
    ['I think', TURN_PAUSE_BASE_MS + TURN_PAUSE_EXTRA_MS, 'unfinished'],
    ['So I would, uh, let me think.', TURN_PAUSE_MAX_MS, 'thinking_aloud'],
  ]
  for (const [text, ms, reason] of cases) {
    const p = endOfTurnPlan(text)
    t.eq({ ms: p.delayMs, reason: p.reason }, { ms, reason }, `"${text}" -> ${ms} ms (${reason})`)
    t.eq(endOfTurnDelayMs(text), ms, `endOfTurnDelayMs("${text}") is the same number`)
  }
  for (const text of ['', ' ', 'um', 'uh huh', 'the', 'Hmm...', 'Good question.', 'Let me think about that', 'hold on']) {
    t.ok(never(endOfTurnDelayMs(text)) && endOfTurnPlan(text).reason === 'nothing_to_send', `"${text}" arms nothing`)
  }
  const long = 'I would start with an outbox table, then a relay that polls and publishes to Kafka, and consumers dedupe on an idempotency key so retries stay safe; the ordering is per partition key, and for the ledger we shard by account id so one account always lands on the same partition and replays stay in order.'
  t.ok(long.split(/\s+/).length >= LONG_ANSWER_WORDS, 'the sample is a long answer')
  t.eq(endOfTurnPlan(long), { delayMs: TURN_PAUSE_LONG_ANSWER_MS, reason: 'long_answer' }, 'a long answer that ended with a full stop is answered sooner')
  t.eq(endOfTurnPlan(long.slice(0, -1)).reason, 'normal', 'without the full stop (most browsers) it is a normal pause')
  t.eq(endOfTurnPlan(`${long.slice(0, -1)} and`).reason, 'unfinished', 'a long answer that trails off "and" still waits')
  for (const text of [long, 'Yes.', 'x'.repeat(5000), 'word '.repeat(500), 'I think', 'let me think about it...', null, undefined, 42, {}]) {
    const ms = endOfTurnDelayMs(text)
    t.ok(ms === Infinity || (ms >= TURN_PAUSE_MIN_MS && ms <= TURN_PAUSE_MAX_MS), `the pause for ${JSON.stringify(String(text).slice(0, 24))} is Infinity or within 1.8-6 s (${ms})`)
  }
}

t.section('the pause timer with the conversation rules (what the candidate lives through)')
{
  const { clock, fired, s } = conversationSubmitter()
  s.touch('I led the migration of the billing system.')
  clock.advance(TURN_PAUSE_BASE_MS - 1)
  t.eq(fired.length, 0, 'a finished sentence is not answered before 2.3 s of quiet')
  clock.advance(1)
  t.eq(fired, ['I led the migration of the billing system.'], 'and is answered at 2.3 s')
}
{
  const { clock, fired, s } = conversationSubmitter()
  s.touch('I led the migration of the billing system and')
  clock.advance(TURN_PAUSE_BASE_MS + 1000)
  t.eq(fired.length, 0, 'a sentence that trails off "and" is NOT answered at 2.3 s (that would cut the candidate off)')
  clock.advance(TURN_PAUSE_EXTRA_MS - 1000)
  t.eq(fired.length, 1, 'it waits the extra 1.7 s, then answers')
}
{
  const { clock, fired, s } = conversationSubmitter()
  s.touch('I led the migration')
  clock.advance(1000)
  s.touch('I led the migration of the billing system and then I rolled it back.')
  clock.advance(TURN_PAUSE_BASE_MS - 1)
  t.eq(fired.length, 0, 'the candidate kept talking: the pause counts from the new words, with the rule for the new text')
  clock.advance(1)
  t.eq(fired.length, 1, 'and answers 2.3 s after the finished sentence')
}
{
  const { clock, fired, s } = conversationSubmitter()
  s.touch('Let me think about that')
  clock.advance(60000)
  t.eq(fired.length, 0, '"let me think" is never sent as an answer, however long the silence')
  t.eq(clock.pending(), 0, 'and nothing is even armed')
  s.touch('Let me think about that. We used an outbox table and a relay that publishes to Kafka.')
  clock.advance(TURN_PAUSE_BASE_MS)
  t.eq(fired.length, 1, 'the real answer that follows is sent after a normal pause')
}
{
  const { clock, fired, s } = conversationSubmitter()
  s.touch('um')
  clock.advance(60000)
  s.touch('um okay')
  clock.advance(60000)
  t.eq(fired.length, 1, '"um okay" - "okay" is a (short) answer, so it goes after a normal pause')
  const b = conversationSubmitter()
  b.s.touch('um uh')
  b.clock.advance(60000)
  t.eq(b.fired.length, 0, '"um uh" never goes')
}
{
  const { clock, fired, s } = conversationSubmitter()
  s.touch('Yes.')
  clock.advance(TURN_PAUSE_BASE_MS)
  t.eq(fired, ['Yes.'], 'a one-word "Yes." is a real answer in a conversation')
  s.reset()
  s.touch('Kafka')
  clock.advance(TURN_PAUSE_BASE_MS)
  t.eq(fired.length, 1, 'but a lone "Kafka" (no full stop) waits the longer pause before it counts as the whole answer')
  clock.advance(TURN_PAUSE_EXTRA_MS)
  t.eq(fired, ['Yes.', 'Kafka'], 'then goes')
}

t.section('retryDelayPenaltyMs: a failed send is retried by itself, calmly, then hands over')
t.eq([0, 1, 2].map(retryDelayPenaltyMs), [0, 2500, 5000], 'no wait, then 2.5 s, then 5 s')
t.ok(retryDelayPenaltyMs(MAX_AUTO_SEND_FAILURES) === Infinity && retryDelayPenaltyMs(99) === Infinity, 'after the limit it stops retrying by itself')
t.eq([NaN, -3, undefined, null].map(retryDelayPenaltyMs), [0, 0, 0, 0], 'junk counts as no failures')

t.section('conversationStatus: one calm line, never a button instruction')
{
  const st = (o) => conversationStatus(o)
  t.eq(st({ interviewerSpeaking: true, askerName: 'Amara O.' }).phase, 'interviewer_speaking', 'while the interviewer talks')
  t.eq(st({ interviewerSpeaking: true, askerName: 'Amara O.' }).label, 'Amara O. is asking…', 'it names the interviewer')
  t.eq(st({ interviewerSpeaking: true }).label, 'Your interviewer is asking…', 'a default name when none is set')
  t.eq(st({ interviewerSpeaking: true, askerName: '   ' }).label, 'Your interviewer is asking…', 'a blank name falls back too')
  t.eq(st({ listening: true }).phase, 'your_turn', 'mic open, nothing said yet: your turn')
  t.ok(/listening/i.test(st({ listening: true }).label), 'the label says it is listening')
  t.eq(st({ listening: true, listeningSeconds: TAKE_YOUR_TIME_AFTER_S - 1 }).phase, 'your_turn', 'still "your turn" just before the nudge')
  t.eq(st({ listening: true, listeningSeconds: TAKE_YOUR_TIME_AFTER_S }).phase, 'take_your_time', 'a few quiet seconds: "Take your time"')
  t.eq(st({ listening: true, listeningSeconds: STILL_THERE_AFTER_S }).phase, 'still_there', 'a long quiet: "Still with me?"')
  t.eq(st({ listening: true, hasDraft: true, listeningSeconds: 99 }).phase, 'hearing_you', 'words heard beat every timer-based line')
  t.eq(st({ evaluating: true, listening: true, hasDraft: true }).phase, 'thinking', 'sending beats hearing')
  t.eq(st({ evaluating: true, sendFailures: 1 }).label, 'Trying again…', 'a retry says so')
  t.eq(st({ completing: true, evaluating: true, paused: true }).phase, 'wrapping_up', 'wrapping up beats everything')
  t.eq(st({ paused: true, evaluating: true, listening: true }).phase, 'paused', 'paused beats thinking and listening')
  t.eq(st({ sendFailures: MAX_AUTO_SEND_FAILURES, listening: true }).phase, 'send_failed', 'after repeated failures it says it could not send')
  t.eq(st({ micStalled: true }).phase, 'mic_stalled', 'a microphone that will not come back is said out loud')
  t.eq(st({ micStalled: true, interviewerSpeaking: true }).phase, 'interviewer_speaking', 'the interviewer finishing the question comes first')
  t.eq(st({ requestingMic: true }).label, 'Opening your microphone…', 'while the mic starts')
  t.eq(st({}).phase, 'getting_ready', 'nothing yet: getting ready')
  t.eq(st({ typing: true }).phase, 'typing', 'typing fallback')
  t.ok(/not available/i.test(st({ typing: true, voiceUnavailable: true }).hint), 'voice unavailable explains itself')
  t.eq(st({ interviewerSpeaking: true }).indicator, 'speaking', 'indicator: the interviewer speaking')
  t.eq(st({ listening: true }).indicator, 'listening', 'indicator: listening')
  t.eq(st({ evaluating: true }).indicator, 'thinking', 'indicator: thinking')

  // The complaint: a video interview that talks about Record and Submit. No conversational state may.
  const bools = [false, true]
  let checked = 0
  for (const interviewerSpeaking of bools) for (const listening of bools) for (const hasDraft of bools) for (const evaluating of bools) for (const completing of bools) for (const paused of bools) for (const requestingMic of bools) for (const micStalled of bools) {
    for (const [listeningSeconds, sendFailures] of [[0, 0], [7, 0], [31, 0], [0, 1], [0, MAX_AUTO_SEND_FAILURES]]) {
      const s = st({ interviewerSpeaking, listening, hasDraft, evaluating, completing, paused, requestingMic, micStalled, listeningSeconds, sendFailures, askerName: 'Amara O.' })
      checked++
      if (/submit|record|press|click|tap|button/i.test(`${s.label} ${s.hint}`)) t.ok(false, `status mentions a control: ${JSON.stringify(s)}`)
      if (!s.label || !s.hint || !s.phase || !s.indicator) t.ok(false, `status is incomplete: ${JSON.stringify(s)}`)
    }
  }
  t.ok(checked > 1000, `${checked} conversational states checked: none of them says Record, Submit, press, click or tap`)
}

t.section('conversationControls: which controls exist in each mode')
{
  const base = { listening: true, draft: 'I owned the incident and rolled back the release', evaluating: false, completing: false, paused: false }
  const video = conversationControls({ ...base, videoMode: true })
  t.ok(video.conversational && !video.typing, 'video mode is a conversation')
  t.ok(!video.showSubmit, 'NO Submit button in a video conversation')
  t.ok(!video.showMicButton, 'NO Record / Stop mic button in a video conversation')
  t.ok(!video.showAnswerCountdown, 'NO "Submitting in Ns" countdown in a video conversation')
  t.eq(video.repeatLabel, 'Repeat the question', 'but the candidate can still ask for the question again')
  t.eq(video.typeToggleLabel, 'Type instead', 'and can still type instead')

  const voice = conversationControls({ ...base, videoMode: false })
  t.ok(!voice.conversational && !voice.typing, 'voice mode is not a conversation')
  t.ok(voice.showSubmit && voice.showMicButton && voice.showAnswerCountdown, 'voice mode keeps Submit, the mic button and the countdown (unchanged)')
  t.eq(voice.submitLabel, 'Done — submit answer', 'and its label')
  t.eq(voice.typeToggleLabel, 'Type instead', 'and the switch to typing')

  const text = conversationControls({ ...base, videoMode: false, textMode: true, listening: false })
  t.ok(text.typing && text.showSubmit && !text.showMicButton && !text.showAnswerCountdown, 'text mode: a Submit button, no mic, no countdown (unchanged)')
  t.eq(text.typeToggleLabel, 'Voice mode', 'text mode offers voice')

  const typed = conversationControls({ ...base, videoMode: true, typeInstead: true, listening: false })
  t.ok(typed.typing && !typed.conversational, 'video + "type instead" is typing')
  t.ok(typed.showSubmit && !typed.showMicButton && !typed.showAnswerCountdown, 'typing keeps its Submit button even inside video (typing has no natural end)')
  t.eq(typed.typeToggleLabel, 'Back to voice', 'and a way back to the conversation')
  t.ok(!typed.typeToggleDisabled, 'which works when the browser can listen')

  const noVoice = conversationControls({ ...base, videoMode: true, voiceUnavailable: true, listening: false })
  t.ok(noVoice.typing && noVoice.showSubmit, 'video without speech recognition falls back to typing WITH Submit (never a dead end)')
  t.ok(noVoice.typeToggleDisabled, 'and cannot toggle back to a voice that does not exist')
  t.ok(noVoice.canSubmit, 'with an answer typed, it can submit')

  const failed = conversationControls({ ...base, videoMode: true, sendFailures: MAX_AUTO_SEND_FAILURES })
  t.ok(failed.showRetrySend && !failed.showRetryMic, 'after repeated failed sends one calm retry button appears')
  t.ok(!conversationControls({ ...base, videoMode: true, sendFailures: MAX_AUTO_SEND_FAILURES, evaluating: true }).showRetrySend, 'but not while a send is in progress')
  const stalled = conversationControls({ ...base, videoMode: true, micStalled: true })
  t.ok(stalled.showRetryMic && !stalled.showSubmit, 'a microphone that cannot be brought back gets a retry button, still no Submit')
  t.ok(!conversationControls({ ...base, videoMode: false, sendFailures: 9, micStalled: true }).showRetrySend, 'voice and text mode never show the conversation retry buttons')
  t.ok(!conversationControls({ ...base, videoMode: true, paused: true }).canSubmit, 'nothing can be sent while paused')
  t.ok(conversationControls({ ...base, videoMode: true }).hint.length > 0, 'there is always a hint')
}

t.section('nextMicAction: the microphone opens by itself, comes back, and never fights the interviewer')
{
  const ready = { conversational: true, canListen: true, startedForQuestion: false, interviewerSpokeThisQuestion: true }
  t.eq(nextMicAction(ready), { act: 'start', delayMs: MIC_OPEN_AFTER_SPEECH_MS, reason: 'first_open' }, 'the interviewer finished -> open the mic half a second later')
  t.eq(nextMicAction({ ...ready, interviewerSpokeThisQuestion: false }), { act: 'start', delayMs: MIC_OPEN_FALLBACK_MS, reason: 'first_open' }, 'the interviewer never spoke (muted/slow): open anyway after the fallback')
  t.ok(MIC_OPEN_AFTER_SPEECH_MS >= 400 && MIC_OPEN_AFTER_SPEECH_MS <= 700, 'the beat after the question is 0.4-0.7 s')
  t.eq(nextMicAction({ ...ready, startedForQuestion: true }), { act: 'restart', delayMs: MIC_RESTART_DELAY_MS, reason: 'recogniser_stopped' }, 'the recogniser stopped on its own -> bring it back')
  const none = (o, reason) => { const r = nextMicAction({ ...ready, ...o }); t.eq({ act: r.act, reason: r.reason }, { act: 'none', reason }, `no action: ${reason}`) }
  none({ conversational: false }, 'not_conversational')
  none({ evaluating: true }, 'busy')
  none({ completing: true }, 'busy')
  none({ paused: true }, 'paused')
  none({ canListen: false }, 'cannot_listen')
  none({ micBlocked: true }, 'mic_blocked')
  none({ errorCode: 'not-allowed' }, 'terminal_error')
  none({ errorCode: 'audio-capture', startedForQuestion: true }, 'terminal_error')
  none({ interviewerSpeaking: true }, 'interviewer_speaking')
  none({ interviewerSpeaking: true, startedForQuestion: true }, 'interviewer_speaking')
  none({ avatarConnecting: true }, 'avatar_connecting')
  none({ listening: true }, 'already_listening')
  none({ requestingMic: true }, 'starting')
  none({ startedForQuestion: true, restarts: MAX_MIC_RESTARTS_PER_QUESTION }, 'restart_limit')
  t.eq(nextMicAction({ ...ready, startedForQuestion: true, restarts: MAX_MIC_RESTARTS_PER_QUESTION - 1 }).act, 'restart', 'one restart left: still restarts')
  t.eq(nextMicAction({ ...ready, errorCode: 'no-speech', startedForQuestion: true }).act, 'restart', 'a "no-speech" timeout is not terminal: the mic comes back')
  t.eq(nextMicAction({ ...ready, errorCode: 'network', startedForQuestion: true }).act, 'restart', 'a "network" hiccup is not terminal either')
  t.ok(nextMicAction().act === 'none', 'called with nothing it does nothing')
  for (const code of ['not-allowed', 'service-not-allowed', 'audio-capture', 'unsupported', 'NotAllowedError', 'NotFoundError']) t.ok(isTerminalVoiceError(code), `${code} is terminal`)
  for (const code of ['no-speech', 'aborted', 'network', '', undefined, null]) t.ok(!isTerminalVoiceError(code), `${JSON.stringify(code)} is not terminal`)
  t.ok(MAX_MIC_RESTARTS_PER_QUESTION >= 3 && MAX_MIC_RESTARTS_PER_QUESTION <= 10, 'restarts are capped at a sensible number')
}

t.section('joinSpeech and captionTail')
t.eq(joinSpeech('I led the migration', 'and then I rolled back'), 'I led the migration and then I rolled back', 'text after a mic restart is appended')
t.eq(joinSpeech('I led the migration', 'I led the migration and then I rolled back'), 'I led the migration and then I rolled back', 'a recogniser that replays from the start is not doubled')
t.eq(joinSpeech('', 'hello'), 'hello', 'nothing before')
t.eq(joinSpeech('hello', ''), 'hello', 'nothing after')
t.eq(joinSpeech(null, undefined), '', 'junk is empty')
t.eq(joinSpeech('  padded ', ' words  '), 'padded words', 'whitespace trimmed')
t.eq(captionTail('short caption'), 'short caption', 'a short caption is shown as is')
{
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ')
  const tail = captionTail(words, 100)
  t.ok(tail.startsWith('… ') && tail.length <= 105, 'a long caption keeps only the end, with an ellipsis')
  t.ok(tail.endsWith('word119'), 'and the end is the latest words')
  t.ok(/^… word\d+/.test(tail), 'cut at a word boundary, never mid-word')
  t.eq(captionTail('  lots   of    space  '), 'lots of space', 'whitespace is collapsed')
  t.eq(captionTail(null), '', 'null is empty')
}

t.finish()
