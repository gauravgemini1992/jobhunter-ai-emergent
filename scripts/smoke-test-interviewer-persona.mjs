#!/usr/bin/env node
// Standalone smoke test for Part C's interviewer persona model
// (services/interview/interviewer-persona.js). No Next.js bundler, Mongo, or
// live AI keys required -- everything here is pure and synchronous by
// design. Run with:
//   node scripts/smoke-test-interviewer-persona.mjs

import {
  INTERVIEWER_CHARACTERS, INTERVIEWER_EXPRESSIONS,
  getCharacterById, resolveInterviewerForNumber, generateInterviewerPersona, suggestExpression,
} from '../services/interview/interviewer-persona.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- 1. Character roster shape ----
assert(INTERVIEWER_CHARACTERS.length === 9, 'exactly 9 interviewer characters exist')
assert(new Set(INTERVIEWER_CHARACTERS.map(c => c.id)).size === 9, 'all 9 character ids are unique')
assert(INTERVIEWER_CHARACTERS.every(c => c.id >= 1 && c.id <= 9), 'all character ids are in range 1-9')
assert(INTERVIEWER_CHARACTERS.every(c => c.assetRef === null), 'no character has a fabricated assetRef — stays null until a real asset is generated and reviewed')
assert(INTERVIEWER_CHARACTERS.every(c => c.visual && c.visual.ageRange && c.visual.genderPresentation && c.visual.descent), 'every character has the visual fields an image-generation brief needs')
assert(new Set(INTERVIEWER_CHARACTERS.map(c => c.displayName)).size === 9, 'all 9 display names are distinct')
const descents = new Set(INTERVIEWER_CHARACTERS.map(c => c.visual.descent))
assert(descents.size >= 5, 'the roster spans at least 5 distinct descent descriptions (diversity requirement)', [...descents].join(', '))
const genders = new Set(INTERVIEWER_CHARACTERS.map(c => c.visual.genderPresentation))
assert(genders.size >= 2, 'the roster spans more than one gender presentation')

// ---- 2. Rotation formula: ((interviewNumber - 1) % 9) + 1, verbatim ----
assert(resolveInterviewerForNumber(1).id === 1, 'interview #1 resolves to character 1')
assert(resolveInterviewerForNumber(9).id === 9, 'interview #9 resolves to character 9')
assert(resolveInterviewerForNumber(10).id === 1, 'interview #10 wraps back to character 1')
assert(resolveInterviewerForNumber(18).id === 9, 'interview #18 resolves to character 9 (second full cycle)')
assert(resolveInterviewerForNumber(19).id === 1, 'interview #19 wraps back to character 1 (third cycle starts)')
for (let n = 1; n <= 9; n++) assert(resolveInterviewerForNumber(n).id === n, `interview #${n} maps 1:1 onto character ${n} within the first cycle`)
assert(resolveInterviewerForNumber(0).id === 1, 'interviewNumber 0 (invalid) degrades to character 1, never throws')
assert(resolveInterviewerForNumber(-5).id === 1, 'a negative interviewNumber degrades to character 1, never throws')
assert(resolveInterviewerForNumber(undefined).id === 1, 'a missing interviewNumber degrades to character 1, never throws')
assert(resolveInterviewerForNumber('not-a-number').id === 1, 'a non-numeric interviewNumber degrades to character 1, never throws')
assert(resolveInterviewerForNumber(2.9).id === 2, 'a fractional interviewNumber is floored, not rounded (2.9 -> character 2)')
assert(getCharacterById(5).displayName === INTERVIEWER_CHARACTERS[4].displayName, 'getCharacterById(5) returns the 5th roster character')
assert(getCharacterById(99) === null, 'getCharacterById with an unknown id returns null, never throws')

// ---- 3. Dynamic persona: determinism across "refresh" ----
const inputA = { interviewNumber: 3, roleProfile: { seniority: { level: 3, label: 'Senior' }, industry: { label: 'Software / SaaS' }, role_family: { label: 'Engineering' } }, interviewType: 'technical', interviewRound: 'technical', difficulty: 'advanced' }
const p1 = generateInterviewerPersona(inputA)
const p2 = generateInterviewerPersona(inputA)
assert(JSON.stringify({ ...p1, generated_at: null }) === JSON.stringify({ ...p2, generated_at: null }), 'calling generateInterviewerPersona twice with identical inputs produces an identical persona (safe to recompute on refresh/reconnect, never re-rolled)')
assert(p1.character.id === 3, 'persona carries the character resolved by the rotation formula for this interviewNumber')

// ---- 4. Apparent seniority: fixed rounds ignore candidate seniority ----
const juniorCandidate = { seniority: { level: 1 }, industry: { label: 'X' }, role_family: { label: 'Y' } }
const execCandidate = { seniority: { level: 5 }, industry: { label: 'X' }, role_family: { label: 'Y' } }
const hrOnJunior = generateInterviewerPersona({ interviewNumber: 1, roleProfile: juniorCandidate, interviewRound: 'hr_screen' })
const hrOnExec = generateInterviewerPersona({ interviewNumber: 1, roleProfile: execCandidate, interviewRound: 'hr_screen' })
assert(hrOnJunior.apparentSeniority.level === 2 && hrOnExec.apparentSeniority.level === 2, 'an HR Screen interviewer reads as Mid-Level regardless of the candidate\'s own seniority', `${hrOnJunior.apparentSeniority.level} vs ${hrOnExec.apparentSeniority.level}`)

const execOnJunior = generateInterviewerPersona({ interviewNumber: 1, roleProfile: juniorCandidate, interviewRound: 'executive' })
assert(execOnJunior.apparentSeniority.level === 5, 'an Executive round interviewer always reads as level 5, even for an entry-level candidate')

// ---- 5. Apparent seniority: relative rounds scale off the candidate ----
const hmOnMid = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { seniority: { level: 2 } }, interviewRound: 'hiring_manager' })
assert(hmOnMid.apparentSeniority.level === 3, 'a Hiring Manager interviewer reads one level above a Mid-Level (2) candidate', hmOnMid.apparentSeniority.level)
const hmOnExec = generateInterviewerPersona({ interviewNumber: 1, roleProfile: execCandidate, interviewRound: 'hiring_manager' })
assert(hmOnExec.apparentSeniority.level === 5, 'Hiring Manager seniority is capped at 5, never exceeds the scale for a level-5 candidate')

const techOnJunior = generateInterviewerPersona({ interviewNumber: 1, roleProfile: juniorCandidate, interviewRound: 'technical' })
assert(techOnJunior.apparentSeniority.level === 2, 'a Technical round interviewer never reads below Mid-Level, even for an Entry candidate', techOnJunior.apparentSeniority.level)

const leadershipOnMid = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { seniority: { level: 2 } }, interviewRound: 'leadership' })
assert(leadershipOnMid.apparentSeniority.level === 4, 'a Leadership round interviewer reads at least Staff/Lead/Principal (4) even for a Mid-Level candidate', leadershipOnMid.apparentSeniority.level)

const unknownRound = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { seniority: { level: 2 } }, interviewRound: 'some-future-round-type' })
assert(unknownRound.interviewRound === 'hiring_manager', 'an unrecognized interview round degrades to the safe hiring_manager default rather than throwing')
assert(unknownRound.apparentSeniority.level === 3, 'the degraded-default round still produces a sane apparent seniority')

// ---- 6. Role/industry context ----
const hrContext = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { role_family: { label: 'Engineering' }, industry: { label: 'Fintech' } }, interviewRound: 'hr_screen' })
assert(hrContext.roleContext === 'Talent Acquisition / People', 'HR Screen roleContext is always Talent Acquisition / People, regardless of the candidate\'s own role family')
const techContext = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { role_family: { label: 'Engineering' }, industry: { label: 'Fintech' } }, interviewRound: 'technical' })
assert(techContext.roleContext === 'Engineering', 'a Technical round roleContext reflects the candidate\'s own role family')
assert(techContext.industryContext === 'Fintech', 'industryContext passes through the resolved role profile\'s industry label')
const noProfile = generateInterviewerPersona({ interviewNumber: 1 })
assert(noProfile.roleContext && noProfile.industryContext, 'a completely missing roleProfile never throws and still returns sane context strings', JSON.stringify(noProfile.roleContext))

// ---- 7. Warmth, follow-up style, technical depth ----
const warmthHr = generateInterviewerPersona({ interviewNumber: 6, interviewRound: 'hr_screen' }).warmth // character 6 has baseWarmth 5
const warmthExec = generateInterviewerPersona({ interviewNumber: 6, interviewRound: 'executive' }).warmth
assert(warmthHr >= warmthExec, 'the same character reads warmer in an HR Screen than in an Executive round', `${warmthHr} vs ${warmthExec}`)
assert(warmthHr >= 1 && warmthHr <= 5 && warmthExec >= 1 && warmthExec <= 5, 'warmth always stays clamped to 1-5 regardless of round nudges')

const followUpAdvanced = generateInterviewerPersona({ interviewNumber: 3, difficulty: 'advanced' }).followUpStyle // character 3 base = gentle
const followUpBeginner = generateInterviewerPersona({ interviewNumber: 3, difficulty: 'beginner' }).followUpStyle
const order = ['gentle', 'balanced', 'probing']
assert(order.indexOf(followUpAdvanced) >= order.indexOf(followUpBeginner), 'advanced difficulty never makes follow-ups gentler than beginner difficulty for the same character', `${followUpAdvanced} vs ${followUpBeginner}`)

const techDepthSeniorTechnical = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { seniority: { level: 5 } }, interviewType: 'technical' }).technicalDepth
const techDepthJuniorHr = generateInterviewerPersona({ interviewNumber: 1, roleProfile: { seniority: { level: 1 } }, interviewType: 'hr' }).technicalDepth
const depthOrder = ['none', 'low', 'moderate', 'high', 'expert']
assert(depthOrder.indexOf(techDepthSeniorTechnical) > depthOrder.indexOf(techDepthJuniorHr), 'a senior-candidate Technical round reads with more technical depth than a junior-candidate HR round', `${techDepthSeniorTechnical} vs ${techDepthJuniorHr}`)

// ---- 8. Facial expressions ----
assert(INTERVIEWER_EXPRESSIONS.length === 12, 'exactly the 12 governing-spec facial expression states are exported')
assert(new Set(INTERVIEWER_EXPRESSIONS).size === 12, 'no duplicate expression states')
for (const s of ['NEUTRAL_LISTENING', 'ENGAGED', 'THINKING', 'CURIOUS', 'ACKNOWLEDGING', 'IMPRESSED', 'CONCERNED', 'SKEPTICAL', 'CLARIFYING', 'SUPPORTIVE', 'SERIOUS', 'SPEAKING']) {
  assert(INTERVIEWER_EXPRESSIONS.includes(s), `the required expression state "${s}" is present`)
}
assert(suggestExpression({ kind: 'interviewer_speaking' }) === 'SPEAKING', 'interviewer_speaking maps to SPEAKING')
assert(suggestExpression({ kind: 'answer_strong' }) === 'IMPRESSED', 'a strong answer maps to IMPRESSED')
assert(suggestExpression({ kind: 'answer_weak' }) !== 'SKEPTICAL' && suggestExpression({ kind: 'answer_weak' }) !== 'CONCERNED', 'a weak answer never maps to a negative-reading expression (never punish a weak answer)')
assert(suggestExpression({ kind: 'answer_weak' }) === 'SUPPORTIVE', 'a weak answer maps to SUPPORTIVE specifically')
assert(suggestExpression(undefined) === 'NEUTRAL_LISTENING', 'a missing event degrades to NEUTRAL_LISTENING, never throws')
assert(suggestExpression({ kind: 'totally-unknown-event' }) === 'NEUTRAL_LISTENING', 'an unrecognized event kind degrades to NEUTRAL_LISTENING, never throws')
assert(suggestExpression({ kind: 'answer_contradiction_detected' }) === 'CLARIFYING', 'a detected contradiction maps to CLARIFYING, not an accusatory expression')

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
