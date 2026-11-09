// How the Admin Payments page reads and writes a plan.
//
// Plans come in two shapes. The plans the shop sells today carry `price_paise` and `duration_days`; older plans carry
// `amount_paise`, `interval` and `interval_count`. The page used to read only the old names, so every current plan showed a
// price of NaN and a "Cheapest" of NaN, and editing a price wrote a field nothing reads. These small functions read either shape
// and write back to the field the plan really uses.

/** The field that holds this plan's price: `amount_paise` only for an old plan that has no `price_paise`. */
export const priceKeyOf = (p) => (p && p.amount_paise != null && p.price_paise == null ? 'amount_paise' : 'price_paise')

/** The plan's price in paise (0 when it has none). */
export const paiseOf = (p) => Number(p?.[priceKeyOf(p)] ?? 0) || 0

/** An old-style plan: it states its period as an interval and has neither a `duration_days` nor a `price_paise`. */
export const usesLegacyInterval = (p) => !!p && p.interval != null && p.duration_days == null && p.price_paise == null

const inr = (paise) => `₹${(paise / 100).toLocaleString('en-IN')}`

/** "₹499", in rupees with Indian digit grouping ("₹2,500"); a plan with no price shows "₹0". */
export const priceLabel = (p) => inr(paiseOf(p))

/** How long the plan lasts, in words: "30 days", "a year", "7 days", or "" when the plan states no period. */
export function periodOf(p) {
  if (!p) return ''
  const days = Number(p.duration_days)
  if (Number.isFinite(days) && days > 0) return days === 365 || days === 366 ? 'a year' : `${days} day${days === 1 ? '' : 's'}`
  const access = Number(p.access_days)
  if (Number.isFinite(access) && access > 0) return `${access} day${access === 1 ? '' : 's'} of access`
  if (usesLegacyInterval(p) && p.interval !== 'custom') {
    const n = Number(p.interval_count) || 1
    return n > 1 ? `${n} ${p.interval}s` : `1 ${p.interval}`
  }
  return ''
}

/** "₹499 · 30 days" (just the price when the plan states no period). */
export const priceAndPeriod = (p) => [priceLabel(p), periodOf(p)].filter(Boolean).join(' · ')

/** The lowest price among the plans that cost something ("—" when none does). The Free plan is not "the cheapest plan". */
export function cheapestPaidLabel(plans) {
  const paid = (Array.isArray(plans) ? plans : []).map(paiseOf).filter((n) => n > 0)
  return paid.length ? inr(Math.min(...paid)) : '—'
}

/** The blank plan the "New plan" button starts from, in the shape the shop sells. */
export const newPlanTemplate = (count = 0) => ({
  code: '', name: '', currency: 'INR', price_paise: 0, duration_days: 30, features: [], active: true, visible: true,
  order: count + 1, display_order: count + 1,
})
