// The one-line statements about price that marketing pages repeat (home, about, FAQ, share texts, press kit, sign-up).
// They are worked out from the plan catalog, so "paid plans from ₹200 a month" can never drift away from what the pricing page
// shows and what checkout charges. Do not type a price into a marketing page: import it from here.
//
// Plain JS with no React: tests/policy/policy-content.test.mjs loads it under node.
import { SEED_PLANS, VOICE_PACK, formatInr } from '@/services/entitlements/plan.catalog'

// The cheapest plan that renews every month.
const cheapestMonthly = SEED_PLANS
  .filter((p) => p.renewable && p.duration_days === 30 && p.price_paise > 0)
  .reduce((a, b) => (b.price_paise < a.price_paise ? b : a))

export const FROM_PRICE = formatInr(cheapestMonthly.price_paise) // "₹200"
export const VOICE_PACK_PRICE = formatInr(VOICE_PACK.price_paise) // "₹99": one extra voice or video interview

// "Start free. Paid plans from ₹200 a month." — the default line wherever the old pages said "Free during Beta".
export const PRICING_LINE = `Start free. Paid plans from ${FROM_PRICE} a month.`

// The same idea as a short fragment for a list item or a share text: "Free to start, paid plans from ₹200 a month".
export const PRICING_FRAGMENT = `Free to start, paid plans from ${FROM_PRICE} a month`

// "No card needed to start." — true because the Free plan needs no payment details.
export const NO_CARD_LINE = 'No card needed to start.'
