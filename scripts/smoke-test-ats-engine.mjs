#!/usr/bin/env node
// Standalone smoke test for the Phase 5 ATS engine changes
// (services/ats/engine/{parser,analyzers}.js) — no Next.js bundler, Mongo, or
// live API keys required, since these are pure functions with no @ aliasing
// and no I/O. Run with:
//   node scripts/smoke-test-ats-engine.mjs
//
// This is a stopgap, not a replacement for a real test framework (Phase 1
// audit confirmed none exists yet — that's Phase 14's job). It exists so the
// Phase 5 scoring changes have *some* automated check instead of "trust the
// code review," matching the pattern established in
// scripts/smoke-test-ai-routing.mjs (Phase 3).

import { parseJobDescription, splitHintLines } from '../services/ats/engine/parser.js'
import { analyzeSkills, analyzeResponsibilities, analyzeSeniorityAlignment, analyzeIndustryRelevance } from '../services/ats/engine/analyzers.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const JD_TEXT = `Senior Backend Engineer

Responsibilities:
- Design and own backend services for our payments platform
- Mentor junior engineers and review code
- Partner with product on roadmap planning

Required Qualifications:
- 5+ years of backend experience
- Strong Python and AWS experience
- Experience with PostgreSQL

Preferred:
- Experience with Kubernetes
- Familiarity with Kafka
`

// ---- 1. parseJobDescription: regression test for the required/preferred/
// responsibilities hint-extraction bug (previously captured empty strings
// for any header that put its list on subsequent lines, which is the
// overwhelmingly common JD shape). ----
const jd = parseJobDescription(JD_TEXT)
assert(jd.required_hint.includes('5+ years of backend experience'), 'required_hint captures the full multi-line block, not just the header line', jd.required_hint)
assert(jd.preferred_hint.includes('Kubernetes'), 'preferred_hint captures its multi-line block', jd.preferred_hint)
assert(jd.responsibilities_hint.includes('Mentor junior engineers'), 'responsibilities_hint captures its multi-line block', jd.responsibilities_hint)

const respLines = splitHintLines(jd.responsibilities_hint)
assert(respLines.length === 3, 'responsibilities_hint splits into 3 discrete duty statements', JSON.stringify(respLines))

const pythonSkill = jd.dict_skills.find(s => s.canon === 'Python')
const k8sSkill = jd.dict_skills.find(s => s.canon === 'Kubernetes')
assert(pythonSkill?.tier === 'required', 'Python (in the Required block) is tiered "required"', JSON.stringify(pythonSkill))
assert(k8sSkill?.tier === 'preferred', 'Kubernetes (in the Preferred block) is tiered "preferred"', JSON.stringify(k8sSkill))

// ---- 2. analyzeSkills: tiered gap classification ----
// Resume: strong Python evidence (3x), AWS mentioned once, has React/Vue
// (framework category, same as the missing "Django" the JD doesn't ask for
// here) but no Postgres and no directly-named transferable category match
// for Kafka (ml/devops-adjacent) -- and genuinely nothing for the rest.
const RESUME_TEXT = `
Summary
Backend engineer with 6 years of experience.

Experience
Senior Backend Engineer, Acme Inc, 2020 - present
- Built Python services using Python for the checkout flow
- Used Python extensively across three major services
- Deployed to AWS once during a migration project
- Built the frontend in React
- Stored session data in MongoDB
`
const skillResult = analyzeSkills({ resumeText: RESUME_TEXT, jd })
assert(skillResult.detail.matched_strong.includes('Python'), 'Python (mentioned 3x) classified as matched_strong', JSON.stringify(skillResult.detail.matched_strong))
assert(skillResult.detail.matched_weak.includes('AWS'), 'AWS (mentioned once) classified as matched_weak', JSON.stringify(skillResult.detail.matched_weak))
// PostgreSQL is required and absent, but the resume has MongoDB (same
// "database" category) -- so it should land in "transferable" (same-category
// evidence), not the harsher "genuinely_missing" bucket. Kubernetes/Kafka
// (preferred, devops/ml category) have no same-category resume evidence at
// all, so those ARE genuinely missing.
assert(skillResult.detail.transferable.includes('PostgreSQL'), 'PostgreSQL (missing, but MongoDB gives same-category evidence) classified as transferable, not a flat miss', JSON.stringify(skillResult.detail.transferable))
assert(skillResult.detail.genuinely_missing.includes('Kubernetes') && skillResult.detail.genuinely_missing.includes('Kafka'), 'Kubernetes/Kafka (no related-category evidence at all) classified as genuinely_missing', JSON.stringify(skillResult.detail.genuinely_missing))
assert(skillResult.detail.required_missing.includes('PostgreSQL'), 'PostgreSQL is still correctly flagged as required-and-missing even though it is also "transferable"', JSON.stringify(skillResult.detail.required_missing))
assert(!skillResult.detail.required_missing.includes('Kubernetes'), 'Kubernetes (preferred, not required) is not in required_missing even though missing', JSON.stringify(skillResult.detail.required_missing))
assert(typeof skillResult.value === 'number' && skillResult.value >= 0 && skillResult.value <= 100, 'skill_match value is a valid 0-100 score', String(skillResult.value))

// ---- 3. analyzeResponsibilities ----
const respResult = analyzeResponsibilities({ resumeText: RESUME_TEXT, jd })
assert(respResult.signals.responsibilities_found === 3, 'responsibilities analyzer found all 3 JD duty statements', JSON.stringify(respResult.signals))
assert(respResult.signals.uncovered_count >= 1, 'at least one responsibility (mentoring/roadmap — not in this resume) is correctly uncovered', JSON.stringify(respResult.signals))

// No JD responsibilities section at all -> neutral score, not a crash.
const noRespJd = parseJobDescription('We are hiring a person who is nice.')
const neutralResp = analyzeResponsibilities({ resumeText: RESUME_TEXT, jd: noRespJd })
assert(neutralResp.value === 60 && neutralResp.confidence === 0.3, 'no-responsibilities-section JD falls back to a neutral, low-confidence score', JSON.stringify(neutralResp.signals))

// ---- 4. analyzeSeniorityAlignment ----
const seniorityResult = analyzeSeniorityAlignment({ resumeText: RESUME_TEXT, jd, sectionsIdx: { experience: RESUME_TEXT } })
assert(seniorityResult.signals.jd_level === 3, 'JD ("Senior Backend Engineer") classified as Senior (level 3)', JSON.stringify(seniorityResult.signals))
assert(seniorityResult.signals.candidate_level === 3, 'candidate ("Senior Backend Engineer" title on resume) classified as Senior (level 3)', JSON.stringify(seniorityResult.signals))
assert(seniorityResult.value === 100, 'exact seniority match scores 100', String(seniorityResult.value))

const juniorResumeText = 'Summary\nJunior developer.\n\nExperience\nIntern, Acme, 2024 - present\n- Helped with small tasks'
const mismatchResult = analyzeSeniorityAlignment({ resumeText: juniorResumeText, jd, sectionsIdx: {} })
assert(mismatchResult.signals.candidate_level === 1, 'intern-level resume classified as level 1', JSON.stringify(mismatchResult.signals))
assert(mismatchResult.value < seniorityResult.value, 'a level-1-vs-level-3 mismatch scores lower than an exact match', `${mismatchResult.value} vs ${seniorityResult.value}`)

// ---- 5. analyzeIndustryRelevance ----
const fintechJdText = 'We are a fintech company building payments and underwriting infrastructure. You will work on compliance, KYC, AML, risk management, banking, trading, and fraud detection for our lending platform.'
const fintechJd = parseJobDescription(fintechJdText)
const fintechResumeMatch = analyzeIndustryRelevance({ resumeText: 'Built a payments and underwriting platform, implemented compliance, KYC, AML, risk management, banking, trading, and fraud detection for a lending product.', jd: fintechJd })
assert(fintechResumeMatch.signals.industry_classified === true && fintechResumeMatch.signals.classified_industry === 'Fintech / Financial Services', 'a fintech-heavy JD is correctly classified as Fintech / Financial Services', JSON.stringify(fintechResumeMatch.signals))
assert(fintechResumeMatch.value >= 60, 'a resume using matching fintech vocabulary scores well against a fintech JD', String(fintechResumeMatch.value))

const fintechResumeMismatch = analyzeIndustryRelevance({ resumeText: 'Built a mobile game with matchmaking and live ops features.', jd: fintechJd })
assert(fintechResumeMismatch.value < fintechResumeMatch.value, 'a resume using unrelated (gaming) vocabulary scores lower against the same fintech JD', `${fintechResumeMismatch.value} vs ${fintechResumeMatch.value}`)

const genericJd = parseJobDescription('We need someone great to join our team and do great work.')
const genericResult = analyzeIndustryRelevance({ resumeText: RESUME_TEXT, jd: genericJd })
assert(genericResult.signals.industry_classified === false, 'a JD with no distinct industry vocabulary falls back to generic keyword overlap instead of forcing a label', JSON.stringify(genericResult.signals))

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll ATS engine smoke assertions passed.')
