// The interviewer's first and last words in a video interview.
//
// A real interviewer greets you, says who they are and what the conversation is for, and says goodbye when it is
// over. Until now the avatar went straight to question one and the plain voice read a script at the start and the
// end. This file writes those two moments: a short greeting that is spoken before the FIRST question, and a goodbye
// that is spoken while the report is being built.
//
// How they are written, and why that way:
//   - By this code, not by a model. A greeting that is checked as text (no question in it, no claim about the
//     candidate, short, each name once) cannot go wrong the way generated text can, costs nothing, and cannot be
//     talked into saying something else by what the candidate typed as their role. The wording is varied by the
//     interview's seed, so two interviews do not open the same way, and by the interviewer's own warmth, so a warm
//     interviewer reassures and a direct one says it will ask for specifics.
//   - From facts the session already holds: the interviewer's first name, the candidate's first name (from their own
//     profile), the role and company they typed. The candidate's name goes ONLY into this spoken text. It is never
//     put into anything a model reads (the question writer, the answer analysis and the scorer work from the core
//     question, which has no greeting in it), and the dossier that does reach models still has the name scrubbed.
//   - Never judging. The goodbye does not say how the interview went or give any result; the report does.
//
// Pure functions; no model, no network, no clock. Plain node loadable.
import { pickIndex } from './text-utils.js'

export const OPENING_LIMITS = Object.freeze({ minWords: 14, maxWords: 60, maxRoleChars: 60, maxCompanyChars: 50, maxNameChars: 24 })

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

// ---------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------

// Words that come before a first name and are not one. "Mr. Rao" is a surname, not a first name.
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'mister', 'dr', 'prof', 'professor', 'shri', 'smt', 'sri', 'sir', 'madam'])
// Placeholder values that show up in profiles and are never someone's name.
const NOT_NAMES = new Set(['admin', 'administrator', 'user', 'test', 'tester', 'guest', 'candidate', 'unknown', 'null', 'undefined', 'none', 'na', 'anonymous', 'name', 'firstname', 'lastname', 'first', 'last', 'demo', 'sample', 'applicant', 'person'])
const NAME_TOKEN = /^[\p{L}\p{M}][\p{L}\p{M}'’-]*$/u

function capitalizeParts(token) {
  return token.split(/(['’-])/).map((p) => (p.length ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p)).join('')
}

/**
 * The first name inside whatever the profile holds under "name" ("Dr. Priya Sharma", "Hegde, Gaurav", "GAURAV HEGDE"),
 * or '' when there is nothing safe to say: an initial, a title and a surname, an e-mail address, a placeholder like
 * "Admin", digits, markup, or anything that is not a plain name. A greeting with no name is better than a wrong one.
 */
export function firstNameFrom(raw) {
  if (typeof raw !== 'string') return ''
  let s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s || s.length > 120) return ''
  if (/[@\d<>{}/\\_=+*#$%^&|~`:;!?"[\]]/.test(s)) return ''
  let tokens = s.split(' ').filter(Boolean)
  // "Last, First" -> "First Last"
  if (tokens.length >= 2 && tokens[0].endsWith(',')) tokens = [...tokens.slice(1), tokens[0].slice(0, -1)]
  let droppedTitle = false
  while (tokens.length && TITLES.has(tokens[0].toLowerCase().replace(/[.,]$/, ''))) { tokens.shift(); droppedTitle = true }
  if (!tokens.length || (droppedTitle && tokens.length === 1)) return ''
  let token = tokens[0].replace(/[.,]$/, '')
  if (token.length < 2 || token.length > OPENING_LIMITS.maxNameChars || !NAME_TOKEN.test(token)) return ''
  if (NOT_NAMES.has(token.toLowerCase())) return ''
  const letters = token.replace(/[^\p{L}]/gu, '')
  const allUpper = letters === letters.toUpperCase() && letters !== letters.toLowerCase()
  const allLower = letters === letters.toLowerCase() && letters !== letters.toUpperCase()
  if (allUpper || allLower) token = capitalizeParts(token)
  return token
}

/** "Amara O." -> "Amara". An interviewer's first name, or '' when the value is not a plain name. */
export function interviewerFirstName(displayName) {
  if (typeof displayName !== 'string') return ''
  const first = displayName.trim().split(/\s+/)[0] || ''
  return /^[\p{L}\p{M}][\p{L}\p{M}'’-]{0,23}$/u.test(first) ? first : ''
}

// ---------------------------------------------------------------------------------------------------------------
// Phrases the candidate typed (role, company) before they are spoken
// ---------------------------------------------------------------------------------------------------------------

/**
 * A short phrase from the candidate that is safe to speak: no control characters, markup or quoting characters, one
 * space between words, cut at a word at `max` characters, with no dangling punctuation. '' when nothing is left.
 */
export function cleanSpokenPhrase(raw, max = OPENING_LIMITS.maxRoleChars) {
  if (typeof raw !== 'string') return ''
  const limit = Math.max(1, Math.floor(Number(max)) || OPENING_LIMITS.maxRoleChars)
  let s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[<>{}[\]`"\\|]/g, '').replace(/\s+/g, ' ').trim()
  if (s.length > limit) {
    let cut = s.slice(0, limit)
    const space = cut.lastIndexOf(' ')
    if (s[limit] !== ' ' && space > 0) cut = cut.slice(0, space)
    s = cut
  }
  s = s.replace(/^[\s,;:.\-–—/]+/, '').replace(/[\s,;:.\-–—/]+$/, '')
  return /\p{L}/u.test(s) ? s : ''
}

/** "the Data Analyst role at Globex", "the opportunity at Globex", or '' when neither is known. */
function roleReference(roleRaw, companyRaw) {
  const role = cleanSpokenPhrase(roleRaw, OPENING_LIMITS.maxRoleChars).replace(/^(a|an|the)\s+/i, '')
  const company = cleanSpokenPhrase(companyRaw, OPENING_LIMITS.maxCompanyChars)
  if (role) {
    const noun = /\b(role|position|job|opportunity)$/i.test(role) ? `the ${role}` : `the ${role} role`
    return company ? `${noun} at ${company}` : noun
  }
  return company ? `the opportunity at ${company}` : ''
}

// ---------------------------------------------------------------------------------------------------------------
// The wording
// ---------------------------------------------------------------------------------------------------------------

// Each part is a small pool; the interview's seed picks one from each, so the whole opening varies without any part
// ever being awkward next to another. (None asks anything and none says anything about the candidate's ability.)
const HELLO_NAMED = [
  (c, i) => (i ? `Hi ${c}, I'm ${i}.` : `Hi ${c}.`),
  (c, i) => (i ? `Hello ${c}, I'm ${i}.` : `Hello ${c}.`),
  (c, i) => (i ? `Hi ${c}, good to meet you. I'm ${i}.` : `Hi ${c}, good to meet you.`),
  (c, i) => (i ? `Hello ${c}, it's good to meet you. I'm ${i}.` : `Hello ${c}, it's good to meet you.`),
]
const HELLO_ANON = [
  (i) => (i ? `Hi, I'm ${i}.` : 'Hi there.'),
  (i) => (i ? `Hello, I'm ${i}.` : 'Hello there.'),
  (i) => (i ? `Hi there, good to meet you. I'm ${i}.` : 'Hi there, good to meet you.'),
  (i) => (i ? `Hello, it's good to meet you. I'm ${i}.` : 'Hello, it\'s good to meet you.'),
]

// What the conversation is for, by interview type (an unknown type gets the general one).
const FOCUS = {
  behavioral: 'your experience',
  technical: 'your technical experience',
  hr: 'you and what you are looking for',
  scenario: 'how you handle real situations',
  functional: 'how you do the work',
  case_study: 'how you work through problems',
}

const PURPOSE_WITH_ROLE = [
  (ref) => `I'll be talking with you today about ${ref}.`,
  (ref) => `Today we're going to talk about ${ref}.`,
  (ref) => `I'm glad to be speaking with you about ${ref}.`,
]
const PURPOSE_PLAIN = [
  () => "I'll be your interviewer today.",
  (focus) => `Today we'll have a conversation about ${focus}.`,
  () => "I'm glad we have this time to talk.",
]

// How the conversation will go, in the interviewer's own manner.
const STYLE = {
  warm: [
    'There are no trick questions here, so just talk me through things naturally, and I may ask a follow-up as we go.',
    "Think of it as a conversation: take your time, answer the way you would to a colleague, and I'll follow up on whatever you tell me.",
    "Relax and take your time. I'll follow up on what you say, so there's no need for a perfect answer.",
  ],
  balanced: [
    'Answer the way you would to a colleague, and I may follow up on what you tell me.',
    "I'll ask a handful of questions and follow up where it helps, so take your time.",
    "Talk me through your thinking, and I'll ask follow-ups as we go.",
  ],
  direct: [
    "I'll keep this focused, and I may ask for specifics, so give me concrete examples where you can.",
    "I'll ask direct questions and follow up where I need more detail.",
    "Be specific where you can, and I'll follow up on anything I want to understand better.",
  ],
}
const LEAD = ["Let's get started.", "Here's my first question.", "Let's begin."]

// The goodbye is spoken while the report is built, so it says what is happening in plain terms and signs off like a person
// ends a call. It never asks the candidate to hold on ("give me a moment" is what made the call feel like a queue), and it
// never says how the interview went; the report does.
const CLOSING_NAMED = [
  (c) => `That's everything I had for you, ${c}. Thank you for talking it through with me. Your feedback is being put together and will appear on your screen. Take care.`,
  (c) => `And that's all my questions, ${c}. I appreciate your time today. Your feedback report is being prepared for you. It was good talking with you.`,
  (c) => `That brings us to the end, ${c}. Thanks for the conversation. Your feedback is being prepared now, and I wish you all the best.`,
]
const CLOSING_ANON = [
  () => "That's everything I had for you. Thank you for talking it through with me. Your feedback is being put together and will appear on your screen. Take care.",
  () => "And that's all my questions. I appreciate your time today. Your feedback report is being prepared for you. It was good talking with you.",
  () => 'That brings us to the end. Thanks for the conversation. Your feedback is being prepared now, and I wish you all the best.',
]

// ---------------------------------------------------------------------------------------------------------------
// What a person says the moment you stop talking
// ---------------------------------------------------------------------------------------------------------------
//
// After an answer, the next question takes a few seconds to prepare. A person on a call does not go silent for that long:
// they say "mm-hm, thank you" the moment you stop. These banks are those words. They are fixed lines written here (no
// model, so no wait; and the sound of each line is made ahead of time and kept, so it is ready the instant it is needed),
// they say nothing about the answer (they never praise it, grade it or hint at what comes next), they never address the
// candidate by name, they never claim to be a person, and they NEVER ask the candidate to wait: there is no "give me a
// moment" line any more (it was spoken when the next question was slow, and it was what made the call feel like a queue).
// Which line is used is chosen by the interview's seed and the number of answers so far, so consecutive turns never get the
// same line, and which BANK is chosen by the shape of the answer (never its content):
//   default   most answers
//   long      a long answer: a slightly longer thanks, which also covers a little more of the time the next question needs
//   unsure    "I'm not sure", "I haven't done that": a kind, neutral reply (thanks for being upfront, no verdict)

export const ACK_KINDS = Object.freeze(['default', 'long', 'unsure'])

export const ACK_LINES = Object.freeze({
  default: Object.freeze([
    'Mm-hm, thank you.',
    'Okay, got it.',
    'Right, thanks for that.',
    'I see, thank you.',
    'Okay, thank you.',
    'Got it, thanks.',
    'Alright, thanks.',
    'Mm-hm. Okay.',
    'Understood, thank you.',
    'Okay, understood.',
    'Right, okay. Thanks.',
    'Alright, thank you.',
  ]),
  long: Object.freeze([
    'Okay, thanks for walking me through that.',
    'Right, thank you for going through that.',
    'Mm-hm, okay. Thanks for explaining that.',
    'Okay, I have that. Thank you.',
    'Alright, thanks for talking me through it.',
    'Okay, thank you for taking me through that.',
  ]),
  unsure: Object.freeze([
    "That's okay, thanks for being upfront.",
    'No problem, thank you for saying so.',
    "That's fine, thanks for telling me.",
    "Understood, that's okay.",
    'Okay, no problem.',
  ]),
})

/** A stable index into a pool of `count` lines that moves on by one for every turn, starting from a seed-chosen place. */
function cyclingIndex(seed, turn, count, salt) {
  const start = pickIndex(seed, count, salt)
  const t = Number.isFinite(Number(turn)) ? Math.max(0, Math.floor(Number(turn))) : 0
  return (start + t) % count
}

/**
 * The quick acknowledgement said the moment the candidate stops talking.
 * @param {{ seed?: string|number, turn?: number, kind?: 'default'|'long'|'unsure' }} [facts] `turn` is the number of answers
 *   given so far; an unknown `kind` is the plain one
 * @returns {{ id: string, text: string }}
 */
export function composeAck(facts) {
  const f = isObj(facts) ? facts : {}
  const kind = typeof f.kind === 'string' && ACK_KINDS.includes(f.kind) ? f.kind : 'default'
  const bank = ACK_LINES[kind]
  const k = cyclingIndex(f.seed ?? '', f.turn, bank.length, `ack:${kind}`)
  return { id: `ack_${kind}_${String(k).padStart(2, '0')}`, text: bank[k] }
}

function warmthTier(warmth) {
  const w = Number(warmth)
  if (w >= 4) return 'warm'
  if (w <= 2) return 'direct'
  return 'balanced'
}

/** One finished piece of speech: single spaces, one full stop where sentences end, nothing doubled. */
function tidy(textRaw) {
  return String(textRaw).replace(/\s+/g, ' ').replace(/\.{2,}/g, '.').replace(/\s+([,.;:!])/g, '$1').trim()
}

/**
 * The greeting spoken before the first question. Always returns a complete greeting, whatever is missing:
 * facts that are not there are simply left out (no empty "the  role", no "Hi ,").
 *
 * @param {{ interviewerName?: string, candidateName?: string, role?: string, company?: string, type?: string, warmth?: number, seed?: string|number }} [facts]
 *   `interviewerName` is the display name or the first name; `candidateName` is whatever the profile holds
 *   ("Priya Nair"), reduced here to a first name; `role` and `company` are what the candidate typed.
 * @returns {{ id: string, text: string }}
 */
export function composeOpening(facts) {
  const f = isObj(facts) ? facts : {}
  const me = interviewerFirstName(f.interviewerName)
  const candidate = firstNameFrom(f.candidateName)
  const reference = roleReference(f.role, f.company)
  const focus = FOCUS[String(f.type || '').toLowerCase()] || FOCUS.behavioral
  const seed = f.seed ?? ''

  const h = pickIndex(seed, HELLO_NAMED.length, 'hello')
  const p = pickIndex(seed, reference ? PURPOSE_WITH_ROLE.length : PURPOSE_PLAIN.length, 'purpose')
  const tier = STYLE[warmthTier(f.warmth)]
  const s = pickIndex(seed, tier.length, 'style')
  const l = pickIndex(seed, LEAD.length, 'lead')

  const hello = candidate ? HELLO_NAMED[h](candidate, me) : HELLO_ANON[h](me)
  const purpose = reference ? PURPOSE_WITH_ROLE[p](reference) : PURPOSE_PLAIN[p](focus)
  return { id: `opening_${h}${p}${s}${l}`, text: tidy(`${hello} ${purpose} ${tier[s]} ${LEAD[l]}`) }
}

/**
 * The goodbye spoken while the report is being built. It thanks the candidate and says what happens next; it never
 * says how the interview went.
 *
 * @param {{ interviewerName?: string, candidateName?: string, seed?: string|number }} [facts]
 * @returns {{ id: string, text: string }}
 */
export function composeClosing(facts) {
  const f = isObj(facts) ? facts : {}
  const candidate = firstNameFrom(f.candidateName)
  const k = pickIndex(f.seed ?? '', CLOSING_NAMED.length, 'closing')
  const text = candidate ? CLOSING_NAMED[k](candidate) : CLOSING_ANON[k]()
  return { id: `closing_${String(k).padStart(2, '0')}`, text: tidy(text) }
}

/**
 * What the interviewer says for a question: the greeting first when this question carries one, then the question.
 * Nothing to say without a question. (The stored question text never contains the greeting, so scoring, repeat
 * detection and the model prompts all keep seeing the question alone.)
 */
export function spokenWithOpening(question) {
  const q = isObj(question) ? question : {}
  const core = typeof q.question === 'string' ? q.question.trim() : ''
  if (!core) return ''
  const greeting = isObj(q.opening) && typeof q.opening.text === 'string' ? q.opening.text.trim() : ''
  if (!greeting) return core
  const lead = /[.!?]$/.test(greeting) ? greeting : `${greeting}.`
  return `${lead} ${core}`
}
