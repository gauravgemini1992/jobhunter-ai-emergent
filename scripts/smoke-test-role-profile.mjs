#!/usr/bin/env node
// Standalone smoke test for Phase 7's Universal Role Intelligence resolver
// (services/interview/role-profile.js). No Next.js bundler, Mongo, or live
// AI keys required -- resolveRoleProfile is pure and synchronous by design.
// Run with:
//   node scripts/smoke-test-role-profile.mjs

import { resolveRoleProfile, describeRoleProfile, classifyRoleFamily } from '../services/interview/role-profile.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- 1. Known, well-signaled role: should classify confidently on all axes ----
const SENIOR_BACKEND_JD = `Senior Backend Engineer

We are a fast-growing fintech company building payment infrastructure.

Required Qualifications:
- 5+ years of backend experience
- Strong Python and AWS experience
- Experience with Kafka and PostgreSQL
- Experience with compliance and fraud detection systems
`
const p1 = resolveRoleProfile({ role: 'Senior Backend Engineer', company: 'Stripe', jobDescription: SENIOR_BACKEND_JD })
assert(p1.seniority.level === 3 && p1.seniority.label === 'Senior', 'Senior Backend Engineer JD classified as Senior (level 3)', JSON.stringify(p1.seniority))
assert(p1.seniority.source === 'role_or_jd_keyword', 'Seniority source correctly attributed to role/JD keyword, not a default', p1.seniority.source)
assert(p1.industry.label === 'Fintech / Financial Services', 'Fintech-heavy JD correctly classified as Fintech / Financial Services', JSON.stringify(p1.industry))
assert(p1.role_family.label === 'Engineering', 'Backend Engineer title correctly classified into Engineering role family', JSON.stringify(p1.role_family))
assert(p1.jd_skills.includes('Python') && p1.jd_skills.includes('Kafka'), 'JD skills correctly extracted via Phase 5 parser reuse', JSON.stringify(p1.jd_skills))
assert(p1.company === 'Stripe', 'Company passed through unmodified', p1.company)

// ---- 2. Completely unrecognized/custom title with no JD or resume: must still resolve fully, never throw ----
// Deliberately picked to share zero keywords with SENIORITY_LEVELS,
// INDUSTRY_SIGNALS, or ROLE_FAMILIES -- "Chief Vibes Officer" would actually
// (correctly) hit the Executive/Leadership family via "chief," which is real
// signal, not a bug; this title has no such overlap.
const p2 = resolveRoleProfile({ role: 'Wombat Logistics Bard' })
assert(!!p2 && !!p2.seniority && !!p2.industry && !!p2.role_family, 'A totally unrecognized/custom title still produces a complete profile (no throw, no null fields)', JSON.stringify(p2))
assert(p2.seniority.source === 'default_mid_no_signal', 'Unrecognized title with no keyword overlap falls back to the default seniority', p2.seniority.source)
assert(p2.industry.source === 'no_strong_signal' && p2.industry.label === 'General / Unclassified', 'Unrecognized title with no JD/resume gets the generic industry fallback, not an error', JSON.stringify(p2.industry))
assert(p2.role_family.label === 'General / Specialist', 'Unrecognized title gets the generic role-family fallback rather than a forced/wrong classification', JSON.stringify(p2.role_family))
assert(p2.role === 'Wombat Logistics Bard', 'Freeform unrecognized title is preserved verbatim, not rejected', p2.role)

// ---- 3. No role at all (edge case): still resolves, uses generic role text ----
const p3 = resolveRoleProfile({})
assert(p3.role === 'the target role', 'Missing role input falls back to a safe generic label instead of throwing', p3.role)
assert(p3.company === null, 'Missing company resolves to null, not empty string or undefined', String(p3.company))

// ---- 4. Explicit hints take precedence over inferred signals ----
const p4 = resolveRoleProfile({ role: 'Software Engineer', jobDescription: 'Entry level new grad role.', seniorityHint: 'Staff / Lead / Principal', industryHint: 'Gaming' })
assert(p4.seniority.label === 'Staff / Lead / Principal' && p4.seniority.source === 'explicit_hint', 'Explicit seniority hint overrides JD text that would otherwise classify as Entry/Intern', JSON.stringify(p4.seniority))
assert(p4.industry.label === 'Gaming' && p4.industry.source === 'explicit_hint', 'Explicit industry hint overrides JD content', JSON.stringify(p4.industry))

// ---- 5. Seniority falls back through role/JD -> resume -> default, in that order ----
const p5a = resolveRoleProfile({ role: 'Engineer', resumeText: 'Director of Engineering with 12 years leading platform teams.' })
assert(p5a.seniority.label === 'Manager / Director / Executive' && p5a.seniority.source === 'resume_keyword', 'With no seniority signal in role/JD, falls back to resume-keyword detection', JSON.stringify(p5a.seniority))
const p5b = resolveRoleProfile({ role: 'Engineer' })
assert(p5b.seniority.source === 'default_mid_no_signal' && p5b.seniority.level === 2, 'With zero signal anywhere, defaults to Mid-Level with low confidence rather than refusing', JSON.stringify(p5b.seniority))
assert(p5b.seniority.confidence < 0.5, 'The no-signal default carries visibly lower confidence than a real detection', String(p5b.seniority.confidence))

// ---- 6. Role family classifier: non-engineering titles route correctly, and a description helper renders cleanly ----
assert(classifyRoleFamily('Senior Product Designer focused on UX research')?.family === 'Design', 'Product Designer title classified into Design role family', JSON.stringify(classifyRoleFamily('Senior Product Designer focused on UX research')))
assert(classifyRoleFamily('')  === null, 'Empty text returns null rather than a forced classification', String(classifyRoleFamily('')))
const desc = describeRoleProfile(p1)
assert(typeof desc === 'string' && desc.includes('Fintech') && desc.includes('Senior'), 'describeRoleProfile renders a prompt-ready summary including seniority and industry', desc)
assert(describeRoleProfile(null) === '', 'describeRoleProfile handles a null profile gracefully', describeRoleProfile(null))

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll role-profile smoke assertions passed.')
