// The safety net under the question writer. When the model's question is rejected by the question checker twice, or
// the model is unavailable, the interview still asks something good: a question built from the candidate's own
// résumé (their employer, role, project, work claim or tools), the competency being probed and the candidate's level.
//
// It is NOT a template filler. Every candidate text is run through the same checker as the model's questions
// (question-validator.js) before it is returned, so even the fallback can never be a stock question, never name an
// employer or tool that is not on the résumé, never repeat a question already asked and never exceed what can be
// spoken. A candidate that fails (for instance because a résumé line is unfit to read aloud) is simply skipped for
// the next one; the last resorts need nothing from the résumé at all.
//
// Two builders, both pure and deterministic for a seed (no model call, no `@/` imports, loads under plain `node`):
//   buildGroundedPrimary    a first question for a topic (a competency) of the interview
//   buildGroundedFollowUp   a follow-up on a point from the candidate's answer, or a clarification / redirect
// Tests: tests/interview/question-fallbacks.mjs
import { INTERVIEW_QUESTION_TYPES } from './competency-matrix.js'
import { tierRankOf, validateQuestion } from './question-validator.js'
import { sentencesOf, pickIndex } from './text-utils.js'

export const FALLBACK_BASES = Object.freeze(['achievement', 'project', 'role', 'skill', 'field_switch', 'early_career', 'competency'])

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const asArray = (v) => (Array.isArray(v) ? v : [])
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

// ---------------------------------------------------------------------------------------------------------------
// Cleaning what goes into a spoken question
// ---------------------------------------------------------------------------------------------------------------

/** A competency label as it is said aloud: no brackets or slashes, "&" as "and", lower case except acronyms. */
export function spokenLabel(label) {
  if (typeof label !== 'string') return ''
  const s = label.replace(/\([^)]*\)/g, ' ').replace(/\s*\/\s*/g, ' or ').replace(/\s+&\s+/g, ' and ').replace(/\s+/g, ' ').trim()
  // Acronyms (SQL, ML, P&L) and words with a capital inside them (GraphQL) keep their case; hyphenated words are judged part by part.
  const keep = (part) => /^[A-Z0-9&+#.]{2,}$/.test(part) || /[a-z][A-Z]/.test(part)
  return s.split(' ').map((w) => w.split('-').map((part) => (keep(part) ? part : part.toLowerCase())).join('-')).join(' ')
}

const TRAILING_JOINER = /\s+(?:and|or|but|to|of|the|a|an|by|with|for|in|on|at|from|using|via|into|as|that|which|while|so|then|than|per|over|under)$/i

/**
 * A phrase from the résumé or the candidate's answer made safe to say: control characters and wrapping quotes gone,
 * inner double quotes made single, spacing collapsed, trailing marks removed, and cut to `max` characters at a clause
 * or word boundary that does not end on a joining word. '' when nothing usable is left.
 */
export function cleanPhrase(value, { max = 90 } = {}) {
  if (typeof value !== 'string') return ''
  let s = value.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim()
  const wrapped = s.match(/^(?:[“"']\s*)(.*?)(?:\s*[”"'])$/)
  if (wrapped) s = wrapped[1].trim()
  s = s.replace(/[“”"]/g, "'")
  s = s.replace(/^[\s•*·|\-–—.,;:!?]+/, '').replace(/[\s.,;:!?\-–—]+$/, '')
  if (!/[A-Za-z]/.test(s) || s.length < 2) return ''
  if (s.length > max) {
    let cut = s.slice(0, max)
    const boundary = Math.max(cut.lastIndexOf(','), cut.lastIndexOf(';'), cut.lastIndexOf(' – '), cut.lastIndexOf(' - '), cut.lastIndexOf(' — '), cut.lastIndexOf(' ('))
    if (boundary >= max * 0.4) cut = cut.slice(0, boundary)
    else if (s.charAt(max) && s.charAt(max) !== ' ') {
      const space = cut.lastIndexOf(' ')
      if (space > 0) cut = cut.slice(0, space)
    }
    cut = cut.replace(/[\s.,;:!?\-–—(]+$/, '')
    while (TRAILING_JOINER.test(cut)) cut = cut.replace(TRAILING_JOINER, '')
    s = cut.replace(/[\s.,;:!?\-–—(]+$/, '')
  }
  return /[A-Za-z]/.test(s) && s.length >= 2 ? s : ''
}

const MAX_RESTATE = 320

const WHOLE_QUESTION_MAX = 240

/** What a clarification or redirect says again: the whole question when it is short, else its core (see coreAskOf). */
function restatementOf(question) {
  const q = typeof question === 'string' ? question.replace(/\s+/g, ' ').trim() : ''
  return q && q.length <= WHOLE_QUESTION_MAX ? q : coreAskOf(q)
}

/** The question to restate when the candidate asks what we meant: the last question in the text, else the last sentence. */
export function coreAskOf(question) {
  const q = typeof question === 'string' ? question.replace(/\s+/g, ' ').trim() : ''
  if (!q) return ''
  const parts = sentencesOf(q)
  const asks = parts.filter((s) => s.includes('?'))
  const core = (asks.length ? asks[asks.length - 1] : parts[parts.length - 1]) || ''
  return core.length <= MAX_RESTATE ? core : ''
}

// ---------------------------------------------------------------------------------------------------------------
// First questions
// ---------------------------------------------------------------------------------------------------------------

const bandOf = (rank) => (rank <= 1 ? 'early' : rank === 2 ? 'mid' : rank === 3 ? 'senior' : rank === 4 ? 'lead' : 'manager')

// What the question asks, by level. `{L}` is the competency as it is said aloud.
const TECH_ASKS = {
  early: ['what exactly did you do about {L}, and what was your part in it?', 'where did {L} come up, and what was your part in it?'],
  mid: ['where did {L} matter most, and how did you decide what to do?', 'what was the hardest call involving {L}, and how did you make it?'],
  senior: ['where did {L} come down to a hard trade-off, and what did you weigh before you decided?', 'what was the trickiest call involving {L}, and what made the other options worse?'],
  lead: ['where did {L} need a call that people disagreed on, and how did you settle it?', 'which decision about {L} did you have to defend to other people, and what carried the argument?'],
  manager: ['how did you shape the way your team handled {L}, and what did you decide not to do?', 'what did you change in how your teams approached {L}, and what made you confident it was right?'],
}
const BEHAVIORAL_TRAIT_ASKS = {
  early: ['what is a real situation that tested your {L}, and what did you do?', 'what is one situation where {L} really mattered, and what was your part in it?'],
  mid: ['which real situation tested your {L} the most, and what did you do about it?', 'when did {L} get really difficult for you, and how did you handle it?'],
  lead: ['which situation tested your {L} the most with people you could not simply instruct, and how did you handle it?', 'when did {L} get hard enough to cost you something, and what did you do?'],
}
const BEHAVIORAL_SITUATION_ASKS = {
  early: ['what is the closest you have come to a situation involving {L}, and what did you do?', 'what is one situation involving {L} that you handled, and what was your part in it?'],
  mid: ['what is the toughest situation involving {L} you have actually faced, and what did you do?', 'which situation involving {L} taught you the most, and what would you do differently now?'],
}
const SCENARIO_ASKS = {
  early: ['What would you do first, and why?', 'What would your first step be, and why that one?'],
  mid: ['What would your first moves be, and why those?', 'What would you check first, and why would that come before anything else?'],
  lead: ['What would your first moves be, who would you bring in, and why?', 'What would you want to know before deciding anything, and why would that come first?'],
  manager: ['What would your first moves be with your team, and why those?', 'What would you ask your team to do first, and why?'],
}
const FIELD_SWITCH_ASK = 'What from that work carries over to {L} here, and where will you have to learn the most?'
const FIELD_SWITCH_SCENARIO_ASK = 'What would your first moves be, and how would your earlier experience shape them?'

const askFor = (table, band) => table[band] || table[band === 'senior' ? 'mid' : band === 'manager' ? 'lead' : 'mid'] || table.mid
const fill = (template, L) => template.replace(/\{L\}/g, L)
const joinLeadAsk = (lead, ask) => `${lead} ${/[.!?]$/.test(lead) ? cap(ask) : ask}`.replace(/\s+/g, ' ').trim()

/** The résumé facts the fallback may lean on, cleaned for speech. */
function factsOf(dossier, targetRole) {
  const d = isObj(dossier) ? dossier : {}
  const roles = asArray(d.roles).filter(isObj)
  const cur = roles.find((r) => r.is_current) || roles[0] || null
  const strings = (list, max, minLen = 2) => asArray(list).map((x) => cleanPhrase(typeof x === 'string' ? x : '', { max })).filter((x) => x.length >= minLen)
  const past = !!cur && !cur.is_current
  return {
    hasRoles: roles.length > 0,
    past,
    title: cleanPhrase(typeof cur?.title === 'string' ? cur.title : (typeof d.current_title === 'string' ? d.current_title : ''), { max: 50 }),
    employer: cleanPhrase(typeof cur?.company === 'string' ? cur.company : (typeof d.current_employer === 'string' ? d.current_employer : ''), { max: 50 }),
    achievements: strings(d.achievements, 110, 12),
    projects: strings(d.projects, 70, 3),
    skills: strings(d.skills, 30, 2),
    fieldSwitch: d.field_switch === true,
    role: cleanPhrase(typeof targetRole === 'string' ? targetRole : '', { max: 60 }),
  }
}

const roleLeadFor = (f) => {
  const when = f.past ? 'your most recent' : 'your'
  if (f.title && f.employer) return { inline: `In ${when} ${f.title} role at ${f.employer},`, anchor: `${f.title} at ${f.employer}`, scenario: `in ${when} ${f.title} role at ${f.employer}` }
  if (f.title) return { inline: `In ${f.past ? 'your most recent work' : 'your work'} as ${f.title},`, anchor: f.title, scenario: `in ${f.past ? 'your most recent work' : 'your work'} as ${f.title}` }
  if (f.employer) return { inline: `At ${f.employer},`, anchor: f.employer, scenario: `at ${f.employer}` }
  return null
}

/** Skills that share a word with the competency come first; otherwise the first two on the résumé. */
function pickSkills(f, competency) {
  const words = new Set(`${competency?.label || ''} ${competency?.description || ''}`.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length >= 3))
  const relevant = f.skills.filter((s) => s.toLowerCase().split(/[^a-z0-9+#.]+/).some((w) => words.has(w)))
  return [...new Set([...relevant, ...f.skills])].slice(0, 2)
}

// ---- HR questions: handwritten per topic, because HR topics are not "a skill to probe" ---------------------------
const HR_TEMPLATES = {
  career_motivation: [
    (f) => (f.title && f.employer && f.role && f.title.toLowerCase() !== f.role.toLowerCase() ? `Given your work as ${f.title} at ${f.employer}, what is pulling you toward the ${f.role} role, and what would you want it to give you?` : null),
    (f) => (f.role ? `What is pulling you toward the ${f.role} role right now, and what would you want it to give you?` : null),
    () => 'What is pulling you toward a role like this one right now, and what would you want it to give you?',
  ],
  role_transition_reasoning: [
    (f) => (f.past && f.title && f.employer ? `Your most recent role on your résumé was ${f.title} at ${f.employer}. What are you looking for in your next role that matters most to you?` : null),
    (f) => (!f.past && f.title && f.employer ? `Your résumé shows you as ${f.title} at ${f.employer}. What is prompting you to look at a move now, and what do you hope the next role does differently?` : null),
    (f) => (f.fieldSwitch ? 'A lot of your experience is in a different field. What led you toward this one, and what do you expect to be different about it?' : null),
    () => 'What is prompting you to look at a new role now, and what do you hope it does differently from your current path?',
  ],
  compensation_and_logistics_fit: [
    () => 'What are you looking for in compensation and working arrangements for your next role, and where do you have flexibility?',
    () => 'Which parts of the package and working arrangement matter most to you in your next role, and which would you trade off?',
    () => 'When you weigh up an offer, what matters most to you beyond the role itself, and where are you flexible?',
  ],
  culture_and_values_fit: [
    (f) => (f.employer ? `Looking back at your time at ${f.employer}, what about the working environment helped you do your best work, and what would you want to be different?` : null),
    () => 'Thinking about the teams you have worked in, what kind of working environment brings out your best work, and what makes it harder?',
    () => 'What kind of team culture do you do your best work in, and what has made that clear to you?',
  ],
  long_term_career_trajectory: [
    (f) => (f.title ? `Building on your work as ${f.title}, what kind of work do you want to be doing a few years from now, and how would this role help you get there?` : null),
    () => 'What kind of work do you want to be doing a few years from now, and how would this role help you get there?',
    () => 'Looking a few years ahead, what do you most want to have learned or led, and how does this role fit into that?',
  ],
  availability_and_notice_period: [
    () => 'What does your availability look like if we moved forward, including any notice you need to serve or commitments we should plan around?',
    () => 'If we moved forward, when could you realistically start, and is there anything we should plan around?',
    () => 'What would your timeline look like to join us, and what would it depend on?',
  ],
}

function hrCandidates(competency, f, L, seed) {
  const list = (HR_TEMPLATES[competency.id] || []).map((fn, i) => ({ basis: i === 0 && (f.title || f.employer) ? 'role' : 'competency', text: fn(f) })).filter((c) => c.text)
  const generic = { basis: 'competency', text: `What matters most to you about ${L} in your next role, and why?` }
  if (!list.length) return [generic]
  const start = pickIndex(seed, list.length, 'hr')
  return [...list.slice(start), ...list.slice(0, start), generic]
}

// ---- technical / behavioural / scenario -------------------------------------------------------------------------
function standardCandidates({ type, rank, competency, f, L, seed }) {
  const band = bandOf(rank)
  const situational = Array.isArray(competency.questionTypes) && competency.questionTypes[0] === 'scenario'
  const variant = (table, salt) => {
    const list = askFor(table, band)
    const first = pickIndex(seed, list.length, salt)
    return [list[first], ...list.filter((_, i) => i !== first)]
  }
  const asksFor = (salt) => {
    if (type === 'technical') return variant(TECH_ASKS, salt)
    if (type === 'behavioral') return situational ? variant(BEHAVIORAL_SITUATION_ASKS, salt) : variant(BEHAVIORAL_TRAIT_ASKS, salt)
    return []
  }
  const scenarioAsks = (salt) => variant(SCENARIO_ASKS, salt)

  const make = (basis, anchor, lead, scenarioLead, salt) => {
    if (type === 'scenario') {
      if (!scenarioLead) return []
      return scenarioAsks(salt).map((ask) => ({ basis, anchor, text: `${scenarioLead} ${ask}` }))
    }
    return asksFor(salt).map((ask) => ({ basis, anchor, text: joinLeadAsk(lead, fill(ask, L)) }))
  }
  const lands = `a situation involving ${L} landed on your desk tomorrow.`

  const rich = []
  if (f.fieldSwitch) {
    const text = type === 'scenario'
      ? `Imagine that, now working in a different field, ${lands} ${FIELD_SWITCH_SCENARIO_ASK}`
      : `Most of your experience is in a different field. ${fill(FIELD_SWITCH_ASK, L)}`
    rich.push([{ basis: 'field_switch', anchor: null, text }])
  }
  if (type !== 'scenario' && f.achievements.length) {
    const ach = f.achievements[pickIndex(seed, f.achievements.length, 'ach')]
    rich.push(make('achievement', ach, `Your résumé says “${ach}”. In that work,`, null, 'ach'))
  }
  if (f.projects.length) {
    const p = f.projects[pickIndex(seed, f.projects.length, 'proj')]
    rich.push(make('project', p, `On “${p}”,`, `Imagine that, on “${p}”, ${lands}`, 'proj'))
  }
  const roleLead = roleLeadFor(f)
  if (roleLead) rich.push(make('role', roleLead.anchor, roleLead.inline, `Imagine that, ${roleLead.scenario}, ${lands}`, 'role'))
  if (type !== 'behavioral') {
    const skills = pickSkills(f, competency)
    if (skills.length) {
      const named = skills.length === 2 ? `${skills[0]} and ${skills[1]}` : skills[0]
      rich.push(make('skill', skills.join(', '), `With your background in ${named},`, `Imagine that, with your background in ${named}, ${lands}`, 'skill'))
    }
  }
  if (rank <= 1 && !f.hasRoles) {
    rich.push(make('early_career', null, 'From your studies, projects or any work so far,', `Imagine that, as you start out, ${lands}`, 'early'))
  }

  const last = []
  const roleClause = f.role ? ` relevant to the ${f.role} role` : ''
  last.push(...make('competency', null, `Thinking about your own experience${roleClause},`, f.role ? `Imagine that, in the ${f.role} role, ${lands}` : `Imagine that ${lands}`, 'last1'))
  last.push(...make('competency', null, 'In your own field,', `Imagine that a situation involving ${L} came up in your own field this week.`, 'last2'))

  const start = rich.length ? pickIndex(seed, rich.length, 'base') : 0
  const ordered = [...rich.slice(start), ...rich.slice(0, start)].flat()
  return [...ordered, ...last]
}

/**
 * A first question for a topic, built from the résumé and checked like any other question.
 *
 * @param {object} opts
 * @param {object} opts.competency   {id, label, questionTypes?, description?}
 * @param {string} opts.type         technical | behavioral | hr | scenario
 * @param {string|number} [opts.tier]   the candidate's calibrated depth tier
 * @param {object} [opts.dossier]    buildCandidateDossier() output
 * @param {string} [opts.role]       the job being applied for
 * @param {string} [opts.family]     role-family label (for the terminology check)
 * @param {object} [opts.memory]     conversation memory (for the reference check)
 * @param {string[]} [opts.priorQuestions]  questions already asked, never repeated
 * @param {string} [opts.groundingText]     the job description, if any
 * @param {string[]} [opts.allowTerms]
 * @param {string|number} [opts.seed]       makes the choice of wording repeatable
 * @returns {{ok: boolean, text: string, basis: string, anchor: string|null, tried: number, rejected: {basis: string, codes: string}[]}}
 */
export function buildGroundedPrimary(opts) {
  const none = (tried = 0, rejected = []) => ({ ok: false, text: '', basis: 'none', anchor: null, tried, rejected })
  try {
    const o = isObj(opts) ? opts : {}
    const type = INTERVIEW_QUESTION_TYPES.includes(o.type) ? o.type : null
    const competency = isObj(o.competency) ? o.competency : null
    const label = competency && typeof competency.label === 'string' ? competency.label : ''
    const L = spokenLabel(label)
    if (!type || !competency || !L) return none()

    const rank = tierRankOf(o.tier)
    const f = factsOf(o.dossier, o.role)
    const seed = o.seed ?? ''
    const raw = type === 'hr'
      ? hrCandidates(competency, f, L, seed)
      : standardCandidates({ type, rank, competency, f, L, seed })

    const seen = new Set()
    const candidates = raw.filter((c) => c.text && !seen.has(c.text) && seen.add(c.text))
    const allowTerms = [...asArray(o.allowTerms).filter((x) => typeof x === 'string'), ...(f.role ? [f.role] : [])]
    const context = {
      kind: 'primary', type, tier: o.tier, family: typeof o.family === 'string' ? o.family : undefined,
      dossier: o.dossier, memory: o.memory, priorQuestions: asArray(o.priorQuestions), groundingText: typeof o.groundingText === 'string' ? o.groundingText : undefined, allowTerms,
    }

    const rejected = []
    let best = null
    let tried = 0
    for (const c of candidates) {
      tried += 1
      const v = validateQuestion({ ...context, text: c.text })
      if (!v.ok) { rejected.push({ basis: c.basis, codes: v.issues.filter((i) => i.severity === 'block').map((i) => i.code).join(',') }); continue }
      const warns = v.issues.length
      if (!best || warns < best.warns) best = { c, text: v.text, warns }
      if (warns === 0) break
    }
    if (!best) return none(tried, rejected)
    return { ok: true, text: best.text, basis: best.c.basis, anchor: best.c.anchor ?? null, tried, rejected }
  } catch {
    return none()
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------------------------------------------

const PROBING_MOVES = ['drill_down', 'probe_gap', 'challenge', 'clarify_conflict']
const REPAIR_MOVES = ['clarify_request', 'redirect']

// Verbs that almost always start a clause ("cut the retry storm", "chose Kafka"); the ambiguous ones can also be
// adjectives ("distributed systems", "managed services") and only count when an object clearly follows.
const STRONG_VERBS = new Set(['added', 'built', 'chose', 'cut', 'led', 'ran', 'wrote', 'made', 'moved', 'migrated', 'reduced', 'increased', 'improved', 'replaced', 'introduced', 'implemented', 'decided', 'launched', 'shipped', 'fixed', 'rewrote', 'split', 'merged', 'owned', 'handled', 'negotiated', 'hired', 'trained', 'mentored', 'created', 'developed', 'drove', 'grew', 'saved', 'delivered', 'refactored', 'rolled', 'switched', 'dropped', 'adopted', 'tuned', 'rebuilt', 'deployed', 'enforced', 'doubled', 'halved', 'tripled', 'closed', 'won', 'lost', 'hit', 'found', 'kept', 'put', 'took', 'started', 'stopped', 'removed', 'upgraded', 'rewrote', 'redesigned', 'simplified', 'standardised', 'standardized'])
const AMBIGUOUS_VERBS = new Set(['managed', 'distributed', 'designed', 'scaled', 'automated', 'optimized', 'optimised', 'cached', 'sharded', 'batched', 'shared', 'tested', 'processed', 'configured', 'partitioned', 'unified', 'set', 'integrated', 'embedded', 'documented', 'monitored', 'reviewed', 'audited', 'coordinated', 'organised', 'organized', 'supported'])
const OBJECT_STARTERS = new Set(['the', 'a', 'an', 'our', 'my', 'their', 'its', 'this', 'that', 'these', 'those', 'all', 'every', 'each', 'some', 'up', 'down', 'out', 'over', 'from', 'to', 'by', 'with', 'into', 'about', 'on', 'off', 'in', 'of', 'for', 'at'])

function isClause(anchor) {
  const words = anchor.split(/\s+/)
  if (words.length < 2) return false
  const w1 = words[0].toLowerCase().replace(/[^a-z]/g, '')
  const w2 = words[1]
  if (STRONG_VERBS.has(w1)) return true
  if (AMBIGUOUS_VERBS.has(w1)) return OBJECT_STARTERS.has(w2.toLowerCase()) || /^[A-Z0-9]/.test(w2)
  return false
}

/** How to say the candidate's point back to them: "said you cut the retry storm" / "mentioned the dedupe table". */
function attribute(anchor) {
  const first = anchor.match(/^(i|we)(?:'(ve|d|ll|m|re))?\s+(.+)$/i)
  if (first) {
    const aux = (first[2] || '').toLowerCase()
    const you = aux === 've' ? "you've" : aux === 'd' ? "you'd" : aux === 'll' ? "you'll" : (aux === 'm' || aux === 're') ? "you're" : 'you'
    return { said: `said ${you} ${first[3]}`, topic: anchor }
  }
  if (isClause(anchor)) return { said: `said you ${anchor}`, topic: anchor }
  return { said: `mentioned ${anchor.replace(/^(?:our|my)\b/i, 'your')}`, topic: anchor.replace(/^(?:our|my)\b/i, 'your') }
}

const OPENERS = [
  (a) => `You ${a.said}.`,
  (a) => `Let me stay on one point: you ${a.said}.`,
  (a) => `I want to go back to something. You ${a.said}.`,
]
const PROBE_ASKS = {
  drill_down: ['What was your own part in that, step by step?', 'What was the hardest part of making that work?', 'What specifically did you do that made the difference?'],
  drill_down_measured: ['How did you know it had actually worked?', 'How did you measure that, and what did it look like before?'],
  challenge: ['What was the strongest argument against that, and why did you still go that way?', 'What would have had to be true for you to choose differently?', 'What did that cost you, and what did you give up to get it?'],
}
const CONFLICT_TEMPLATES = [
  (a) => `Earlier you ${a.said}, and a bit later you made a point that seems to pull the other way. Can you help me reconcile the two?`,
  (a) => `I want to make sure I have this right. You ${a.said}, but a later point seems to pull against it. How do the two fit together?`,
]
const GAP_TEMPLATES = [
  (a) => `You didn't say much about ${a.topic}. How did you handle that part?`,
  (a) => `Let me ask about ${a.topic}, which didn't come up much in your answer. How did that part work?`,
  (a) => `One thing I'd like to understand better is ${a.topic}. What did you do there?`,
]
const REPAIR_TEMPLATES = {
  clarify_request: [
    (core) => `Let me put that more simply. ${core} A real example from your own work is all I need.`,
    (core) => `Sorry, let me say that another way. ${core} Any real example from your own work will do.`,
    (core) => `Let me ask it differently. ${core}`,
  ],
  clarify_request_hr: [
    (core) => `Let me put that more simply. ${core}`,
    (core) => `Sorry, let me say that another way. ${core}`,
  ],
  redirect: [
    (core) => `Let me bring us back to the question. ${core}`,
    (core) => `I want to bring us back to the question, because I would like your view on it. ${core}`,
    (core) => `Let's come back to the question. ${core}`,
  ],
}

// A gap is something the answer LEFT OUT, so on its own it shares no words with the answer. When the caller knows a
// point the candidate did make, the question ties the two together ("You mentioned X, but you didn't say much about Y").
const GAP_WITH_CONTEXT_TEMPLATES = [
  (c, a) => `You ${c.said}, but you didn't say much about ${a.topic}. How did you handle that part?`,
  (c, a) => `I'd like to come back to something. You ${c.said}, and ${a.topic} didn't come up much. What did you do there?`,
]

function probingTexts(move, anchor, kind, seed, contextAnchor) {
  const a = attribute(anchor)
  if (move === 'probe_gap') {
    const ctx = contextAnchor ? attribute(contextAnchor) : null
    const plain = (() => { const start = pickIndex(seed, GAP_TEMPLATES.length, 'gap'); return [...GAP_TEMPLATES.slice(start), ...GAP_TEMPLATES.slice(0, start)].map((fn) => fn(a)) })()
    if (!ctx) return plain
    const start = pickIndex(seed, GAP_WITH_CONTEXT_TEMPLATES.length, 'gapctx')
    return [...[...GAP_WITH_CONTEXT_TEMPLATES.slice(start), ...GAP_WITH_CONTEXT_TEMPLATES.slice(0, start)].map((fn) => fn(ctx, a)), ...plain]
  }
  if (move === 'clarify_conflict') {
    const start = pickIndex(seed, CONFLICT_TEMPLATES.length, 'conflict')
    return [...CONFLICT_TEMPLATES.slice(start), ...CONFLICT_TEMPLATES.slice(0, start)].map((fn) => fn(a))
  }
  const asks = move === 'challenge'
    ? PROBE_ASKS.challenge
    : (kind === 'metric' || kind === 'result' ? [...PROBE_ASKS.drill_down_measured, ...PROBE_ASKS.drill_down] : PROBE_ASKS.drill_down)
  const out = []
  const o0 = pickIndex(seed, OPENERS.length, 'opener')
  const a0 = pickIndex(seed, asks.length, 'ask')
  for (let i = 0; i < OPENERS.length * 2; i += 1) out.push(`${OPENERS[(o0 + i) % OPENERS.length](a)} ${asks[(a0 + i) % asks.length]}`)
  return out
}

/**
 * A follow-up built on a point the candidate made (or a clarification / redirect), checked like any other question.
 *
 * @param {object} opts
 * @param {string} opts.move          drill_down | probe_gap | challenge | clarify_conflict | clarify_request | redirect (unknown = drill_down)
 * @param {string} [opts.anchor]      the point, copied from the answer (or hook.anchor)
 * @param {{kind: string, anchor: string}} [opts.hook]
 * @param {string} [opts.answerText]       the candidate's answer
 * @param {string} [opts.contextAnchor]    for probe_gap: a point the candidate DID make, so the gap can be tied to the answer
 * @param {string} [opts.previousQuestion] the question that was just answered (the core question, without a lead-in)
 * @param {string} [opts.type] @param {string|number} [opts.tier] @param {string} [opts.family]
 * @param {object} [opts.dossier] @param {object} [opts.memory] @param {string[]} [opts.priorQuestions] @param {string} [opts.groundingText]
 * @param {string|number} [opts.seed]
 * @returns {{ok: boolean, text: string, basis: string, anchor: string|null, tried: number, rejected: {basis: string, codes: string}[]}}
 */
export function buildGroundedFollowUp(opts) {
  const refuse = (basis, tried = 0, rejected = []) => ({ ok: false, text: '', basis, anchor: null, tried, rejected })
  try {
    const o = isObj(opts) ? opts : {}
    const move = PROBING_MOVES.includes(o.move) || REPAIR_MOVES.includes(o.move) ? o.move : 'drill_down'
    const seed = o.seed ?? ''
    const hook = isObj(o.hook) ? o.hook : {}
    let anchor = null
    let texts = []

    if (REPAIR_MOVES.includes(move)) {
      const core = restatementOf(o.previousQuestion)
      if (!core) return refuse('no_question')
      const pool = move === 'clarify_request' ? (o.type === 'hr' ? REPAIR_TEMPLATES.clarify_request_hr : REPAIR_TEMPLATES.clarify_request) : REPAIR_TEMPLATES.redirect
      const start = pickIndex(seed, pool.length, 'repair')
      texts = [...pool.slice(start), ...pool.slice(0, start)].map((fn) => fn(core))
    } else {
      anchor = cleanPhrase(typeof o.anchor === 'string' ? o.anchor : (typeof hook.anchor === 'string' ? hook.anchor : ''), { max: 80 })
      if (!anchor) return refuse('no_anchor')
      const contextAnchor = cleanPhrase(typeof o.contextAnchor === 'string' ? o.contextAnchor : '', { max: 80 })
      texts = probingTexts(move, anchor, typeof hook.kind === 'string' ? hook.kind : null, seed, contextAnchor || null)
    }

    const context = {
      kind: 'follow_up', move, anchor: anchor || undefined, type: o.type, tier: o.tier, family: typeof o.family === 'string' ? o.family : undefined,
      dossier: o.dossier, memory: o.memory, priorQuestions: asArray(o.priorQuestions), groundingText: typeof o.groundingText === 'string' ? o.groundingText : undefined,
      answerText: typeof o.answerText === 'string' ? o.answerText : '', previousQuestion: typeof o.previousQuestion === 'string' ? o.previousQuestion : '',
    }
    const seen = new Set()
    const rejected = []
    let best = null
    let tried = 0
    for (const text of texts) {
      if (!text || seen.has(text)) continue
      seen.add(text)
      tried += 1
      const v = validateQuestion({ ...context, text })
      if (!v.ok) { rejected.push({ basis: move, codes: v.issues.filter((i) => i.severity === 'block').map((i) => i.code).join(',') }); continue }
      const warns = v.issues.length
      if (!best || warns < best.warns) best = { text: v.text, warns }
      if (warns === 0) break
    }
    if (!best) return { ok: false, text: '', basis: 'none', anchor: null, tried, rejected }
    return { ok: true, text: best.text, basis: move, anchor, tried, rejected }
  } catch {
    return refuse('none')
  }
}
