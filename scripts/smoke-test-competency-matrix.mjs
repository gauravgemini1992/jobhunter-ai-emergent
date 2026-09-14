#!/usr/bin/env node
// Standalone smoke test for Part C's competency matrix
// (services/interview/competency-matrix.js). No Next.js bundler, Mongo, or
// live AI keys required -- everything here (including the real
// role-profile.js classifier it composes with) is pure and synchronous by
// design. Run with:
//   node scripts/smoke-test-competency-matrix.mjs
//
// This is also the "strict category separation" + "multi-role validation"
// proof the governing directive explicitly required (its points 2 and 3):
// Section 3 is a single invariant check across the ENTIRE hand-authored
// matrix that no competency is ever curated under a type it isn't
// structurally valid for. Section 6 exercises resolveCompetencyPlan() across
// every role the directive named, for all 4 interview types. Section 7
// reproduces the directive's own literal bad-question examples through
// lintQuestionTextForCategoryDrift().

import {
  INTERVIEW_QUESTION_TYPES, GENERIC_FAMILY_LABEL, COMPETENCY_LIBRARY,
  HR_CORE_COMPETENCY_IDS, ROLE_FAMILY_COMPETENCY_MAP, DEPTH_TIERS,
  getCompetency, isCompetencyValidForType, resolveDepthTier, describeDepthGuidance,
  resolveCompetencyPlan, describeCompetencyPlan, lintQuestionTextForCategoryDrift,
} from '../services/interview/competency-matrix.js'
import { resolveRoleProfile, ROLE_FAMILIES } from '../services/interview/role-profile.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============================================================
// Section 1: basic shape
// ============================================================
function section1() {
  console.log('\n-- Section 1: basic shape --')
  assert(INTERVIEW_QUESTION_TYPES.length === 4 && ['technical', 'behavioral', 'hr', 'scenario'].every((t) => INTERVIEW_QUESTION_TYPES.includes(t)), 'INTERVIEW_QUESTION_TYPES is exactly the 4-way split interview.service.js already uses')
  assert(Object.keys(COMPETENCY_LIBRARY).length > 80, 'the competency library has substantial real content, not a token handful', `count=${Object.keys(COMPETENCY_LIBRARY).length}`)
  assert(HR_CORE_COMPETENCY_IDS.length >= 4, 'HR core competencies are a real, non-trivial shared set')
  assert(GENERIC_FAMILY_LABEL === 'General / Specialist', 'the fallback family label matches role-profile.js’s own resolveRoleFamily() fallback text exactly')
  assert(getCompetency('ownership')?.label === 'Ownership', 'getCompetency() returns a real entry for a known id')
  assert(getCompetency('this-id-does-not-exist') === null, 'getCompetency() returns null (never throws) for an unknown id')
}

// ============================================================
// Section 2: every competency ID referenced anywhere actually exists
// ============================================================
function section2() {
  console.log('\n-- Section 2: referential integrity --')
  assert(HR_CORE_COMPETENCY_IDS.every((id) => !!COMPETENCY_LIBRARY[id]), 'every HR_CORE_COMPETENCY_IDS entry exists in COMPETENCY_LIBRARY')
  assert(HR_CORE_COMPETENCY_IDS.every((id) => COMPETENCY_LIBRARY[id].questionTypes.includes('hr')), 'every HR core competency’s own questionTypes includes "hr"')
  for (const [id, c] of Object.entries(COMPETENCY_LIBRARY)) {
    assert(typeof c.label === 'string' && c.label.trim(), `competency "${id}" has a non-empty label`)
    assert(Array.isArray(c.questionTypes) && c.questionTypes.length > 0, `competency "${id}" declares at least one valid questionType`)
    assert(c.questionTypes.every((t) => INTERVIEW_QUESTION_TYPES.includes(t)), `competency "${id}"'s questionTypes are all real INTERVIEW_QUESTION_TYPES values`, JSON.stringify(c.questionTypes))
    assert(typeof c.description === 'string' && c.description.trim().length > 10, `competency "${id}" has a real (non-trivial) description`)
    assert(typeof c.goodEvidence === 'string' && c.goodEvidence.trim().length > 10, `competency "${id}" has real (non-trivial) goodEvidence guidance`)
  }
}

// ============================================================
// Section 3: THE STRICT-BOUNDARY INVARIANT (governing directive point 2) --
// every role-family map entry only ever places a competency under a type
// that competency's own library entry declares valid. This is the
// structural, whole-matrix proof of "no semantic category drift" -- not
// example-based, but exhaustive across every hand-authored entry.
// ============================================================
function section3() {
  console.log('\n-- Section 3: matrix-wide strict category-boundary invariant --')
  let checked = 0
  for (const [family, byType] of Object.entries(ROLE_FAMILY_COMPETENCY_MAP)) {
    assert(!('hr' in byType), `role family "${family}" does not hardcode an "hr" bucket (HR is family-agnostic, always served from HR_CORE_COMPETENCY_IDS)`)
    for (const type of ['behavioral', 'technical', 'scenario']) {
      const ids = byType[type] || []
      assert(Array.isArray(ids) && ids.length > 0, `role family "${family}" has a real (non-empty) "${type}" competency set`)
      for (const id of ids) {
        checked++
        const exists = !!COMPETENCY_LIBRARY[id]
        assert(exists, `"${family}".${type} references a competency id ("${id}") that actually exists in the library`)
        if (exists) assert(isCompetencyValidForType(id, type), `"${family}".${type}'s competency "${id}" is structurally valid for type "${type}" per its OWN library entry`, `library questionTypes=${JSON.stringify(COMPETENCY_LIBRARY[id].questionTypes)}`)
      }
    }
  }
  assert(checked > 150, `the invariant actually checked a substantial number of (family, type, competency) triples`, `checked=${checked}`)
  // Every real ROLE_FAMILIES label from role-profile.js has a matching map entry (plus the generic fallback) -- no family silently falls through to an accidental empty lookup.
  for (const f of ROLE_FAMILIES) {
    assert(!!ROLE_FAMILY_COMPETENCY_MAP[f.family], `role-profile.js's family "${f.family}" has a corresponding ROLE_FAMILY_COMPETENCY_MAP entry`)
  }
  assert(!!ROLE_FAMILY_COMPETENCY_MAP[GENERIC_FAMILY_LABEL], 'the generic fallback family itself has a real map entry')
}

// ============================================================
// Section 4: resolveDepthTier() -- 8-tier resolution, priority ordering
// ============================================================
function section4() {
  console.log('\n-- Section 4: resolveDepthTier() --')
  const cases = [
    { role: 'Software Engineering Intern', expect: 'entry' },
    { role: 'Junior Software Engineer', expect: 'junior' },
    { role: 'Software Engineer II', expect: 'mid' }, // no fine keyword -> falls through to seniority.level default; 'Software Engineer II' has no explicit seniority keyword role-profile.js recognizes either, so this exercises the no-signal default path
    { role: 'Senior Software Engineer', expect: 'senior' },
    { role: 'Lead Software Engineer', expect: 'lead' },
    { role: 'Staff Software Engineer', expect: 'lead' }, // staff folds into 'lead' (directive's own 8-tier list has no separate staff/principal rung)
    { role: 'Engineering Manager', expect: 'manager' },
    { role: 'Director of Engineering', expect: 'director' },
    { role: 'VP of Engineering', expect: 'vp_executive' },
    { role: 'Chief Technology Officer', expect: 'vp_executive' },
    { role: 'Senior Engineering Manager', expect: 'manager' }, // "senior" (rank 3) and "manager" (rank 5) both match -> higher rank wins
  ]
  for (const c of cases) {
    const profile = resolveRoleProfile({ role: c.role })
    const tier = resolveDepthTier(profile)
    assert(tier === c.expect, `resolveDepthTier("${c.role}") resolves to "${c.expect}"`, `got "${tier}"`)
  }
  // A totally generic title with no fine-tier keyword at all still resolves to SOME valid tier via the seniority.level fallback, never throws / never null.
  const genericProfile = resolveRoleProfile({ role: 'Team Member' })
  const genericTier = resolveDepthTier(genericProfile)
  assert(DEPTH_TIERS.some((d) => d.tier === genericTier), 'a title with no fine-tier keyword still resolves to a real, valid depth tier via the seniority fallback', `got "${genericTier}"`)
  assert(resolveDepthTier(null) && DEPTH_TIERS.some((d) => d.tier === resolveDepthTier(null)), 'resolveDepthTier(null) never throws and still returns a valid tier')
  assert(resolveDepthTier(undefined) && DEPTH_TIERS.some((d) => d.tier === resolveDepthTier(undefined)), 'resolveDepthTier(undefined) never throws and still returns a valid tier')
}

// ============================================================
// Section 5: describeDepthGuidance() -- genuinely different REASONING SCOPE
// across tiers, not just vocabulary (governing directive point 4's explicit
// "do not simply change vocabulary" requirement)
// ============================================================
function section5() {
  console.log('\n-- Section 5: describeDepthGuidance() scope, not just vocabulary --')
  const entry = describeDepthGuidance('entry', 'Customer Health Management')
  const senior = describeDepthGuidance('senior', 'Customer Health Management')
  const manager = describeDepthGuidance('manager', 'Customer Health Management')
  const exec = describeDepthGuidance('vp_executive', 'Customer Health Management')
  assert(entry !== senior && senior !== manager && manager !== exec, 'the SAME competency produces genuinely different guidance text at different depth tiers')
  assert(!/enterprise|organization|board/i.test(entry), 'entry-level guidance does not reach for enterprise/org-wide/board-level scope language')
  assert(/enterprise|organization/i.test(exec), 'executive-level guidance explicitly invokes enterprise/organization-wide scope', exec)
  assert(/accountable for a team/i.test(manager), 'manager-level guidance explicitly invokes team-level accountability (people leadership), not just individual execution', manager)
  assert(/ambiguous|influence peers/i.test(senior), 'senior-level guidance explicitly invokes ambiguity/peer-influence, distinguishing it from mid-level individual ownership', senior)
  assert(entry.includes('Customer Health Management') && exec.includes('Customer Health Management'), 'the guidance is scoped to the actual competency passed in, at every tier')
  assert(describeDepthGuidance('not-a-real-tier', 'X').length > 0, 'an unrecognized tier degrades to the mid-level default rather than throwing or returning empty')
}

// ============================================================
// Section 6: resolveCompetencyPlan() across every role the governing
// directive explicitly named, for all 4 interview types -- the
// "multi-role validation" requirement (point 3), run against the REAL
// role-profile.js classifier, not hand-built fake profiles.
// ============================================================
function section6() {
  console.log('\n-- Section 6: multi-role validation (real role-profile.js classification) --')
  const ROLES = [
    { title: 'Customer Success Manager', expectFamily: 'Customer Success / Support' },
    { title: 'Enterprise Sales Manager', expectFamily: 'Sales' },
    { title: 'Business Development Manager', expectFamily: 'Sales' },
    { title: 'Software Engineer', expectFamily: 'Engineering' },
    { title: 'Product Manager', expectFamily: 'Product' },
    { title: 'Data Analyst', expectFamily: 'Data / ML' },
    { title: 'HR Manager', expectFamily: 'HR / People' },
    { title: 'Marketing Manager', expectFamily: 'Marketing' },
    { title: 'Finance Manager', expectFamily: 'Finance' },
    { title: 'Operations Manager', expectFamily: 'Operations' },
    // Senior/executive variants -- proves role-family and depth-tier resolve
    // independently and correctly compose (directive's "Senior/Executive role" case).
    { title: 'Director of Customer Success', expectFamily: 'Customer Success / Support', expectDepthAtLeast: 'director' },
    { title: 'VP of Sales', expectFamily: 'Sales', expectDepthAtLeast: 'vp_executive' },
    { title: 'Chief of Staff', expectFamily: 'Executive / Leadership' }, // pure leadership title, no other functional signal at all
  ]

  for (const r of ROLES) {
    const profile = resolveRoleProfile({ role: r.title })
    assert(profile.role_family.label === r.expectFamily, `"${r.title}" classifies to role family "${r.expectFamily}"`, `got "${profile.role_family.label}"`)

    for (const type of INTERVIEW_QUESTION_TYPES) {
      const plan = resolveCompetencyPlan({ roleProfile: profile, type, count: 6 })
      assert(plan.used_fallback_family === false, `"${r.title}"/${type}: a real, recognized title never falls back to the generic competency set`)
      assert(plan.competencies.length > 0, `"${r.title}"/${type}: resolveCompetencyPlan returns a real, non-empty competency set`)
      assert(plan.competencies.every((c) => c.questionTypes.includes(type)), `"${r.title}"/${type}: every returned competency is structurally valid for "${type}" -- no drift`, JSON.stringify(plan.competencies.map((c) => c.id)))
      assert(plan.competencies.every((c) => typeof c.depth_guidance === 'string' && c.depth_guidance.length > 0), `"${r.title}"/${type}: every returned competency carries real depth guidance`)
      const rendered = describeCompetencyPlan(plan)
      assert(rendered.includes(r.expectFamily), `"${r.title}"/${type}: the rendered prompt block names the actual role family`)
      assert(rendered.includes(type), `"${r.title}"/${type}: the rendered prompt block names the actual interview type`)
    }
    if (r.expectDepthAtLeast) {
      const tier = resolveDepthTier(profile)
      const expectedRank = DEPTH_TIERS.find((d) => d.tier === r.expectDepthAtLeast).rank
      const gotRank = DEPTH_TIERS.find((d) => d.tier === tier)?.rank ?? -1
      assert(gotRank >= expectedRank, `"${r.title}" resolves to at least "${r.expectDepthAtLeast}" depth`, `got tier="${tier}"`)
    }
  }

  // A genuinely unrecognized/creative title still produces a full, real,
  // non-empty plan for every type -- "never a closed registry." Note:
  // 'General / Specialist' is itself a real, first-class entry in
  // ROLE_FAMILY_COMPETENCY_MAP (not a hole), so resolving THIS role does not
  // trip used_fallback_family -- that flag is reserved for the rarer case
  // below, where role-profile.js's role_family.label isn't in the map at
  // all (e.g. a future new ROLE_FAMILIES entry added there without a
  // matching update here). Both paths must still never return empty.
  const madeUpProfile = resolveRoleProfile({ role: 'Regional Culture Ambassador' })
  assert(madeUpProfile.role_family.label === GENERIC_FAMILY_LABEL, 'a genuinely unrecognized title falls through role-profile.js’s own classifier to the generic family label', `got "${madeUpProfile.role_family.label}"`)
  for (const type of INTERVIEW_QUESTION_TYPES) {
    const plan = resolveCompetencyPlan({ roleProfile: madeUpProfile, type, count: 6 })
    assert(plan.used_fallback_family === false, `unrecognized title / ${type}: 'General / Specialist' is a real mapped entry, not a fallback-within-resolveCompetencyPlan`)
    assert(plan.role_family === GENERIC_FAMILY_LABEL, `unrecognized title / ${type}: the plan is genuinely built from the generic competency set`)
    assert(plan.competencies.length > 0, `unrecognized title / ${type}: STILL returns a real, non-empty competency set -- never a closed registry`, JSON.stringify(plan))
    assert(plan.competencies.every((c) => c.questionTypes.includes(type)), `unrecognized title / ${type}: the generic fallback set is itself still type-correct`)
  }

  // The actual used_fallback_family:true path -- a role_family.label that
  // genuinely is not a key in ROLE_FAMILY_COMPETENCY_MAP at all (simulating
  // a future ROLE_FAMILIES addition this matrix hasn't been updated for
  // yet). Must degrade to the generic set rather than ever returning empty.
  const unmappedFamilyProfile = { role: 'Some New Kind of Role', role_family: { label: 'Some Brand New Family Nobody Mapped Yet' }, seniority: { level: 2 } }
  for (const type of INTERVIEW_QUESTION_TYPES) {
    const plan = resolveCompetencyPlan({ roleProfile: unmappedFamilyProfile, type, count: 6 })
    assert(plan.used_fallback_family === (type !== 'hr'), `truly-unmapped family label / ${type}: used_fallback_family correctly reports true for non-hr types (hr is always shared, never "fallback")`, JSON.stringify(plan))
    assert(plan.competencies.length > 0, `truly-unmapped family label / ${type}: STILL degrades to a real, non-empty competency set rather than an empty one`)
  }

  // Sanity: at least one BEHAVIORAL competency is shared across genuinely
  // different role families (the human-trait pool is real, not
  // accidentally siloed per-family), while FUNCTIONAL competencies
  // meaningfully differ across families (proving the matrix isn't just
  // returning the same generic list regardless of role).
  const engPlan = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Software Engineer' }), type: 'behavioral' })
  const csmPlan = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Customer Success Manager' }), type: 'behavioral' })
  const engIds = new Set(engPlan.competencies.map((c) => c.id))
  const csmIds = new Set(csmPlan.competencies.map((c) => c.id))
  assert([...engIds].some((id) => csmIds.has(id)), 'behavioral competencies genuinely overlap across unrelated role families (the trait pool is shared, not siloed)')
  const engTech = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Software Engineer' }), type: 'technical' }).competencies.map((c) => c.id)
  const csmTech = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Customer Success Manager' }), type: 'technical' }).competencies.map((c) => c.id)
  assert(!engTech.some((id) => csmTech.includes(id)), 'technical/functional competencies for genuinely different role families do NOT overlap at all -- real role-specific content, not generic padding')
}

// ============================================================
// Section 7: resolveCompetencyPlan() edge cases
// ============================================================
function section7() {
  console.log('\n-- Section 7: resolveCompetencyPlan() edge cases --')
  const invalid = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Software Engineer' }), type: 'not-a-real-type' })
  assert(invalid.error === 'invalid_type' && invalid.competencies.length === 0, 'an invalid type is reported as an error, never thrown, with an empty (not fabricated) competency set')
  assert(resolveCompetencyPlan({}).error === 'invalid_type', 'calling with no arguments at all is handled gracefully')
  assert(resolveCompetencyPlan().error === 'invalid_type', 'calling with literally no argument object never throws')

  const capped = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Software Engineer' }), type: 'technical', count: 3 })
  assert(capped.competencies.length === 3, 'count caps the returned competency list to the requested size')
  const uncapped = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Software Engineer' }), type: 'technical' })
  assert(uncapped.competencies.length > capped.competencies.length, 'omitting count returns the full curated set')
  const overCapped = resolveCompetencyPlan({ roleProfile: resolveRoleProfile({ role: 'Software Engineer' }), type: 'technical', count: 999 })
  assert(overCapped.competencies.length === uncapped.competencies.length, 'a count larger than the available set returns everything available, never pads with fakes')

  assert(describeCompetencyPlan(null) === '', 'describeCompetencyPlan(null) never throws, returns empty string')
  assert(describeCompetencyPlan({ competencies: [] }) === '', 'describeCompetencyPlan with an empty competency list returns empty string, not empty headers')
}

// ============================================================
// Section 8: lintQuestionTextForCategoryDrift() -- the governing directive's
// own literal bad-question examples (point 2), reproduced verbatim.
// ============================================================
function section8() {
  console.log('\n-- Section 8: lintQuestionTextForCategoryDrift() -- literal directive examples --')

  const r1 = lintQuestionTextForCategoryDrift('What is REST API?', 'behavioral')
  assert(r1.suspicious === true && r1.reasons.some((x) => x.foreignType === 'technical'), 'a Behavioral interview asking "What is REST API?" is flagged as technical drift (directive’s own example)')

  const r2 = lintQuestionTextForCategoryDrift('Where do you see yourself in five years?', 'technical')
  assert(r2.suspicious === true && r2.reasons.some((x) => x.foreignType === 'hr'), 'a Technical interview asking "Where do you see yourself in five years?" is flagged as HR drift (directive’s own example)')

  const r3 = lintQuestionTextForCategoryDrift('Design a scalable microservices architecture.', 'hr')
  assert(r3.suspicious === true && r3.reasons.some((x) => x.foreignType === 'technical'), 'an HR interview asking "Design a scalable microservices architecture." is flagged as technical drift (directive’s own example)')

  const r4 = lintQuestionTextForCategoryDrift('Tell me about a time you handled conflict.', 'scenario')
  assert(r4.suspicious === true && r4.reasons.some((x) => x.foreignType === 'behavioral'), 'a Scenario interview degrading into "Tell me about a time..." is flagged as behavioral drift (directive’s own example)')

  // ...unless the interview is explicitly configured as a behavioral+scenario hybrid round.
  const r4hybrid = lintQuestionTextForCategoryDrift('Tell me about a time you handled conflict.', 'scenario', { allowHybridWith: ['behavioral'] })
  assert(r4hybrid.suspicious === false, 'the SAME text is NOT flagged when the round is explicitly configured as a behavioral+scenario hybrid')

  // Clean, genuinely well-formed questions in their OWN declared type must
  // never be false-flagged.
  const cleanBehavioral = lintQuestionTextForCategoryDrift('Describe a project where you had to rebuild trust with a stakeholder after a mistake was made on your team.', 'behavioral')
  assert(cleanBehavioral.suspicious === false, 'a genuinely clean behavioral question is never false-flagged', JSON.stringify(cleanBehavioral))

  const cleanTechnical = lintQuestionTextForCategoryDrift('Walk me through how you would improve the reliability of a service that experiences intermittent timeouts under load.', 'technical')
  assert(cleanTechnical.suspicious === false, 'a genuinely clean technical question is never false-flagged', JSON.stringify(cleanTechnical))

  const cleanHr = lintQuestionTextForCategoryDrift('What’s motivating your decision to explore new opportunities at this point in your career?', 'hr')
  assert(cleanHr.suspicious === false, 'a genuinely clean HR question is never false-flagged', JSON.stringify(cleanHr))

  const cleanScenario = lintQuestionTextForCategoryDrift('A major customer threatens to churn the week before a renewal is due — what do you do first?', 'scenario')
  assert(cleanScenario.suspicious === false, 'a genuinely clean scenario question is never false-flagged', JSON.stringify(cleanScenario))

  // Never throws on garbage input.
  assert(lintQuestionTextForCategoryDrift(null, 'behavioral').suspicious === false, 'linting null text never throws')
  assert(lintQuestionTextForCategoryDrift('', 'behavioral').suspicious === false, 'linting empty text never throws')
  assert(lintQuestionTextForCategoryDrift('Some question', 'not-a-real-type').suspicious === false, 'linting against an invalid type degrades safely rather than throwing')
}

// ============================================================
// Section 9: isCompetencyValidForType()
// ============================================================
function section9() {
  console.log('\n-- Section 9: isCompetencyValidForType() --')
  assert(isCompetencyValidForType('coding_proficiency', 'technical') === true, 'a technical-only competency is valid for technical')
  assert(isCompetencyValidForType('coding_proficiency', 'behavioral') === false, 'a technical-only competency is NOT valid for behavioral')
  assert(isCompetencyValidForType('ownership', 'behavioral') === true && isCompetencyValidForType('ownership', 'scenario') === true, 'a dual-type competency is valid for both of its declared types')
  assert(isCompetencyValidForType('ownership', 'technical') === false, 'a behavioral/scenario competency is NOT valid for technical')
  assert(isCompetencyValidForType('career_motivation', 'hr') === true && isCompetencyValidForType('career_motivation', 'behavioral') === false, 'an HR-core competency is valid only for hr')
  assert(isCompetencyValidForType('not-a-real-id', 'technical') === false, 'an unknown competency id is never valid for anything, never throws')
}

function run() {
  section1(); section2(); section3(); section4(); section5(); section6(); section7(); section8(); section9()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll competency-matrix assertions passed.')
}

run()
