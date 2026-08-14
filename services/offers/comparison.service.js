// v3.1.8 — Deterministic Multi-Offer Comparison.
// Every dimension score is deterministic (no LLM). Callers can pass
// per-user weights; defaults come from offer config.
import { compensationService } from './compensation.service'
import { offerReadinessService } from './readiness.service'
import { offerConfig, COMPARISON_DIMENSIONS, clamp } from './config'

function _rank(scores) {
  const ranked = [...scores].sort((a, b) => b.value - a.value)
  return Object.fromEntries(ranked.map((s, i) => [s.offer_id, i + 1]))
}

function _workModelScore(model) { return ({ remote: 90, hybrid: 75, onsite: 60 })[model || 'onsite'] || 60 }

function _wlbScore(offer, comp) {
  const leave = comp.leave || {}
  const base = leave.unlimited_pto ? 88 : Math.min(95, 55 + (leave.annual_leave_days || 0) * 1.4)
  const parentalBoost = Math.min(10, (leave.parental_leave_weeks || 0) * 0.6)
  const workModelBoost = { remote: 8, hybrid: 4, onsite: 0 }[offer.work_model || 'onsite'] || 0
  return clamp(base + parentalBoost + workModelBoost)
}

function _learningScore(comp) {
  const l = comp.benefits?.learning_stipend || 0
  const base = l >= 200000 ? 95 : l >= 100000 ? 85 : l >= 50000 ? 75 : l >= 20000 ? 60 : 50
  return clamp(base + (comp.benefits?.wellness_stipend ? 4 : 0))
}

function _commuteScore(offer) {
  // Higher is BETTER: remote > hybrid > onsite. Users can override via meta.
  const model = offer.work_model || 'onsite'
  const commute = offer.meta?.commute_minutes
  if (model === 'remote') return 95
  if (typeof commute === 'number') return clamp(95 - Math.min(60, commute) * 1.1)
  return model === 'hybrid' ? 78 : 62
}

function _remoteFlexScore(offer) {
  const m = offer.work_model || 'onsite'
  const days = offer.meta?.remote_days_per_week
  if (m === 'remote') return 95
  if (typeof days === 'number') return clamp(50 + days * 8)
  return m === 'hybrid' ? 72 : 40
}

export const offerComparisonService = {
  async compare({ userId, offers = [], targetCompensationAnnual = null, weights: overrideWeights = null }) {
    if (!Array.isArray(offers) || offers.length < 1) { const e = new Error('offers[] required'); e.code = 'BAD_INPUT'; throw e }
    const weights = { ...(await offerConfig.comparisonWeights()), ...(overrideWeights || {}) }

    const perOffer = []
    for (const offer of offers) {
      const [comp, readiness] = await Promise.all([
        compensationService.analyze({ userId, offer }),
        offerReadinessService.score({ userId, offer, targetCompensationAnnual }),
      ])

      const compScore = readiness.dimensions.financial_fit.value
      const careerScore = readiness.dimensions.career_fit.value
      const skillScore = readiness.dimensions.skill_alignment.value
      const growthScore = readiness.dimensions.growth_potential.value
      const wlbScore = _wlbScore(offer, comp)
      const learnScore = _learningScore(comp)
      const commuteScore = _commuteScore(offer)
      const remoteScore = _remoteFlexScore(offer)

      const dimensionScores = {
        compensation:         { value: compScore,   evidence: { first_year_cash: comp.totals.first_year_cash, steady_state_total_comp: comp.totals.steady_state_total_comp, band_position: comp.market_positioning?.band_position || null } },
        career_growth:        { value: careerScore, evidence: { source: 'interview_readiness_overall' } },
        learning_opportunity: { value: learnScore,  evidence: { learning_stipend: comp.benefits?.learning_stipend || 0, wellness_stipend: comp.benefits?.wellness_stipend || 0 } },
        work_life_balance:    { value: wlbScore,    evidence: comp.leave },
        role_alignment:       { value: skillScore,  evidence: { source: 'career_gap_readiness' } },
        skill_growth:         { value: growthScore, evidence: { has_roadmap: readiness.context.has_roadmap, level_uplift_years: offer.level_uplift_years || 0 } },
        commute_location:     { value: commuteScore, evidence: { work_model: offer.work_model, commute_minutes: offer.meta?.commute_minutes || null } },
        remote_flexibility:   { value: remoteScore, evidence: { work_model: offer.work_model, remote_days_per_week: offer.meta?.remote_days_per_week || null } },
      }

      const overall = Math.round(COMPARISON_DIMENSIONS.reduce((acc, k) => acc + (dimensionScores[k]?.value || 0) * (weights[k] || 0), 0))

      perOffer.push({
        offer_id: offer.id, company: offer.company, role: offer.role,
        value: overall, dimensions: dimensionScores,
        readiness_overall: readiness.overall, readiness_tier: readiness.tier,
        totals: comp.totals,
      })
    }

    // Rank per dimension + overall.
    const overallRank = _rank(perOffer)
    const perDimensionRanks = {}
    for (const dim of COMPARISON_DIMENSIONS) {
      const arr = perOffer.map(o => ({ offer_id: o.offer_id, value: o.dimensions[dim].value }))
      perDimensionRanks[dim] = _rank(arr)
    }
    const recommended = perOffer.reduce((best, cur) => (!best || cur.value > best.value ? cur : best), null)

    return {
      engine_version: 'v3.1.8',
      total_offers: offers.length,
      weights,
      offers: perOffer,
      overall_rank: overallRank,
      per_dimension_rank: perDimensionRanks,
      recommended_offer_id: recommended?.offer_id || null,
      generated_at: new Date().toISOString(),
    }
  },
}
