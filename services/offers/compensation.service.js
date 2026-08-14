// v3.1.8 — Deterministic Compensation Analysis.
// Normalises every compensation input (base, bonus, equity, variable,
// joining/retention bonus) to an annualized total in the offer's currency
// AND in INR (via configured FX rates). Never fabricates market data —
// the salary comparison hits the existing `salaryService` (which itself
// reads a configured dataset from system_config).
import { salaryService } from '@/services/career/career.service'
import { offerConfig, clamp } from './config'

function _num(x) { const n = Number(x); return Number.isFinite(n) ? n : 0 }

export const compensationService = {
  // Convert an amount from one currency to INR using the config-driven FX map.
  async _toInr(amount, currency, fxRates = null) {
    const map = fxRates || await offerConfig.fxRates()
    const rate = map[currency] ?? 1
    return _num(amount) * rate
  },

  // Break the offer into structured components + annualized totals.
  // Vesting horizon defaults to 4 years for equity (config-driven per offer).
  async analyze({ userId, offer }) {
    if (!offer) { const e = new Error('offer required'); e.code = 'BAD_INPUT'; throw e }
    const currency = offer.currency || 'INR'
    const c = offer.compensation || {}
    const vestingYears = _num(c.equity_vesting_years) || 4

    // Equity annualization — default straight-line if unlock schedule missing.
    const equityTotal = _num(c.equity_total_value)
    const equityAnnual = vestingYears > 0 ? equityTotal / vestingYears : 0

    const variableAnnual = _num(c.variable_pay_annual)
    const bonusAnnual    = _num(c.bonus_annual)
    const base           = _num(c.base_annual)
    const joiningBonus   = _num(c.joining_bonus_one_time)
    const retentionBonus = _num(c.retention_bonus_one_time)

    // First-year total-cash — useful for negotiation talking points.
    const firstYearCash = base + bonusAnnual + variableAnnual + joiningBonus
    // Steady-state annualised TC.
    const steadyStateTC = base + bonusAnnual + variableAnnual + equityAnnual

    const fxRates = await offerConfig.fxRates()
    const [baseInr, bonusInr, variableInr, equityInr, joiningInr, retentionInr, firstYearInr, steadyStateInr] = await Promise.all([
      this._toInr(base, currency, fxRates),
      this._toInr(bonusAnnual, currency, fxRates),
      this._toInr(variableAnnual, currency, fxRates),
      this._toInr(equityAnnual, currency, fxRates),
      this._toInr(joiningBonus, currency, fxRates),
      this._toInr(retentionBonus, currency, fxRates),
      this._toInr(firstYearCash, currency, fxRates),
      this._toInr(steadyStateTC, currency, fxRates),
    ])

    // Market comparison — delegate to existing salaryService (no fabrication).
    let market = null
    try {
      market = await salaryService.estimate({
        userId, resumeId: offer.links?.resumeId, targetRole: offer.role,
        level: offer.level || 'mid', country: offer.country || 'IN',
      })
    } catch { market = null }

    let marketPositioning = null
    if (market && market.estimated) {
      const midpoint = ((market.market_range?.min || 0) + (market.market_range?.max || 0)) / 2
      const bandCurrency = market.currency || currency
      const bandCurrencyMultiplier = (fxRates[bandCurrency] ?? 1) / (fxRates[currency] ?? 1)
      const midpointInOfferCurrency = midpoint * bandCurrencyMultiplier
      const pct = midpointInOfferCurrency > 0 ? (base + bonusAnnual) / midpointInOfferCurrency : null
      marketPositioning = {
        band_source: market.band_source, currency: bandCurrency,
        market_range: market.market_range,
        midpoint_in_offer_currency: Math.round(midpointInOfferCurrency),
        base_plus_bonus_vs_midpoint_pct: pct != null ? Number(pct.toFixed(3)) : null,
        band_position: pct == null ? null : pct < 0.85 ? 'below_market' : pct < 1.05 ? 'at_market' : pct < 1.2 ? 'above_market' : 'well_above_market',
        confidence: market.confidence || 'medium',
        disclaimer: market.disclaimer,
      }
    }

    // Benefits + leave normalisation.
    const benefits = {
      medical_insurance:      !!(c.benefits?.medical_insurance),
      life_insurance:         !!(c.benefits?.life_insurance),
      disability_insurance:   !!(c.benefits?.disability_insurance),
      retirement_401k_match_pct: _num(c.benefits?.retirement_match_pct) || 0,
      wellness_stipend:       _num(c.benefits?.wellness_stipend_annual) || 0,
      learning_stipend:       _num(c.benefits?.learning_stipend_annual) || 0,
      relocation_covered:     !!(c.benefits?.relocation_covered),
      other:                  c.benefits?.other || [],
    }
    const leave = {
      annual_leave_days:      _num(c.leave?.annual_leave_days) || 0,
      sick_leave_days:        _num(c.leave?.sick_leave_days) || 0,
      parental_leave_weeks:   _num(c.leave?.parental_leave_weeks) || 0,
      sabbatical_weeks:       _num(c.leave?.sabbatical_weeks) || 0,
      unlimited_pto:          !!(c.leave?.unlimited_pto),
    }

    return {
      engine_version: 'v3.1.8',
      offer_id: offer.id,
      currency,
      components: {
        base_annual: base, bonus_annual: bonusAnnual, variable_pay_annual: variableAnnual,
        equity_total_value: equityTotal, equity_vesting_years: vestingYears, equity_annualized: Math.round(equityAnnual),
        joining_bonus_one_time: joiningBonus, retention_bonus_one_time: retentionBonus,
      },
      totals: {
        first_year_cash: Math.round(firstYearCash),
        steady_state_total_comp: Math.round(steadyStateTC),
      },
      normalized_inr: {
        base_inr: Math.round(baseInr), bonus_inr: Math.round(bonusInr),
        variable_inr: Math.round(variableInr), equity_annual_inr: Math.round(equityInr),
        joining_bonus_inr: Math.round(joiningInr), retention_bonus_inr: Math.round(retentionInr),
        first_year_cash_inr: Math.round(firstYearInr),
        steady_state_total_comp_inr: Math.round(steadyStateInr),
      },
      market_positioning: marketPositioning,
      benefits, leave,
      work_model: offer.work_model || 'onsite',
      employment_type: offer.employment_type || 'full_time',
    }
  },

  // Financial fit score (0-100) — uses target compensation if provided.
  async financialFit({ userId, offer, targetCompensationAnnual = null }) {
    const analysis = await this.analyze({ userId, offer })
    const thresholds = await offerConfig.financialThresholds()
    const steady = analysis.totals.steady_state_total_comp
    if (!targetCompensationAnnual || targetCompensationAnnual <= 0) {
      // Fall back to market positioning.
      const bp = analysis.market_positioning?.band_position
      const value = bp === 'well_above_market' ? 92 : bp === 'above_market' ? 82 : bp === 'at_market' ? 70 : bp === 'below_market' ? 45 : 60
      return { value, evidence: { source: 'market_positioning', band_position: bp || 'unknown', steady_state_total_comp: steady }, rationale: 'No user-defined target compensation — scored against configured market band.' }
    }
    const ratio = steady / _num(targetCompensationAnnual)
    let value
    if (ratio >= thresholds.stretch_pct) value = 95
    else if (ratio >= thresholds.target_hit_pct) value = 85
    else if (ratio >= thresholds.min_acceptable) value = 65
    else if (ratio >= thresholds.critical_lo) value = 45
    else value = 25
    return { value: clamp(value), evidence: { source: 'user_target', ratio_to_target: Number(ratio.toFixed(3)), target: targetCompensationAnnual, steady_state_total_comp: steady }, rationale: `Steady-state TC / target = ${ratio.toFixed(2)}.` }
  },
}
