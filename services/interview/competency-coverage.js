// Interview Intelligence Rebuild (Part C, Sept 2026) — Real Competency
// Coverage Tracker. Governing directive, priority E: a session-level
// tracker that knows required / completed / partially-demonstrated /
// weakly-demonstrated / unanswered competencies and open follow-up
// opportunities -- and, critically, "does not simply mark a competency
// covered because a question was asked." Gaurav's own worked example is the
// spec: asked "Tell me about a difficult customer," the candidate gives a
// vague one-line answer -> Conflict must NOT become COVERED, it stays
// PARTIAL (or, for a genuinely thin/off-topic answer, WEAK), and stays
// eligible for a follow-up.
//
// SCOPE: this module tracks and selects COMPETENCIES. It does not generate
// question text (question-generation.service.js) and does not decide
// whether THIS turn gets a follow-up at all -- that "valuable follow-up
// from the candidate's actual answer" is priority #1 in the directive's own
// 6-tier selection order, and it is answer-analysis.service.js's
// should_follow_up/follow_up_question (evaluated fresh, inline, from the
// SAME turn) that answers it -- the orchestrator (priority F-I, not yet
// built) checks that FIRST, before ever consulting this module. This module
// answers priorities #2-#5 ("which still-insufficiently-covered competency
// is next") and signals priority #6 (nothing left -> close) by returning
// null. Open follow-up opportunities themselves are NOT re-tracked here --
// conversation-memory.js already owns that (recordFollowUpOpportunity /
// getOpenFollowUpOpportunities) -- this module only tracks per-competency
// EVIDENCE STATUS, to avoid two modules owning the same fact.
//
// EVIDENCE -> STATUS MAPPING: driven by answer-analysis.service.js's own
// evidence_quality verdict (strong|adequate|weak|absent|off_topic) --
// EVIDENCE_QUALITY_LEVELS is INLINED as a literal here, not imported from
// that file, for the same plain-node-testability reason competency-matrix.js
// inlines INTERVIEW_QUESTION_TYPES rather than importing
// interview.service.js's QUESTION_TYPES (see that file's header): importing
// answer-analysis.service.js would pull in its `@/services/ai/ai.service`
// import chain. Kept in sync by hand; the string set is small and stable.
//   strong    -> covered  (sufficient evidence -- the only status that ends probing)
//   adequate  -> partial  (Gaurav's own "vague one-liner" example lands here
//                          when there is at least SOME real content)
//   weak/absent/off_topic -> weak (thin, missing, or non-responsive evidence)
// Status is monotonic per competency (never downgrades): a competency that
// has already shown strong evidence stays covered even if a later,
// unrelated follow-up turn about it reads weaker -- once genuinely
// demonstrated, it does not become "un-demonstrated."
//
// SELECTION ORDER for "which competency next" (directive priorities #2-#5,
// collapsed into one ranked sort -- see selectNextCompetency()): among
// still-open competencies, UNANSWERED ranks ahead of PARTIAL ranks ahead of
// WEAK. This is deliberate, not the reverse: real structured interviews give
// each competency one real shot (a primary question, plus the one inline
// follow-up priority #1 already grants when warranted) and then move on to
// fresh ground to maximize breadth within a limited question budget, rather
// than repeatedly re-opening a competency that already got a genuine
// attempt and came back weak -- badgering a candidate on the same soft spot
// with a brand-new primary question is not how a fair interviewer behaves,
// and matches this codebase's existing fairness framing (see
// interviewer-persona.js's header, "never punish 'I don't know'"). JD
// relevance, then resume relevance, then the plan's own declared order,
// break remaining ties.
//
// Zero `@/`-aliased imports, zero AI calls, pure and synchronous --
// smoke-testable with plain `node`
// (scripts/smoke-test-competency-coverage.mjs).
import { wordMatch } from './competency-matrix.js'

// Mirrors answer-analysis.service.js's EVIDENCE_QUALITY_LEVELS literally (see header).
export const EVIDENCE_QUALITY_LEVELS = ['strong', 'adequate', 'weak', 'absent', 'off_topic']

export const COVERAGE_STATUSES = ['unanswered', 'weak', 'partial', 'covered']
const STATUS_RANK = { unanswered: 0, weak: 1, partial: 2, covered: 3 }
const EVIDENCE_TO_STATUS = { strong: 'covered', adequate: 'partial', weak: 'weak', absent: 'weak', off_topic: 'weak' }
// Used only for the informational best_evidence_quality field (never gates
// status directly) -- an explicit ranking so "best seen so far" is
// well-defined even across non-linear evidence_quality sequences.
const EVIDENCE_RANK = { strong: 4, adequate: 3, weak: 2, absent: 1, off_topic: 0 }

function pickBestEvidenceQuality(current, incoming) {
  if (!EVIDENCE_QUALITY_LEVELS.includes(incoming)) return current
  if (!EVIDENCE_QUALITY_LEVELS.includes(current)) return incoming
  return EVIDENCE_RANK[incoming] > EVIDENCE_RANK[current] ? incoming : current
}

/**
 * Initializes a coverage tracker from a resolved competency list (e.g.
 * resolveCompetencyPlan({...}).competencies from competency-matrix.js).
 * Every competency starts 'unanswered' -- nothing is ever pre-marked
 * covered just because it exists in the plan.
 */
export function createCoverageTracker({ competencies } = {}) {
  const items = {}
  const order = []
  for (const c of Array.isArray(competencies) ? competencies : []) {
    if (!c?.id || items[c.id]) continue // de-dupe defensively; first occurrence wins
    items[c.id] = {
      id: c.id,
      label: c.label || c.id,
      status: 'unanswered',
      best_evidence_quality: null,
      turns: [], // [{questionId, evidence_quality, isFollowUp, at}]
    }
    order.push(c.id)
  }
  return { items, order, createdAt: new Date().toISOString() }
}

/**
 * Records one turn's evidence against a competency. Never throws; an
 * unrecognized competencyId (not in this tracker) or a missing/invalid
 * evidenceQuality is a safe no-op that returns the tracker unchanged --
 * matching this codebase's established "never block the interview on a
 * malformed signal" discipline.
 */
export function recordCoverageTurn(tracker, { competencyId, questionId, evidenceQuality, isFollowUp = false } = {}) {
  if (!tracker || !competencyId || !tracker.items?.[competencyId]) return tracker
  const item = tracker.items[competencyId]
  const mapped = EVIDENCE_TO_STATUS[evidenceQuality]
  const nextStatus = mapped && STATUS_RANK[mapped] > STATUS_RANK[item.status] ? mapped : item.status
  const nextItem = {
    ...item,
    status: nextStatus,
    best_evidence_quality: pickBestEvidenceQuality(item.best_evidence_quality, evidenceQuality),
    turns: [...item.turns, { questionId: questionId || null, evidence_quality: EVIDENCE_QUALITY_LEVELS.includes(evidenceQuality) ? evidenceQuality : null, isFollowUp: !!isFollowUp, at: new Date().toISOString() }],
  }
  return { ...tracker, items: { ...tracker.items, [competencyId]: nextItem } }
}

export function getCoverageItem(tracker, competencyId) {
  return tracker?.items?.[competencyId] || null
}

export function isCompetencyCovered(tracker, competencyId) {
  return getCoverageItem(tracker, competencyId)?.status === 'covered'
}

// Relevance scoring against free text (a JD or a resume) -- real
// word-boundary keyword overlap, not a bag-of-characters substring check
// (see competency-matrix.js's wordMatch(), reused here directly rather than
// re-implemented). Deliberately simple: counts how many of the
// competency's own meaningful words (label + description, 4+ letters, to
// skip stopword-ish noise like "the"/"and") appear in the text. This is a
// relevance SIGNAL for breaking ties among still-open competencies, not a
// claim of deep semantic understanding -- the actual question TEXT
// generation (question-generation.service.js) is what really grounds a
// question in JD/resume content; this only influences WHICH competency get
// asked about sooner.
function relevanceScore(competency, text) {
  if (!text || !competency) return 0
  const hay = String(text)
  const words = `${competency.label || ''} ${competency.description || ''}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3)
  const uniqueWords = [...new Set(words)]
  let score = 0
  for (const w of uniqueWords) { if (wordMatch(hay, w)) score++ }
  return score
}

/**
 * Selects the single next competency to target, per the directive's
 * priorities #2-#5 (an in-progress "valuable follow-up" is priority #1 and
 * is decided by the caller BEFORE this is ever consulted -- see this file's
 * header). Returns null when nothing still needs coverage (priority #6:
 * time to close).
 *
 * @param {object} tracker
 * @param {string[]} [excludeIds] - competencies to skip entirely (e.g. one currently mid-follow-up)
 * @param {string} [jobDescription]
 * @param {string} [resumeText]
 */
export function selectNextCompetency({ tracker, excludeIds = [], jobDescription, resumeText } = {}) {
  if (!tracker || !Array.isArray(tracker.order)) return null
  const exclude = new Set(excludeIds || [])
  const candidates = tracker.order
    .map((id, planOrder) => ({ item: tracker.items[id], planOrder }))
    .filter(({ item }) => item && item.status !== 'covered' && !exclude.has(item.id))
  if (!candidates.length) return null

  const STATUS_URGENCY = { unanswered: 0, partial: 1, weak: 2 }
  const ranked = candidates
    .map(({ item, planOrder }) => ({
      item,
      urgency: STATUS_URGENCY[item.status] ?? 3,
      jdScore: relevanceScore(item, jobDescription),
      resumeScore: relevanceScore(item, resumeText),
      planOrder,
    }))
    .sort((a, b) => a.urgency - b.urgency || b.jdScore - a.jdScore || b.resumeScore - a.resumeScore || a.planOrder - b.planOrder)

  return ranked[0].item
}

/** Aggregate counts, for progress UI / telemetry / prompt grounding. */
export function summarizeCoverage(tracker) {
  const items = tracker?.items ? Object.values(tracker.items) : []
  const counts = { unanswered: 0, weak: 0, partial: 0, covered: 0 }
  for (const it of items) { if (counts[it.status] !== undefined) counts[it.status]++ }
  const total = items.length
  return { total, ...counts, percent_covered: total ? Math.round((counts.covered / total) * 100) : 0 }
}

// True once nothing remains that selectNextCompetency() would offer --
// i.e. the natural, coverage-driven signal to move toward closing, distinct
// from (and layered under) any separate question-count/time budget the
// caller may also enforce.
export function isCoverageComplete(tracker) {
  return selectNextCompetency({ tracker }) === null
}

// Prompt-ready / log-ready summary, mirroring competency-matrix.js's
// describeCompetencyPlan() and conversation-memory.js's summarizeMemory().
export function describeCoverage(tracker) {
  const s = summarizeCoverage(tracker)
  if (!s.total) return ''
  const items = tracker?.items ? Object.values(tracker.items) : []
  const lines = [
    `Competency coverage: ${s.covered}/${s.total} covered (${s.percent_covered}%), ${s.partial} partial, ${s.weak} weak, ${s.unanswered} not yet asked.`,
    ...items.filter((it) => it.status !== 'unanswered').map((it) => `- ${it.label}: ${it.status}${it.best_evidence_quality ? ` (best evidence: ${it.best_evidence_quality})` : ''}`),
  ]
  return lines.join('\n')
}

// Small, non-sensitive view safe to hand to a client for a progress
// indicator -- never includes evidence text/notes (those live in
// conversation-memory, not here, and are never client-facing during a live
// session per this codebase's existing scoring/UX separation).
export function toPublicCoverageView(tracker) {
  const s = summarizeCoverage(tracker)
  return {
    total: s.total,
    covered: s.covered,
    partial: s.partial,
    weak: s.weak,
    unanswered: s.unanswered,
    percent_covered: s.percent_covered,
  }
}
