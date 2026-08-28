#!/usr/bin/env node
// Standalone smoke test for the deterministic half of Phase 6's Gap
// Intelligence service (services/resume/gap-intelligence.service.js's
// mergeDeterministicTiers). No Next.js bundler, Mongo, or live API keys
// required -- it composes Phase 5's pure analyzeSkills/parseJobDescription
// output with a stubbed semantic-match array, exactly the shape
// gap-intelligence.service.js produces internally before it ever needs to
// call the AI-dependent fabrication-risk step (that step, and the service's
// top-level `analyze()`, need a live DB + AI provider and are not covered
// here -- same limitation the project has accepted for narrator.js and
// generateCoverLetter since Phase 3/5). Run with:
//   node scripts/smoke-test-gap-intelligence.mjs

import { parseJobDescription } from '../services/ats/engine/parser.js'
import { analyzeSkills } from '../services/ats/engine/analyzers.js'
import { mergeDeterministicTiers } from '../services/resume/gap-tiers.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const JD_TEXT = `Senior Backend Engineer

Required Qualifications:
- 5+ years of backend experience
- Strong Python and AWS experience
- Experience with PostgreSQL
- Experience with Kafka
`

const RESUME_TEXT = `
Summary
Backend engineer with 6 years of experience.

Experience
Senior Backend Engineer, Acme Inc, 2020 - present
- Built Python services using Python for the checkout flow
- Used Python extensively across three major services
- Deployed to AWS once during a migration project
- Stored session data in MongoDB
`

const jd = parseJobDescription(JD_TEXT)
const skillResult = analyzeSkills({ resumeText: RESUME_TEXT, jd })

// Sanity: confirm the Phase 5 tiers this test depends on look as expected
// before layering Phase 6 logic on top.
assert(skillResult.detail.matched_strong.includes('Python'), 'setup: Python is matched_strong (Phase 5 tier)', JSON.stringify(skillResult.detail.matched_strong))
assert(skillResult.detail.matched_weak.includes('AWS'), 'setup: AWS is matched_weak (Phase 5 tier)', JSON.stringify(skillResult.detail.matched_weak))
assert(skillResult.detail.transferable.includes('PostgreSQL'), 'setup: PostgreSQL is transferable via MongoDB (Phase 5 tier)', JSON.stringify(skillResult.detail.transferable))
assert(skillResult.detail.genuinely_missing.includes('Kafka'), 'setup: Kafka is genuinely_missing before semantic/AI resolution (Phase 5 tier)', JSON.stringify(skillResult.detail.genuinely_missing))

// ---- Phase 6: merge in a stubbed semantic match (as semantic.service.js's
// matchSkills would produce for a genuinely-missing skill that's actually
// semantically close to something else on the resume, even though nothing
// in the resume shares Kafka's dictionary category so Phase 5's same-category
// "transferable" check alone wouldn't have caught it). ----
const { gaps, stillUnresolved } = mergeDeterministicTiers({
  skillResult,
  semanticMatches: [{ jd_skill: 'Kafka', resume_skill: 'checkout flow event processing', similarity: 0.74, tier: 'related' }],
})

const byTier = Object.fromEntries(['already_present', 'present_but_weak', 'transferable', 'other_experience_evidence'].map(t => [t, gaps.filter(g => g.tier === t).map(g => g.skill)]))

assert(byTier.already_present.includes('Python'), 'Python correctly promoted to already_present tier', JSON.stringify(byTier.already_present))
assert(byTier.present_but_weak.includes('AWS'), 'AWS correctly classified as present_but_weak', JSON.stringify(byTier.present_but_weak))
assert(byTier.transferable.includes('PostgreSQL'), 'PostgreSQL correctly classified as transferable', JSON.stringify(byTier.transferable))
assert(byTier.other_experience_evidence.includes('Kafka'), 'Kafka (resolved via the stubbed semantic match) correctly classified as other_experience_evidence, not left as a flat miss', JSON.stringify(byTier.other_experience_evidence))
assert(stillUnresolved.length === 0, 'no skills left unresolved once every genuinely_missing skill has a semantic match', JSON.stringify(stillUnresolved))
assert(gaps.every(g => g.evidence && g.evidence.length > 0), 'every classified gap carries at least one evidence string (explainability requirement)', JSON.stringify(gaps.filter(g => !g.evidence?.length)))

// ---- No semantic matches at all: everything genuinely_missing should stay unresolved for the AI step ----
const noSemantic = mergeDeterministicTiers({ skillResult, semanticMatches: [] })
assert(noSemantic.stillUnresolved.includes('Kafka'), 'with no semantic match available, Kafka is left for the AI fabrication-risk judgment rather than silently classified', JSON.stringify(noSemantic.stillUnresolved))
assert(noSemantic.gaps.every(g => g.tier !== 'genuinely_missing' && g.tier !== 'would_fabricate'), 'mergeDeterministicTiers never itself assigns genuinely_missing/would_fabricate -- that split is only made by the AI judgment step downstream', JSON.stringify(noSemantic.gaps.map(g => g.tier)))

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll gap-intelligence smoke assertions passed.')
