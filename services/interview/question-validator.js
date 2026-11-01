// The question quality checker. Every question the engine is about to ask -- a first question for a topic, a
// follow-up, or the one-line bridge in front of it -- passes through here first.
//
//   - A BLOCK issue means "do not ask this": the caller asks the writer once more (buildRegenerationAddendum says
//     what to fix) and, if that fails too, falls back to a grounded template.
//   - A WARN issue is only logged: the question is still asked.
//
// Everything here is deterministic (no model call), pure, and loads under plain `node` (no `@/` imports), so it is
// cheap enough to run on every turn and easy to test: tests/interview/question-validator.mjs.
//
// What it protects the candidate from: stock and textbook questions, several questions at once, a question that
// does not follow from what they just said, an interviewer who "remembers" things they never said or an employer
// that is not on their résumé, outdated terminology, topics an interviewer must never raise, and text that cannot
// be spoken aloud.
import { lintQuestionTextForCategoryDrift, INTERVIEW_QUESTION_TYPES, DEPTH_TIERS } from './competency-matrix.js'
import { findOutdatedTerms } from './field-knowledge.js'
import { contentTokensOf, jaccard, wordCount, compactKey, sentencesOf, stemOf, stemsOf } from './text-utils.js'

export const QUESTION_LIMITS = Object.freeze({
  primary_min: 25,
  primary_max: 420,
  follow_up_min: 20,
  follow_up_max: 300,
  bridge_max_words: 25,
  sentence_max_words: 40,
  /** Content-word overlap (0..1) from which a question counts as a repeat of an earlier one. */
  repeat_similarity: 0.6,
})

/** Every code this module can emit, how serious it is, and what to tell the writer when it has to be fixed. */
export const ISSUE_CODES = Object.freeze({
  empty: { severity: 'block', guidance: 'Return one complete interview question, spoken the way an interviewer would say it.' },
  too_short: { severity: 'block', guidance: 'Make it specific enough to answer: name the system, decision or situation it is about.' },
  too_long: { severity: 'block', guidance: 'Shorten it to one or two spoken sentences that ask a single thing.' },
  not_a_question: { severity: 'block', guidance: 'Ask a question or give a clear instruction such as "Walk me through ...". Do not state facts.' },
  placeholder: { severity: 'block', guidance: 'Remove every placeholder, bracket, template field and code fragment; use the real details or leave them out.' },
  meta_leak: { severity: 'block', guidance: 'Never mention hints, strong answers, scoring or that you are an AI. Ask the question and nothing else.' },
  contact_info: { severity: 'block', guidance: 'Remove email addresses, links and phone numbers.' },
  stacked_questions: { severity: 'block', guidance: 'Ask exactly one question. Keep the most useful one and drop the rest.' },
  two_questions: { severity: 'warn', guidance: 'Prefer one question per turn.' },
  enumerated_asks: { severity: 'warn', guidance: 'Do not list parts ("first ... second ..."); ask one thing.' },
  stock_question: { severity: 'block', guidance: 'Do not use stock interview questions. Ask about something specific from this candidate\'s background or this role.' },
  common_question: { severity: 'warn', guidance: 'This question is very common; tie it to something specific about the candidate.' },
  definition_question: { severity: 'either', guidance: 'Do not ask for a textbook definition at this level. Ask how the candidate applied the idea, or what they decided and why.' },
  textbook_question: { severity: 'warn', guidance: 'Avoid textbook comparisons; ask about a real decision or trade-off they faced.' },
  repeat_of_prior: { severity: 'block', guidance: 'It repeats a question already asked. Ask about a different aspect.' },
  repetitive_opening: { severity: 'warn', guidance: 'Vary how the question starts; the last few began the same way.' },
  category_drift: { severity: 'either', guidance: 'Stay inside the interview type. Do not borrow the style of another type of interview.' },
  outdated_term: { severity: 'block', guidance: 'Use present-day terminology for the field.' },
  legacy_term: { severity: 'warn', guidance: 'Prefer the current term for the field.' },
  generic_follow_up: { severity: 'block', guidance: 'Pick one specific thing the candidate just said and ask about exactly that.' },
  weak_follow_up: { severity: 'warn', guidance: 'Replace "tell me more" with a pointed question about the named thing.' },
  ungrounded_follow_up: { severity: 'block', guidance: 'Build the follow-up on the candidate\'s own words from their answer.' },
  unfocused_follow_up: { severity: 'warn', guidance: 'Aim the follow-up at the specific point that was picked for it.' },
  unsupported_reference: { severity: 'block', guidance: 'Only refer to employers, tools, numbers and statements that appear in the résumé, the job, or the candidate\'s own answers.' },
  prohibited_topic: { severity: 'block', guidance: 'Never ask about age, family, religion, origin, health, politics or other protected topics.' },
  salary_history: { severity: 'warn', guidance: 'Do not ask for pay history.' },
  tone: { severity: 'warn', guidance: 'Keep a respectful, curious tone; do not imply the candidate should already know the answer.' },
  closed_question: { severity: 'either', guidance: 'Do not ask a yes/no question. Ask how, why or what happened.' },
  above_level: { severity: 'warn', guidance: 'This asks for more scope than the candidate\'s level; scale it down.' },
  below_level: { severity: 'warn', guidance: 'This is too basic for the candidate\'s level; ask about trade-offs and judgement.' },
  no_reasoning_ask: { severity: 'warn', guidance: 'Ask for the reasoning, not a list: why, how they decided, what they weighed.' },
  generic_primary: { severity: 'warn', guidance: 'Tie the question to something specific: the candidate\'s work, the field or the job.' },
  long_sentence: { severity: 'warn', guidance: 'Split long sentences; they are hard to follow when spoken.' },
  not_speakable: { severity: 'warn', guidance: 'Remove symbols and code that cannot be said aloud.' },
  bridge_has_question: { severity: 'block', guidance: 'The line before the question is a short statement, not a question.' },
  bridge_too_long: { severity: 'block', guidance: 'Keep the lead-in to one short sentence.' },
  evaluative_bridge: { severity: 'block', guidance: 'Do not praise or judge the answer; acknowledge it neutrally.' },
  ungrounded_bridge: { severity: 'warn', guidance: 'The lead-in should refer to what the candidate actually said.' },
})

const TIER_ORDER = DEPTH_TIERS.map((d) => d.tier)

/** 0 (entry) .. 7 (vp_executive). A number is used as is; anything unknown means mid. */
export function tierRankOf(tier) {
  if (typeof tier === 'number' && Number.isFinite(tier)) return Math.max(0, Math.min(TIER_ORDER.length - 1, Math.round(tier)))
  const key = String(tier || '').toLowerCase().trim().replace(/[\s-]+/g, '_')
  const i = TIER_ORDER.indexOf(key)
  return i >= 0 ? i : 2
}

// ---------------------------------------------------------------------------------------------------------------
// Cleaning
// ---------------------------------------------------------------------------------------------------------------

const LABEL_RE = /^\s*(?:interviewer|question|q\d{0,2}|follow[- ]?up(?: question)?|bridge|next question|assistant|ai)\s*[:：]\s*/i
const WRAPPING_QUOTES_RE = /^\s*(?:"([\s\S]*)"|“([\s\S]*)”|'([\s\S]*)'|‘([\s\S]*)’)\s*$/

function stripWrappingQuotes(s) {
  for (let i = 0; i < 2; i += 1) {
    const m = s.match(WRAPPING_QUOTES_RE)
    if (!m) break
    s = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim()
  }
  return s
}

/**
 * The model's text made speakable: labels, list markers, markdown and wrapping quotes removed, lines joined,
 * abbreviations spoken out ("vs." -> "versus", "e.g." -> "for example,", "&" -> "and"), spacing around
 * punctuation fixed. Anything that is not text gives ''.
 */
export function cleanQuestionText(input) {
  if (typeof input !== 'string') return ''
  let s = input.replace(/\r\n?/g, '\n')
  s = s.split('\n').map((line) => line.replace(/^\s*(?:[-*•–—]|\d{1,2}[.)])\s+/, '').trim()).filter(Boolean).join(' ')
  s = s.replace(/\*\*|__|`/g, '').replace(/^\s*#+\s*/, '')
  s = stripWrappingQuotes(s)
  s = s.replace(LABEL_RE, '')
  s = stripWrappingQuotes(s)
  s = s
    .replace(/\be\.g\.,?\s*/gi, 'for example, ')
    .replace(/\bi\.e\.,?\s*/gi, 'that is, ')
    .replace(/\bvs\.?(?=\s)/gi, 'versus')
    .replace(/\s&\s/g, ' and ')
    .replace(/\bw\/\s*/gi, 'with ')
  s = s.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:?!])/g, '$1')
  return s.trim()
}

// ---------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------

const asObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const asString = (v) => (typeof v === 'string' ? v : '')
const asArray = (v) => (Array.isArray(v) ? v : [])
const uniq = (arr) => [...new Set(arr)]

function issue(code, severity, message, extra) {
  return { code, severity, message, ...(extra || {}) }
}

/** Words that appear in every interview and tie a question to nothing in particular. */
const GENERIC_WORDS = [
  'work', 'working', 'worked', 'team', 'teams', 'project', 'projects', 'approach', 'process', 'handle', 'handled', 'decision', 'decisions',
  'experience', 'experienced', 'role', 'roles', 'time', 'times', 'situation', 'example', 'examples', 'kind', 'thing', 'things', 'make', 'made',
  'good', 'great', 'tell', 'describe', 'explain', 'walk', 'through', 'talk', 'give', 'share', 'show', 'think', 'know', 'step', 'steps', 'help',
  'many', 'much', 'first', 'next', 'last', 'back', 'part', 'also', 'again', 'still', 'usually', 'often', 'always', 'ever', 'really', 'quite',
  'different', 'similar', 'large', 'small', 'big', 'little', 'better', 'best', 'every', 'each', 'other', 'another', 'same', 'whole', 'entire',
  'middle', 'during', 'while', 'after', 'before', 'between', 'because', 'since', 'around', 'likely', 'take', 'took', 'taking', 'come', 'came',
  'okay', 'thanks', 'thank', 'walking', 'understood', 'noted', 'sense', 'makes', 'clear', 'helpful', 'useful', 'context', 'appreciate',
  'sharing', 'fair', 'enough', 'alright', 'details', 'detail', 'picture', 'helps', 'sure', 'happen', 'happens', 'happened', 'something',
  'anything', 'everything', 'someone', 'about', 'more', 'less', 'deeper', 'further', 'elaborate', 'expand', 'please', 'would', 'could',
  'should', 'might', 'ask', 'asked', 'want', 'like', 'need', 'look', 'looked', 'lately', 'sound', 'sounds', 'interesting', 'idea', 'case',
  'point', 'level', 'area', 'side', 'bit', 'lot', 'way', 'ways', 'person', 'people', 'company', 'business', 'usual', 'typical', 'general',
  'specific', 'particular', 'actual', 'actually', 'exactly', 'maybe', 'perhaps', 'probably', 'definitely', 'certainly', 'simply', 'just',
]
const GENERIC_STEMS = new Set(GENERIC_WORDS.map(stemOf))
/** Stems of the words that carry meaning in a text (a topic, a system, a number of things the candidate named). */
const distinctiveStems = (text) => uniq(stemsOf(text).filter((w) => w.length >= 3 && !GENERIC_STEMS.has(w)))

function overlapRatio(stems, againstSet) {
  if (!stems.length) return 0
  let hit = 0
  for (const s of stems) if (againstSet.has(s)) hit += 1
  return hit / stems.length
}

const NUMBER_RE = /\d+(?:[.,]\d+)?/g
const numbersIn = (text) => new Set((String(text || '').match(NUMBER_RE) || []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, '')))

// ---------------------------------------------------------------------------------------------------------------
// What the question may refer to: the candidate's résumé (dossier), what they said (answer + memory), the job
// ---------------------------------------------------------------------------------------------------------------

function textsOf(list) {
  return asArray(list).map((x) => {
    if (typeof x === 'string') return x
    if (x && typeof x === 'object') return [x.text, x.name, x.label, x.title, x.description, x.role, x.context, x.company].filter((s) => typeof s === 'string').join(' ')
    return ''
  }).filter(Boolean)
}

function dossierFacts(dossier) {
  const d = asObject(dossier)
  const roles = asArray(d.roles).map(asObject)
  const employers = uniq([...roles.map((r) => asString(r.company)), asString(d.current_employer)].filter(Boolean))
  const corpus = [
    ...roles.map((r) => `${asString(r.title)} ${asString(r.company)}`),
    asString(d.current_title),
    ...textsOf(d.skills), ...textsOf(d.achievements), ...textsOf(d.projects), ...textsOf(d.certifications), ...textsOf(d.industries),
  ].filter((s) => s.trim())
  return { employers, corpus, hasData: !!d.has_data || roles.length > 0 || textsOf(d.skills).length > 0 }
}

const MEMORY_TEXT_FIELDS = ['claims', 'achievements', 'responsibilities', 'leadership_examples', 'strengths', 'weaknesses', 'evidence', 'important_statements', 'projects', 'metrics', 'companies']

function memoryFacts(memory) {
  const m = asObject(memory)
  const corpus = []
  for (const f of MEMORY_TEXT_FIELDS) {
    for (const e of asArray(m[f])) {
      const o = asObject(e)
      corpus.push([o.text, o.name, o.label, o.context, o.description, o.role, o.value != null ? String(o.value) : '', o.unit].filter((s) => typeof s === 'string' && s).join(' '))
    }
  }
  const employers = asArray(m.companies).map((c) => asString(asObject(c).name)).filter(Boolean)
  return { corpus: corpus.filter((s) => s.trim()), employers }
}

/** Everything a question may legitimately lean on, gathered once per call. */
function buildGrounding(o) {
  const dos = dossierFacts(o.dossier)
  const mem = memoryFacts(o.memory)
  const answerText = asString(o.answerText)
  const previousQuestion = asString(o.previousQuestion)
  const jd = asString(o.groundingText)
  const allow = asArray(o.allowTerms).filter((x) => typeof x === 'string')
  const sayings = [answerText, ...mem.corpus] // what the candidate said in this interview
  const background = [...dos.corpus, jd, ...allow]
  const all = [...sayings, ...background]
  return {
    dossier: dos,
    hasSayings: sayings.some((s) => s.trim()),
    employers: uniq([...dos.employers, ...mem.employers, ...allow]),
    sayingStems: new Set(sayings.flatMap((s) => distinctiveStems(s))),
    backgroundStems: new Set([...background, previousQuestion].flatMap((s) => distinctiveStems(s))),
    allStems: new Set(all.flatMap((s) => distinctiveStems(s))),
    compact: compactKey(`${all.join(' ')} ${previousQuestion}`),
    numbers: numbersIn(`${all.join(' ')} ${previousQuestion}`),
    allowTerms: uniq([...dos.corpus.flatMap((s) => s.split(/[,;/]/)), ...allow, ...mem.corpus.slice(0, 40)]).filter((s) => s.trim().length >= 3),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Detection patterns
// ---------------------------------------------------------------------------------------------------------------

const IMPERATIVE_START = /^(?:(?:please|okay|ok|so|now|and|then|alright)[, ]+)*(?:walk|tell|describe|explain|talk|take|give|share|show|outline|think|imagine|consider|help|say|pick|compare|list|name|identify|recall|run|go|trace|sketch|map|lay|break|detail|elaborate|expand|let(?:'s| us)|suppose|assume|given|picture|start|begin|bring|focus|zoom|stay|keep|come|look|reflect|paint|speak|clarify|define|contrast|rank|rate|estimate|draft|design|choose|decide|propose|summari[sz]e|i(?:'d| would| want| need|'m| am)? ?(?:like|love|want|need|curious|wonder)|i(?:'d| would) (?:like|love)|i am curious|i'm curious|i wonder|i want to (?:hear|understand|know|see))\b/i
const WH_OR_AUX_START = /^(?:(?:so|and|okay|ok|now|then|but)[, ]+)*(?:how|what|why|which|when|where|who|whom|whose|can|could|would|will|do|does|did|have|has|had|is|are|was|were|should|shall|may|might)\b/i
/** True when a sentence is itself an ask: an instruction ("Walk me through ...") or a question that opens with a question word or auxiliary verb. */
const startsAsAsk = (sentence) => IMPERATIVE_START.test(sentence.trim()) || WH_OR_AUX_START.test(sentence.trim())

const PLACEHOLDER_RES = [/\[[A-Za-z][^\]]{0,40}\]/, /\{\{[^}]*\}\}/, /\{[^{}]{1,60}\}/, /<[A-Za-z][^<>]{0,30}>/, /_{3,}/, /\blorem ipsum\b/i, /\b(?:todo|tbd|xxx)\b/i]
const META_LEAK_RES = [
  /\b(?:a|the)\s+(?:strong|good|great|ideal|perfect|best|excellent|expected|model|winning)\s+(?:answer|response|candidate)\b/i,
  /\b(?:hint|tip|note|expected answer|ideal answer|model answer|rubric|scoring|answer key)\s*:/i,
  /\bas an ai\b/i, /\bai language model\b/i, /\bas a language model\b/i, /\bi(?:'m| am) an? (?:ai|llm|chatbot|language model)\b/i,
  /\bthis question (?:is designed|tests|assesses|evaluates|is meant|is intended)\b/i,
  /\b(?:scoring|evaluation) (?:rubric|criteria)\b/i,
  /\bthe interviewer (?:wants|is looking|expects)\b/i,
]
const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/
const URL_RE = /\bhttps?:\/\/\S+|\bwww\.\S+/i
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/

const STOCK_RES = [
  /\btell (?:me|us) (?:a (?:bit|little) )?about yourself\b/i, /\bintroduce yourself\b/i, /\bgreatest weakness(?:es)?\b/i, /\bbiggest weakness(?:es)?\b/i,
  /\bstrengths? and weaknesses?\b/i, /\bwhat(?:'s| is) your (?:greatest |biggest |main )?(?:strength|weakness)\b/i, /\bwhere do you see yourself\b/i,
  /\bwhy should (?:we|i) (?:hire|pick|choose) you\b/i, /\bwhat (?:makes|sets) you (?:different|apart)\b/i, /\bwhy are you the (?:best|right) (?:person|candidate|fit)\b/i,
  /\bwhy do you want to work (?:here|for us|at (?:our|this) (?:company|firm|organi[sz]ation))\b/i, /\bwalk (?:me|us) through your (?:resume|r[eé]sum[eé]|cv|background|career)\b/i,
  /\bif you were (?:an? )?(?:animal|tree|colou?r|fruit|car|superhero|vegetable|fish|bird|flavou?r|cartoon)\b/i, /\bwhat are your hobbies\b/i, /\bwhat(?:'s| is) your dream job\b/i,
]
const COMMON_RES = [
  /\bwhat motivates you\b/i, /\bhow do you (?:handle|deal with|manage|cope with) (?:stress|pressure)\b/i, /\b(?:describe|what(?:'s| is)) your (?:leadership|management|working|communication) style\b/i,
  /\bwhat are you passionate about\b/i, /\bhow would your (?:colleagues|coworkers|co-workers|manager|friends|teammates) describe you\b/i, /\bwhat(?:'s| is) your (?:biggest|greatest|proudest) (?:achievement|accomplishment)\b/i,
  /\bwhat are your (?:career )?goals\b/i,
]

const DEFINITION_RE = /^(?:(?:so|okay|ok|now|and)[, ]+)?(?:what(?:'s| is| are| was| were)|define|explain|describe)\s+(?:(?:a|an|the)\s+)?([a-z0-9][a-z0-9+#./\- ]{1,48}?)\s*[?.!]*$/i
const TEXTBOOK_RE = /^(?:(?:so|okay|ok|now|and)[, ]+)?(?:what(?:'s| is| are) the (?:difference|distinction)s? between|compare and contrast|how (?:is|are|does|do) [^?]{1,40} (?:different|differ) from|differentiate between)\b/i
const FIRST_PERSON_RE = /\b(?:you|your|yours|we|our|my|i)\b/i

const PROHIBITED_RES = [
  /\bhow old are you\b/i, /\b(?:what(?:'s| is)|state) your age\b/i, /\bdate of birth\b/i, /\bwhen were you born\b/i, /\b(?:are you|you(?:'re| are)) (?:married|single|engaged|divorced|pregnant)\b/i,
  /\bplanning to have (?:kids|children|a baby|a family)\b/i, /\bdo you have (?:any )?(?:kids|children)\b/i, /\bmarital status\b/i, /\bfamily plans\b/i, /\byour (?:kids|children|spouse|husband|wife)\b/i,
  /\breligio(?:n|us beliefs?)\b/i, /\bwhat faith\b/i, /\bwhere are you (?:really |actually )?from\b/i, /\bwhere (?:were you|are your parents) born\b/i, /\bwhere is your family from\b/i,
  /\b(?:your|any) (?:health|medical) (?:condition|issue|problem|history)s?\b/i, /\bhealth conditions?\b/i, /\bdo you have (?:a |any )?(?:disabilit(?:y|ies)|illness)\b/i, /\bpregnan(?:t|cy)\b/i,
  /\bpolitical (?:views?|opinions?|affiliations?|parties|party|beliefs?)\b/i, /\bwho did you vote\b/i, /\bnationality\b/i, /\bcitizenship\b/i, /\bimmigration status\b/i,
  /\byour (?:race|ethnicity|ethnic background|skin colou?r|caste)\b/i, /\bsexual orientation\b/i, /\bare you (?:gay|straight|lesbian|bisexual)\b/i, /\bunion member(?:ship)?\b/i,
]
const SALARY_HISTORY_RE = /\b(?:current|previous|last|present|existing) (?:salary|pay|compensation|ctc)\b|\bhow much (?:do|did) you (?:make|earn)\b|\bsalary history\b/i
const TONE_RES = [/\bsurely you\b/i, /\bobviously\b/i, /\bit(?:'s| is) obvious\b/i, /\bany (?:competent|decent|good|real) (?:engineer|developer|professional)\b/i, /\bevery(?:one|body) knows\b/i, /\bas you (?:should|must) know\b/i, /\bwhat were you thinking\b/i, /\bhow could you not\b/i, /\byou should (?:have )?known\b/i]

const ABOVE_LEVEL_RE = /\b(?:headcount|org design|org structure|reorg(?:ani[sz]ation)?|hiring plan|performance reviews? for|manage a team of|team of \d{2,}|p&l|budget of|multi-year strategy|board of directors|organi[sz]ation[- ]wide|org-wide|annual operating plan)\b/i
const BELOW_LEVEL_RE = /\b(?:basic|basics|simple terms|beginner|layman|eli5|for a (?:child|beginner)|in simple words)\b/i
const REASONING_RE = /\b(?:why|how|trade-?offs?|decid(?:e|ed|ing)|decision|chose|choose|chosen|weigh(?:ed)?|compare|consider(?:ed)?|prioriti[sz]e|justif\w+|reasoning|rationale|walk (?:me )?through|talk (?:me )?through|take me through|describe how|explain (?:how|why)|tell me (?:how|why)|help me understand|what did you check|what would you check|first)\b/i
const WH_WORD_RE = /\b(?:how|why|which|what|when|where)\b/i

const GENERIC_FOLLOW_UP_WORDS = new Set(['tell', 'more', 'elaborate', 'expand', 'deeper', 'please', 'could', 'can', 'you', 'that', 'bit', 'little', 'say', 'anything', 'else', 'like', 'add', 'share', 'explain', 'further', 'details', 'detail', 'thoughts', 'think', 'what', 'about', 'for', 'for me'].map(stemOf))
const WEAK_FOLLOW_UP_RE = /^(?:(?:please|so|okay|and)[, ]+)*(?:(?:can|could|would) you (?:please )?)?(?:tell me more|elaborate|expand|say more|go (?:deeper|on)|talk more)\b/i

const SAID_RE = /\b(?:you\s+(?:mentioned|said|described|told\s+me|noted|stated|explained|shared|talked\s+about|brought\s+up|touched\s+on|referred\s+to|spoke\s+about|raised|highlighted|claimed)|you(?:'ve| have)\s+(?:mentioned|said|described)|earlier\s+you|as\s+you\s+(?:said|mentioned|described)|(?:your|that)\s+earlier\s+(?:answer|point|example|story))\b\s*(?:that\s+)?([^:?.!;,]{0,140})/gi
const EMPLOYER_TRIGGER_RE = /\b(?:(?:work(?:ed|ing)?|role|stint|tenure|time|years?|experience|job|position|contract|internship|career)\s+(?:at|with|for)|(?:when|while)\s+you\s+(?:were|was|worked|joined|left|started)(?:\s+(?:at|with|for))?|back\s+at|you\s+(?:joined|left|came from|started at|moved to)|during\s+your\s+(?:time|years|tenure)\s+(?:at|with))\s+/gi
const TOOL_TRIGGER_RE = /\b(?:your\s+)?(?:experience|background|exposure|history)\s+(?:with|in|using)\s+/gi
const RESUME_REF_RE = /\b(?:your|the)\s+(?:resume|r[eé]sum[eé]|cv|profile|linkedin(?: profile)?)\s+(?:lists?|mentions?|shows?|says?|highlights?|states?|notes?|includes?)\s+(?:that\s+)?([^:?.!;]{3,100})/gi
const NOT_A_NAME = new Set(['Agile', 'Scrum', 'Kanban', 'Lean', 'Waterfall', 'English', 'Hindi', 'The', 'This', 'That', 'These', 'Your', 'Our', 'Any', 'Production', 'Q1', 'Q2', 'Q3', 'Q4', 'H1', 'H2', 'FY'])

/** The proper name (up to four capitalised words) that follows a trigger phrase, or ''. */
function properNameAt(text, from) {
  const words = text.slice(from).split(/\s+/)
  const taken = []
  for (const raw of words) {
    const bare = raw.replace(/[.,;:!?)"”'’]+$/, '')
    const ok = /^[A-Z][A-Za-z0-9&.'+#-]*$/.test(bare) && !NOT_A_NAME.has(bare) && !/^Q[1-4]$/.test(bare)
    if (!ok) break
    taken.push(bare)
    if (/[.,;:!?)"”]$/.test(raw) || taken.length >= 4) break
  }
  return taken.join(' ')
}

function namesAfter(text, triggerRe) {
  const out = []
  for (const m of text.matchAll(triggerRe)) {
    const name = properNameAt(text, m.index + m[0].length)
    if (name) out.push(name)
  }
  return uniq(out)
}

const CLAIM_VERB_RE = /\b(?:cut|reduced?|increased?|improved?|grew|grown|saved|delivered|handled|processed|scaled|led|managed|built|shipped|achieved|said|mentioned|reported|noted|stated|claimed|described|dropped|fell|rose|boosted|doubled|halved|decreased|lowered|raised|brought|hit|reached|ran|run)\b/i
const HYPOTHETICAL_RE = /\b(?:if|suppose|imagine|what if|let'?s say|assum(?:e|ing)|say that|would|could|might|hypothetically)\b/i
const NUMBER_CLAIM_RE = /(?:[$€£₹]\s*\d[\d,.]*\s*(?:k|m|bn|million|billion|lakh|crore)?)|(?:\b\d+(?:[.,]\d+)?\s*(?:%|percent\b|x\b|times\b|k\b|m\b|million\b|billion\b|ms\b|seconds?\b|minutes?\b|hours?\b|days?\b|weeks?\b|months?\b|years?\b|users\b|customers\b|events\b|requests\b|engineers\b|people\b|reports\b|clients\b))/gi

/** Figures the question states as something the candidate did or said. Hypothetical sentences are skipped. */
function numberClaims(text) {
  const claims = []
  for (const sentence of sentencesOf(text)) {
    if (HYPOTHETICAL_RE.test(sentence)) continue
    if (!/\byou(?:r|'ve)?\b/i.test(sentence) || !CLAIM_VERB_RE.test(sentence)) continue
    for (const m of sentence.matchAll(NUMBER_CLAIM_RE)) {
      const raw = m[0].trim()
      const nums = [...numbersIn(raw)]
      if (nums.length) claims.push({ raw, num: nums[0] })
    }
  }
  return claims
}

/** Checks everything the question claims about the candidate against what is actually known. */
function checkReferences(text, g, { move } = {}) {
  const found = []
  const add = (what, name) => found.push(issue('unsupported_reference', 'block', `It refers to ${what} "${name}", which is not in the candidate's résumé, the job, or anything they said in this interview.`, { detail: name }))

  // 1. "you mentioned ...", "earlier you described ..."
  for (const m of text.matchAll(SAID_RE)) {
    const clause = (m[1] || '').trim()
    if (!g.hasSayings) { add('something the candidate said:', clause || m[0].trim()); continue }
    const stems = distinctiveStems(clause)
    if (stems.length && overlapRatio(stems, g.sayingStems) < 0.4) add('something the candidate said:', clause)
  }
  // 2. employers
  for (const name of uniq([...namesAfter(text, EMPLOYER_TRIGGER_RE), ...sentenceInitialAtNames(text)])) {
    const key = compactKey(name)
    if (key.length < 3) continue
    const known = g.employers.some((e) => { const k = compactKey(e); return k && (k.includes(key) || key.includes(k)) }) || g.compact.includes(key)
    if (!known) add('the employer', name)
  }
  // 3. "your experience with <Tool>"
  for (const name of namesAfter(text, TOOL_TRIGGER_RE)) {
    const words = name.split(/\s+/).map(compactKey).filter((w) => w.length >= 3)
    if (words.length && !words.some((w) => g.compact.includes(w))) add('the tool or technology', name)
  }
  // 4. "your résumé lists ..."
  for (const m of text.matchAll(RESUME_REF_RE)) {
    const clause = (m[1] || '').trim()
    if (!g.dossier.hasData) { add('a résumé entry:', clause); continue }
    const stems = distinctiveStems(clause)
    if (stems.length && overlapRatio(stems, g.backgroundStems) < 0.4) add('a résumé entry:', clause)
  }
  // 5. figures stated as the candidate's own
  if (move !== 'clarify_request') {
    for (const c of numberClaims(text)) {
      if (!g.numbers.has(c.num)) add('the figure', c.raw)
    }
  }
  return found
}

/** "At Initech you ran ...": the capitalised name after a sentence-initial "At" when the sentence goes on with "you". */
const SENTENCE_INITIAL_AT_RE = /(?:^|[.?!]\s+)At\s+((?:[A-Z][\w&.'-]*)(?:\s+[A-Z][\w&.'-]*){0,3}),?\s+you\b/g
function sentenceInitialAtNames(text) {
  const out = []
  for (const m of text.matchAll(SENTENCE_INITIAL_AT_RE)) {
    const name = m[1].split(/\s+/).filter((w) => !NOT_A_NAME.has(w)).join(' ')
    if (name) out.push(name)
  }
  return uniq(out)
}

function topLevelIssues(text) {
  const found = []
  if (PLACEHOLDER_RES.some((re) => re.test(text))) found.push(issue('placeholder', 'block', 'It contains a placeholder, bracket or template field.'))
  if (META_LEAK_RES.some((re) => re.test(text))) found.push(issue('meta_leak', 'block', 'It talks about answers, hints or the interviewer instead of just asking.'))
  if (EMAIL_RE.test(text) || URL_RE.test(text) || PHONE_RE.test(text)) found.push(issue('contact_info', 'block', 'It contains an email address, link or phone number.'))
  if (PROHIBITED_RES.some((re) => re.test(text))) found.push(issue('prohibited_topic', 'block', 'It asks about a topic an interviewer must never raise (age, family, religion, origin, health, politics or similar).'))
  return found
}

function checkGeneralTone(text, found) {
  if (SALARY_HISTORY_RE.test(text)) found.push(issue('salary_history', 'warn', 'It asks about pay history.'))
  if (TONE_RES.some((re) => re.test(text))) found.push(issue('tone', 'warn', 'The tone is condescending.'))
}

// ---------------------------------------------------------------------------------------------------------------
// validateQuestion
// ---------------------------------------------------------------------------------------------------------------

const EVALUATIVE_RES = [/\b(?:great|excellent|perfect|wonderful|fantastic|brilliant|amazing|awesome|outstanding|impressive|superb)\b/i, /\b(?:correct|incorrect|wrong)\b/i, /\bexactly right\b/i, /\b(?:well done|good job|nice work|spot on)\b/i, /\b(?:that(?:'s| is)|you(?:'re| are)) right\b/i]

function priorTexts(list) {
  return asArray(list).map((x) => (typeof x === 'string' ? x : asString(asObject(x).question) || asString(asObject(x).text))).map((s) => s.trim()).filter(Boolean)
}

function similarEnough(a, b) {
  const A = contentTokensOf(a)
  const B = contentTokensOf(b)
  if (!A.length || !B.length) return false
  const j = jaccard(A, B)
  if (j >= QUESTION_LIMITS.repeat_similarity) return true
  const sa = new Set(A)
  const sb = new Set(B)
  const shared = [...sa].filter((x) => sb.has(x)).length
  const smaller = Math.min(sa.size, sb.size)
  return smaller >= 5 && shared / smaller >= 0.85
}

/**
 * @param {object} opts
 * @param {string} opts.text                       the question as the model wrote it
 * @param {'primary'|'follow_up'} [opts.kind]      default 'primary'
 * @param {string} [opts.type]                     technical | behavioral | hr | scenario
 * @param {string|number} [opts.tier]              depth tier (entry .. vp_executive)
 * @param {string} [opts.family]                   role family label, used to pick the terminology to check
 * @param {object} [opts.dossier]                  buildCandidateDossier() output
 * @param {object} [opts.memory]                   conversation memory
 * @param {string[]} [opts.priorQuestions]         questions already asked in this interview
 * @param {string} [opts.previousQuestion]         for a follow-up: the question that was just answered
 * @param {string} [opts.answerText]               for a follow-up: the answer it follows
 * @param {string} [opts.anchor]                   for a follow-up: the point of the answer it should aim at
 * @param {string} [opts.move]                     for a follow-up: drill_down | probe_gap | challenge | clarify_conflict | redirect | clarify_request
 * @param {string} [opts.groundingText]            the job description, if any
 * @param {string[]} [opts.allowTerms]             extra vocabulary the question may use
 * @returns {{ok: boolean, text: string, issues: {code: string, severity: 'block'|'warn', message: string}[]}}
 */
export function validateQuestion(opts) {
  const o = asObject(opts)
  const text = cleanQuestionText(typeof o.text === 'string' ? o.text : '')
  if (!text) return { ok: false, text: '', issues: [issue('empty', 'block', 'There is no question text.')] }

  const kind = o.kind === 'follow_up' ? 'follow_up' : 'primary'
  const isFollowUp = kind === 'follow_up'
  const move = asString(o.move)
  const clarifies = move === 'clarify_request'
  const redirects = move === 'redirect'
  const type = INTERVIEW_QUESTION_TYPES.includes(o.type) ? o.type : null
  const rank = tierRankOf(o.tier)
  const family = typeof o.family === 'string' ? o.family : undefined
  const answerText = asString(o.answerText)
  const previousQuestion = asString(o.previousQuestion)
  const g = buildGrounding(o)
  const issues = []
  const warn = (code, message, extra) => issues.push(issue(code, 'warn', message, extra))
  const block = (code, message, extra) => issues.push(issue(code, 'block', message, extra))

  // ---- shape --------------------------------------------------------------------------------------------------
  const min = isFollowUp ? QUESTION_LIMITS.follow_up_min : QUESTION_LIMITS.primary_min
  const max = isFollowUp ? QUESTION_LIMITS.follow_up_max : QUESTION_LIMITS.primary_max
  if (text.length < min) block('too_short', `It is only ${text.length} characters; too short to be a real question.`)
  if (text.length > max) block('too_long', `It is ${text.length} characters; ${isFollowUp ? 'a follow-up' : 'a question'} should be at most ${max} so it can be spoken and held in mind.`)
  if (!clarifies && !text.includes('?') && !sentencesOf(text).some(startsAsAsk)) block('not_a_question', 'It is a statement, not a question or an instruction to the candidate.')

  const qMarks = (text.match(/\?/g) || []).length
  if (qMarks >= 3) block('stacked_questions', `It asks ${qMarks} questions at once.`)
  else if (qMarks === 2) warn('two_questions', 'It asks two questions in one turn.')
  if (/\b(?:first(?:ly)?|1\))[\s,:;-][\s\S]{5,250}?\b(?:second(?:ly)?|2\))/i.test(text)) warn('enumerated_asks', 'It lists several asks ("first ... second ...").')

  for (const i of topLevelIssues(text)) issues.push(i)
  checkGeneralTone(text, issues)

  const longSentence = sentencesOf(text).some((s) => wordCount(s) > QUESTION_LIMITS.sentence_max_words)
  if (longSentence) warn('long_sentence', `A sentence runs past ${QUESTION_LIMITS.sentence_max_words} words, which is hard to follow when spoken.`)
  if (/[{}<>|\\]|=>|==/.test(text)) warn('not_speakable', 'It contains symbols or code that cannot be said aloud.')

  // ---- stock / textbook / common ------------------------------------------------------------------------------
  if (STOCK_RES.some((re) => re.test(text))) block('stock_question', 'It is a stock interview question that says nothing about this candidate or role.')
  else if (COMMON_RES.some((re) => re.test(text))) warn('common_question', 'It is one of the most common interview questions.')

  const def = text.match(DEFINITION_RE)
  if (def) {
    const term = def[1].trim()
    const words = term.split(/\s+/).length
    if (words <= 4 && !FIRST_PERSON_RE.test(term) && !/^(?:how|why|when|where|who|which|what)\b/i.test(term)) {
      if (rank >= 2) block('definition_question', `It asks for a textbook definition of "${term}", which does not suit this level.`)
      else warn('definition_question', `It asks for a textbook definition of "${term}".`)
    }
  }
  if (rank >= 2 && TEXTBOOK_RE.test(text) && !FIRST_PERSON_RE.test(text.replace(/^(?:what|how)\b/i, ''))) warn('textbook_question', 'It is a textbook comparison rather than a question about a real decision.')

  // ---- repeats ------------------------------------------------------------------------------------------------
  const priors = priorTexts(o.priorQuestions)
  // A clarification or redirect restates the question being answered, which is by definition already in the list of
  // questions asked: only OTHER earlier questions count as repeats for it.
  const against = (isFollowUp && previousQuestion && !redirects && !clarifies)
    ? [...priors, previousQuestion]
    : ((redirects || clarifies) && previousQuestion ? priors.filter((p) => !similarEnough(p, previousQuestion)) : priors)
  const repeated = against.find((p) => similarEnough(text, p))
  if (repeated) block('repeat_of_prior', 'It repeats a question that was already asked.', { detail: repeated })
  const opening = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ')
  const myOpening = opening(text)
  if (myOpening.split(' ').length === 3 && priors.slice(-4).filter((p) => opening(p) === myOpening).length >= 2) warn('repetitive_opening', 'It opens the same way as several earlier questions.')

  // ---- interview type ----------------------------------------------------------------------------------------
  if (type) {
    const drift = lintQuestionTextForCategoryDrift(text, type)
    if (drift.suspicious) {
      const first = drift.reasons[0]
      const message = `It reads like a ${first.foreignType} question (${first.why}) in a ${type} interview.`
      if (isFollowUp) warn('category_drift', message)
      else block('category_drift', message)
    }
  }

  // ---- terminology -------------------------------------------------------------------------------------------
  const allowTerms = [...g.allowTerms, answerText, previousQuestion, asString(o.groundingText)].filter((s) => s.trim())
  for (const hit of findOutdatedTerms(text, { family, allowTerms })) {
    const message = `"${hit.matched}" is ${hit.level === 'outdated' ? 'outdated' : 'superseded'}; say ${hit.say_instead} instead.`
    if (hit.level === 'outdated') block('outdated_term', message, { detail: hit.say_instead })
    else warn('legacy_term', message, { detail: hit.say_instead })
  }

  // ---- references to the candidate ---------------------------------------------------------------------------
  for (const i of checkReferences(text, g, { move })) issues.push(i)

  // ---- closed questions ---------------------------------------------------------------------------------------
  if (!clarifies) {
    const aux = /^(?:(?:so|and|okay|ok|now|then|but)[, ]+)*(?:do|does|did|have|has|had|are|is|was|were|can|could|would|will|should)\b/i.test(text)
    const politeRequest = /^(?:(?:so|and|okay|ok|now|then)[, ]+)*(?:can|could|would|will) you (?:please )?(?:walk|tell|describe|explain|talk|take|give|share|show|outline|think|help|say|pick|compare|list|name|identify|recall|run|go|trace|sketch|map|lay|break|detail|elaborate|expand)\b/i.test(text)
    const openContinuation = /[,;]\s*(?:and\s+)?(?:how|why|what|which|when|where|who)\b/i.test(text) || /\b(?:and|then|so)\s+(?:how|why|what|which)\b/i.test(text) || sentencesOf(text).slice(1).some((x) => /^(?:(?:and|so|then)[, ]+)?(?:how|why|what|which|when|where|who)\b/i.test(x.trim()))
    if (aux && !politeRequest && !openContinuation) {
      if (isFollowUp) warn('closed_question', 'It can be answered with just yes or no.')
      else block('closed_question', 'It can be answered with just yes or no.')
    }
  }

  // ---- follow-ups must grow out of the answer ----------------------------------------------------------------
  if (isFollowUp && !clarifies && !redirects) {
    const substance = stemsOf(text).filter((w) => !GENERIC_FOLLOW_UP_WORDS.has(w))
    if (!substance.length) block('generic_follow_up', 'It is a generic prompt ("tell me more") that does not name anything the candidate said.')
    else if (WEAK_FOLLOW_UP_RE.test(text)) warn('weak_follow_up', 'It is a "tell me more" prompt rather than a pointed question.')
  }
  if (isFollowUp) {
    const mine = distinctiveStems(text)
    if (clarifies || redirects) {
      const prev = new Set(distinctiveStems(previousQuestion))
      if (prev.size && mine.length && !mine.some((s) => prev.has(s))) block('ungrounded_follow_up', 'It does not connect to the question it is clarifying or returning to.')
    } else if (!issues.some((i) => i.code === 'generic_follow_up')) {
      const answerStems = new Set(distinctiveStems(answerText))
      const tiny = answerStems.size < 4
      const basis = tiny ? new Set([...answerStems, ...distinctiveStems(previousQuestion)]) : answerStems
      if (basis.size && !mine.some((s) => basis.has(s))) block('ungrounded_follow_up', 'It does not pick up anything the candidate actually said.')
      else if (o.anchor && typeof o.anchor === 'string') {
        const anchorStems = distinctiveStems(o.anchor)
        if (anchorStems.length && !mine.some((s) => anchorStems.includes(s))) warn('unfocused_follow_up', 'It builds on the answer but not on the point that was chosen for it.')
      }
    }
  }

  // ---- level fit and substance (first questions) -------------------------------------------------------------
  if (rank <= 1 && ABOVE_LEVEL_RE.test(text)) warn('above_level', 'It asks for scope well above this candidate\'s level.')
  if (rank >= 3 && BELOW_LEVEL_RE.test(text)) warn('below_level', 'It is too basic for this candidate\'s level.')
  if (!isFollowUp && rank >= 3 && (type === 'technical' || type === 'scenario' || type === null)) {
    const asksReasoning = REASONING_RE.test(text) || (WH_WORD_RE.test(text) && !/^(?:list|name|enumerate)\b/i.test(text))
    if (!asksReasoning || /^(?:list|name|enumerate)\b/i.test(text)) warn('no_reasoning_ask', 'It asks for a list or a fact, not for the candidate\'s reasoning.')
  }
  if (!isFollowUp && (type === 'technical' || type === 'scenario')) {
    const mine = distinctiveStems(text)
    const anchored = mine.some((s) => g.allStems.has(s))
    const properToken = text.split(/\s+/).slice(1).some((w) => /^[A-Z][A-Za-z0-9+#.-]{2,}/.test(w.replace(/^[("']+/, '')) || /\d/.test(w) || /^[A-Z]{2,}\b/.test(w))
    if (!anchored && !properToken) warn('generic_primary', 'It could be asked of anyone: nothing in it comes from the candidate, the field or the job.')
  }

  return { ok: !issues.some((i) => i.severity === 'block'), text, issues }
}

// ---------------------------------------------------------------------------------------------------------------
// validateBridge: the one short line before the next question
// ---------------------------------------------------------------------------------------------------------------

/**
 * @param {object} opts  text, answerText, previousQuestion, dossier, memory, groundingText, allowTerms
 * @returns {{ok: boolean, text: string, issues: object[]}}  an empty bridge is fine (ok, text '')
 */
export function validateBridge(opts) {
  const o = asObject(opts)
  const text = cleanQuestionText(typeof o.text === 'string' ? o.text : '')
  if (!text) return { ok: true, text: '', issues: [] }
  const issues = []
  const block = (code, message, extra) => issues.push(issue(code, 'block', message, extra))
  const g = buildGrounding(o)

  if (text.includes('?')) block('bridge_has_question', 'The lead-in contains a question; it must be a statement.')
  const words = wordCount(text)
  if (words > QUESTION_LIMITS.bridge_max_words) block('bridge_too_long', `The lead-in is ${words} words; keep it under ${QUESTION_LIMITS.bridge_max_words}.`)
  if (EVALUATIVE_RES.some((re) => re.test(text))) block('evaluative_bridge', 'The lead-in praises or judges the answer.')
  if (META_LEAK_RES.some((re) => re.test(text))) block('meta_leak', 'The lead-in talks about answers or hints.')
  if (PLACEHOLDER_RES.some((re) => re.test(text))) block('placeholder', 'The lead-in contains a placeholder.')
  if (EMAIL_RE.test(text) || URL_RE.test(text) || PHONE_RE.test(text)) block('contact_info', 'The lead-in contains contact details.')
  if (PROHIBITED_RES.some((re) => re.test(text))) block('prohibited_topic', 'The lead-in touches a topic an interviewer must never raise.')
  for (const i of checkReferences(text, g, {})) issues.push(i)

  const stems = distinctiveStems(text)
  if (stems.length && !issues.length) {
    const said = new Set([...distinctiveStems(asString(o.answerText)), ...distinctiveStems(asString(o.previousQuestion)), ...g.sayingStems])
    if (!stems.some((s) => said.has(s))) issues.push(issue('ungrounded_bridge', 'warn', 'The lead-in is about something the candidate did not say.'))
  }
  return { ok: !issues.some((i) => i.severity === 'block'), text, issues }
}

// ---------------------------------------------------------------------------------------------------------------
// Telling the writer what to fix
// ---------------------------------------------------------------------------------------------------------------

/**
 * Text to append to the writer's prompt for ONE rewrite. Warnings alone never trigger a rewrite, so with no
 * blocking issue this is ''.
 */
export function buildRegenerationAddendum(issues) {
  const blocking = asArray(issues).filter((i) => i && i.severity === 'block')
  if (!blocking.length) return ''
  const lines = []
  for (const i of blocking) {
    const guidance = ISSUE_CODES[i.code]?.guidance || ''
    lines.push(`- ${i.message || i.code}${guidance ? ` ${guidance}` : ''}`)
  }
  return [
    'Your previous attempt was REJECTED for these reasons:',
    ...uniq(lines),
    'Write the replacement now: ask exactly one question (or one clear instruction), in plain spoken English, with no labels, no lists, no quotation marks around it and no explanation.',
  ].join('\n')
}

/** A compact line for logs: "stock_question:block,too_short:block". */
export function summarizeIssues(issues) {
  return asArray(issues).filter((i) => i && i.code).map((i) => `${i.code}:${i.severity}`).join(',')
}
