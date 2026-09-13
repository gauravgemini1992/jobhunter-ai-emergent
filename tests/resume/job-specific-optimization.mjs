#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — functional
// regression suite for the directive's §30 items covering JD analysis,
// resume analysis, gap detection, and matched/partial/missing/unclear
// classification with real, non-fabricated recommendations (§3, §4, §5, §6,
// §7). Built incrementally across STEPs B/C/D of this phase; see the header
// comment above each section for which directive step it proves.
//
// Pure-function coverage only (parser.js / analyzers.js / gap-tiers.js have
// no `@/`-aliased imports and no I/O), matching the existing house pattern
// established by scripts/smoke-test-gap-intelligence.mjs. The AI-dependent
// half of gap-intelligence.service.js (classifyFabricationRisk) and any
// route/DB-backed behavior are exercised separately where noted.
//
// Run with: node tests/resume/job-specific-optimization.mjs

import { parseJobDescription } from '../../services/ats/engine/parser.js'
import { analyzeSkills } from '../../services/ats/engine/analyzers.js'
import { mergeDeterministicTiers, fallbackClassify, statusForTier, decorateGap } from '../../services/resume/gap-tiers.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const JD_TEXT = `Senior Backend Engineer

Required Qualifications:
- 5+ years of backend experience
- Strong Python and AWS experience
- Experience with Kafka

Preferred Qualifications:
- Experience with PostgreSQL
- Terraform experience is a bonus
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

// ============== STEP B — Item 1: JD analysis separates required/preferred ==============
const jd = parseJobDescription(JD_TEXT)
const pythonTier = jd.dict_skills.find(s => s.canon === 'Python')?.tier
const postgresTier = jd.dict_skills.find(s => s.canon === 'PostgreSQL')?.tier
assert(pythonTier === 'required', 'item 1a: parser tiers a required-block skill (Python) as required', pythonTier)
assert(postgresTier === 'preferred', 'item 1b: parser tiers a preferred-block skill (PostgreSQL) as preferred', postgresTier)

// ============== STEP B — Item 2: resume analysis / Item 3: current score inputs ==============
const skillResult = analyzeSkills({ resumeText: RESUME_TEXT, jd })
assert(typeof skillResult.value === 'number', 'item 2a: skill-match analyzer produces a numeric score (reused, not re-derived)', String(skillResult.value))
assert(skillResult.detail.skill_importance && skillResult.detail.skill_importance.Python === 'required', 'item 2b: analyzeSkills carries the JD importance tier through to detail.skill_importance (STEP B wiring)', JSON.stringify(skillResult.detail.skill_importance))
assert(skillResult.detail.skill_importance.PostgreSQL === 'preferred', 'item 2c: preferred skills are tagged preferred, not required, in skill_importance', JSON.stringify(skillResult.detail.skill_importance))

// ============== STEP B — Item 4/5: gap detection + matched/partial/missing/unclear ==============
const { gaps, stillUnresolved, importanceBySkill } = mergeDeterministicTiers({
  skillResult,
  semanticMatches: [],
})
const bySkill = Object.fromEntries(gaps.map(g => [g.skill, g]))

assert(bySkill.Python?.status === 'MATCHED', 'item 5a: a strongly-evidenced required skill (Python) gets status MATCHED', bySkill.Python?.status)
assert(bySkill.Python?.importance === 'required', 'item 5b: Python carries importance=required end to end', bySkill.Python?.importance)
assert(bySkill.AWS?.status === 'PARTIAL', 'item 5c: a weakly-evidenced skill (AWS) gets status PARTIAL, not MATCHED or MISSING', bySkill.AWS?.status)
assert(stillUnresolved.includes('Kafka'), 'item 5d: Kafka (required, genuinely missing, no semantic match) is left for the AI fabrication-risk step', JSON.stringify(stillUnresolved))
assert(importanceBySkill.Kafka === 'required', 'item 5e: importanceBySkill correctly marks the unresolved required skill', importanceBySkill.Kafka)

// Directive §5 explicitly forbids inventing a number for status/impact — every
// gap's status must be MECHANICALLY DERIVED from its evidence tier, never a
// free-standing guess. Prove the derivation is total and consistent.
const STATUS_BY_TIER_EXPECTED = { already_present: 'MATCHED', present_but_weak: 'PARTIAL', other_experience_evidence: 'PARTIAL', transferable: 'PARTIAL', genuinely_missing: 'MISSING', would_fabricate: 'MISSING' }
for (const [tier, expected] of Object.entries(STATUS_BY_TIER_EXPECTED)) {
  assert(statusForTier(tier) === expected, `item 5f: statusForTier('${tier}') === '${expected}'`, statusForTier(tier))
}
assert(statusForTier('genuinely_missing', { unclear: true }) === 'UNCLEAR', 'item 5g: the unclear override reports UNCLEAR regardless of the underlying tier', statusForTier('genuinely_missing', { unclear: true }))

// fallbackClassify (AI unavailable) must mark every gap UNCLEAR, not MISSING —
// "we could not judge this" is a different, honest claim from "this is missing".
const unclearGaps = fallbackClassify(['Kafka'], importanceBySkill)
assert(unclearGaps[0].status === 'UNCLEAR', 'item 5h: fallbackClassify (AI unavailable) reports UNCLEAR, never a confident MISSING', unclearGaps[0].status)
assert(unclearGaps[0].tier === 'genuinely_missing', 'item 5i: fallbackClassify still keeps the conservative genuinely_missing TIER for the no-fabrication guardrail, even though the display STATUS is UNCLEAR', unclearGaps[0].tier)

// ============== STEP B/C — Item 6: real recommendations, never fabricated ==============
assert(bySkill.Python?.recommendation === null, 'item 6a: an already-MATCHED gap gets no recommendation — nothing to fix', JSON.stringify(bySkill.Python?.recommendation))
assert(bySkill.AWS?.recommendation?.title, 'item 6b: a PARTIAL gap (AWS) gets a real recommendation object', JSON.stringify(bySkill.AWS?.recommendation))
assert(bySkill.AWS?.recommendation?.section === 'skills|experience', 'item 6c: the recommendation.section is one applyRecommendation() can route (skills|experience)', bySkill.AWS?.recommendation?.section)
assert(bySkill.AWS?.recommendation?.estimated_gain === undefined, 'item 6d: no recommendation ever carries a fabricated estimated_gain number — the real delta only ever comes from re-running the engine (STEP E)', String(bySkill.AWS?.recommendation?.estimated_gain))

const wouldFabricate = decorateGap({ skill: 'Kubernetes', tier: 'would_fabricate', evidence: ['No honest way to phrase this.'], confidence: 0.7, fabrication_risk: true }, { Kubernetes: 'required' })
assert(wouldFabricate.status === 'MISSING', 'item 7a: a would_fabricate gap still reports status MISSING (display), while...', wouldFabricate.status)
assert(wouldFabricate.recommendation.fix.toLowerCase().includes('cannot safely add'), 'item 7b: ...its recommendation literally says "Cannot safely add this claim" per directive §7, never inventing a rewrite', wouldFabricate.recommendation.fix)
assert(wouldFabricate.recommendation.title.toLowerCase().includes('cannot safely add'), 'item 7c: the recommendation title also makes the refusal explicit, not just the fix text', wouldFabricate.recommendation.title)

const genuinelyMissingRequired = decorateGap({ skill: 'Kafka', tier: 'genuinely_missing', evidence: ['No evidence found.'], confidence: 0.5 }, { Kafka: 'required' })
assert(genuinelyMissingRequired.recommendation.fix.toUpperCase().includes('NOT FOUND IN RESUME'), 'item 7d: a genuinely-missing REQUIRED gap\'s fix explicitly says NOT FOUND IN RESUME per directive §6, rather than suggesting invented wording', genuinelyMissingRequired.recommendation.fix)
assert(genuinelyMissingRequired.recommendation.priority === 'high', 'item 7e: a genuinely-missing REQUIRED gap is prioritized high', genuinelyMissingRequired.recommendation.priority)
const genuinelyMissingPreferred = decorateGap({ skill: 'Terraform', tier: 'genuinely_missing', evidence: ['No evidence found.'], confidence: 0.5 }, { Terraform: 'preferred' })
assert(genuinelyMissingPreferred.recommendation.priority === 'medium', 'item 7f: the same tier for a PREFERRED (not required) skill is prioritized lower — "do not treat every keyword equally"', genuinelyMissingPreferred.recommendation.priority)

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll job-specific-optimization (STEP B) assertions passed.')
