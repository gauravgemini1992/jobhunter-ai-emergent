// v3.1.8 — Negotiation Intelligence.
// LLM generates NARRATIVE talking points; every talking point must be tied
// to a concrete data point from readiness / compensation analysis. Never
// fabricate employer-internal policies. If uncertain, disclose.
import { aiService } from '@/services/ai/ai.service'
import { compensationService } from './compensation.service'
import { offerReadinessService } from './readiness.service'
import { offerConfig } from './config'

async function _llmJSON(system, user, { timeoutMs = 25000, temperature = 0.3 } = {}) {
  try {
    const p = aiService.provider(); const started = Date.now()
    const out = await Promise.race([
      p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature }),
      new Promise((_, rj) => setTimeout(() => rj(new Error('llm_timeout')), timeoutMs)),
    ])
    return { ...out, _ai_ms: Date.now() - started, _ai_provider: p.name }
  } catch (e) { return { _error: e.message } }
}

function _deterministicOpportunities({ readiness, compensation }) {
  const items = []
  const bp = compensation.market_positioning?.band_position
  if (bp === 'below_market' || bp === 'at_market') {
    items.push({ template: 'base_salary_bump', priority: bp === 'below_market' ? 'high' : 'medium', reason: `Base+bonus sits ${bp.replace('_', ' ')} vs. configured market range.`, evidence: { band_position: bp, market_positioning: compensation.market_positioning } })
  }
  if (!compensation.components?.joining_bonus_one_time) {
    items.push({ template: 'joining_bonus', priority: 'medium', reason: 'No joining bonus present — typical negotiation lever.', evidence: { joining_bonus_one_time: 0 } })
  }
  if (!compensation.components?.equity_total_value) {
    items.push({ template: 'equity_refresh', priority: 'medium', reason: 'No equity component present — negotiate a grant or refresh cycle.', evidence: { equity_total_value: 0 } })
  }
  if (!compensation.benefits?.learning_stipend) {
    items.push({ template: 'benefits_expansion', priority: 'low', reason: 'No learning stipend — easy to add without base movement.', evidence: {} })
  }
  if ((compensation.work_model || 'onsite') === 'onsite') {
    items.push({ template: 'work_model_flexibility', priority: 'low', reason: 'Onsite offer — explore hybrid or remote days as an alternative to comp bump.', evidence: {} })
  }
  if (readiness.overall >= 75) {
    items.push({ template: 'title_upgrade', priority: 'medium', reason: 'High Offer-Fit tier — leverage strong candidate profile for title upgrade.', evidence: { readiness_overall: readiness.overall } })
  }
  return items
}

export const negotiationService = {
  async guidance({ userId, offer, competingOffers = [], targetCompensationAnnual = null, tone = 'professional' }) {
    if (!offer) { const e = new Error('offer required'); e.code = 'BAD_INPUT'; throw e }

    const [compensation, readiness, templates] = await Promise.all([
      compensationService.analyze({ userId, offer }),
      offerReadinessService.score({ userId, offer, targetCompensationAnnual }),
      offerConfig.negotiationTemplates(),
    ])

    const opportunities = _deterministicOpportunities({ readiness, compensation })
      .filter(o => templates.includes(o.template))

    // LLM produces narrative talking points GROUNDED in the deterministic
    // opportunities and evidence above. Zero fabrication.
    const llmCtx = {
      offer_summary: { company: offer.company, role: offer.role, currency: compensation.currency, totals: compensation.totals, market_positioning: compensation.market_positioning, work_model: compensation.work_model, benefits: compensation.benefits },
      readiness_summary: { overall: readiness.overall, tier: readiness.tier, dimensions: Object.fromEntries(Object.entries(readiness.dimensions || {}).map(([k, v]) => [k, v.value])) },
      opportunities,
      competing_offers: (competingOffers || []).slice(0, 4).map(o => ({ company: o.company, role: o.role, currency: o.currency, totals: o.totals || null })),
      tone,
    }

    const narrative = await _llmJSON(
      "You write negotiation guidance for a candidate. Ground EVERY talking point in the provided offer data + readiness scores. Never fabricate employer policies, internal levels, salary bands, or team information. If uncertain, say so. Return STRICT JSON.",
      `CANDIDATE OFFER + READINESS CONTEXT:\n${JSON.stringify(llmCtx).slice(0, 6000)}\n\nReturn JSON: { "talking_points": [{ "opening": string, "lever": string, "template": string, "suggested_ask": string, "justification": string }], "suggested_counter_offers": [{ "template": string, "current": string, "suggested": string, "rationale": string }], "benefits_to_negotiate": [strings], "preparation_tips": [strings], "risk_assessment": [{ "risk": string, "mitigation": string, "likelihood": "high|medium|low" }], "disclaimer": string, "confidence": "high|medium|low" }`,
      { timeoutMs: 25000, temperature: 0.35 },
    )

    return {
      engine_version: 'v3.1.8',
      offer_id: offer.id,
      opportunities,
      talking_points: narrative.talking_points || [],
      suggested_counter_offers: narrative.suggested_counter_offers || [],
      benefits_to_negotiate: narrative.benefits_to_negotiate || [],
      preparation_tips: narrative.preparation_tips || [],
      risk_assessment: narrative.risk_assessment || [],
      disclaimer: narrative.disclaimer || 'Guidance uses only publicly known best practices and the numbers you provided. No fabricated employer policies.',
      confidence: narrative.confidence || 'medium',
      llm_used: !narrative._error,
      ai_ms: narrative._ai_ms || null,
      compensation_snapshot: compensation,
      readiness_snapshot: { overall: readiness.overall, tier: readiness.tier, dimensions: Object.fromEntries(Object.entries(readiness.dimensions || {}).map(([k, v]) => [k, v.value])) },
      generated_at: new Date().toISOString(),
    }
  },
}
