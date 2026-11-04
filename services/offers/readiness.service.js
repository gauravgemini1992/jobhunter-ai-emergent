// v3.1.8 — Deterministic Offer Readiness Scoring.
// Reuses Career Gap (skill alignment) + Interview Readiness (career fit) +
// deterministic financial fit. Every score carries evidence + reasoning.
import { repos } from '@/repositories'
import { careerGapService } from '@/services/career/career.service'
import { interviewIntelService } from '@/services/interview/intelligence.service'
import { compensationService } from './compensation.service'
import { offerConfig, READINESS_DIMENSIONS, clamp } from './config'

async function _optional(promise) { try { return await promise } catch { return null } }

function _monthsBetween(a, b) {
  try { const ms = new Date(a).getTime() - new Date(b).getTime(); return ms / (1000 * 60 * 60 * 24 * 30) } catch { return 0 }
}

export const offerReadinessService = {
  async score({ userId, offer, targetCompensationAnnual = null }) {
    if (!offer) { const e = new Error('offer required'); e.code = 'BAD_INPUT'; throw e }
    const weights = await offerConfig.readinessWeights()

    const [comp, gap, readiness, roadmap] = await Promise.all([
      compensationService.analyze({ userId, offer }),
      _optional(offer.links?.resumeId && offer.role ? careerGapService.analyze({ userId, resumeId: offer.links.resumeId, targetRole: offer.role, atsReportId: offer.links?.atsReportId || null, enrich: false }) : null),
      _optional(offer.links?.resumeId ? interviewIntelService.readinessScore({ userId, resumeId: offer.links.resumeId, targetRole: offer.role, atsReportId: offer.links?.atsReportId || null }) : null),
      _optional(repos.roadmap?.findLatestByUser ? repos.roadmap.findLatestByUser(userId) : null),
    ])

    // ---- Financial fit (deterministic) ----
    const finFit = await compensationService.financialFit({ userId, offer, targetCompensationAnnual })

    // ---- Skill alignment (from career gap) ----
    const skillAlign = gap ? {
      value: clamp(gap.readiness_pct || 0),
      evidence: { matched: (gap.matched_skills || []).slice(0, 8), critical: (gap.critical_skills || []).slice(0, 8), missing: (gap.missing_skills || []).slice(0, 8) },
      rationale: `Career-gap readiness = ${gap.readiness_pct}. Matched ${gap.matched_skills?.length || 0}, missing ${gap.missing_skills?.length || 0}.`,
    } : { value: 60, evidence: { source: 'default' }, rationale: 'No resume/role linked — neutral baseline.' }

    // ---- Career fit (from Interview Readiness) ----
    const careerFit = readiness ? {
      value: clamp(readiness.overall),
      evidence: { readiness_tier: readiness.readiness_tier, dimensions: Object.fromEntries(Object.entries(readiness.dimensions || {}).map(([k, v]) => [k, v.value])) },
      rationale: `Reuses v3.1.6 Interview Readiness = ${readiness.overall} (${readiness.readiness_tier}).`,
    } : { value: 60, evidence: { source: 'default' }, rationale: 'No interview readiness available — neutral baseline.' }

    // ---- Growth potential (roadmap coverage + role level uplift) ----
    const roleUplift = ((offer.level_uplift_years || 0) >= 1) ? 15 : ((offer.level_uplift_years || 0) > 0) ? 8 : 0
    const growthValue = clamp(60 + roleUplift + (roadmap ? 15 : 0))
    const growthPotential = {
      value: growthValue,
      evidence: { has_roadmap: !!roadmap, level_uplift_years: offer.level_uplift_years || 0, comp_growth_signal: !!offer.compensation?.equity_total_value },
      rationale: 'Combines linked roadmap presence, level uplift and equity/variable growth signal.',
    }

    // ---- Long-term value (equity horizon, retention bonus, growth) ----
    const equityAnnualInr = comp.normalized_inr?.equity_annual_inr || 0
    const steadyInr = comp.normalized_inr?.steady_state_total_comp_inr || 0
    const equityPct = steadyInr > 0 ? equityAnnualInr / steadyInr : 0
    const longTermValue = {
      value: clamp(50 + Math.round(equityPct * 200) + (comp.components?.retention_bonus_one_time > 0 ? 8 : 0) + ((offer.compensation?.equity_vesting_years || 4) >= 4 ? 8 : 0)),
      evidence: { equity_pct_of_tc: Number(equityPct.toFixed(3)), vesting_years: offer.compensation?.equity_vesting_years || 0, retention_bonus_present: !!offer.compensation?.retention_bonus_one_time },
      rationale: 'Weighted by equity share of TC, vesting horizon and retention bonus presence.',
    }

    // ---- Offer fit (holistic offer quality: response window, work model, timing) ----
    const now = new Date().toISOString()
    const daysToExpiry = offer.expiry_date ? Math.max(0, _monthsBetween(offer.expiry_date, now) * 30) : null
    const expiryPenalty = daysToExpiry != null && daysToExpiry < 3 ? 15 : daysToExpiry != null && daysToExpiry < 7 ? 5 : 0
    const workModelBonus = { remote: 6, hybrid: 4, onsite: 0 }[offer.work_model || 'onsite'] || 0
    const offerFit = {
      value: clamp(70 + workModelBonus + (comp.benefits?.medical_insurance ? 4 : 0) + (comp.benefits?.learning_stipend > 0 ? 4 : 0) - expiryPenalty),
      evidence: { work_model: offer.work_model || 'onsite', days_to_expiry: daysToExpiry != null ? Math.round(daysToExpiry) : null, benefits: comp.benefits },
      rationale: 'Offer quality signal combining benefits, work model, response window.',
    }

    const dims = { offer_fit: offerFit, career_fit: careerFit, financial_fit: finFit, growth_potential: growthPotential, skill_alignment: skillAlign, long_term_value: longTermValue }
    const overall = Math.round(READINESS_DIMENSIONS.reduce((acc, k) => acc + (dims[k]?.value || 0) * (weights[k] || 0), 0))

    return {
      engine_version: 'v3.1.8',
      offer_id: offer.id,
      overall,
      tier: overall >= 85 ? 'excellent' : overall >= 70 ? 'strong' : overall >= 55 ? 'good' : overall >= 40 ? 'weak' : 'poor',
      dimensions: dims,
      weights,
      context: { has_gap: !!gap, has_interview_readiness: !!readiness, has_roadmap: !!roadmap },
      generated_at: new Date().toISOString(),
    }
  },
}
