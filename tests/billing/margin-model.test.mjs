// Does every plan in the catalog still earn at least 40% after tax, payment fees and the AI, voice and video costs of a customer who
// uses the whole allowance? This is the scratchpad margin check turned into a test that reads the REAL catalog, so a price or allowance
// change that breaks the margin fails here before it reaches a customer.
//
//   margin = (net revenue - Razorpay fee - cost of the allowance used in full) / net revenue
//
//   net revenue   the listed price is GST-inclusive, so GST (18%) is carved out of it. This is the conservative case: if the
//                 business is below the GST registration threshold the carve-out disappears and every margin only improves.
//   Razorpay fee  2% platform fee + 18% GST on it = 2.36% of the price for a one-time order (Trial Pass, extra voice interview);
//                 (2% + 0.99% for recurring charges) + 18% GST = 3.528% for a subscription.
//   cost          the monthly allowance used IN FULL, for every month the payment buys. "Months" = duration_days / 30, rounded
//                 (a 7-day Trial Pass has its caps written per pass, so it counts as one).
//   unit costs    from the model price lists, converted at one exchange rate:
//                   AI action          6,000 input + 1,500 output tokens on the small model (gpt-6-luna, $0.10 / $0.50 per million)
//                   typed interview    120,000 input + 15,000 output tokens, same model
//                   voice interview    the typed-interview text cost + speech-to-text for 10 minutes + speech out for 4 minutes.
//                                      Speech prices per minute are not all published, so the voice cost is a RANGE: low, middle, high.
//                   video interview    the voice interview + the live face: Simli bills streaming minutes (Hobby plan: $10 for 1,000
//                                      minutes = $0.01 a minute), and an interview is costed at 15 minutes of face.
//                                      ONE allowance ("voice_interviews") counts video and voice-only interviews alike, so every
//                                      interview in an allowance is costed as VIDEO: the dearer way to use it (the worst case).
//
// The rule enforced: >= 40% for every paid plan and for the extra video interview at the MIDDLE cost.
// Printed, not enforced: the same table at the HIGH cost (a sensitivity check). A plan under 40% there is reported as a
// labelled WARNING, because it says "if speech costs turn out at the top of the range, look at this price again", not "this build is broken".
//
// Not in the per-interview number: Simli's Hobby plan is a flat $10 a month whether or not the 1,000 minutes are used. That is a fixed cost
// of the month (about Rs 950), not a cost of any one customer, so it is printed at the end as "sales a month it needs", not charged to a plan.
//
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/margin-model.test.mjs
import { suite } from './_helpers.mjs'
import { SEED_PLANS, VOICE_PACK, planLimits } from '@/services/entitlements/plan.catalog'

const t = suite('margin-model')

// ---------------------------------------------------------------- assumptions (every number a reader could argue with)
const FX = 95.09                 // INR per USD, mid-market rate on 27 Oct 2026
const GST = 0.18
const FEE_ORDER = 0.02 * (1 + GST)             // 2.36%
const FEE_SUBSCRIPTION = (0.02 + 0.0099) * (1 + GST) // 3.528%
const TARGET = 0.40
const usd = (x) => x * FX

const ACTION = usd((6000 * 0.10 + 1500 * 0.50) / 1e6)                     // ~Rs 0.128
const TEXT_INTERVIEW = usd((120_000 * 0.10 + 15_000 * 0.50) / 1e6)        // ~Rs 1.85
const STT = { low: usd(10 * 0.0045), high: usd(10 * 0.017) }
const TTS = { low: usd(4 * 0.02), mid: usd(4 * 0.047), high: usd(4 * 0.075) }
const VOICE = {
  mid: TEXT_INTERVIEW + (STT.low + STT.high) / 2 + TTS.mid,               // ~Rs 29.95
  high: TEXT_INTERVIEW + STT.high + TTS.high,                             // ~Rs 46.55
}
const SIMLI = { usdPerMinute: 10 / 1000, minutes: 15, hobbyUsdPerMonth: 10 }
const FACE = usd(SIMLI.usdPerMinute * SIMLI.minutes)                      // ~Rs 14.26 for the live face of one interview
const VIDEO = { mid: VOICE.mid + FACE, high: VOICE.high + FACE }          // ~Rs 44.21 and ~Rs 60.81: what one counted interview is costed at

const HOBBY_MONTH = usd(SIMLI.hobbyUsdPerMonth)                           // ~Rs 951 a month, whatever the use
const monthsOf = (plan) => (plan.trial ? 1 : Math.max(1, Math.round((plan.duration_days || 30) / 30)))
const feeRateOf = (plan) => (plan.renewable ? FEE_SUBSCRIPTION : FEE_ORDER)

function planMargin(plan, videoUnit) {
  const lim = planLimits(plan)
  const price = plan.price_paise / 100
  const net = price / (1 + GST)
  const fee = feeRateOf(plan) * price
  const cost = (lim.aiActions * ACTION + lim.textInterviews * TEXT_INTERVIEW + lim.voiceInterviews * videoUnit) * monthsOf(plan)
  return { price, net, fee, cost, margin: (net - fee - cost) / net }
}
function packMargin(videoUnit) {
  const price = VOICE_PACK.price_paise / 100
  const net = price / (1 + GST)
  const fee = FEE_ORDER * price
  return { price, net, fee, cost: videoUnit, margin: (net - fee - videoUnit) / net }
}
const minPrice = (cost, feeRate) => cost / ((1 - TARGET) / (1 + GST) - feeRate)

const paid = SEED_PLANS.filter((p) => p.price_paise > 0)
const pct = (x) => `${(x * 100).toFixed(1)}%`
const rows = [
  ...paid.map((p) => ({ name: p.name, code: p.code, mid: planMargin(p, VIDEO.mid), high: planMargin(p, VIDEO.high) })),
  { name: VOICE_PACK.name, code: VOICE_PACK.code, mid: packMargin(VIDEO.mid), high: packMargin(VIDEO.high) },
]

await t.test('the unit costs are what the scratchpad model used (so the numbers below mean what the pricing doc says)', () => {
  t.near(ACTION, 0.128, 0.001, 'AI action')
  t.near(TEXT_INTERVIEW, 1.85, 0.01, 'typed interview')
  t.near(VOICE.mid, 29.95, 0.05, 'voice interview, middle')
  t.near(VOICE.high, 46.55, 0.05, 'voice interview, high')
  t.near(FACE, 14.26, 0.01, 'the live face: 15 minutes at $0.01 a minute')
  t.near(VIDEO.mid, 44.21, 0.06, 'video interview, middle')
  t.near(VIDEO.high, 60.81, 0.06, 'video interview, high')
  t.near(FEE_ORDER, 0.0236, 1e-9, 'order fee')
  t.near(FEE_SUBSCRIPTION, 0.03528, 1e-5, 'subscription fee (3.528%, rounded in the pricing doc)')
})

await t.test('every paid plan earns at least 40% at the middle cost, with the whole allowance used and every interview given as video', () => {
  for (const r of rows.filter((x) => x.code !== VOICE_PACK.code)) t.ok(r.mid.margin >= TARGET, `${r.name} is ${pct(r.mid.margin)} (price Rs ${r.mid.price}, cost Rs ${r.mid.cost.toFixed(1)})`)
})

await t.test('the extra video interview earns at least 40% at the middle cost, and its price is above the break-even price', () => {
  const r = rows.find((x) => x.code === VOICE_PACK.code)
  t.ok(r.mid.margin >= TARGET, `${r.name} is ${pct(r.mid.margin)}`)
  t.ok(r.mid.price >= minPrice(VIDEO.mid, FEE_ORDER), `Rs ${r.mid.price} is below the Rs ${minPrice(VIDEO.mid, FEE_ORDER).toFixed(1)} that 40% needs`)
})

await t.test('no plan loses money even at the high cost', () => {
  for (const r of rows) t.ok(r.high.margin > 0, `${r.name} is ${pct(r.high.margin)} at the high cost`)
})

await t.test('a Free account costs next to nothing: its whole allowance in AI actions is under one rupee, and it has no interviews', () => {
  const free = SEED_PLANS.find((p) => p.code === 'free')
  const lim = planLimits(free)
  t.eq([lim.textInterviews, lim.voiceInterviews], [0, 0], 'no interview, so no speech and no face on a free account')
  t.ok(lim.aiActions * ACTION < 1, `Free: ${lim.aiActions} AI actions cost Rs ${(lim.aiActions * ACTION).toFixed(2)}`)
})

await t.test('the margins match the ones in the approved pricing model (a change here means the model or the catalog moved)', () => {
  // [margin at the middle cost, margin at the high cost], in percent. The video interview allowances were raised on 3 Nov 2026 (the owner
  // chose the "Balanced" set: Trial Pass 2, Basic monthly 3, Premium monthly 4, Premium yearly 2, Basic yearly still 1); before that the
  // figures were 67.3 / 78.6 / 62.9 / 54.6 / 59.0 at the middle cost.
  const want = {
    trial_pass: [41.1, 21.4], basic_monthly: [57.7, 46.0], premium_monthly: [45.5, 32.4], basic_yearly: [54.6, 45.2], premium_yearly: [41.1, 27.6], voice_pack_1: [44.5, 24.7],
  }
  for (const r of rows) {
    const [mid, high] = want[r.code] || []
    t.ok(mid !== undefined, `${r.code} has an expected margin in this test; add it when a plan is added`)
    t.near(r.mid.margin * 100, mid, 0.6, `${r.name} at the middle cost`)
    if (high !== null) t.near(r.high.margin * 100, high, 0.6, `${r.name} at the high cost`)
  }
})

// Allowances start again on the 1st of each UTC month, but a pass starts the day it is bought. A 30-day pass bought mid-month therefore
// touches two calendar months and, in the worst case, a customer could use a whole month's allowance in each. The same is true of the
// 7-day Trial Pass bought in the last days of a month. The 40% rule above is for one month's allowance; this test records what the worst
// case is, so the number is known rather than guessed. (Anchoring the allowance to the pass start would remove it; see docs/billing.md,
// "Allowances and passes".)
await t.test('worst case for a pass that straddles two calendar months: the whole allowance used in both months is a known, bounded loss', () => {
  const lines = []
  for (const p of paid) {
    const buckets = p.trial ? 2 : p.duration_days >= 300 ? 13 : 2
    const base = planMargin(p, VIDEO.mid)
    const lim = planLimits(p)
    const cost = (lim.aiActions * ACTION + lim.textInterviews * TEXT_INTERVIEW + lim.voiceInterviews * VIDEO.mid) * buckets
    const fee = FEE_ORDER * base.price // passes are ordinary orders: the lower fee applies
    const margin = (base.net - fee - cost) / base.net
    lines.push(`${p.name.padEnd(18)} ${String(buckets).padStart(2)} buckets  margin ${pct(margin)}  (one bucket: ${pct(base.margin)})`)
    // Known on 3 Nov 2026 (the "Balanced" video interview allowances; see docs/billing.md, "Allowances and passes"): two plans can lose
    // money in this worst case, and the owner is told so before the plans go live.
    //   Premium Monthly  about -3.5 percent (about Rs 18 on Rs 600): needs a customer who buys in the middle of a month AND uses every
    //                    allowance in full in both calendar months of the same 30 days (8 video interviews, 800 AI actions, 30 text interviews).
    //   Trial Pass       about -15 percent (about Rs 25 on Rs 199): needs a customer who buys in the last days of a month AND does 4 video
    //                    interviews in the 7 days (2 in each calendar month), plus the other allowances twice.
    // The floors below keep either from getting worse without somebody noticing: a plan may go under zero only as far as listed here.
    const KNOWN_WORST_CASE_FLOOR = { premium_monthly: -5 / 100, trial_pass: -17 / 100 }
    const floor = KNOWN_WORST_CASE_FLOOR[p.code] ?? 0
    t.ok(margin > floor, `${p.name} would lose more than is accepted in the worst case: ${pct(margin)} (accepted floor ${pct(floor)})`)
  }
  console.log(`\n       ${lines.join('\n       ')}\n`)
})

await t.test('sensitivity: the same table at the high cost (printed; a plan under 40% here is a labelled warning, not a failure)', () => {
  console.log('\n       plan                      price   cost@mid  margin@mid   cost@high  margin@high')
  for (const r of rows) {
    console.log(`       ${r.name.padEnd(24)} ${String(`Rs ${r.mid.price}`).padStart(8)} ${`Rs ${r.mid.cost.toFixed(1)}`.padStart(10)} ${pct(r.mid.margin).padStart(10)} ${`Rs ${r.high.cost.toFixed(1)}`.padStart(11)} ${pct(r.high.margin).padStart(11)}`)
  }
  for (const r of rows) {
    if (r.high.margin < TARGET) console.log(`       WARNING (sensitivity, not a failure): ${r.name} would be ${pct(r.high.margin)} if speech and face costs land at the top of the range (Rs ${VIDEO.high.toFixed(1)} an interview). Look at the price or allowance again if the real bill comes in that high.`)
  }
  console.log(`       break-even price for ${pct(TARGET)} on ONE extra video interview: Rs ${minPrice(VIDEO.mid, FEE_ORDER).toFixed(1)} at the middle cost, Rs ${minPrice(VIDEO.high, FEE_ORDER).toFixed(1)} at the high cost (the pack is Rs ${VOICE_PACK.price_paise / 100})`)
  const sold = paid.filter((p) => !p.trial).map((p) => planMargin(p, VIDEO.mid)).sort((a, b) => (a.net - a.fee - a.cost) - (b.net - b.fee - b.cost))
  console.log(`       Simli Hobby is a flat Rs ${HOBBY_MONTH.toFixed(0)} a month: ${Math.ceil(HOBBY_MONTH / (sold[0].net - sold[0].fee - sold[0].cost))} sales of the plan that leaves the least covers it, ${Math.ceil(HOBBY_MONTH / (sold.at(-1).net - sold.at(-1).fee - sold.at(-1).cost))} of the one that leaves the most\n`)
})

await t.done()
