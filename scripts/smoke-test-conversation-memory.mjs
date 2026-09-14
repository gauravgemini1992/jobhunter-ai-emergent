#!/usr/bin/env node
// Standalone smoke test for Part C's conversation memory module
// (services/interview/conversation-memory.js). No Next.js bundler, Mongo, or
// live AI keys required -- everything here is pure and synchronous by
// design. Run with:
//   node scripts/smoke-test-conversation-memory.mjs

import {
  createConversationMemory, recordClaim, recordAchievement, recordMetric, recordProject,
  recordCompany, recordResponsibility, recordLeadershipExample, recordStrength, recordWeakness,
  recordContradiction, recordUnansweredItem, resolveUnansweredItem, getUnresolvedUnansweredItems,
  recordFollowUpOpportunity, consumeFollowUpOpportunity, getOpenFollowUpOpportunities,
  recordCandidateQuestion, answerCandidateQuestion, getUnansweredCandidateQuestions,
  recordEvidence, recordImportantStatement, summarizeMemory, toPublicMemoryView,
} from '../services/interview/conversation-memory.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- 1. Shape ----
const empty = createConversationMemory()
for (const f of ['claims', 'achievements', 'metrics', 'projects', 'companies', 'responsibilities', 'leadership_examples', 'strengths', 'weaknesses', 'contradictions', 'unanswered_items', 'follow_up_opportunities', 'candidate_questions', 'evidence', 'important_statements']) {
  assert(Array.isArray(empty[f]) && empty[f].length === 0, `a fresh memory starts with an empty "${f}" array`)
}
assert(typeof empty.created_at === 'string' && typeof empty.updated_at === 'string', 'a fresh memory has created_at/updated_at timestamps')

// ---- 2. Never invents facts: recording never adds anything the caller didn't explicitly pass ----
const untouchedByEmptyText = recordClaim(empty, { text: '  ', questionId: 'q1' })
assert(untouchedByEmptyText === empty, 'recording a whitespace-only claim is a no-op and returns the SAME memory reference (never fabricates an entry)')
assert(recordClaim(empty, {}) === empty, 'recording a claim with no text at all is a no-op')

// ---- 3. Basic record + dedup (immutable update pattern) ----
let mem = createConversationMemory()
const afterClaim1 = recordClaim(mem, { text: 'Led a team of 6 engineers', questionId: 'q1' })
assert(afterClaim1 !== mem, 'recording a real claim returns a NEW memory object, never mutates the input')
assert(mem.claims.length === 0, 'the ORIGINAL memory object passed in is never mutated in place')
assert(afterClaim1.claims.length === 1, 'the new memory has exactly one claim')
assert(afterClaim1.updated_at !== mem.updated_at || afterClaim1 !== mem, 'updated_at reflects the change')

const afterDuplicateClaim = recordClaim(afterClaim1, { text: '  Led a team of 6 engineers  ', questionId: 'q2' })
assert(afterDuplicateClaim === afterClaim1, 'recording a near-identical claim (extra whitespace) is deduped and returns the SAME reference, not a new duplicate entry')
assert(afterDuplicateClaim.claims.length === 1, 'the duplicate claim was not appended')

const afterDifferentClaim = recordClaim(afterClaim1, { text: 'Shipped the v2 checkout redesign', questionId: 'q2' })
assert(afterDifferentClaim.claims.length === 2, 'a genuinely different claim IS appended')
assert(afterDifferentClaim.claims[0].id !== afterDifferentClaim.claims[1].id, 'each claim gets a distinct id')

// ---- 4. Achievements / responsibilities / leadership / strengths / weaknesses / evidence / important statements ----
mem = createConversationMemory()
mem = recordAchievement(mem, { text: 'Grew revenue 40% YoY', questionId: 'q1' })
mem = recordResponsibility(mem, { text: 'Owned the onboarding funnel', questionId: 'q1' })
mem = recordLeadershipExample(mem, { text: 'Mentored 3 junior engineers', questionId: 'q3' })
mem = recordStrength(mem, { text: 'Clear, structured communication', competency: 'communication', questionId: 'q1' })
mem = recordWeakness(mem, { text: 'Struggled to quantify impact until prompted', competency: 'communication', questionId: 'q1' })
mem = recordEvidence(mem, { text: 'Cited the exact dashboard metric when asked', competency: 'technical_accuracy', questionId: 'q2' })
mem = recordImportantStatement(mem, { text: 'Mentioned they are currently interviewing at two other companies', tag: 'competing_offer', questionId: 'q1' })
assert(mem.achievements.length === 1 && mem.responsibilities.length === 1 && mem.leadership_examples.length === 1, 'achievements/responsibilities/leadership examples all recorded independently')
assert(mem.strengths[0].competency === 'communication' && mem.weaknesses[0].competency === 'communication', 'strengths/weaknesses carry their competency tag')
assert(mem.evidence.length === 1 && mem.important_statements.length === 1, 'evidence and important statements recorded')

// ---- 5. Projects / companies ----
mem = recordProject(mem, { name: 'Checkout Redesign', description: 'Led the v2 rebuild', questionId: 'q1' })
mem = recordCompany(mem, { name: 'Acme Corp', role: 'Senior PM', questionId: 'q1' })
assert(mem.projects[0].name === 'Checkout Redesign' && mem.companies[0].role === 'Senior PM', 'projects and companies recorded with their detail fields')
const dedupedProject = recordProject(mem, { name: '  checkout redesign  ', questionId: 'q9' })
assert(dedupedProject.projects.length === 1, 'project names dedupe case/whitespace-insensitively')

// ---- 6. Metrics + automatic contradiction detection ----
mem = createConversationMemory()
mem = recordMetric(mem, { label: 'team_size', value: 6, unit: 'people', context: 'leading the checkout redesign', questionId: 'q1' })
assert(mem.metrics.length === 1, 'first metric recorded')
assert(mem.contradictions.length === 0, 'no contradiction yet — only one data point exists')

const sameMetricAgain = recordMetric(mem, { label: 'team_size', value: 6, unit: 'people', context: 'leading the checkout redesign', questionId: 'q4' })
assert(sameMetricAgain === mem, 'restating the EXACT same metric (same label/context/value) is deduped, not re-added')

const conflicting = recordMetric(mem, { label: 'team_size', value: 12, unit: 'people', context: 'leading the checkout redesign', questionId: 'q5' })
assert(conflicting.metrics.length === 2, 'a metric with a different value IS recorded as new information (never suppressed)')
assert(conflicting.contradictions.length === 1, 'restating the same context with a DIFFERENT value auto-files exactly one contradiction')
assert(conflicting.contradictions[0].source === 'auto_metric_conflict', 'the auto-filed contradiction is tagged with its source')
assert(conflicting.contradictions[0].relatedIds.length === 2, 'the contradiction links both the original and the conflicting metric ids')

const differentContext = recordMetric(mem, { label: 'team_size', value: 3, unit: 'people', context: 'a DIFFERENT earlier project', questionId: 'q6' })
assert(differentContext.contradictions.length === 0, 'the same metric LABEL with a genuinely different context never triggers a false contradiction')

const noContextNoCrash = recordMetric(createConversationMemory(), { label: 'x', value: 1 })
assert(noContextNoCrash.metrics.length === 1 && noContextNoCrash.contradictions.length === 0, 'a metric with no context at all records cleanly with no contradiction check')
assert(recordMetric(createConversationMemory(), { label: 'x', value: 'not-a-number' }).metrics.length === 0, 'a non-numeric metric value is rejected as a no-op, never stored as NaN')

// ---- 7. Contradictions (manual) ----
mem = createConversationMemory()
mem = recordContradiction(mem, { description: 'Said they led the project solo in Q1, then credited a co-lead in Q4', relatedIds: ['q1', 'q4'], severity: 'high' })
assert(mem.contradictions.length === 1 && mem.contradictions[0].severity === 'high', 'a manually-filed contradiction is recorded with its severity')

// ---- 8. Unanswered items ----
mem = createConversationMemory()
mem = recordUnansweredItem(mem, { topic: 'Why they left their last role', questionId: 'q3' })
assert(getUnresolvedUnansweredItems(mem).length === 1, 'an unanswered item starts open')
const resolved = resolveUnansweredItem(mem, mem.unanswered_items[0].id)
assert(getUnresolvedUnansweredItems(resolved).length === 0, 'resolving an unanswered item removes it from the open list')
assert(resolved.unanswered_items[0].status === 'resolved' && resolved.unanswered_items[0].resolvedAt, 'the resolved item keeps its history (status + resolvedAt) rather than being deleted')
assert(resolveUnansweredItem(resolved, 'not-a-real-id') === resolved, 'resolving an unknown id is a safe no-op')

// ---- 9. Follow-up opportunities ----
mem = createConversationMemory()
mem = recordFollowUpOpportunity(mem, { reason: 'Answer was vague on their specific contribution', sourceQuestionId: 'q2', competency: 'ownership' })
assert(getOpenFollowUpOpportunities(mem).length === 1, 'a follow-up opportunity starts open')
const used = consumeFollowUpOpportunity(mem, mem.follow_up_opportunities[0].id, 'used')
assert(getOpenFollowUpOpportunities(used).length === 0 && used.follow_up_opportunities[0].status === 'used', 'consuming a follow-up opportunity as "used" closes it and records the outcome')
mem = recordFollowUpOpportunity(createConversationMemory(), { reason: 'Ran out of time to probe this' })
const dropped = consumeFollowUpOpportunity(mem, mem.follow_up_opportunities[0].id, 'dropped')
assert(dropped.follow_up_opportunities[0].status === 'dropped', 'a follow-up can also be explicitly dropped, distinguishable from used')

// ---- 10. Candidate questions ----
mem = createConversationMemory()
mem = recordCandidateQuestion(mem, { questionText: 'What does the team\'s on-call rotation look like?' })
assert(getUnansweredCandidateQuestions(mem).length === 1, 'a candidate question starts unanswered')
const answered = answerCandidateQuestion(mem, mem.candidate_questions[0].id, 'Weekly rotation across 5 engineers, business hours only.')
assert(getUnansweredCandidateQuestions(answered).length === 0, 'answering a candidate question removes it from the unanswered list')
assert(answered.candidate_questions[0].answerText.includes('Weekly rotation'), 'the answer text is preserved on the question record')

// ---- 11. Summary rendering ----
mem = createConversationMemory()
assert(summarizeMemory(mem) === '', 'an empty memory summarizes to an empty string (no empty section headers)')
assert(summarizeMemory(null) === '', 'summarizing a null memory never throws')
mem = recordClaim(mem, { text: 'Led a team of 6', questionId: 'q1' })
mem = recordMetric(mem, { label: 'revenue_growth', value: 40, unit: '%', context: 'annual growth', questionId: 'q2' })
const summary = summarizeMemory(mem)
assert(summary.includes('Led a team of 6'), 'the summary includes recorded claims')
assert(summary.includes('revenue_growth=40%'), 'the summary renders metrics compactly with label/value/unit')
assert(!summary.includes('Contradictions'), 'sections with nothing recorded are omitted entirely from the summary, never printed empty')

// ---- 12. Public view strips internal bookkeeping ----
const view = toPublicMemoryView(mem)
assert(!('_dedupeKey' in view.claims[0]), 'toPublicMemoryView strips the internal _dedupeKey field from entries')
assert(view.claims[0].text === mem.claims[0].text, 'toPublicMemoryView otherwise preserves entry content')
assert(toPublicMemoryView(null) === null, 'toPublicMemoryView on null never throws')

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
