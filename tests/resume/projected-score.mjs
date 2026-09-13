#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — STEP E regression
// suite for services/ats/engine/project-score.js, directive §9's central
// requirement: a real, non-fabricated, reproducible projected-score
// recalculation (never an LLM guess, never a hardcoded fallback number).
//
// Registered as test:projected-score with the @/-alias loader because
// project-score.js *can* dynamically import an @/-aliased module
// (semantic.service.js -> @/services/ai/embeddings.service) when a JD is
// given and includeSemanticBlend isn't disabled -- this sandbox has no
// OpenAI credentials, so part of what's being proven here is that the
// fallback degrades gracefully to the pure deterministic score instead of
// throwing or silently fabricating a semantic number.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/resume/projected-score.mjs

import { projectScore } from '../../services/ats/engine/project-score.js'

let failures = 0
async function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const WEAK_RESUME = `
Summary
Backend engineer.

Experience
Backend Engineer, Acme Inc, 2020 - present
- Worked on the checkout flow
`

const STRONGER_RESUME = `
Summary
Backend engineer with 6 years of experience building high-throughput payment systems.

Experience
Backend Engineer, Acme Inc, 2020 - present
- Led the redesign of the checkout flow using Python and AWS, reducing latency by 30% and processing 2M+ transactions monthly
- Owned the Kafka-based event pipeline powering real-time fraud detection
- Mentored 3 junior engineers and drove adoption of PostgreSQL for the new billing service
`

const JD_TEXT = `Senior Backend Engineer
Required Qualifications:
- 5+ years of backend experience
- Strong Python and AWS experience
- Experience with Kafka
Preferred Qualifications:
- Experience with PostgreSQL
`

async function run() {
  // ============== item 1: missing-params guard ==============
  try {
    await projectScore({ originalResumeText: '', proposedResumeText: STRONGER_RESUME })
    await assert(false, 'item 1a: rejects an empty originalResumeText')
  } catch (e) { await assert(e.code === 'ORIGINAL_TEXT_REQUIRED', 'item 1a: rejects an empty originalResumeText', e.code) }
  try {
    await projectScore({ originalResumeText: WEAK_RESUME, proposedResumeText: '   ' })
    await assert(false, 'item 1b: rejects a blank proposedResumeText')
  } catch (e) { await assert(e.code === 'PROPOSED_TEXT_REQUIRED', 'item 1b: rejects a blank proposedResumeText', e.code) }

  // ============== item 2: pure deterministic re-score (no JD) ==============
  const noJd = await projectScore({ originalResumeText: WEAK_RESUME, proposedResumeText: STRONGER_RESUME, jobDescription: null })
  await assert(typeof noJd.original_overall === 'number' && typeof noJd.projected_overall === 'number', 'item 2a: returns numeric original/projected scores even with no JD (formatting/achievements-only scoring still applies)', JSON.stringify(noJd))
  await assert(noJd.projected_overall > noJd.original_overall, 'item 2b: a resume with quantified, detailed bullets scores higher than a threadbare one, on the real engine, not a guess', `${noJd.original_overall} -> ${noJd.projected_overall}`)
  await assert(noJd.delta === Number((noJd.projected_overall - noJd.original_overall).toFixed(2)), 'item 2c: delta is exactly projected minus original, arithmetic, not invented', String(noJd.delta))
  await assert(noJd.is_projected === true, 'item 2d: response is explicitly labeled is_projected (never presentable as a final saved score)')
  await assert(noJd.disclaimer.toUpperCase().includes('PROJECTED'), 'item 2e: disclaimer text says PROJECTED — not guaranteed, per directive §9', noJd.disclaimer)

  // ============== item 3: reproducibility (directive §9: "must be reproducible from the actual proposed resume content") ==============
  const runA = await projectScore({ originalResumeText: WEAK_RESUME, proposedResumeText: STRONGER_RESUME, jobDescription: null })
  const runB = await projectScore({ originalResumeText: WEAK_RESUME, proposedResumeText: STRONGER_RESUME, jobDescription: null })
  await assert(runA.original_overall === runB.original_overall && runA.projected_overall === runB.projected_overall, 'item 3a: identical inputs produce an identical score every time (deterministic, no randomness, no cache drift)', `${JSON.stringify(runA)} vs ${JSON.stringify(runB)}`)

  // ============== item 4: category-level deltas only list what actually changed ==============
  await assert(Object.keys(noJd.category_deltas).length > 0, 'item 4a: at least one per-category delta is reported for a meaningfully different resume', JSON.stringify(noJd.category_deltas))
  await assert(Object.values(noJd.category_deltas).every(c => c.delta === Number((c.after - c.before).toFixed(2))), 'item 4b: every reported category delta is real subtraction, not a guessed number', JSON.stringify(noJd.category_deltas))
  const identical = await projectScore({ originalResumeText: STRONGER_RESUME, proposedResumeText: STRONGER_RESUME, jobDescription: null })
  await assert(Object.keys(identical.category_deltas).length === 0, 'item 4c: proposing the exact same text back reports zero category deltas (nothing invented where nothing changed)', JSON.stringify(identical.category_deltas))
  await assert(identical.delta === 0, 'item 4d: identical text has an exact zero overall delta', String(identical.delta))

  // ============== item 5: with a JD, semantic blend degrades gracefully instead of crashing or fabricating ==============
  let withJd
  try {
    withJd = await projectScore({ originalResumeText: WEAK_RESUME, proposedResumeText: STRONGER_RESUME, jobDescription: JD_TEXT, resumeMeta: { job_title: 'Senior Backend Engineer', skills: [] }, includeSemanticBlend: true })
    await assert(true, 'item 5a: including the semantic blend with a real JD does not throw, even with no live AI credentials in this environment')
  } catch (e) {
    await assert(false, 'item 5a: including the semantic blend with a real JD does not throw, even with no live AI credentials in this environment', e.message)
    withJd = null
  }
  if (withJd) {
    await assert(typeof withJd.projected_overall === 'number' && withJd.projected_overall >= 0 && withJd.projected_overall <= 100, 'item 5b: even in the degraded (no-embeddings) path, the result is a valid 0-100 score, never null/NaN', String(withJd.projected_overall))
    await assert(withJd.projected_overall > withJd.original_overall, 'item 5c: the stronger resume still scores higher against the JD than the weak one')
  }

  // ============== item 6: pure engine-only mode never touches the semantic path at all ==============
  const pureOnly = await projectScore({ originalResumeText: WEAK_RESUME, proposedResumeText: STRONGER_RESUME, jobDescription: JD_TEXT, includeSemanticBlend: false })
  await assert(typeof pureOnly.projected_overall === 'number', 'item 6a: includeSemanticBlend:false still returns a valid pure-engine score with a JD present', String(pureOnly.projected_overall))

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll projected-score (STEP E) assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
