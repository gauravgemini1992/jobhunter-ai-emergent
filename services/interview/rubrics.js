// v3.1.6 — Deterministic Answer Evaluation Rubrics.
// EVERY numeric score for interview answers comes from THIS file. Zero LLM.
// The LLM in intelligence.service.js only writes narrative coaching on top of
// these scores. This makes evaluations reproducible, cache-friendly, and
// prevents score-shift due to model version drift.

// Helper: clamp a raw signal to a 0-100 rubric score.
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(n)))

// Tokenisation utilities.
function _tokens(str) { return (str || '').toLowerCase().match(/[a-z][a-z0-9\-]*/g) || [] }
function _sentences(str) { return (str || '').split(/[.!?]+\s+/).map(s => s.trim()).filter(Boolean) }
function _hasAny(text, list) { const t = (text || '').toLowerCase(); return list.filter(k => t.includes(k)) }

// ---- STAR method detector ----
const STAR = {
  situation: ['when', 'while', 'at ', 'context', 'situation', 'background', 'previously', 'joined', 'inherited'],
  task:      ['task was', 'my responsibility', 'i was tasked', 'the goal was', 'needed to', 'had to', 'required to', 'my role', 'my job'],
  action:    ['i led', 'i drove', 'i owned', 'i built', 'i designed', 'i implemented', 'i decided', 'i coordinated', 'i executed', 'we shipped', 'i coached', 'i partnered', 'i negotiated'],
  result:    ['result', 'outcome', 'delivered', 'shipped', 'increased', 'reduced', 'improved', 'saved', 'grew', 'launched', 'won'],
}
export function scoreStarMethod(answer) {
  const t = (answer || '').toLowerCase()
  const found = { situation: _hasAny(t, STAR.situation), task: _hasAny(t, STAR.task), action: _hasAny(t, STAR.action), result: _hasAny(t, STAR.result) }
  const covered = Object.values(found).filter(a => a.length > 0).length
  const value = clamp(covered * 25 + (found.result.length ? 10 : 0)) // reward outcome mention
  return { value, evidence: { covered_components: covered, detected: found }, rationale: `${covered}/4 STAR components detected.` }
}

// ---- Communication ----
const FILLERS = ['um ', 'uh ', 'like ', 'you know', 'basically', 'kind of', 'sort of', 'i mean', 'literally']
export function scoreCommunication(answer) {
  const toks = _tokens(answer); const sents = _sentences(answer)
  const wc = toks.length
  const avgLen = sents.length ? wc / sents.length : 0
  const fillers = _hasAny(answer, FILLERS).length
  // Ideal answer: 90-300 words, sentence length 12-22.
  let score = 100
  if (wc < 50) score -= 40
  else if (wc < 90) score -= 20
  else if (wc > 400) score -= 20
  if (avgLen < 8) score -= 10
  else if (avgLen > 30) score -= 15
  score -= fillers * 4
  return { value: clamp(score), evidence: { word_count: wc, sentences: sents.length, avg_sentence_len: Math.round(avgLen), filler_hits: fillers }, rationale: `Word count ${wc}, ${sents.length} sentences, ${fillers} filler phrases.` }
}

// ---- Technical accuracy — expected topic coverage ----
export function scoreTechnicalAccuracy(answer, expectedTopics = []) {
  if (!Array.isArray(expectedTopics) || !expectedTopics.length) return { value: 60, evidence: { expected_topics: [], matched: [] }, rationale: 'No expected topics provided — neutral baseline.' }
  const t = (answer || '').toLowerCase()
  const matched = expectedTopics.filter(k => k && t.includes(String(k).toLowerCase()))
  const ratio = matched.length / expectedTopics.length
  return { value: clamp(ratio * 100 + (matched.length ? 10 : 0)), evidence: { expected_topics: expectedTopics, matched }, rationale: `${matched.length}/${expectedTopics.length} expected concepts referenced.` }
}

// ---- Completeness — length balance + expected coverage ----
export function scoreCompleteness(answer, expectedTopics = []) {
  const wc = _tokens(answer).length
  const cov = scoreTechnicalAccuracy(answer, expectedTopics).value
  let base = wc < 60 ? 40 : wc < 120 ? 65 : wc < 250 ? 85 : wc < 400 ? 95 : 80
  const combined = Math.round(base * 0.5 + cov * 0.5)
  return { value: clamp(combined), evidence: { word_count: wc, expected_topic_coverage: cov }, rationale: `Body length ${wc}w × topic coverage ${cov}.` }
}

// ---- Confidence — hedging vs. assertive verbs ----
const HEDGES = ['maybe', 'perhaps', 'i guess', 'i think', 'sort of', 'kind of', 'not sure', 'possibly', 'might']
const ASSERTIVES = ['i led', 'i drove', 'i owned', 'i decided', 'i executed', 'i delivered', 'i implemented', 'i shipped', 'we shipped', 'my decision', 'i built', 'i architected', 'i mentored']
export function scoreConfidence(answer) {
  const hedges = _hasAny(answer, HEDGES).length
  const assertives = _hasAny(answer, ASSERTIVES).length
  const score = 60 + (assertives * 8) - (hedges * 6)
  return { value: clamp(score), evidence: { hedges, assertives }, rationale: `${assertives} assertive markers, ${hedges} hedges.` }
}

// ---- Structure — presence of enumerative / transition markers ----
const STRUCTURE_MARKERS = ['first', 'second', 'third', 'next', 'then', 'finally', 'in summary', 'to summarise', 'because', 'therefore', 'as a result', 'for example']
export function scoreStructure(answer) {
  const hits = _hasAny(answer, STRUCTURE_MARKERS).length
  const sents = _sentences(answer).length
  const density = sents ? hits / sents : 0
  const score = 45 + hits * 8 + (density > 0.15 ? 10 : 0)
  return { value: clamp(score), evidence: { markers_found: hits, sentences: sents }, rationale: `${hits} structural transitions across ${sents} sentences.` }
}

// ---- Business impact — quantified outcomes ----
const IMPACT_REGEX = /(\b\d{1,3}(?:[.,]\d+)?\s?%|\$[\d,.]+|\b(?:usd|inr|eur|gbp)?\s?\d[\d,.]*\s?(?:k|m|bn|lakh|crore)?\b\s*(?:users|customers|revenue|savings|reduction|increase|growth|deals|clients|arr|mrr)?)/gi
const IMPACT_KEYWORDS = ['revenue', 'cost', 'saved', 'reduced', 'increased', 'grew', 'roi', 'nps', 'retention', 'conversion', 'arr', 'mrr', 'churn', 'ebitda']
export function scoreBusinessImpact(answer) {
  const nums = ((answer || '').match(IMPACT_REGEX) || []).slice(0, 12)
  const kw = _hasAny(answer, IMPACT_KEYWORDS)
  const score = 30 + nums.length * 10 + kw.length * 6
  return { value: clamp(score), evidence: { quantified_snippets: nums, impact_keywords: kw }, rationale: `${nums.length} numeric outcomes, ${kw.length} business-impact keywords.` }
}

// ---- Leadership signal ----
const LEADERSHIP = ['led', 'mentored', 'coached', 'managed', 'drove', 'owned', 'sponsored', 'delegated', 'aligned', 'unblocked', 'set direction', 'coached the team', 'built the team', 'hired', 'grew the team']
export function scoreLeadership(answer) {
  const hits = _hasAny(answer, LEADERSHIP)
  const score = 45 + hits.length * 8
  return { value: clamp(score), evidence: { leadership_markers: hits }, rationale: `${hits.length} leadership signals detected.` }
}

// ---- Problem solving ----
const PS = ['root cause', 'hypothesis', 'trade-off', 'trade off', 'evaluated options', 'analysed', 'analyzed', 'diagnosed', 'first principles', 'framework', 'metrics', 'measured', 'iterated']
export function scoreProblemSolving(answer) {
  const hits = _hasAny(answer, PS)
  const score = 45 + hits.length * 9
  return { value: clamp(score), evidence: { problem_solving_markers: hits }, rationale: `${hits.length} analytical markers detected.` }
}

// ---- Unified evaluator (deterministic) ----
import { RUBRIC_CRITERIA, DEFAULT_RUBRIC_WEIGHTS } from './config'

export function evaluateAnswerRubric({ answer, expectedTopics = [], weights = DEFAULT_RUBRIC_WEIGHTS }) {
  const scores = {
    star_method:        scoreStarMethod(answer),
    communication:      scoreCommunication(answer),
    technical_accuracy: scoreTechnicalAccuracy(answer, expectedTopics),
    completeness:       scoreCompleteness(answer, expectedTopics),
    confidence:         scoreConfidence(answer),
    structure:          scoreStructure(answer),
    business_impact:    scoreBusinessImpact(answer),
    leadership:         scoreLeadership(answer),
    problem_solving:    scoreProblemSolving(answer),
  }
  const w = weights || DEFAULT_RUBRIC_WEIGHTS
  const overall = clamp(RUBRIC_CRITERIA.reduce((acc, k) => acc + (scores[k]?.value || 0) * (w[k] || 0), 0))
  const strengths = RUBRIC_CRITERIA.filter(k => (scores[k]?.value || 0) >= 75)
  const weaknesses = RUBRIC_CRITERIA.filter(k => (scores[k]?.value || 0) < 55)
  return {
    overall_score: overall,
    scores,
    strengths_criteria: strengths,
    weaknesses_criteria: weaknesses,
    confidence_rating: overall >= 80 ? 'high' : overall >= 60 ? 'medium' : 'low',
    star_method_detected: scores.star_method.value >= 75,
    engine: 'deterministic-rubric-v1',
  }
}
