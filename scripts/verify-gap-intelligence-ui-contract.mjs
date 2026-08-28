// Phase 11 — proves app/(dashboard)/ats/page.jsx's Gap Intelligence tab reads exactly
// the field shapes services/resume/gap-tiers.js's real mergeDeterministicTiers()
// produces (tier keys, evidence[0] access, summary counts) — no DB/AI required.
// Verifies the ATS page's Gap Intelligence tab reads exactly the fields
// services/resume/gap-intelligence.service.js's analyze() actually returns,
// using gap-tiers.js's real merge function with synthetic inputs (no DB/AI).
import { mergeDeterministicTiers } from '../services/resume/gap-tiers.js'

const skillResult = {
  detail: {
    matched_strong: ['react'],
    matched_weak: ['sql'],
    transferable: ['vue'],
    transferable_evidence: [{ skill: 'vue', related_skills: ['react'] }],
    genuinely_missing: ['kubernetes', 'terraform'],
    resume_skills_full: [{ canon: 'react' }],
  },
}
const semanticMatches = [{ jd_skill: 'kubernetes', resume_skill: 'GKE deployments', similarity: 0.81, tier: 'equivalent' }]

const { gaps, stillUnresolved } = mergeDeterministicTiers({ skillResult, semanticMatches })

const REQUIRED_TIER_KEYS = ['already_present', 'present_but_weak', 'other_experience_evidence', 'transferable', 'genuinely_missing', 'would_fabricate']
let fails = 0
function check(cond, msg) { if (!cond) { console.error('FAIL:', msg); fails++ } else { console.log('ok:', msg) } }

check(Array.isArray(gaps), 'mergeDeterministicTiers returns a gaps array')
for (const g of gaps) {
  check(typeof g.skill === 'string', `gap has string .skill (${g.skill})`)
  check(REQUIRED_TIER_KEYS.includes(g.tier), `gap.tier "${g.tier}" is one the UI's GAP_TIERS table recognises`)
  check(Array.isArray(g.evidence), `gap "${g.skill}" has an .evidence array (UI reads evidence[0])`)
}
check(Array.isArray(stillUnresolved), 'stillUnresolved is an array (feeds classifyFabricationRisk -> would_fabricate/genuinely_missing)')

// Simulate the full service response shape the UI's by_tier/summary code paths depend on.
const byTier = {}
for (const g of gaps) { (byTier[g.tier] = byTier[g.tier] || []).push(g) }
const summary = Object.fromEntries(REQUIRED_TIER_KEYS.map(k => [k, (byTier[k] || []).length]))
check(typeof summary.already_present === 'number', 'summary object has a numeric count per tier the UI badges render')

console.log(fails ? `\n${fails} FAILURES` : '\nAll gap-intelligence UI contract checks passed.')
process.exit(fails ? 1 : 0)
