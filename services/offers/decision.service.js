// v3.1.8 — Deterministic Decision Support.
// Pros / cons / risks / impacts are derived from readiness dimensions +
// compensation analysis. LLM adds a short narrative recommendation but
// NEVER overrides the numeric ranking.
import { aiService } from '@/services/ai/ai.service'
import { compensationService } from './compensation.service'
import { offerReadinessService } from './readiness.service'

async function _llmJSON(system, user, { timeoutMs = 20000, temperature = 0.3 } = {}) {
  try {
    const p = aiService.provider(); const started = Date.now()
    const out = await Promise.race([
      p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature }),
      new Promise((_, rj) => setTimeout(() => rj(new Error('llm_timeout')), timeoutMs)),
    ])
    return { ...out, _ai_ms: Date.now() - started }
  } catch (e) { return { _error: e.message } }
}

export const decisionSupportService = {
  async decision({ userId, offer, currentSalaryAnnual = null, targetCompensationAnnual = null }) {
    const [comp, readiness] = await Promise.all([
      compensationService.analyze({ userId, offer }),
      offerReadinessService.score({ userId, offer, targetCompensationAnnual }),
    ])

    const pros = []
    const cons = []
    const risks = []

    // Pros derived from strong dimensions.
    for (const [dim, obj] of Object.entries(readiness.dimensions)) {
      if ((obj.value || 0) >= 75) pros.push({ area: dim, evidence: obj.rationale, score: obj.value })
      if ((obj.value || 0) < 50) cons.push({ area: dim, evidence: obj.rationale, score: obj.value })
    }

    // Financial deltas (evidence-based).
    const salaryImpact = currentSalaryAnnual
      ? { current: currentSalaryAnnual, offered: comp.totals.first_year_cash, delta: comp.totals.first_year_cash - currentSalaryAnnual, delta_pct: currentSalaryAnnual > 0 ? Number(((comp.totals.first_year_cash - currentSalaryAnnual) / currentSalaryAnnual).toFixed(3)) : null }
      : { current: null, offered: comp.totals.first_year_cash, delta: null, delta_pct: null }

    if (salaryImpact.delta_pct != null && salaryImpact.delta_pct < 0) cons.push({ area: 'salary_impact', evidence: 'First-year cash lower than current base.', score: 30 })
    if (salaryImpact.delta_pct != null && salaryImpact.delta_pct >= 0.20) pros.push({ area: 'salary_impact', evidence: `Salary hike of ${(salaryImpact.delta_pct * 100).toFixed(1)}%.`, score: 90 })

    // Risk register.
    if (comp.market_positioning?.band_position === 'below_market') risks.push({ risk: 'Offer sits below configured market band.', likelihood: 'high', mitigation: 'Negotiate base or joining bonus.' })
    if (offer.expiry_date) {
      const days = Math.max(0, Math.round((new Date(offer.expiry_date).getTime() - Date.now()) / (86400000)))
      if (days <= 3) risks.push({ risk: 'Very short response window.', likelihood: 'high', mitigation: 'Request a formal extension in writing.' })
    }
    if ((offer.work_model || 'onsite') === 'onsite' && (offer.meta?.commute_minutes || 0) > 60) risks.push({ risk: 'Long commute + onsite mandate.', likelihood: 'medium', mitigation: 'Negotiate hybrid days or relocation stipend.' })

    // Career / learning / promotion impact (deterministic composites).
    const careerImpact = { score: readiness.dimensions.career_fit.value, rationale: readiness.dimensions.career_fit.rationale }
    const learningImpact = { score: readiness.dimensions.growth_potential.value, rationale: 'Growth potential derived from roadmap coverage + level uplift.' }
    const promotionPotential = {
      score: Math.min(100, 45 + ((offer.level_uplift_years || 0) * 20) + (readiness.dimensions.long_term_value.value > 70 ? 10 : 0)),
      rationale: 'Promotion horizon derived from level uplift years + long-term value score.',
    }

    // Numeric recommendation is DETERMINISTIC.
    const recommendationTier = readiness.overall >= 78 ? 'accept' : readiness.overall >= 65 ? 'accept_with_negotiation' : readiness.overall >= 50 ? 'negotiate_and_decide' : 'lean_decline'

    // LLM writes a short narrative summary using the deterministic evidence.
    const narrative = await _llmJSON(
      "You write a short decision-support summary for a candidate. Ground every sentence in the provided readiness + compensation data. Return STRICT JSON.",
      `READINESS: ${readiness.overall} (${readiness.tier})\nDIMS: ${JSON.stringify(Object.fromEntries(Object.entries(readiness.dimensions).map(([k, v]) => [k, v.value])))}\nSALARY_IMPACT: ${JSON.stringify(salaryImpact)}\nRECOMMENDATION_TIER: ${recommendationTier}\n\nReturn JSON: { "final_recommendation": string, "why": string, "caveats": [strings] }`,
      { timeoutMs: 15000, temperature: 0.3 },
    )

    return {
      engine_version: 'v3.1.8',
      offer_id: offer.id,
      readiness_overall: readiness.overall,
      readiness_tier: readiness.tier,
      recommendation_tier: recommendationTier,
      pros, cons, risks,
      career_impact: careerImpact,
      learning_impact: learningImpact,
      salary_impact: salaryImpact,
      promotion_potential: promotionPotential,
      final_recommendation: narrative.final_recommendation || null,
      why: narrative.why || null,
      caveats: narrative.caveats || [],
      llm_used: !narrative._error,
      generated_at: new Date().toISOString(),
    }
  },
}
