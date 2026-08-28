#!/usr/bin/env node
// Standalone smoke test for Phase 10's adaptive interviewing/evaluation
// engine (services/interview/adaptive-engine.js). No Next.js bundler,
// Mongo, or live AI keys required -- everything here is pure and
// synchronous by design. Run with:
//   node scripts/smoke-test-adaptive-engine.mjs

import { calibrateRubricWeights, selectNextQuestionIndex, SENIORITY_WEIGHT_ADJUSTMENTS } from '../services/interview/adaptive-engine.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}
function approx(a, b, eps = 1e-9) { return Math.abs(a - b) < eps }
function sum(obj) { return Object.values(obj).reduce((a, b) => a + b, 0) }

const BASE_WEIGHTS = {
  star_method: 0.15, communication: 0.12, technical_accuracy: 0.14, completeness: 0.12,
  confidence: 0.08, structure: 0.10, business_impact: 0.10, leadership: 0.09, problem_solving: 0.10,
}

// ---- 1. calibrateRubricWeights ----
const senior = calibrateRubricWeights(BASE_WEIGHTS, 3)
assert(approx(sum(senior), 1), 'Senior (level 3) weights still sum to 1.0')
for (const k of Object.keys(BASE_WEIGHTS)) {
  assert(approx(senior[k], BASE_WEIGHTS[k]), `Senior (level 3) is a deliberate no-op for "${k}" — zero behavior change for the level the rubric was tuned for`, `${senior[k]} vs ${BASE_WEIGHTS[k]}`)
}

const junior = calibrateRubricWeights(BASE_WEIGHTS, 1)
assert(approx(sum(junior), 1), 'Entry-level (1) weights still sum to 1.0')
assert(junior.business_impact < senior.business_impact, 'Entry-level candidates are held to a lower business_impact bar than Senior', `${junior.business_impact} vs ${senior.business_impact}`)
assert(junior.leadership < senior.leadership, 'Entry-level candidates are held to a lower leadership bar than Senior')
assert(junior.star_method > senior.star_method, 'Entry-level candidates get MORE weight on STAR/communication basics than Senior')

const exec = calibrateRubricWeights(BASE_WEIGHTS, 5)
assert(approx(sum(exec), 1), 'Executive-level (5) weights still sum to 1.0')
assert(exec.business_impact > senior.business_impact, 'Executive-level candidates are held to a HIGHER business_impact bar than Senior', `${exec.business_impact} vs ${senior.business_impact}`)
assert(exec.leadership > senior.leadership, 'Executive-level candidates are held to a HIGHER leadership bar than Senior')
assert(exec.star_method < senior.star_method, 'Executive-level candidates get LESS credit for bare STAR structure than Senior — it is table stakes at that level')

const unknownLevel = calibrateRubricWeights(BASE_WEIGHTS, 99)
assert(approx(sum(unknownLevel), 1), 'An unrecognized seniority level still returns weights summing to 1.0')
for (const k of Object.keys(BASE_WEIGHTS)) assert(approx(unknownLevel[k], BASE_WEIGHTS[k]), `An unrecognized seniority level falls back to the Senior no-op for "${k}", never throws`)

const emptyWeights = calibrateRubricWeights({}, 3)
assert(Object.keys(emptyWeights).length === 0, 'Calling with an empty weights object returns an empty object rather than throwing')

// ---- 2. selectNextQuestionIndex ----
const QS = [
  { id: 'q1', difficulty: 'easy' },
  { id: 'q2', difficulty: 'medium' },
  { id: 'q3', difficulty: 'hard' },
  { id: 'q4', difficulty: 'medium' },
  { id: 'q5', difficulty: 'hard' },
]

assert(selectNextQuestionIndex({ questions: QS, askedIndices: [], recentScores: [] }) === 0, 'With no performance signal yet, preserves the original generated order (index 0 first)')
assert(selectNextQuestionIndex({ questions: QS, askedIndices: [0], recentScores: [] }) === 1, 'With no scores yet but index 0 already asked, falls through to the next original-order index')

const excelling = selectNextQuestionIndex({ questions: QS, askedIndices: [0], recentScores: [95] })
assert(QS[excelling].difficulty === 'hard', 'A candidate excelling (score 95) is escalated to a HARD remaining question next', `picked index ${excelling} (${QS[excelling].difficulty})`)

const struggling = selectNextQuestionIndex({ questions: QS, askedIndices: [0], recentScores: [30] })
assert(struggling === 1 || QS[struggling].difficulty === 'medium', 'A struggling candidate (score 30) is NOT escalated to hard — eased toward an easier/medium remaining question', `picked index ${struggling} (${QS[struggling].difficulty})`)
assert(QS[struggling].difficulty !== 'hard', 'A struggling candidate is never pushed toward a hard remaining question')

const steady = selectNextQuestionIndex({ questions: QS, askedIndices: [0, 2], recentScores: [65, 62] })
assert(QS[steady].difficulty === 'medium', 'A steady mid-range performer (scores ~63) is kept on medium-difficulty remaining questions', `picked index ${steady} (${QS[steady].difficulty})`)

// Trend only looks at the last 2 scores — one early bad score should not
// permanently sink an otherwise-recovering candidate.
const recovered = selectNextQuestionIndex({ questions: QS, askedIndices: [0], recentScores: [10, 90, 92] })
assert(QS[recovered].difficulty === 'hard', 'Only the most recent scores drive the trend — an early low score does not permanently suppress difficulty after real recovery', `picked index ${recovered} (${QS[recovered].difficulty})`)

// Never re-asks an already-asked index, and never returns an out-of-range index.
const allButOne = [0, 1, 2, 3]
const last = selectNextQuestionIndex({ questions: QS, askedIndices: allButOne, recentScores: [95] })
assert(last === 4, 'When only one question remains, it is returned regardless of difficulty match', `picked index ${last}`)

assert(selectNextQuestionIndex({ questions: QS, askedIndices: [0, 1, 2, 3, 4], recentScores: [80] }) === null, 'Returns null once every question has been asked — never loops or invents an index')
assert(selectNextQuestionIndex({ questions: [], askedIndices: [], recentScores: [] }) === null, 'An empty question list returns null rather than throwing')
assert(selectNextQuestionIndex() === null, 'Calling with no arguments at all returns null rather than throwing')

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
