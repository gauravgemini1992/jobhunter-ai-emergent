# Billing, usage limits and the extra voice interview

How Not Cooked Jobs charges, limits and refunds, written for the person who runs the product. Everything below is built and
tested in the sandbox copy only; nothing here is live until the owner says so (see "Putting it live").

The short version. Every plan has a monthly allowance of AI actions, typed interviews and voice-or-video interviews. When an
allowance runs out the person sees a plain 402 message with two ways forward: buy one extra voice interview for Rs 99, or look at
the plans. Payments go through Razorpay; our server decides every price and every plan, never the browser.

## 1. What was built

DONE+TESTED means a test fails if the behaviour breaks. Counts and commands are in section 10. Items 11 to 14 came out of an
independent review of the first version and are the parts that matter most when money is real.

| # | Item | State | Where the proof is |
| --- | --- | --- | --- |
| 1 | Plan registry on the catalog; versioned upgrade in `seedPlans` (keeps `razorpay_plan_id`, `active`, `visible`; clears `razorpay_plan_id` when price or period changes; old plan codes go inactive, are never deleted; safe to repeat); explicit upgrade path for when `ENTITLEMENTS_AUTO_SEED=0` | DONE+TESTED | `catalog`, `seed-upgrade`, `catalog-upgrade`, `admin-billing` tests; `scripts/billing/upgrade-plans.mjs`; `POST /api/admin/entitlements/upgrade-plans` |
| 2 | Feature registry: `text_interviews` and `voice_interviews`, outside the shared AI pool | DONE+TESTED | `catalog`, `engine` tests |
| 3 | Voice credits service (ledger, atomic, idempotent) and its admin routes | DONE+TESTED | `voice-credits`, `admin-billing` tests |
| 4 | Engine order of use: plan allowance, then a credit, then a 402; best plan wins when a person holds two | DONE+TESTED | `engine` test |
| 5 | Interview start gates; one charge per start; give-back on failure (once per charge, and the charge is closed only after the allowance really went back); kill switch; 402 body; `lib/billing/limit-error.js`; `components/billing/LimitReachedNotice.jsx`, shown on both interview pages | DONE+TESTED | `interview-gate`, `limit-notice` tests; `billing-api` browser-less HTTP spec |
| 6 | Payments: voice pack in checkout, verify, webhook and refund; "Cancel renewal" always ends at the end of the paid cycle; old `/subscription/checkout` answers 410; clean 503 `PAYMENTS_NOT_CONFIGURED` | DONE+TESTED | `checkout`, `fulfilment`, `webhook`, `billing-summary`, `plan-sync` tests; `billing-api` spec |
| 7 | Brand strings: "JobHunter AI" is now "Not Cooked Jobs" in the Razorpay window and plan texts | DONE+TESTED | `plan-sync` test; `pricing-checkout` spec checks the window name |
| 8 | Settings, then Billing: plan, "Cancel renewal" with a confirm step, usage meters, extra voice interview balance and "Buy extra voice interview, Rs 99", payment history; phone friendly | DONE+TESTED (printable receipt is NOT DONE, see section 2) | `billing-section` spec: 13 browser tests at desktop and phone width |
| 9 | `/pricing` buttons wired to the real checkout; lands on Settings, then Billing afterwards; calm "payments open soon" state | DONE+TESTED | `pricing-checkout` spec: 6 browser tests |
| 10 | Margin model as a test, reading the real catalog | DONE+TESTED | `margin-model` test |
| 11 | Subscription safety: a first payment (`authenticated`) switches nothing on, only Razorpay's `active` with a paid period does; every change carries the time on Razorpay's message, so a late or repeated message cannot undo something newer; one renewing plan per person (a second checkout is refused, and a second that still goes live is marked for a person); cancel by id; stale checkout attempts do not block a new one; a message that arrives again under another event id is recognised by its content | DONE+TESTED | `subscription-events`, `duplicate-subscription`, `webhook`, `checkout` tests |
| 12 | Checkout refuses to sell a plan whose stored row has not had the catalog upgrade (it would charge a stale price) and says what to do in the log; a Trial Pass is not sold to someone it would not help (see section 2) | DONE+TESTED | `checkout-gates` test |
| 13 | Refunds in parts and chargebacks: the payment adds up everything that came back, and only the whole price withdraws access (section 12) | DONE+TESTED | `refunds-disputes`, `fulfilment` tests |
| 14 | `GET /api/admin/billing/attention`: one list of everything marked for a person, open chargebacks by deadline first, with no email or phone | DONE+TESTED | `admin-billing` test |
| 15 | This document | DONE | |

## 2. NOT DONE, and things to know before relying on it

* Not built: a printable receipt (the optional part of item 8). The payment history shows the date, what was bought, the amount,
  the status and the Razorpay payment id, and Razorpay emails its own receipt for each payment.
* Not built: switching plans in one step (Basic to Premium, monthly to yearly). Someone who holds a running recurring plan and
  starts another recurring checkout gets a 409 `ALREADY_SUBSCRIBED` that names the plan they have and says what to do: cancel
  the renewal in Settings, then Billing, and choose the new plan when the paid period ends. A Trial Pass is also refused while
  any plan is running. The extra voice interview can be bought at any time.
* A Trial Pass is not sold to someone it would not help. Its 20 AI actions are the same monthly pool a plan uses, so a person who
  has already used 20 or more this month (for example a lapsed Basic subscriber) gets a 409 `TRIAL_POOL_USED` that names the day
  their allowance starts again, and nothing is charged. Someone who has used, say, 15 can still buy it and gets what is left of
  the pool (5 more actions); that is accepted rather than changing the approved price or pool.
* The Free plan shows an AI pool of 30 a month, but only 9 of those can be used: only three AI features are on for Free (resume
  analysis, ATS analysis and resume rewrite), each capped at 3 a month. `/pricing` and its FAQ say so. To give Free more, raise
  those caps or switch on more features in `plan.catalog.js`; the pool is not what limits them. Interviews never draw from the pool.
* `POST /api/voice/interview/start` answers 503 `VOICE_DISABLED` before it reaches the allowance gate when the realtime voice
  service is not configured on the server. Nothing can start in that state, so there is nothing to charge.
* A paid video-interview connection (the Simli avatar) can only be opened for a video interview that is running: not for a typed
  or audio interview, and not for one that has finished or been abandoned. Without that a signed-in person could open paid
  sessions without having an interview.
* Outside this work, still unchanged: the dashboard menu and the Beta chip (`packages/ui/os/BetaChip.jsx`,
  `packages/ui/layout/Sidebar.jsx`, `packages/ui/layout/MobileNav.jsx`) still call every signed-in person a "Founding Member"
  and the chip says "Beta". The claims of unlimited use that used to sit beside them are gone, but the label itself no longer
  fits a product that has paid plans. Whether to keep, rename or remove it is a product decision. Internal planning notes in
  `ops/` and `marketing/` still say "Free during Beta"; they are not shown to anyone.
* Pre-existing, not touched: the Settings page wrapper (`Room`) is about 8 px wider than a 390 px phone, and
  `app/(dashboard)/settings/page.jsx` has 3 `react/no-unescaped-entities` lint errors that are identical at the last commit.

## 3. How it fits together

| Piece | File | Job |
| --- | --- | --- |
| Plan catalog | `services/entitlements/plan.catalog.js` | The ONE place prices, periods and monthly allowances are written. Pure data. `PLAN_CATALOG_VERSION` says which edition the code holds. |
| Plan registry | `services/entitlements/plan.registry.js` | Stores the catalog in `pricing_plans` (`seedPlans`) and looks plans up. Upgrades stored plans once per catalog version. |
| Catalog upgrade | `services/entitlements/catalog-upgrade.js` | Preview and apply the catalog by hand (script or admin route). |
| Feature registry | `services/entitlements/feature.registry.js` | Every gated capability. `text_interviews` and `voice_interviews` are features of their own, never part of the AI pool. |
| Entitlement engine | `services/entitlements/entitlement.engine.js` | `canUseFeature`, `reserveUsage` and `releaseUsage` (atomic, for interviews), `consumeUsage`, `getRemainingQuota`, `snapshot`. Best plan wins when a person holds two. |
| Atomic counters | `services/entitlements/atomic-usage.js` | "Take one if there is room", in one database operation. |
| Voice credits | `services/entitlements/voice-credits.service.js` | The balance of extra voice interviews, with an append-only ledger. |
| Interview gate | `services/entitlements/interview-limits.js` | One charge per interview start; gives it back on failure or technical fault; the kill switch. |
| Indexes | `services/entitlements/billing-indexes.js` | Unique keys that make every money operation safe to repeat. |
| Checkout and verify | `services/payments/checkout.service.js` | Makes the Razorpay order or subscription from a plan code; checks the "payment done" proof. |
| Voice pack, Trial Pass | `services/payments/voice-pack.service.js`, `trial-pass.service.js`, `order-fulfilment.js` | One order, one fulfilment, however many times verify and the webhook both arrive. |
| Webhook | `services/payments/webhook.service.js`, `providers/razorpay/event-handler.js` | Signature, replay window, "seen this event?", then what to do about each event. |
| Cancel | `services/payments/subscription-cancel.js` | "Cancel renewal" for a person (always at the end of the paid cycle); an operator's cancel. |
| Razorpay plans | `services/payments/providers/razorpay/plan-ensure.js`, `sync-plans.js` | Makes a Razorpay Plan lazily and only when the price matches. |
| Summary for the page | `services/payments/billing-summary.js` | What Settings, then Billing shows. |
| Operator routes | `services/payments/admin-billing.js` | The admin tools in section 7. |
| Page parts | `components/billing/BillingSection.jsx`, `LimitReachedNotice.jsx`, `razorpay-checkout-button.jsx`, `app/pricing/PlanCta.jsx`, `lib/billing/limit-error.js` | What people see. |

## 4. Allowances (approved 1 Nov 2026)

| Plan | Price | AI actions / month | Typed interviews | Voice and video interviews |
| --- | --- | --- | --- | --- |
| Free | free | 30 | 1 | 0 |
| Trial Pass (7 days, one payment) | Rs 20 | 20 | 2 | 0 |
| Basic monthly | Rs 200 | 150 | 5 | 1 |
| Premium monthly | Rs 400 | 400 | 15 | 2 |
| Basic yearly | Rs 1,800 | 150 | 5 | 1 |
| Premium yearly | Rs 2,500 | 250 | 8 | 1 |

Extra voice interview: Rs 99, one credit, never expires, no cash value. Audio and video interviews both count as voice
interviews. Allowances start again on the first day of each calendar month (UTC), also for yearly plans. The shared "AI actions"
pool is for AI features only (resume and ATS analysis, rewrite, cover letter, coach, LinkedIn, skill gap, mock-interview
preparation, future AI features); interviews are counted on their own.

Margins at these prices are checked by `tests/billing/margin-model.test.mjs`: every paid plan and the extra voice interview earn at
least 40 percent after GST, Razorpay fees and the cost of the whole allowance used (a middle voice cost of about Rs 30 an
interview). At the top of the voice cost range (about Rs 46.5) Basic Yearly drops to 36.8 percent; the test prints that as a
labelled warning, not a failure, because it says "look at this price again if the real voice bill comes in that high".

## 5. How an interview is charged

1. The plan's monthly allowance is used first.
2. Then one extra-voice-interview credit (voice and video only).
3. Then a 402: `QUOTA_EXCEEDED`, or `VOICE_NOT_INCLUDED` on a plan with no voice at all. The body carries what the page needs to
   offer "Buy extra voice interview, Rs 99" and "See plans" (`limit_reached`, `feature`, `used`, `limit`, `resets_at`,
   `can_buy_voice_pack`, `voice_pack`, `upgrade_url`; read by `lib/billing/limit-error.js`).

One charge per START, never per answer, and never when a session is resumed or read back. It is taken before the expensive work,
in one atomic step, so two starts racing for the last allowance cannot both win. If creating the session fails, the charge is
given back at once. If the session is created but a technical fault ruins it, an operator (or code) restores it by session id
and the allowance or credit comes back to where it came from. A charge that was taken and never tied to a session (the server
died mid-start) is released on the person's next start, so nobody pays for nothing.

Giving a charge back is safe to repeat and happens in a fixed order: the allowance (or credit) goes back FIRST, and only then is
the charge closed. If the give-back itself fails, the charge stays open, the error is logged, and the next start's sweep (or the
operator's restore) finishes the job; a give-back is applied at most once per charge, so a retry or two requests at the same
moment can never eat into the allowance of a different interview.

Credits: bought, granted by an operator, or restored; spent one per interview; never below zero; never expire. If a payment is
refunded after its credit was already spent, nothing is taken away from the person: the case is flagged for an operator
(`refund_after_spend`, or `partial_refund` when only part was refunded). Section 12 has the whole picture of refunds and chargebacks.

## 6. Money safety rules this code follows

* Amounts, plans and owners come from OUR rows (the order we made, the subscription we made), never from the browser and never
  from the notes on a Razorpay object. A payment we have no row for is logged and ignored.
* Checkout proofs and webhooks are checked with HMAC (key secret for the browser proof; webhook secret over the raw body for
  webhooks). A wrong signature or a changed body is a 400 and changes nothing.
* One Razorpay payment id can grant one credit, ever (unique ledger key). Verify, the webhook and Razorpay's retries can all
  arrive in any order and any number of times; the first one does the work, the rest find it done.
* A webhook event id is recorded before it is processed. A repeat is acknowledged and not run again. An event whose first attempt
  failed is run again on Razorpay's retry. An event older than 72 hours is ignored as a replay. Razorpay does not sign the event
  id header, so the signed body's hash is kept too: the same message arriving under a different id is recognised and ignored.
* A subscription starts only on Razorpay's `subscription.activated` or `subscription.charged` WITH the paid period it gives.
  `subscription.authenticated` (the customer approved the mandate and made a first payment, which may be only a small
  authorisation charge) is recorded and switches nothing on. A renewal that fails (`pending`) leaves the paid period running.
* Every change to a subscription carries the time on Razorpay's message and is written only if no newer message has already been
  applied, in the same database update, so two messages arriving together cannot both win. A subscription that has ended stays
  ended; a paid period never moves backwards.
* A person has one renewing plan. A second recurring checkout is refused (`ALREADY_SUBSCRIBED`). If a second one still goes live
  (two tabs, a double click), the newer one is marked `needs_attention: duplicate_subscription` and an error is logged; nobody
  decides by code which of the two to cancel and refund (see section 9).
* Checkout will not sell a plan whose stored row is older than the catalog (the upgrade in section 11 has not been applied): it
  would charge a stale price. It answers 503 `CHECKOUT_UNAVAILABLE` and writes an error that says what to run.
* The balance can never go below zero. A refund after the credit was spent is flagged for a person, not deducted.
* The stored copy of each Razorpay message (the audit trail in `subscription_logs`) keeps no email address, phone number, UPI id,
  bank reference or card detail beyond its network and type. The person is identified there by their user id.
* Errors the person sees are plain sentences with a code; stack traces, Razorpay messages and secrets never reach the browser.
  `[billing]` log lines carry no email, phone, card or secret.
* Admin routes sit behind the existing admin guard and rate limit, need a written reason for anything that moves credits or ends a
  plan, and write an audit entry for every change or attempt.

## 7. Routes

Customer routes (signed in):

| Route | What it does |
| --- | --- |
| `GET /api/billing/summary` | Everything Settings, then Billing shows: plan, status, renewal or end date, usage meters, credit balance, the voice pack, payment history. |
| `POST /api/payments/checkout` `{ planCode }` | Starts a Razorpay order (`trial_pass`, `voice_pack_1`) or subscription (the renewing plans). Without payment keys: 503 `PAYMENTS_NOT_CONFIGURED`. |
| `POST /api/payments/verify` | The browser's "paid" proof. Checked, then confirmed with Razorpay, then fulfilled. May answer `pending` while Razorpay is still confirming. |
| `POST /api/payments/subscription/cancel` | "Cancel renewal". Always at the end of the paid cycle. |
| `POST /api/subscription/checkout` | Retired: 410 `LEGACY_CHECKOUT_RETIRED`. |

Public: `POST /api/webhooks/razorpay` (signature checked).

Admin routes (an admin account only; everything else gets 403). There is no admin screen for these yet; they are called with the
admin's signed-in session.

| Route | Body | Use |
| --- | --- | --- |
| `GET /api/admin/voice-credits?user_id=` | | A person's balance, totals, flags, recent ledger and a does-it-add-up check. |
| `POST /api/admin/voice-credits/grant` | `{ user_id, credits, reason, idempotency_key? }` | Goodwill or fixing a mistake. |
| `POST /api/admin/voice-credits/remove` | `{ user_id, credits, reason, idempotency_key? }` | Take credits back (never below zero). |
| `POST /api/admin/voice-credits/restore` | `{ user_id, use_key, reason }` | Give one spent credit back (the key is in the ledger). |
| `POST /api/admin/voice-credits/resolve-flag` | `{ user_id, flag_id, note? }` | Close a `refund_after_spend` or `partial_refund` flag once handled. |
| `GET /api/admin/interview-charges?session_id=` | | What an interview cost the person. |
| `POST /api/admin/interview-charges/restore` | `{ session_id, reason }` | Give the allowance or credit back after a technical fault. |
| `POST /api/admin/entitlements/upgrade-plans` | `{ dry_run: false }` to apply; anything else only previews | Move the stored plans onto the current catalog. |
| `POST /api/admin/payments/subscription/cancel` | `{ provider_subscription_id, reason, immediate? }` | Ends at the end of the cycle unless `immediate` is exactly `true`. |
| `GET /api/admin/billing/attention` | | Everything marked for a person (section 12): chargebacks (open ones first, nearest deadline first), charges paid back in full, duplicate plans, voice credits refunded after use. Read only; no email or phone in it. |

## 8. Environment variables and flags

| Name | Default | Meaning |
| --- | --- | --- |
| `RAZORPAY_KEY_ID` | unset | Razorpay key id. Unset means payments are not set up: the server answers 503 `PAYMENTS_NOT_CONFIGURED` and `/pricing` shows "Payments opening soon". |
| `RAZORPAY_KEY_SECRET` | unset | Its secret. Server only. Also checks the browser's payment proof. |
| `RAZORPAY_WEBHOOK_SECRET` | unset | The secret typed into Razorpay's webhook screen. Without it every webhook is refused. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | unset | Same value as `RAZORPAY_KEY_ID`; the pricing page only shows buy buttons when it is set. It is baked in at build time, so a change needs a new deploy. |
| `RAZORPAY_MODE` | `test` | `live` or `test`. A key that starts with `rzp_live_` or `rzp_test_` decides by itself; this is only the fallback. |
| `PAYMENT_PROVIDER` | unset | Which provider checkout uses. Leave it unset: Razorpay is used as soon as its keys are present, and the do-nothing mock provider (payments off) otherwise. |
| `NCJ_INTERVIEW_LIMITS` | off | `on` (also `1`, `true`, `yes`, `enabled`) starts the interview limits at `/interview/start` and `/voice/interview/start`. Unset or anything else leaves them off: nothing is checked and nothing is charged for interviews. Putting this code on the server does still do the small things listed in section 11, step 1, so read that before deploying. Set it back to `off` to stop the limits in a hurry. |
| `ENTITLEMENTS_AUTO_SEED` | `1` | `0` stops the app from seeding at start at all. With `1` (the default) the app, on its first start, INSERTS plans and features that are missing, fills in fields a stored plan does not have yet, and switches the old plan codes off. It never rewrites the prices or allowances of a stored plan (section 11 has the exact list). |
| `NCJ_APPLY_CATALOG_AT_BOOT` | off | `on` makes the app apply a new catalog version to stored plans at start (the old behaviour). Leave it off: use the script or the admin route, which preview first. |

## 9. Setting up Razorpay, and what to do day to day

First time, in Razorpay TEST mode (nothing real is charged):

1. Create test keys. Put the key id in `RAZORPAY_KEY_ID` and `NEXT_PUBLIC_RAZORPAY_KEY_ID`, the secret in `RAZORPAY_KEY_SECRET`.
2. Add a webhook in Razorpay: URL `https://www.notcookedjobs.com/api/webhooks/razorpay`, a secret of your choice (the same value
   in `RAZORPAY_WEBHOOK_SECRET`), and tick these events: `payment.captured`, `payment.failed`, `payment.authorized`,
   `order.paid`, `subscription.activated`, `subscription.authenticated`, `subscription.charged`, `subscription.completed`,
   `subscription.cancelled`, `subscription.paused`, `subscription.resumed`, `subscription.halted`, `subscription.pending`,
   `refund.processed`, `refund.created`, `refund.failed`, and the six chargeback events `payment.dispute.created`,
   `payment.dispute.under_review`, `payment.dispute.action_required`, `payment.dispute.won`, `payment.dispute.lost`,
   `payment.dispute.closed`. An event that is not ticked is simply never sent, so a missing tick is silent: after saving, send a
   test from Razorpay's webhook screen and look for a 200.
3. Leave payment capture on Automatic. This one matters: the voice pack and the Trial Pass give access only when the payment is
   CAPTURED. With manual capture a customer can pay, get nothing, and have the payment refunded by Razorpay after its timeout.
   The webhook secret must be exactly the value typed into Razorpay's webhook screen: with a wrong one every message is refused
   with a 400 and nothing is ever fulfilled except through the browser's own "paid" check. The failed deliveries show on that
   Razorpay screen.
4. You do not create Razorpay Plans by hand. The server makes one the first time someone starts a checkout for a renewing plan,
   and makes a new one if the catalog price ever changes.
5. Try each purchase with Razorpay's test card or UPI and look at Settings, then Billing: Trial Pass shows as the plan for 7
   days; the extra voice interview adds 1 to the balance exactly once; "Cancel renewal" shows "Renewal cancelled" and the plan
   stays until the date shown. Refund a test payment from the Razorpay dashboard and see the credit taken back.
6. Going live later means swapping in the live keys and the live webhook secret, and redeploying.

Day to day:

* Look at `GET /api/admin/billing/attention` once a day, and whenever the Render log shows a `[billing]` line at error level. It
  is the one list of everything the code has marked for a person to decide (section 12).
* Refund a payment: do it in the Razorpay dashboard. Our code never moves money. The refund events then act on the TOTAL that has
  come back on that payment (it can be refunded in parts; section 12). Once that is the whole price, an unspent extra voice
  interview is taken back and a Trial Pass ends; a charge on a renewing plan is marked for you, and the plan is NOT cancelled for
  you. If the credit was already used, a flag appears in `GET /api/admin/voice-credits?user_id=`. The public promise is a refund
  for an unused extra voice interview within 7 days of paying.
* A chargeback (a customer's bank questions a payment): Razorpay sends `payment.dispute.created` and the payment is marked
  `dispute_open`, with an error line in the log that carries the day to answer by. Answer it in the Razorpay dashboard before that
  day. Nothing is taken away while the bank decides. If you win (`won`) or it is closed, the mark clears by itself. If you lose
  (`lost`) the bank has taken the money, so the code treats it like a refund nobody agreed to: an unspent credit is taken back, a
  Trial Pass ends, and a renewing plan is marked `payment_disputed` for you to cancel (or not).
* Two renewing plans for one person: the newer one is marked `duplicate_subscription` (and says which plan it duplicates). Ask the
  person which one they meant. Usually cancel the marked one with `POST /api/admin/payments/subscription/cancel` and
  `immediate: true`, then refund its charge in the Razorpay dashboard.
* An interview died because of our fault: `GET /api/admin/interview-charges?session_id=` to see the charge, then `POST
  /api/admin/interview-charges/restore` with a reason. The allowance or credit goes back to where it came from.
* Stop a plan at once (chargeback, fraud, a mistake): `POST /api/admin/payments/subscription/cancel` with
  `immediate: true`. Without it the plan ends at the end of the paid cycle.
* Change a price or an allowance: edit `services/entitlements/plan.catalog.js`, raise `PLAN_CATALOG_VERSION`, run
  `node --import ./scripts/lib/register-at-alias.mjs scripts/billing/upgrade-plans.mjs` (it only previews), read what it says,
  then add `--apply`. The same preview and apply exist as `POST /api/admin/entitlements/upgrade-plans`. Changing a price clears
  the stored Razorpay plan id so a new one is made at the next checkout; people already subscribed keep paying the old amount,
  which is how Razorpay works. Run `margin-model.test.mjs` first.

## 10. Tests

All of these run in the sandbox against a throwaway MongoDB (`MONGO_URL=mongodb://127.0.0.1:27018`) and never contact Razorpay.

| Command | What it covers | Result at hand-over |
| --- | --- | --- |
| `npm run test:billing` | the 18 files in `tests/billing/` (253 tests) | all pass |
| `npm run test:e2e:billing` | Settings, then Billing in a browser, desktop and phone width | 13 pass |
| `npm run test:e2e:pricing-checkout` | `/pricing` to checkout to Billing, with a stand-in for Razorpay's window | 6 pass |
| `npm run test:e2e:billing-api` (needs the throwaway MongoDB above) | the real API route on a real dev server and database: summary, 410, 503, 402s, signed webhook once, failed start gives the credit back, admin routes refuse non-admins | 7 pass |
| `node --import ./scripts/lib/register-at-alias.mjs tests/billing/margin-model.test.mjs` | the 40 percent margin rule on the real catalog | 6 pass |

## 11. Putting it live (in this order, each step needs the owner's fresh yes)

1. Deploy the code. The interview limits stay off (`NCJ_INTERVIEW_LIMITS` unset), and no stored plan has its price or allowance
   rewritten. A deploy is NOT entirely silent, though. On the first start the app:
   * inserts the plans and the two interview features that are missing (`text_interviews`, `voice_interviews`);
   * fills in fields a stored plan does not have yet, including the interview entitlements and the AI pool figure
     (`fair_usage_monthly`) on plans that lack them, using the catalog's numbers;
   * switches the five old plan codes (`intro_7d`, `monthly`, `quarterly`, `annual`, `enterprise`) to inactive and hidden. They
     are kept, and anyone still holding one keeps it;
   * counts resume analysis and ATS analysis as AI actions from then on: this is read from the code, not the database, so the
     shared monthly AI pool starts applying to those two features immediately. If a stored plan has no pool figure, nothing
     changes for it.
   Everything else people see is unchanged until the next steps.
2. Apply the catalog to the production database on purpose: run the upgrade script as a preview, read what it says (it lists
   every plan and what would change, including any Razorpay plan id it would clear), then apply (or use the admin route).
   Do this BEFORE step 3: until it is applied, checkout refuses to sell any plan whose stored row is older than the catalog
   (503 `CHECKOUT_UNAVAILABLE`, with an error line in the log naming the plan and saying what to run), so nobody can be charged
   an old price. Plans that did not exist before are inserted at the current version and are not held back.
3. Put the Razorpay TEST keys and the webhook secret in the environment, add the webhook in Razorpay with all the events in
   section 9 and payment capture on Automatic, redeploy (the public key id is built into the page). Try a Trial Pass, a voice
   pack, a renewing plan, a refund and "Cancel renewal" in test mode, and look at Settings, then Billing after each.
4. Decide about the "Founding Member" and "Beta" labels in the dashboard (section 2). The interview pages already show the
   limit notice.
5. Set `NCJ_INTERVIEW_LIMITS=on` to start the limits. Switching it back to `off` is the way to stop them in
   a hurry; allowances already counted this month stay counted.
6. Going live with real money is its own step, later: swap in the live keys and the live webhook secret and redeploy. Spend a
   small real payment on yourself, refund it from the Razorpay dashboard, and check that the credit or pass was taken back.
   Then keep an eye on `GET /api/admin/billing/attention` for the first weeks.

What could hurt existing users when this goes out: from the moment the limits are on, a Free person has 1 typed interview and no
voice or video interview a month, and, once the catalog is applied, 9 usable AI actions (section 2). People who were using more
than that for nothing will see a 402. That is why steps 1 to 4 come first and why the switch exists. Their saved data is untouched.

## 12. Refunds, chargebacks and what needs a person

Razorpay reports every refund on its own, by its own id (`refund.created`, then `refund.processed`, or `refund.failed`), and one
payment can be refunded in several parts. So the payment row (in `payments`) keeps a list of the refunds it has heard of, one
entry per refund id, and works out the TOTAL that has come back: a refund reported twice counts once, and a refund that failed
counts for nothing. The total is added up inside the database update that stores the refund, so two refunds arriving at the same
moment cannot overwrite each other. A refund that has already ended is not put back to "created" by a late copy of its first
message. The payment's status follows the total: `refunded` when it equals what was paid, `partially_refunded` while some but not
all has come back, `captured` again if the refunds that had marked it all failed.

A chargeback (dispute) is a refund the customer's bank takes without asking. While it is open (`open`, `under_review`) nothing is
taken away: the payment is marked and the log shows an error with the day to answer by. When it is `lost` it is added to the
payment's refunds exactly like a processed refund (so half refunded plus half charged back is the whole price). If it is later
`won`, that is undone like a refund that failed. `closed` is not a verdict and moves no money; it never replaces a `won` or `lost`.
Dispute messages carry Razorpay's time, so an older message cannot reopen a finished dispute.

What follows from the total, per kind of payment:

| Payment | Part of the price back | The whole price back (refunds and lost chargebacks added up) | A refund fails, or a chargeback is won |
| --- | --- | --- | --- |
| Extra voice interview (Rs 99) | The credit stays; a `partial_refund` flag is raised for a person (it is not closed by itself) | The credit is taken back if unspent; if it was spent, a `refund_after_spend` flag is raised and nothing is deducted | The credit comes back, even if it was another refund that completed the total |
| Trial Pass (Rs 20) | The pass stays: a part refund is a goodwill adjustment | The pass ends | The pass is active again with its old end date (if that date has passed, it is simply over) |
| Renewing plan charge | Nothing | The subscription is marked `payment_refunded` (or `payment_disputed`) with the payment id, and an error is logged. It is NOT cancelled: a person decides | The mark is removed |

What is marked, and where `GET /api/admin/billing/attention` reads it:

| Where | `needs_attention` / flag | Meaning |
| --- | --- | --- |
| A payment | `dispute_open` | A chargeback is open; answer it in Razorpay by the date shown (`dispute.respond_by`) |
| A payment | `dispute_lost` | The bank took the money; the refund accounting above has run; look at the payment |
| A subscription | `payment_refunded`, `payment_disputed` | One of its charges was paid back in full; decide whether to cancel it |
| A subscription | `duplicate_subscription` | The person holds two renewing plans; settle it (section 9) |
| A voice-credit account | `partial_refund`, `refund_after_spend` | A voice interview was part-refunded, or refunded after it was used |

Not built: automatic cancelling of a renewing plan after a refund or a lost chargeback, an automatic reply to a chargeback (the
evidence is always uploaded by a person in Razorpay's dashboard), and a screen for the attention list (it is an API route for
now). The dispute message layout follows Razorpay's published documentation and has been tested with messages built from it,
but has not yet been seen from a live Razorpay account; the first real one is worth watching.
