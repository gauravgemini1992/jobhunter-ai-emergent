// Proves the Nova CTA-routing fix (this pass): every interview-practice
// recommendation Nova can produce must point at /interview (System A —
// interview_sessions, nav-linked, the actual complete experience) because
// that's the exact collection Nova's own context engine reads
// (repos.interview.findByUser -> interview_sessions) to decide whether to
// show these rules in the first place. Before this pass, three rules sent
// users to /mock-interview instead — a different backend (System C) with
// its own disconnected session collection, gated off by default via
// VOICE_INTERVIEW_ENABLED, and no client-side voice UI at all. A user
// following Nova's own recommendation would land somewhere Nova doesn't
// even track. Pure module, zero imports in recommendation.engine.js
// itself, so this runs with plain `node`, no Mongo, no @ aliases.
import { recommendationEngine } from '../services/nova/recommendation.engine.js'

let fails = 0
function check(cond, msg) { if (!cond) { console.error('FAIL:', msg); fails++ } else { console.log('ok:', msg) } }

// Context that should trigger ruleStartInterviewPrep (ATS >= 80, zero interviews yet)
const ctxReadyForInterview = { ats: { score: 85, id: 'ats1' }, interviews: { count: 0 }, resume: { id: 'r1' } }
const recsReady = recommendationEngine.rank(ctxReadyForInterview)
const startRec = recsReady.find(r => r.id === 'nova.rec.start_mock_interview')
check(!!startRec, 'ruleStartInterviewPrep fires for a resume-ready, never-interviewed user')
check(startRec?.cta?.href === '/interview', 'start_mock_interview CTA points at /interview (System A), not /mock-interview')

// Context that should trigger ruleImproveInterview (interviews attempted, weak avg score)
const ctxWeakInterview = { interviews: { count: 3, avgScore: 55 } }
const recsWeak = recommendationEngine.rank(ctxWeakInterview)
const improveRec = recsWeak.find(r => r.id === 'nova.rec.improve_interview')
check(!!improveRec, 'ruleImproveInterview fires for a low average interview score')
check(improveRec?.cta?.href === '/interview', 'improve_interview primary CTA points at /interview, not /mock-interview')
check(improveRec?.secondary_cta?.href === '/interview/history', 'improve_interview secondary CTA points at the real interview-history page')

// Context that should trigger ruleBoostReadiness (interview readiness < 60)
const ctxLowReadiness = { readiness: { interview: 40 } }
const recsLowReadiness = recommendationEngine.rank(ctxLowReadiness)
const boostRec = recsLowReadiness.find(r => r.id === 'nova.rec.boost_readiness')
check(!!boostRec, 'ruleBoostReadiness fires for low interview readiness')
check(boostRec?.cta?.href === '/interview', 'boost_readiness CTA points at /interview, not /mock-interview')

// Global sweep: across every rule this engine can produce, nothing should
// ever point at the disconnected /mock-interview backend anymore.
const allContexts = [
  {},
  { ats: { score: 90 }, interviews: { count: 0 }, resume: { id: 'r1' } },
  { interviews: { count: 5, avgScore: 30 } },
  { readiness: { interview: 10 }, interviews: { avgScore: 20 } },
  { resume: { id: 'r1' }, ats: { id: 'a1' }, studio: { sessions: 0 } },
  { skills: { missing: ['SQL', 'Leadership'] } },
  { applications: { last7: 0 }, resume: { id: 'r1' } },
]
const everyRec = allContexts.flatMap(c => recommendationEngine.rank(c))
const stillPointingAtMockInterview = everyRec.filter(r => r.cta?.href === '/mock-interview' || r.secondary_cta?.href === '/mock-interview')
check(stillPointingAtMockInterview.length === 0, 'no recommendation anywhere in the engine still routes to /mock-interview')

console.log(fails ? `\n${fails} FAILURES` : '\nAll Nova interview-routing checks passed.')
process.exit(fails ? 1 : 0)
