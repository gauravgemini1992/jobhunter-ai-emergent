// The one-line statements about price that marketing pages repeat (home, about, FAQ, share texts, press kit, sign-up).
// They are worked out from the plan catalog, so "paid plans from ₹499 a month" can never drift away from what the pricing page
// shows and what checkout charges. Do not type a price into a marketing page: import it from here.
//
// Plain JS with no React: tests/policy/policy-content.test.mjs loads it under node.
import { SEED_PLANS, VOICE_PACK, formatInr, accessDays } from '@/services/entitlements/plan.catalog'

// The cheapest plan that renews every month.
const cheapestMonthly = SEED_PLANS
  .filter((p) => p.renewable && p.duration_days === 30 && p.price_paise > 0)
  .reduce((a, b) => (b.price_paise < a.price_paise ? b : a))

export const FROM_PRICE = formatInr(cheapestMonthly.price_paise) // "₹499"
export const VOICE_PACK_PRICE = formatInr(VOICE_PACK.price_paise) // "₹99": one extra video interview (voice only if the person prefers)

// The Free plan works for a few days from sign-up, then the tools lock; the Trial Pass is the short way in after that.
const free = SEED_PLANS.find((p) => p.code === 'free')
const trial = SEED_PLANS.find((p) => p.code === 'trial_pass')
export const FREE_DAYS = accessDays(free) // 2, or null when the catalog gives Free no time window
export const FREE_DAYS_TEXT = FREE_DAYS ? `${FREE_DAYS} ${FREE_DAYS === 1 ? 'day' : 'days'}` : null // "2 days"
export const TRIAL_PRICE = formatInr(trial.price_paise) // "₹199"
export const TRIAL_DAYS = trial.duration_days // 7

// "Start free for 2 days. Paid plans from ₹499 a month." — the default line wherever the old pages said "Free during Beta".
export const PRICING_LINE = FREE_DAYS_TEXT
  ? `Start free for ${FREE_DAYS_TEXT}. Paid plans from ${FROM_PRICE} a month.`
  : `Start free. Paid plans from ${FROM_PRICE} a month.`

// The same idea as a short fragment for a list item or a share text: "Free for 2 days, then paid plans from ₹499 a month".
export const PRICING_FRAGMENT = FREE_DAYS_TEXT
  ? `Free for ${FREE_DAYS_TEXT}, then paid plans from ${FROM_PRICE} a month`
  : `Free to start, paid plans from ${FROM_PRICE} a month`

// "No card needed to start." — true because the Free plan needs no payment details.
export const NO_CARD_LINE = 'No card needed to start.'
