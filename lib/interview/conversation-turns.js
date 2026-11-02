// Video mode is a conversation, not a form. Plain functions only (no React, no browser globals), so every rule can be
// tested in plain node and the interview page stays thin.
//
// The loop for a video interview:
//   the interviewer speaks -> the candidate's microphone opens by itself -> the candidate talks (live captions) ->
//   the page notices they have finished -> the interviewer acknowledges at once ("Mm-hm, thank you.") while the answer is noted
//   -> the interviewer speaks the next question or follow-up.
// There is no Record button and no Submit button in that loop. Typing is a fallback, used only when the browser cannot
// listen or the candidate chooses it; it keeps its Submit button because typing has no natural end.
//
// What lives here:
//   endOfTurnPlan()        how long a pause must last before it counts as "finished talking", and why (adaptive)
//   endOfTurnDelayMs()     the same, as the bare number createSilenceSubmitter takes
//   conversationStatus()   the one calm line the candidate sees ("Your turn - I'm listening", "Noting your answer", ...)
//   callStatus()           the same states for the full-screen call with a live interviewer: no "Thinking...", no "X is asking"
//   questionTextVisible()  when the question is shown as text on that call screen (normally never: it is asked out loud)
//   conversationControls() which controls exist in video, voice and text mode
//   nextMicAction()        when the microphone should open or come back by itself
//   retryDelayPenaltyMs()  how long to wait before sending an answer again after a failed send
// The pause timer itself (createSilenceSubmitter) stays in answer-flow.js and takes endOfTurnDelayMs as its delay.
import { answerControls } from './answer-flow.js'

// ---- End of turn -------------------------------------------------------------------------------------------------
export const TURN_PAUSE_BASE_MS = 2300          // a normal pause after the last word
export const TURN_PAUSE_EXTRA_MS = 1700         // added when the sentence sounds unfinished ("... and then")
export const TURN_PAUSE_LONG_ANSWER_MS = 1800   // a full-length answer that ended cleanly needs less
export const TURN_PAUSE_MIN_MS = 1800
export const TURN_PAUSE_MAX_MS = 6000
// The quick profile, used only while a live interviewer is on screen and talking (video mode with the picture service).
// There the interviewer answers the moment an answer is sent ("Mm-hm, thanks."), so the wait before sending can be a little
// shorter without the reply feeling abrupt. It is still long enough to carry a person over a breath or a half-second
// of thinking between two sentences, and the cases that matter most (an unfinished sentence, "let me think") keep waiting
// almost as long as before. The ceiling and the classification of the draft are the same in both profiles.
export const QUICK_PAUSE_BASE_MS = 1700
export const QUICK_PAUSE_EXTRA_MS = 1500
export const QUICK_PAUSE_LONG_ANSWER_MS = 1300
export const QUICK_PAUSE_MIN_MS = 1300
// Speech recognisers rarely write full stops, so "a finished thought" cannot be read from the punctuation alone. In the quick
// profile a draft of COMPLETE_ANSWER_WORDS or more that does not end on "and", "the", "um" (a full thought, not a lead-in) is
// answered a little sooner than a short reply. Anything that sounds unfinished keeps the longer wait, so nobody is cut off.
export const QUICK_PAUSE_COMPLETE_MS = 1500
export const COMPLETE_ANSWER_WORDS = 12
export const LONG_ANSWER_WORDS = 40
export const SHORT_FRAGMENT_WORDS = 5           // fewer words than this and no full stop: a lead-in ("I think"), not an answer
export const TURN_MIN_CHARS = 2                 // "No" is a real answer; voice mode keeps its stricter 8

const FILLER_ONLY = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'ahh', 'oh', 'ohh', 'eh', 'hmm', 'hmmm', 'hm', 'mm', 'mmm', 'mhm', 'mhmm', 'huh'])

// Words a sentence never ends on: after one of these the speaker is almost always about to say more.
const STRONG_CONTINUATION = new Set([
  'and', 'but', 'so', 'because', 'then', 'also', 'like', 'or', 'if', 'when', 'while', 'since', 'although', 'though', 'as',
  'which', 'that', 'who', 'whose', 'where', 'whether', 'than',
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'into', 'about', 'over', 'under', 'between',
  'my', 'our', 'their', 'its', 'his', 'her', 'your', 'i', 'we', 'they', 'he', 'she',
  'basically', 'actually', 'literally', 'honestly', 'well', 'kind', 'sort', 'especially', 'including', 'such', 'very', 'really',
])
// Words that often end a short complete answer ("yes I have", "we did") but also start a longer sentence: they only count
// as "not finished" when the draft is not a short yes/no style reply.
const WEAK_CONTINUATION = new Set([
  'is', 'was', 'were', 'are', 'am', 'be', 'been', 'being', 'have', 'has', 'had', 'will', 'would', 'could', 'should', 'can', 'do', 'does', 'did', 'not',
])
// A first word that makes a short draft a complete reply on its own.
const SHORT_ANSWER_WORDS = new Set([
  'yes', 'yeah', 'yea', 'yep', 'yup', 'no', 'nope', 'nah', 'sure', 'correct', 'right', 'exactly', 'absolutely', 'definitely', 'certainly',
  'never', 'always', 'none', 'nothing', 'maybe', 'perhaps', 'probably', 'okay', 'ok', 'true', 'false', 'agreed', 'indeed', 'fine',
])
const SHORT_REPLY_MAX_WORDS = 6

// Not an answer by themselves: a filler or a word a sentence only continues from. (Short answers like "no" are exempt.)
const NOT_AN_ANSWER = new Set([...FILLER_ONLY, ...[...STRONG_CONTINUATION].filter((w) => !SHORT_ANSWER_WORDS.has(w))])

const TERMINAL = /[.!?。！？।]["')\]]*$/u
const CLAUSE_SPLIT = /[.?!;,…。！？।]+\s*|\s[-–—]+\s/u
const LEAD_INS = /^(?:(?:so|well|okay|ok|alright|um+|uh+|erm|er|ah+|oh+|hmm+|hm+|mm+|and|but|actually|honestly|sorry|just)\b[\s,]*)+/i

// Phrases that mean "I am thinking / stalling", not "here is my answer". Matched at the start of a clause, and only when
// the clause is short, so "hold on to the connection until the transaction commits" is not mistaken for one.
const THINKING_PHRASES = [
  /^(?:let me|lemme) (?:just )?(?:think|see|consider|gather|collect|figure|recall|remember|try to (?:recall|remember|think))\b/,
  /^give me (?:a|one) (?:second|moment|minute|sec|beat)\b/,
  /^(?:just )?(?:a|one) (?:second|moment|sec|minute)\b/,
  /^(?:hold|hang) on\b/,
  /^bear with me\b/,
  /^how (?:do|should|can|would) i (?:put|say|phrase|explain) (?:it|this|that)\b/,
  /^what(?:'s| is) the (?:word|term)\b/,
  /^i (?:just )?need (?:a|to) (?:second|moment|minute|think|gather)/,
  /^(?:(?:that'?s|that is|this is|it'?s) )?(?:a |an |quite a )?(?:really |very |pretty )?(?:good|great|fair|interesting|tough|hard|excellent|nice|solid) (?:question|point)\b/,
]
const THINKING_MAX_CLAUSE_CHARS = 60
const THINKING_MAX_TAIL_CHARS = 28

// Unicode aware, so an answer in a script other than Latin is still counted as words.
const wordsOf = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean)
const clausesOf = (text) => String(text || '').trim().split(CLAUSE_SPLIT).map((c) => c.trim()).filter(Boolean)
const stripLeadIns = (clause) => clause.replace(LEAD_INS, '').trim()

function isThinkingClause(clause) {
  const s = stripLeadIns(clause).toLowerCase()
  if (!s || s.length > THINKING_MAX_CLAUSE_CHARS) return false
  return THINKING_PHRASES.some((re) => {
    const m = re.exec(s)
    return !!m && s.length - m[0].length <= THINKING_MAX_TAIL_CHARS
  })
}

/** "Let me think about that..." / "Good question." / "give me a second": the candidate is stalling, however it ends. */
export function isThinkingAloud(draft) {
  const clauses = clausesOf(draft)
  return clauses.length > 0 && isThinkingClause(clauses[clauses.length - 1])
}

/** The whole draft is stalling and fillers ("Hmm, good question, let me think"): there is no answer in it yet. */
export function isOnlyThinking(draft) {
  const clauses = clausesOf(draft)
  let thinking = false
  for (const c of clauses) {
    if (isThinkingClause(c)) { thinking = true; continue }
    const rest = stripLeadIns(c)
    if (rest === '' || wordsOf(rest).every((w) => FILLER_ONLY.has(w))) continue
    return false
  }
  return thinking
}

/** True when the text is worth sending as an answer: a couple of characters, and more than "um", "uh", "the", "and so". */
export function isSubmittableDraft(draft) {
  const text = String(draft || '').trim()
  if (text.length < TURN_MIN_CHARS) return false
  return wordsOf(text).some((w) => !NOT_AN_ANSWER.has(w))
}

/** There is an actual answer in the draft (not empty, not only fillers, not only "let me think"). */
export function hasAnswerContent(draft) {
  return isSubmittableDraft(draft) && !isOnlyThinking(draft)
}

/** True when the sentence sounds like it is not finished yet (trails off, ends on "and", "the", "um", "...", a comma). */
export function soundsUnfinished(draft) {
  const text = String(draft || '').trim()
  if (!text) return false
  if (/(?:\.{3}|…)$/u.test(text)) return true
  if (/[,;:\-–—]$/.test(text)) return true
  if (TERMINAL.test(text)) return false // ended like a sentence, whatever the last word was
  const w = wordsOf(text)
  if (!w.length) return false
  const last = w[w.length - 1]
  if (STRONG_CONTINUATION.has(last)) return true
  if (FILLER_ONLY.has(last)) return true   // "... and then we shipped it, um": the speaker is looking for the next words
  if (w.length <= SHORT_REPLY_MAX_WORDS && SHORT_ANSWER_WORDS.has(w[0])) return false // "no", "yes I have", "sure"
  if (w.length < SHORT_FRAGMENT_WORDS) return true // "I think", "we used Kafka": more likely a lead-in than the whole answer
  return WEAK_CONTINUATION.has(last)
}

/**
 * How long the candidate must be quiet before we treat the answer as finished, and why. A person talking to a person
 * expects a reply after a short beat, but cutting someone off mid-thought is far worse than answering a moment late,
 * so the wait adapts to what was said:
 *   normal           2.3 s   a pause after what sounds like a finished thought
 *   unfinished       4.0 s   ends on "and", "the", "um", a comma, an ellipsis, or is a very short lead-in
 *   thinking_aloud   6.0 s   the last thing said was "let me think...": wait as long as we ever do
 *   long_answer      1.8 s   a full-length answer (40+ words) that ended with a full stop
 *   nothing_to_send  never   too short, only "um"/"uh"/"the", or only "let me think": there is no answer yet
 * Never below 1.8 s and never above 6 s.
 *
 * With `{ quick: true }` (a live interviewer is on screen and answers at once) the same rules use shorter waits:
 *   normal 1.7 s, complete 1.5 s (12+ words that do not end on a continuation word or a filler), unfinished 3.2 s,
 *   long_answer 1.3 s (40+ words that ended with a full stop), never below 1.3 s. thinking_aloud stays at 6.0 s and nothing_to_send stays "never": a quicker reply must not mean
 *   cutting a person off while they think.
 * Only the boolean `true` turns it on (any other value, including nothing, is the normal profile).
 * @returns {{ delayMs: number, reason: 'normal'|'complete'|'unfinished'|'thinking_aloud'|'long_answer'|'nothing_to_send' }}
 */
export function endOfTurnPlan(draft, options) {
  const text = String(draft || '').trim()
  if (!hasAnswerContent(text)) return { delayMs: Infinity, reason: 'nothing_to_send' }
  const quick = !!options && options.quick === true
  const base = quick ? QUICK_PAUSE_BASE_MS : TURN_PAUSE_BASE_MS
  const extra = quick ? QUICK_PAUSE_EXTRA_MS : TURN_PAUSE_EXTRA_MS
  const longAnswer = quick ? QUICK_PAUSE_LONG_ANSWER_MS : TURN_PAUSE_LONG_ANSWER_MS
  const floor = quick ? QUICK_PAUSE_MIN_MS : TURN_PAUSE_MIN_MS
  const clamp = (ms) => Math.min(TURN_PAUSE_MAX_MS, Math.max(floor, ms))
  if (isThinkingAloud(text)) return { delayMs: TURN_PAUSE_MAX_MS, reason: 'thinking_aloud' }
  if (soundsUnfinished(text)) return { delayMs: clamp(base + extra), reason: 'unfinished' }
  const words = wordsOf(text).length
  if (words >= LONG_ANSWER_WORDS && TERMINAL.test(text)) return { delayMs: clamp(longAnswer), reason: 'long_answer' }
  if (quick && words >= COMPLETE_ANSWER_WORDS) return { delayMs: clamp(QUICK_PAUSE_COMPLETE_MS), reason: 'complete' }
  return { delayMs: clamp(base), reason: 'normal' }
}

/**
 * endOfTurnPlan(draft, options).delayMs: the number createSilenceSubmitter({ delayMs }) takes. Infinity means "do not arm".
 * Pass `{ quick: true }` for the live-interviewer profile; `delayMs: endOfTurnDelayMs` on its own is the normal profile.
 */
export function endOfTurnDelayMs(draft, options) {
  return endOfTurnPlan(draft, options).delayMs
}

/** The last stretch of a long live caption, cut at a word boundary, so the overlay never grows into a wall of text. */
export function captionTail(text, maxChars = 220) {
  const t = String(text || '').trim().replace(/\s+/g, ' ')
  if (t.length <= maxChars) return t
  const start = t.length - maxChars
  let cut = t.slice(start)
  if (t[start - 1] !== ' ') { // the cut landed inside a word: drop the broken first word
    const space = cut.indexOf(' ')
    if (space >= 0 && space < 40) cut = cut.slice(space + 1)
  }
  return `… ${cut.trimStart()}`
}

// ---- A failed send -----------------------------------------------------------------------------------------------
export const MAX_AUTO_SEND_FAILURES = 3

/**
 * Hands-free means a failed send is retried by itself, but not in a tight loop: each failure adds a longer wait, and
 * after MAX_AUTO_SEND_FAILURES it stops and the page offers a button instead.
 */
export function retryDelayPenaltyMs(failures) {
  const n = Number.isFinite(failures) ? Math.max(0, Math.floor(failures)) : 0
  if (n >= MAX_AUTO_SEND_FAILURES) return Infinity
  return [0, 2500, 5000][n]
}

// ---- What the candidate sees -------------------------------------------------------------------------------------
export const TAKE_YOUR_TIME_AFTER_S = 6
export const STILL_THERE_AFTER_S = 30

/**
 * One calm status for the conversation. `phase` is stable (tests and the page's styling use it), `label` is the line the
 * candidate reads, `hint` is the smaller line under it, `indicator` picks the animation.
 *
 * @param {object} i
 * @param {string} [i.askerName]          who is asking ("Amara O.", or the default interviewer's name)
 * @param {boolean} [i.interviewerSpeaking]
 * @param {boolean} [i.listening]         the microphone is open
 * @param {boolean} [i.hasDraft]          there is an actual answer so far (see hasAnswerContent)
 * @param {boolean} [i.evaluating]        an answer is being sent and read
 * @param {boolean} [i.completing]        the report is being built
 * @param {boolean} [i.paused]
 * @param {boolean} [i.requestingMic]     the microphone is starting
 * @param {boolean} [i.typing]            the candidate answers by typing (fallback)
 * @param {boolean} [i.voiceUnavailable]  the browser cannot listen or the microphone is blocked
 * @param {boolean} [i.micStalled]        the microphone stopped and could not be brought back
 * @param {number}  [i.listeningSeconds]  seconds the microphone has been open for this question
 * @param {number}  [i.sendFailures]      failed sends for this question
 */
export function conversationStatus({
  askerName = 'Your interviewer', interviewerSpeaking = false, listening = false, hasDraft = false, evaluating = false,
  completing = false, paused = false, requestingMic = false, typing = false, voiceUnavailable = false, micStalled = false,
  listeningSeconds = 0, sendFailures = 0,
} = {}) {
  const name = String(askerName || '').trim() || 'Your interviewer'
  const make = (phase, label, hint, indicator, extra) => ({ phase, label, hint, indicator, ...extra })
  if (completing) return make('wrapping_up', 'Wrapping up…', 'Putting your interview report together.', 'thinking')
  if (paused) return make('paused', 'Paused', 'Resume when you are ready. Your camera and microphone are off.', 'paused')
  if (evaluating) {
    return sendFailures > 0
      ? make('thinking', 'Trying again…', 'Sending your answer again.', 'thinking', { retrying: true })
      : make('thinking', 'Noting your answer', 'Making a note of that before the next question.', 'noting')
  }
  if (sendFailures >= MAX_AUTO_SEND_FAILURES) {
    return make('send_failed', 'I could not send that', 'Check your connection, then try again. Your answer is saved here.', 'idle')
  }
  if (typing) {
    return voiceUnavailable
      ? make('typing', 'Type your answer', 'Voice is not available here, so type your answer and press Submit.', 'idle')
      : make('typing', 'Typing instead of speaking', 'Type your answer and press Submit, or switch back to voice.', 'idle')
  }
  if (interviewerSpeaking) return make('interviewer_speaking', `${name} is asking…`, 'Listen to the question. Your microphone opens as soon as they finish.', 'speaking')
  if (micStalled) return make('mic_stalled', 'I cannot hear you right now', 'Check your microphone and connection, retry the microphone, or type instead.', 'idle')
  if (hasDraft) return make('hearing_you', 'Hearing you…', 'Keep going. I will reply when you pause.', 'listening')
  if (listening) {
    const s = Number.isFinite(listeningSeconds) ? listeningSeconds : 0
    if (s >= STILL_THERE_AFTER_S) return make('still_there', 'Still with me?', 'Take your time. You can repeat the question or type instead.', 'listening')
    if (s >= TAKE_YOUR_TIME_AFTER_S) return make('take_your_time', 'Take your time…', 'I am listening whenever you are ready.', 'listening')
    return make('your_turn', 'Your turn — I’m listening', 'Just answer out loud, as you would in a real interview.', 'listening')
  }
  return make('getting_ready', requestingMic ? 'Opening your microphone…' : 'Getting ready to listen…', 'Your microphone opens by itself.', 'idle')
}

/**
 * What the full-screen call with a live interviewer shows and announces, derived from a conversationStatus() result.
 *
 * On a call nobody puts a caption under a person's face that says "Thinking…" or "Amara is asking…", so most states are
 * announced to screen readers only (`visible: false`). Text appears on the screen itself only when the candidate needs
 * to know something: the interview is paused or wrapping up, an answer is being sent again, the microphone cannot be
 * heard, typing is the way to answer, a quiet moment has gone on a while ("Take your time…"), or the answer has been
 * heard and is being noted before the next question ("Noting your answer": a quiet line with a pen, never a spinner and
 * never a request to wait). No label ever says "thinking", asks anyone to wait, names a control, or says what the
 * interviewer is.
 *
 * @param {object} status                         a conversationStatus() result
 * @param {object} [o]
 * @param {string} [o.askerName]                  the interviewer's name, for the screen-reader line
 * @param {boolean} [o.typing]                    the candidate answers by typing (the same line is shown either way)
 * @returns {{ phase: string, label: string, visible: boolean }}
 */
export function callStatus(status, options) {
  const s = status && typeof status === 'object' ? status : {}
  const { askerName } = options && typeof options === 'object' ? options : {}
  const name = String(askerName || '').trim()
  const out = (label, visible = false) => ({ phase: String(s.phase || 'getting_ready'), label, visible })
  switch (s.phase) {
    case 'wrapping_up': return out('Wrapping up…', true)
    case 'paused': return out('Paused', true)
    case 'send_failed': return out('I could not send that', true)
    case 'mic_stalled': return out('I cannot hear you right now', true)
    case 'typing': return out(typeof s.label === 'string' && s.label ? s.label : 'Type your answer', true)
    case 'thinking': return s.retrying ? out('Trying again…', true) : out('Noting your answer', true)
    case 'interviewer_speaking': return out(name ? `${name} is speaking` : 'Your interviewer is speaking')
    case 'hearing_you': return out('Listening')
    case 'take_your_time': return out('Take your time…', true)
    case 'still_there': return out('Still with me?', true)
    case 'your_turn': return out('Your turn')
    default: return out('Getting ready…')
  }
}

/**
 * Is the question shown as text on the call screen? Not normally: the interviewer asks it out loud, as on a call. It is
 * shown when the candidate has turned captions on, when the interviewer's voice is muted (there would be no other way to
 * know the question), when the question could not be spoken (or only in part), or when the browser is keeping the
 * interviewer's sound off until the candidate taps (the face is talking and nobody can hear it).
 */
export function questionTextVisible(options) {
  const { captions, muted, speechFailed, blocked } = options && typeof options === 'object' ? options : {}
  return captions === true || muted === true || speechFailed === true || blocked === true
}

/**
 * Which controls exist. Video and voice mode both answer by voice, but only voice mode has the manual Submit / mic
 * buttons: in a video interview the page listens and decides when the answer is finished.
 */
export function conversationControls({
  videoMode = false, textMode = false, typeInstead = false, voiceUnavailable = false,
  listening = false, evaluating = false, completing = false, paused = false, draft = '', sendFailures = 0, micStalled = false,
} = {}) {
  const video = !!videoMode
  const typing = !!textMode || (video && (!!typeInstead || !!voiceUnavailable))
  const conversational = video && !typing
  const base = answerControls({ textMode: typing, listening, evaluating, completing, paused, draft })
  const busy = !!(evaluating || completing)
  return {
    conversational,
    typing,
    showSubmit: !conversational,
    showMicButton: !conversational && !typing,
    showAnswerCountdown: !conversational && !typing,
    showRetryMic: conversational && !!micStalled && !busy,
    showRetrySend: conversational && sendFailures >= MAX_AUTO_SEND_FAILURES && !busy,
    typeToggleLabel: typing ? (video ? 'Back to voice' : 'Voice mode') : 'Type instead',
    typeToggleDisabled: video && !!voiceUnavailable && typing,
    repeatLabel: video ? 'Repeat the question' : 'Replay question',
    canSubmit: base.canSubmit,
    submitLabel: base.submitLabel,
    hint: base.hint,
  }
}

// ---- The microphone opens and comes back by itself ---------------------------------------------------------------
export const MIC_OPEN_AFTER_SPEECH_MS = 500   // the interviewer finished: give the room a beat, then listen
export const MIC_OPEN_FALLBACK_MS = 3500      // we never saw the interviewer speak (muted, or still connecting)
export const MIC_RESTART_DELAY_MS = 600
export const MAX_MIC_RESTARTS_PER_QUESTION = 6

// A recogniser error that will not fix itself: restarting would only repeat it.
const TERMINAL_VOICE_ERRORS = new Set([
  'not-allowed', 'service-not-allowed', 'audio-capture', 'unsupported', 'language-not-supported', 'bad-grammar',
  'NotAllowedError', 'SecurityError', 'NotFoundError', 'DevicesNotFoundError', 'NotReadableError', 'TrackStartError',
])
export const isTerminalVoiceError = (code) => TERMINAL_VOICE_ERRORS.has(String(code || ''))

/**
 * Should the microphone be opened (first time for this question) or brought back (the recogniser stopped on its own)?
 * Returns { act: 'start' | 'restart' | 'none', delayMs, reason }. Only a video conversation uses it; voice mode keeps
 * its own button and its own one-shot auto start.
 */
export function nextMicAction({
  conversational = false, paused = false, evaluating = false, completing = false, interviewerSpeaking = false,
  avatarConnecting = false, listening = false, requestingMic = false, canListen = true, micBlocked = false, errorCode = '',
  startedForQuestion = false, interviewerSpokeThisQuestion = false, restarts = 0,
} = {}) {
  const none = (reason) => ({ act: 'none', delayMs: 0, reason })
  if (!conversational) return none('not_conversational')
  if (completing || evaluating) return none('busy')
  if (paused) return none('paused')
  if (!canListen) return none('cannot_listen')
  if (micBlocked) return none('mic_blocked')
  if (isTerminalVoiceError(errorCode)) return none('terminal_error')
  if (interviewerSpeaking) return none('interviewer_speaking')
  if (avatarConnecting) return none('avatar_connecting')
  if (listening) return none('already_listening')
  if (requestingMic) return none('starting')
  if (!startedForQuestion) {
    return { act: 'start', delayMs: interviewerSpokeThisQuestion ? MIC_OPEN_AFTER_SPEECH_MS : MIC_OPEN_FALLBACK_MS, reason: 'first_open' }
  }
  if (restarts >= MAX_MIC_RESTARTS_PER_QUESTION) return none('restart_limit')
  return { act: 'restart', delayMs: MIC_RESTART_DELAY_MS, reason: 'recogniser_stopped' }
}

/** Joins what was already said with what a restarted recogniser heard next, without doubling spaces or words. */
export function joinSpeech(before, after) {
  const a = String(before || '').trim()
  const b = String(after || '').trim()
  if (a && b) return b.startsWith(a) ? b : `${a} ${b}`
  return a || b
}
