// Interview Intelligence Rebuild (Part C, Sept 2026) — Conversation Memory.
// Governing spec: the 51-section master rebuild directive, section on
// "conversation memory tracking" — claims, achievements, metrics, projects,
// companies, responsibilities, leadership examples, strengths, weaknesses,
// contradictions, unanswered items, follow-up opportunities, candidate
// questions, evidence, and important statements, gathered over the course of
// one interview so the conversation engine can decide what to ask next
// without re-reading the entire transcript every turn.
//
// SCOPE, DELIBERATELY NARROW: this module is pure bookkeeping. It NEVER
// calls an LLM and NEVER invents a candidate fact — every entry recorded
// here must be explicitly passed in by the caller. Turning a candidate's
// free-text answer into structured facts (e.g. "extract any metrics this
// answer mentions") is a *narrative synthesis* task and belongs to the
// conversation engine's own AI-assisted answer-analysis step, one layer up
// from this file — matching this codebase's established discipline (see
// services/interview/rubrics.js's header) that LLM calls are reserved for
// narrative work, never for the deterministic bookkeeping/scoring itself.
// This module is that deterministic layer for memory: given already-
// extracted facts, it stores them, deduplicates near-identical repeats,
// flags an internally-inconsistent metric, and renders a compact,
// prompt-ready summary.
//
// Immutable update pattern: every record*/resolve*/consume*/answer*
// function returns a NEW memory object rather than mutating its input —
// matching services/interview/role-profile.js and adaptive-engine.js, and
// making "did this call actually change anything" trivial to reason about
// (compare object identity, or diff the returned object against the input).
//
// Zero `@/`-aliased imports (only Node's built-in `crypto`), zero AI calls,
// pure and synchronous — smoke-testable with plain `node`
// (scripts/smoke-test-conversation-memory.mjs).
import crypto from 'node:crypto'

const FIELDS = [
  'claims', 'achievements', 'metrics', 'projects', 'companies', 'responsibilities',
  'leadership_examples', 'strengths', 'weaknesses', 'contradictions',
  'unanswered_items', 'follow_up_opportunities', 'candidate_questions',
  'evidence', 'important_statements',
]

export function createConversationMemory() {
  const now = new Date().toISOString()
  const memory = { created_at: now, updated_at: now }
  for (const f of FIELDS) memory[f] = []
  return memory
}

function normalizeText(s) { return String(s || '').trim().replace(/\s+/g, ' ') }

function withUpdatedTimestamp(memory) {
  return { ...memory, updated_at: new Date().toISOString() }
}

// Appends `entry` to memory[field] unless an existing entry in that field
// has the same normalized `dedupeText` — in which case the ORIGINAL memory
// object is returned completely unchanged (not even updated_at bumped),
// so a caller can cheaply check "did this add anything new" via reference
// equality. This is intentionally only exact/near-exact (whitespace/case-
// insensitive) dedup — true semantic near-duplicate detection needs the
// AI-assisted layer above this file; this is the deterministic floor under
// it, not a replacement for it.
function appendDeduped(memory, field, entry, dedupeText) {
  const key = dedupeText != null ? normalizeText(dedupeText).toLowerCase() : null
  if (key) {
    const exists = memory[field].some((e) => normalizeText(e._dedupeKey || '').toLowerCase() === key)
    if (exists) return memory
  }
  const stamped = { id: crypto.randomUUID(), recordedAt: new Date().toISOString(), ...entry }
  if (key) stamped._dedupeKey = dedupeText
  const next = withUpdatedTimestamp({ ...memory, [field]: [...memory[field], stamped] })
  return next
}

// Strips the internal-only `_dedupeKey` bookkeeping field back out before
// handing an entry to a caller (prompt building, API responses, tests).
function clean(entry) {
  if (!entry) return entry
  const { _dedupeKey, ...rest } = entry
  return rest
}
function cleanList(list) { return list.map(clean) }

// -------- Claims / achievements / responsibilities / leadership / evidence / important statements --------
// All share the same simple shape: { text, questionId }, deduped on text.

export function recordClaim(memory, { text, questionId, competency } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'claims', { text: normalizeText(text), questionId: questionId ?? null, competency: competency ?? null }, text)
}
export function recordAchievement(memory, { text, questionId, competency } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'achievements', { text: normalizeText(text), questionId: questionId ?? null, competency: competency ?? null }, text)
}
export function recordResponsibility(memory, { text, questionId } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'responsibilities', { text: normalizeText(text), questionId: questionId ?? null }, text)
}
export function recordLeadershipExample(memory, { text, questionId } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'leadership_examples', { text: normalizeText(text), questionId: questionId ?? null }, text)
}
export function recordStrength(memory, { text, competency, questionId } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'strengths', { text: normalizeText(text), competency: competency ?? null, questionId: questionId ?? null }, text)
}
export function recordWeakness(memory, { text, competency, questionId } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'weaknesses', { text: normalizeText(text), competency: competency ?? null, questionId: questionId ?? null }, text)
}
export function recordEvidence(memory, { text, competency, questionId } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'evidence', { text: normalizeText(text), competency: competency ?? null, questionId: questionId ?? null }, text)
}
export function recordImportantStatement(memory, { text, tag, questionId } = {}) {
  if (!normalizeText(text)) return memory
  return appendDeduped(memory, 'important_statements', { text: normalizeText(text), tag: tag ?? null, questionId: questionId ?? null }, text)
}

// -------- Projects / companies --------

export function recordProject(memory, { name, description, questionId } = {}) {
  if (!normalizeText(name)) return memory
  return appendDeduped(memory, 'projects', { name: normalizeText(name), description: description ? normalizeText(description) : null, questionId: questionId ?? null }, name)
}
export function recordCompany(memory, { name, role, questionId } = {}) {
  if (!normalizeText(name)) return memory
  return appendDeduped(memory, 'companies', { name: normalizeText(name), role: role ? normalizeText(role) : null, questionId: questionId ?? null }, name)
}

// -------- Metrics (with automatic internal-contradiction detection) --------
//
// `context` is a short free-text label for what the metric is ABOUT (e.g.
// "team size leading the checkout redesign") — deliberately supplied by the
// caller (the AI-assisted extraction layer), never inferred here. When a new
// metric's normalized `context` matches an EXISTING metric's context but the
// numeric `value` differs, this automatically files a contradiction entry
// (source: 'auto_metric_conflict') for the conversation/evaluation engine to
// decide what, if anything, to do with — this file only surfaces it, it
// never confronts the candidate itself.
export function recordMetric(memory, { label, value, unit, context, questionId } = {}) {
  if (!normalizeText(label) || value == null || Number.isNaN(Number(value))) return memory
  const numericValue = Number(value)
  // Dedup key is the FULL composite (label+context+value): restating the
  // exact same metric verbatim adds nothing new. A restatement with the
  // SAME label+context but a DIFFERENT value is deliberately NOT deduped
  // here -- it is new information, and is exactly what the contradiction
  // check below is watching for.
  const dedupeKey = `${normalizeText(label).toLowerCase()}|${context ? normalizeText(context).toLowerCase() : ''}|${numericValue}`
  let next = appendDeduped(memory, 'metrics', { label: normalizeText(label), value: numericValue, unit: unit ?? null, context: context ? normalizeText(context) : null, questionId: questionId ?? null }, dedupeKey)
  if (next === memory) return next // exact repeat -- nothing new recorded, no contradiction possible against itself
  if (context) {
    const ctxKey = normalizeText(context).toLowerCase()
    const conflicting = memory.metrics.filter((m) => m.context && normalizeText(m.context).toLowerCase() === ctxKey && m.value !== numericValue)
    if (conflicting.length) {
      const newEntryId = next.metrics[next.metrics.length - 1].id
      next = recordContradiction(next, {
        description: `Metric conflict for "${normalizeText(context)}": previously stated ${conflicting.map((c) => `${c.value}${c.unit ? ` ${c.unit}` : ''}`).join(', ')}, now stated ${numericValue}${unit ? ` ${unit}` : ''}.`,
        relatedIds: [...conflicting.map((c) => c.id), newEntryId],
        severity: 'medium',
        source: 'auto_metric_conflict',
      })
    }
  }
  return next
}

// -------- Contradictions --------
// Deduped on description text so the same auto-detected conflict is never
// filed twice if recordMetric happens to see the same pair again.
export function recordContradiction(memory, { description, relatedIds = [], severity = 'medium', source = 'manual' } = {}) {
  if (!normalizeText(description)) return memory
  return appendDeduped(memory, 'contradictions', { description: normalizeText(description), relatedIds, severity, source }, description)
}

// -------- Unanswered items (a topic the candidate never actually addressed) --------

export function recordUnansweredItem(memory, { topic, questionId } = {}) {
  if (!normalizeText(topic)) return memory
  return appendDeduped(memory, 'unanswered_items', { topic: normalizeText(topic), questionId: questionId ?? null, status: 'open', resolvedAt: null }, topic)
}
export function resolveUnansweredItem(memory, id) {
  const idx = memory.unanswered_items.findIndex((i) => i.id === id && i.status === 'open')
  if (idx < 0) return memory
  const items = [...memory.unanswered_items]
  items[idx] = { ...items[idx], status: 'resolved', resolvedAt: new Date().toISOString() }
  return withUpdatedTimestamp({ ...memory, unanswered_items: items })
}
export function getUnresolvedUnansweredItems(memory) {
  return cleanList(memory.unanswered_items.filter((i) => i.status === 'open'))
}

// -------- Follow-up opportunities (a thread worth probing further) --------

export function recordFollowUpOpportunity(memory, { reason, sourceQuestionId, competency } = {}) {
  if (!normalizeText(reason)) return memory
  return appendDeduped(memory, 'follow_up_opportunities', { reason: normalizeText(reason), sourceQuestionId: sourceQuestionId ?? null, competency: competency ?? null, status: 'open', resolvedAt: null }, reason)
}
// `outcome` is 'used' (the engine actually asked this follow-up) or
// 'dropped' (the engine chose not to, e.g. ran out of time) — both remove it
// from getOpenFollowUpOpportunities(), but keep the history distinguishable.
export function consumeFollowUpOpportunity(memory, id, outcome = 'used') {
  const idx = memory.follow_up_opportunities.findIndex((o) => o.id === id && o.status === 'open')
  if (idx < 0) return memory
  const items = [...memory.follow_up_opportunities]
  items[idx] = { ...items[idx], status: outcome === 'dropped' ? 'dropped' : 'used', resolvedAt: new Date().toISOString() }
  return withUpdatedTimestamp({ ...memory, follow_up_opportunities: items })
}
export function getOpenFollowUpOpportunities(memory) {
  return cleanList(memory.follow_up_opportunities.filter((o) => o.status === 'open'))
}

// -------- Candidate questions (the candidate asked the interviewer something) --------

export function recordCandidateQuestion(memory, { questionText, questionId } = {}) {
  if (!normalizeText(questionText)) return memory
  return appendDeduped(memory, 'candidate_questions', { questionText: normalizeText(questionText), questionId: questionId ?? null, status: 'unanswered', answerText: null, answeredAt: null }, questionText)
}
export function answerCandidateQuestion(memory, id, answerText) {
  const idx = memory.candidate_questions.findIndex((q) => q.id === id && q.status === 'unanswered')
  if (idx < 0) return memory
  const items = [...memory.candidate_questions]
  items[idx] = { ...items[idx], status: 'answered', answerText: normalizeText(answerText), answeredAt: new Date().toISOString() }
  return withUpdatedTimestamp({ ...memory, candidate_questions: items })
}
export function getUnansweredCandidateQuestions(memory) {
  return cleanList(memory.candidate_questions.filter((q) => q.status === 'unanswered'))
}

// -------- Prompt-ready summary --------
//
// Mirrors services/interview/role-profile.js's describeRoleProfile() pattern
// -- a compact, plain-text block the conversation engine's system prompt can
// drop straight in, so "what should I ask next" always has the running
// memory in view without re-reading the full transcript. Sections with
// nothing recorded yet are omitted entirely rather than printed empty.
export function summarizeMemory(memory) {
  if (!memory) return ''
  const lines = []
  const addList = (label, items, render) => {
    if (!items?.length) return
    lines.push(`${label}: ${items.map(render).join('; ')}`)
  }
  addList('Claims', memory.claims, (c) => c.text)
  addList('Achievements', memory.achievements, (a) => a.text)
  addList('Metrics', memory.metrics, (m) => `${m.label}=${m.value}${m.unit ? m.unit : ''}${m.context ? ` (${m.context})` : ''}`)
  addList('Projects', memory.projects, (p) => p.name)
  addList('Companies', memory.companies, (c) => c.role ? `${c.name} (${c.role})` : c.name)
  addList('Responsibilities', memory.responsibilities, (r) => r.text)
  addList('Leadership examples', memory.leadership_examples, (l) => l.text)
  addList('Strengths observed so far', memory.strengths, (s) => s.text)
  addList('Weaknesses observed so far', memory.weaknesses, (w) => w.text)
  const openContradictions = memory.contradictions
  addList('Unresolved contradictions — consider a clarifying follow-up', openContradictions, (c) => c.description)
  const openUnanswered = getUnresolvedUnansweredItems(memory)
  addList('Topics never actually answered', openUnanswered, (i) => i.topic)
  const openFollowUps = getOpenFollowUpOpportunities(memory)
  addList('Open follow-up opportunities', openFollowUps, (o) => o.reason)
  const openQuestions = getUnansweredCandidateQuestions(memory)
  addList('Candidate questions still owed an answer', openQuestions, (q) => q.questionText)
  addList('Other notable statements', memory.important_statements, (s) => s.text)
  return lines.join('\n')
}

// Read-only accessor that strips internal bookkeeping (_dedupeKey) from
// every field at once — for callers (API responses, UI, tests) that want
// the whole memory object rather than one field via the get* selectors above.
export function toPublicMemoryView(memory) {
  if (!memory) return memory
  const view = { created_at: memory.created_at, updated_at: memory.updated_at }
  for (const f of FIELDS) view[f] = cleanList(memory[f])
  return view
}
