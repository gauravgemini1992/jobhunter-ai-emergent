#!/usr/bin/env node
// Standalone smoke test for Part C priority E: the real competency coverage
// tracker (services/interview/competency-coverage.js). Zero `@/`-aliased
// imports, zero AI calls -- runs under plain `node`:
//   node scripts/smoke-test-competency-coverage.mjs

import {
  createCoverageTracker, recordCoverageTurn, getCoverageItem, isCompetencyCovered,
  selectNextCompetency, summarizeCoverage, isCoverageComplete, describeCoverage,
  toPublicCoverageView, COVERAGE_STATUSES, EVIDENCE_QUALITY_LEVELS,
} from '../services/interview/competency-coverage.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const COMPETENCIES = [
  { id: 'ownership', label: 'Ownership', description: 'Takes personal responsibility for outcomes.' },
  { id: 'conflict_resolution', label: 'Conflict Resolution', description: 'Resolves genuine disagreement without damaging the relationship.' },
  { id: 'communication_clarity', label: 'Communication Clarity', description: 'Makes complex information clear and actionable.' },
]

// ============================================================
// Section 1: createCoverageTracker() -- basic shape
// ============================================================
function section1() {
  console.log('\n-- Section 1: createCoverageTracker() --')

  const t = createCoverageTracker({ competencies: COMPETENCIES })
  assert(t.order.length === 3, 'tracker order has one entry per competency')
  assert(Object.keys(t.items).length === 3, 'tracker items has one entry per competency')
  for (const c of COMPETENCIES) {
    assert(t.items[c.id].status === 'unanswered', `${c.id}: starts 'unanswered', never pre-marked covered just because it is in the plan`)
    assert(t.items[c.id].turns.length === 0, `${c.id}: starts with zero recorded turns`)
    assert(t.items[c.id].best_evidence_quality === null, `${c.id}: starts with no best_evidence_quality`)
  }

  const empty = createCoverageTracker({})
  assert(empty.order.length === 0 && Object.keys(empty.items).length === 0, 'an empty/missing competencies list produces an empty (not throwing) tracker')
  const noArgs = createCoverageTracker()
  assert(noArgs.order.length === 0, 'calling with no arguments at all is handled gracefully')

  const withDupes = createCoverageTracker({ competencies: [...COMPETENCIES, COMPETENCIES[0]] })
  assert(withDupes.order.length === 3, 'a duplicate competency id in the input list is de-duplicated (first occurrence wins)')

  const withJunk = createCoverageTracker({ competencies: [...COMPETENCIES, null, {}, { label: 'no id' }] })
  assert(withJunk.order.length === 3, 'entries with no real id are skipped rather than corrupting the tracker')
}

// ============================================================
// Section 2: recordCoverageTurn() -- evidence -> status mapping
// ============================================================
function section2() {
  console.log('\n-- Section 2: recordCoverageTurn() evidence -> status mapping --')

  const EXPECTED = { strong: 'covered', adequate: 'partial', weak: 'weak', absent: 'weak', off_topic: 'weak' }
  for (const [evidenceQuality, expectedStatus] of Object.entries(EXPECTED)) {
    let t = createCoverageTracker({ competencies: COMPETENCIES })
    t = recordCoverageTurn(t, { competencyId: 'ownership', questionId: 'q1', evidenceQuality })
    assert(t.items.ownership.status === expectedStatus, `evidence_quality "${evidenceQuality}" maps to coverage status "${expectedStatus}"`)
    assert(t.items.ownership.best_evidence_quality === evidenceQuality, `best_evidence_quality records the single turn's evidence_quality`)
    assert(t.items.ownership.turns.length === 1, 'exactly one turn is recorded')
    assert(t.items.ownership.turns[0].questionId === 'q1', 'the turn records the questionId it came from')
  }

  // Status is monotonic -- never downgrades once shown.
  let up = createCoverageTracker({ competencies: COMPETENCIES })
  up = recordCoverageTurn(up, { competencyId: 'ownership', evidenceQuality: 'strong' })
  up = recordCoverageTurn(up, { competencyId: 'ownership', evidenceQuality: 'weak' })
  assert(up.items.ownership.status === 'covered', 'a competency that already reached "covered" is never downgraded by a later weaker turn')
  assert(up.items.ownership.turns.length === 2, 'both turns are still recorded in history even though status did not change')

  let climbing = createCoverageTracker({ competencies: COMPETENCIES })
  climbing = recordCoverageTurn(climbing, { competencyId: 'ownership', evidenceQuality: 'weak' })
  assert(climbing.items.ownership.status === 'weak', 'first weak turn: status is weak')
  climbing = recordCoverageTurn(climbing, { competencyId: 'ownership', evidenceQuality: 'adequate', isFollowUp: true })
  assert(climbing.items.ownership.status === 'partial', 'a follow-up turn with better evidence upgrades weak -> partial')
  assert(climbing.items.ownership.turns[1].isFollowUp === true, 'the follow-up turn is flagged isFollowUp:true')
  climbing = recordCoverageTurn(climbing, { competencyId: 'ownership', evidenceQuality: 'strong' })
  assert(climbing.items.ownership.status === 'covered', 'a subsequent strong turn upgrades partial -> covered')

  // best_evidence_quality always reflects the BEST seen, independent of order.
  let bestTracking = createCoverageTracker({ competencies: COMPETENCIES })
  bestTracking = recordCoverageTurn(bestTracking, { competencyId: 'ownership', evidenceQuality: 'adequate' })
  bestTracking = recordCoverageTurn(bestTracking, { competencyId: 'ownership', evidenceQuality: 'absent' })
  assert(bestTracking.items.ownership.best_evidence_quality === 'adequate', 'best_evidence_quality keeps the best-seen value even after a worse later turn')

  // Safe no-ops.
  const before = createCoverageTracker({ competencies: COMPETENCIES })
  const unknownId = recordCoverageTurn(before, { competencyId: 'not_a_real_competency', evidenceQuality: 'strong' })
  assert(unknownId === before, 'recording against an unrecognized competencyId is a safe no-op (returns the same tracker)')
  const noId = recordCoverageTurn(before, { evidenceQuality: 'strong' })
  assert(noId === before, 'recording with no competencyId at all is a safe no-op')
  const badEvidence = recordCoverageTurn(before, { competencyId: 'ownership', evidenceQuality: 'not_a_real_level' })
  assert(badEvidence.items.ownership.status === 'unanswered', 'an unrecognized evidenceQuality string does not change status')
  assert(badEvidence.items.ownership.turns.length === 1, 'the turn is still recorded (for history) even with unrecognized evidence_quality')
  assert(badEvidence.items.ownership.turns[0].evidence_quality === null, 'an unrecognized evidence_quality is stored as null, not passed through raw')
  const nullTracker = recordCoverageTurn(null, { competencyId: 'ownership', evidenceQuality: 'strong' })
  assert(nullTracker === null, 'recording against a null tracker never throws, returns null')

  // Never mutates the input tracker.
  const original = createCoverageTracker({ competencies: COMPETENCIES })
  const after = recordCoverageTurn(original, { competencyId: 'ownership', evidenceQuality: 'strong' })
  assert(after !== original, 'recordCoverageTurn() returns a new tracker object')
  assert(original.items.ownership.status === 'unanswered', 'recordCoverageTurn() never mutates the tracker passed in')
}

// ============================================================
// Section 3: Gaurav's own worked example (the governing spec's litmus test)
// ============================================================
function section3() {
  console.log('\n-- Section 3: the governing directive\'s own worked example --')
  // "Question asked: 'Tell me about a difficult customer.' Candidate gives a
  // vague one-line answer. Do NOT mark: Conflict = COVERED. Instead:
  // Conflict = PARTIAL. The engine may then ask a targeted follow-up."
  let t = createCoverageTracker({ competencies: COMPETENCIES })
  // A vague one-line answer plausibly analyzes as 'adequate' (some real
  // content, clearly insufficient depth) or weaker ('weak'/'absent') --
  // either way the hard requirement is the same: never COVERED, and still
  // open for a follow-up. Verify both plausible readings.
  for (const vagueEvidence of ['adequate', 'weak']) {
    let vague = recordCoverageTurn(t, { competencyId: 'conflict_resolution', questionId: 'q1', evidenceQuality: vagueEvidence })
    assert(vague.items.conflict_resolution.status !== 'covered', `a vague one-line answer (evidence_quality:"${vagueEvidence}") is NEVER marked covered`)
    assert(!isCompetencyCovered(vague, 'conflict_resolution'), `isCompetencyCovered() agrees: not covered for evidence_quality:"${vagueEvidence}"`)
    // Not-covered means it remains a real, eligible candidate -- prove this
    // directly rather than via selectNextCompetency()'s immediate pick
    // (which correctly prefers fresh, still-unanswered ground first; see
    // module header). Once the other two competencies are excluded (as if
    // already handled), this one surfaces as the next pick.
    const onceOthersDone = selectNextCompetency({ tracker: vague, excludeIds: ['ownership', 'communication_clarity'] })
    assert(onceOthersDone?.id === 'conflict_resolution', `the competency remains a real, selectable candidate for a follow-up / re-probe (evidence_quality:"${vagueEvidence}")`)
  }
  // The specific case in the directive's own prose is closest to 'adequate'
  // (a real, if thin, answer) -- confirm it lands exactly on PARTIAL, the
  // exact label used in the example.
  const exact = recordCoverageTurn(t, { competencyId: 'conflict_resolution', questionId: 'q1', evidenceQuality: 'adequate' })
  assert(exact.items.conflict_resolution.status === 'partial', 'the directive\'s literal "vague one-liner" example (adequate evidence) resolves to exactly "partial"')
}

// ============================================================
// Section 4: getCoverageItem() / isCompetencyCovered()
// ============================================================
function section4() {
  console.log('\n-- Section 4: getCoverageItem() / isCompetencyCovered() --')
  let t = createCoverageTracker({ competencies: COMPETENCIES })
  assert(getCoverageItem(t, 'ownership')?.id === 'ownership', 'getCoverageItem returns the right item')
  assert(getCoverageItem(t, 'not_real') === null, 'getCoverageItem returns null for an unknown id, never throws')
  assert(getCoverageItem(null, 'ownership') === null, 'getCoverageItem on a null tracker returns null, never throws')
  assert(isCompetencyCovered(t, 'ownership') === false, 'a fresh tracker reports isCompetencyCovered:false')
  t = recordCoverageTurn(t, { competencyId: 'ownership', evidenceQuality: 'strong' })
  assert(isCompetencyCovered(t, 'ownership') === true, 'isCompetencyCovered:true once strong evidence is recorded')
}

// ============================================================
// Section 5: selectNextCompetency() -- priority ordering
// ============================================================
function section5() {
  console.log('\n-- Section 5: selectNextCompetency() priority ordering --')

  // Fresh tracker: everything unanswered -> plan order (first entry) wins.
  const fresh = createCoverageTracker({ competencies: COMPETENCIES })
  assert(selectNextCompetency({ tracker: fresh })?.id === 'ownership', 'a fully fresh tracker selects the first competency in declared plan order')

  // Unanswered outranks partial and weak -- fresh ground before revisiting
  // an already-attempted competency (see module header for the reasoning).
  let mixed = createCoverageTracker({ competencies: COMPETENCIES })
  mixed = recordCoverageTurn(mixed, { competencyId: 'ownership', evidenceQuality: 'weak' })
  mixed = recordCoverageTurn(mixed, { competencyId: 'conflict_resolution', evidenceQuality: 'adequate' })
  // communication_clarity is still fully unanswered.
  assert(selectNextCompetency({ tracker: mixed })?.id === 'communication_clarity', 'an unanswered competency is selected ahead of weak/partial ones')

  // Once everything has been touched, partial outranks weak.
  let allTouched = createCoverageTracker({ competencies: COMPETENCIES })
  allTouched = recordCoverageTurn(allTouched, { competencyId: 'ownership', evidenceQuality: 'weak' })
  allTouched = recordCoverageTurn(allTouched, { competencyId: 'conflict_resolution', evidenceQuality: 'adequate' })
  allTouched = recordCoverageTurn(allTouched, { competencyId: 'communication_clarity', evidenceQuality: 'weak' })
  assert(selectNextCompetency({ tracker: allTouched })?.id === 'conflict_resolution', 'once nothing is unanswered, partial outranks weak')

  // Covered competencies are never selected again.
  let oneCovered = createCoverageTracker({ competencies: COMPETENCIES })
  oneCovered = recordCoverageTurn(oneCovered, { competencyId: 'ownership', evidenceQuality: 'strong' })
  const afterCovered = selectNextCompetency({ tracker: oneCovered })
  assert(afterCovered?.id !== 'ownership', 'a covered competency is never selected again')
  assert(['conflict_resolution', 'communication_clarity'].includes(afterCovered?.id), 'selection moves on to a still-open competency')

  // excludeIds (e.g. the competency currently mid-follow-up).
  const excluded = selectNextCompetency({ tracker: fresh, excludeIds: ['ownership'] })
  assert(excluded?.id === 'conflict_resolution', 'excludeIds skips a competency even if it would otherwise rank first')

  // All covered -> null (priority #6: ready to close).
  let allCovered = createCoverageTracker({ competencies: COMPETENCIES })
  for (const c of COMPETENCIES) allCovered = recordCoverageTurn(allCovered, { competencyId: c.id, evidenceQuality: 'strong' })
  assert(selectNextCompetency({ tracker: allCovered }) === null, 'once every competency is covered, selectNextCompetency returns null')
  assert(isCoverageComplete(allCovered) === true, 'isCoverageComplete agrees once everything is covered')
  assert(isCoverageComplete(fresh) === false, 'isCoverageComplete is false while real work remains')

  // JD relevance breaks ties among same-status, same-urgency competencies.
  const jd = 'We need someone excellent at conflict resolution and de-escalating disagreements with customers.'
  const jdTie = createCoverageTracker({ competencies: [COMPETENCIES[1], COMPETENCIES[2]] }) // conflict_resolution, communication_clarity -- both unanswered
  const jdPick = selectNextCompetency({ tracker: jdTie, jobDescription: jd })
  assert(jdPick?.id === 'conflict_resolution', 'a JD that emphasizes one competency\'s own words breaks a same-status tie in its favor')
  const noJdPick = selectNextCompetency({ tracker: jdTie })
  assert(noJdPick?.id === 'conflict_resolution', 'without a JD, plan declaration order still decides the same tie (conflict_resolution was declared first)')

  // Resume relevance as a secondary tie-breaker (after JD, before plan order).
  const resumeTie = createCoverageTracker({ competencies: [COMPETENCIES[2], COMPETENCIES[1]] }) // communication_clarity declared FIRST this time
  const resumePick = selectNextCompetency({ tracker: resumeTie, resumeText: 'Resolved numerous escalated conflict situations with enterprise customers.' })
  assert(resumePick?.id === 'conflict_resolution', 'resume relevance can override plan declaration order when no JD is present')

  // Degenerate inputs never throw.
  assert(selectNextCompetency({ tracker: null }) === null, 'selectNextCompetency on a null tracker returns null, never throws')
  assert(selectNextCompetency({}) === null, 'selectNextCompetency with no tracker at all returns null, never throws')
  assert(selectNextCompetency() === null, 'selectNextCompetency called with no arguments at all returns null, never throws')
}

// ============================================================
// Section 6: summarizeCoverage() / isCoverageComplete()
// ============================================================
function section6() {
  console.log('\n-- Section 6: summarizeCoverage() --')
  let t = createCoverageTracker({ competencies: COMPETENCIES })
  let s = summarizeCoverage(t)
  assert(s.total === 3 && s.unanswered === 3 && s.covered === 0, 'a fresh tracker summarizes as all-unanswered')
  assert(s.percent_covered === 0, 'percent_covered is 0 for a fresh tracker')

  t = recordCoverageTurn(t, { competencyId: 'ownership', evidenceQuality: 'strong' })
  t = recordCoverageTurn(t, { competencyId: 'conflict_resolution', evidenceQuality: 'adequate' })
  s = summarizeCoverage(t)
  assert(s.covered === 1 && s.partial === 1 && s.unanswered === 1, 'summarizeCoverage correctly buckets a mix of statuses')
  assert(s.percent_covered === 33, 'percent_covered rounds 1/3 to 33')

  assert(summarizeCoverage(null).total === 0, 'summarizeCoverage on a null tracker returns a safe zeroed summary, never throws')
  assert(COVERAGE_STATUSES.length === 4, 'COVERAGE_STATUSES exposes exactly the 4 tracked statuses')
  assert(EVIDENCE_QUALITY_LEVELS.length === 5, 'EVIDENCE_QUALITY_LEVELS mirrors answer-analysis.service.js\'s 5 levels')
}

// ============================================================
// Section 7: describeCoverage() / toPublicCoverageView()
// ============================================================
function section7() {
  console.log('\n-- Section 7: describeCoverage() / toPublicCoverageView() --')
  assert(describeCoverage(null) === '', 'describeCoverage(null) never throws, returns empty string')
  assert(describeCoverage(createCoverageTracker({})) === '', 'describeCoverage of an empty tracker returns empty string')

  let t = createCoverageTracker({ competencies: COMPETENCIES })
  t = recordCoverageTurn(t, { competencyId: 'ownership', evidenceQuality: 'strong' })
  const desc = describeCoverage(t)
  assert(desc.includes('1/3 covered'), 'describeCoverage renders the real covered/total ratio')
  assert(desc.includes('Ownership: covered'), 'describeCoverage lists a touched competency by label and status')
  assert(!desc.includes('Conflict Resolution:') && !desc.includes('Communication Clarity:'), 'describeCoverage omits still-unanswered competencies from the per-item list (keeps it focused on what has actually happened)')

  const view = toPublicCoverageView(t)
  assert(view.total === 3 && view.covered === 1, 'toPublicCoverageView exposes aggregate counts')
  assert(!('items' in view) && !JSON.stringify(view).includes('turns'), 'toPublicCoverageView never exposes per-turn detail (evidence notes/questionIds), only aggregate counts')
}

function run() {
  section1()
  section2()
  section3()
  section4()
  section5()
  section6()
  section7()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll competency-coverage assertions passed.')
}

run()
