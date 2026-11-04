# Billing, usage limits and the extra video interview

How Not Cooked Jobs charges, limits and refunds, written for the person who runs the product. Nothing here charges anyone yet. On
2 Nov 2026 the billing code is deployed but switched off (no Razorpay keys, interview limits off); the passes, the new prices and
the two-day Free plan (catalog version 4), the larger video interview allowances (catalog version 5), the video-first Pricing page and the policy changes described below come with the
next push. Each step of "Putting it live" (section 11) needs the owner's fresh yes.

The short version. Every paid plan has a monthly allowance of AI actions, typed interviews and video interviews (the video
interview is the headline feature of the product). The Free plan is a two-day taste: 2 days from sign-up, then the tools lock.
When an allowance runs out the person sees a plain 402 message with two ways forward: buy one extra video interview for Rs 99, or
look at the plans. Payments go through Razorpay; our server decides every price and every plan, never the browser.

How the paid plans are sold (changed 2 Nov 2026, because the company is not registered yet). By default every paid plan is a PASS:
one ordinary Razorpay payment buys the plan for its period (30 days, or a year) and the plan then simply ends. Nothing renews, no
card or UPI mandate is kept, and there is nothing to cancel. That needs only Razorpay's normal checkout, which an individual
account with no registered company can have, and not Razorpay Subscriptions, a product Razorpay switches on per account. The
renewing way is still in the code and comes back with `NCJ_BILLING_MODE=subscriptions` (section 8). Section 13 explains passes in
full; the other sections say "pass" or "renewing plan" where the two differ.

## 1. What was built

DONE+TESTED means a test fails if the behaviour breaks. Counts and commands are in section 10. Items 11 to 14 came out of an
independent review of the first version and are the parts that matter most when money is real. Items 15 to 24 were added on
2 Nov 2026.

| # | Item | State | Where the proof is |
| --- | --- | --- | --- |
| 1 | Plan registry on the catalog; versioned upgrade in `seedPlans` (keeps `razorpay_plan_id`, `active`, `visible`; clears `razorpay_plan_id` when price or period changes; old plan codes go inactive, are never deleted; safe to repeat); explicit upgrade path for when `ENTITLEMENTS_AUTO_SEED=0` | DONE+TESTED | `catalog`, `seed-upgrade`, `catalog-upgrade`, `admin-billing` tests; `scripts/billing/upgrade-plans.mjs`; `POST /api/admin/entitlements/upgrade-plans` |
| 2 | Feature registry: `text_interviews` and `voice_interviews`, outside the shared AI pool | DONE+TESTED | `catalog`, `engine` tests |
| 3 | Voice credits service (ledger, atomic, idempotent) and its admin routes | DONE+TESTED | `voice-credits`, `admin-billing` tests |
| 4 | Engine order of use: plan allowance, then a credit, then a 402; best plan wins when a person holds two | DONE+TESTED | `engine` test |
| 5 | Interview start gates; one charge per start; give-back on failure (once per charge, and the charge is closed only after the allowance really went back); kill switch; 402 body; `lib/billing/limit-error.js`; `components/billing/LimitReachedNotice.jsx`, shown on both interview pages | DONE+TESTED | `interview-gate`, `limit-notice` tests; `billing-api` browser-less HTTP spec |
| 6 | Payments: voice pack in checkout, verify, webhook and refund; "Cancel renewal" always ends at the end of the paid cycle; old `/subscription/checkout` answers 410; clean 503 `PAYMENTS_NOT_CONFIGURED` | DONE+TESTED | `checkout`, `fulfilment`, `webhook`, `billing-summary`, `plan-sync` tests; `billing-api` spec |
| 7 | Brand strings: "JobHunter AI" is now "Not Cooked Jobs" in the Razorpay window and plan texts | DONE+TESTED | `plan-sync` test; `pricing-checkout` spec checks the window name |
| 8 | Settings, then Billing: plan, "Cancel renewal" with a confirm step, usage meters, extra video interview balance and "Buy extra video interview, Rs 99", payment history; phone friendly | DONE+TESTED (printable receipt is NOT DONE, see section 2) | `billing-section` spec: 13 browser tests at desktop and phone width |
| 9 | `/pricing` buttons wired to the real checkout; lands on Settings, then Billing afterwards; calm "payments open soon" state | DONE+TESTED | `pricing-checkout` spec: 6 browser tests |
| 10 | Margin model as a test, reading the real catalog | DONE+TESTED | `margin-model` test |
| 11 | Subscription safety: a first payment (`authenticated`) switches nothing on, only Razorpay's `active` with a paid period does; every change carries the time on Razorpay's message, so a late or repeated message cannot undo something newer; one renewing plan per person (a second checkout is refused, and a second that still goes live is marked for a person); cancel by id; stale checkout attempts do not block a new one; a message that arrives again under another event id is recognised by its content | DONE+TESTED | `subscription-events`, `duplicate-subscription`, `webhook`, `checkout` tests |
| 12 | Checkout refuses to sell a plan whose stored row has not had the catalog upgrade (it would charge a stale price) and says what to do in the log; a Trial Pass is not sold to someone it would not help (see section 2) | DONE+TESTED | `checkout-gates` test |
| 13 | Refunds in parts and chargebacks: the payment adds up everything that came back, and only the whole price withdraws access (section 12) | DONE+TESTED | `refunds-disputes`, `fulfilment` tests |
| 14 | `GET /api/admin/billing/attention`: one list of everything marked for a person, open chargebacks by deadline first, with no email or phone | DONE+TESTED | `admin-billing` test |
| 15 | Passes (the default billing mode): every paid plan is one Razorpay order; the pass is written once under `subot_<order id>`; no Razorpay Plan or Subscription is made; `NCJ_BILLING_MODE=subscriptions` brings renewing plans back | DONE+TESTED | `passes`, `checkout`, `fulfilment`, `plan-sync`, `billing-summary` tests |
| 16 | Adding time: the same plan bought again starts when the running one ends; a different paid plan is refused until the running one ends; a Trial Pass can be followed by a paid plan at once; no more than 400 days ahead; a pass paid back in whole is withdrawn and the later ones move forward | DONE+TESTED | `passes` test; `services/subscriptions/pass-chain.js` |
| 17 | A lean, short Free plan (catalog versions 3 and 4): 2 days of access from sign-up with 2 resume checks, 2 ATS matches and 5 job searches, no typed or video interviews, no downloads, no rewrite; after the 2 days the tools lock (item 22) | DONE+TESTED | `catalog`, `engine`, `margin-model`, `seed-upgrade`, `interview-gate`, `free-window` tests |
| 18 | Every download of a resume (Word or PDF), a cover letter (Word) or an ATS report (PDF) needs a plan with PDF export and counts against its monthly limit; the ATS report PDF used to be open to everyone | DONE+TESTED | `export-gate` test |
| 19 | One place for the refund and support numbers (`packages/seo/business.js`): 7 working days for a first purchase, 48 hours for a plan bought again; the public policy pages and the pricing page follow the billing mode | DONE+TESTED | `tests/policy/policy-content.test.mjs` (run once in each mode), `tests/policy/site-copy.test.mjs`, `policy-pages` spec |
| 20 | "Founding Member · Beta" is now "Early Member" in the app and in the picture shown when a link is shared; the site footer has a "Cookie settings" button that reopens the cookie choices, and the home page, which has no site chrome, ends with a small footer linking to Pricing, Terms, Privacy, Refunds, Delivery, Contact and Cookies | DONE+TESTED | `policy-content` test, `policy-pages` spec |
| 21 | New prices (catalog version 4): Trial Pass Rs 199 for 7 days, now with video interviews included (2 after item 26); Basic Rs 499 a month or Rs 2,500 a year; Premium Rs 600 a month or Rs 3,500 a year; the extra video interview stays Rs 99 (code `voice_pack_1`; renamed in every sentence a person reads); the AI-action and text-interview allowances of Basic and Premium did not change | DONE+TESTED | `catalog`, `margin-model`, `seed-upgrade`, `catalog-upgrade`, `plan-sync` tests |
| 22 | The Free window (`services/entitlements/free-window.js`): a person's two days start at the LATER of the day the account was opened and the day the plan update was applied (so people who already have an account also get 2 days, from the day the switch is turned on); the Free allowances are counted over those two days, not by calendar month; afterwards every tool is off except the analytics dashboard and nothing saved is deleted (402 `FREE_WINDOW_ENDED`); an extra video interview can still be bought and used; the rule is switched on only by the explicit plan update | DONE+TESTED (the resume builder and the job tracker are not yet gated by a route, section 2) | `free-window` test (15 checks), `engine`, `interview-gate` tests |
| 23 | A video-first Pricing page: the video interview with a live AI interviewer leads the page and every paid plan card, the Trial Pass card says how many video interviews it includes (the number comes from the catalog), the page has a section of its own for it (`#video-interview`) and a "Video interviews" row in the compare table, and the extra pack is called "Extra video interview" everywhere a person reads | DONE+TESTED | `policy-content`, `site-copy` tests; `policy-pages` spec |
| 24 | Quick answers inside each plan card: two or three questions a card ("What does the Free plan include?", "What is the Trial Pass?", "Does this plan renew automatically?", "Can I get a refund?") that open and close with a slide, a turning arrow and a sweep of light, one open at a time per card; each answer is in the page without JavaScript and links to the longer answer lower on the page; the words come from the catalog (`app/pricing/tile-questions.js`), so a card cannot disagree with its plan | DONE+TESTED | `policy-content` test; `policy-pages` spec (10 browser tests of the dropdowns) |
| 25 | This document | DONE | |
| 26 | More video interviews in the paid plans (owner's choice "Balanced", 3 Nov 2026, because 1 video interview did not feel like enough for the money): Trial Pass 2, Basic Monthly 3 a month, Premium Monthly 4 a month, Premium Yearly 2 a month, Basic Yearly still 1 a month. This is catalog version 5: version 4 had already been released with smaller numbers, and a stored plan row may already carry the stamp 4 with them, so the new numbers went into a new version (a stored plan with the old numbers is outdated, and checkout refuses it until the plan update is applied). Each plan still earns at least 40 percent at the middle cost with its whole allowance used (section 4). The yearly plans cannot carry as many as their monthly twins: Basic Yearly has 1 against Basic Monthly's 3, and the Pricing page, its FAQ and the plan cards say so plainly (a sentence that said "the same monthly allowances" would now be false, so the sentences are written from the numbers) | DONE+TESTED (sandbox only until the plan update is applied) | `catalog`, `margin-model`, `engine`, `interview-gate`, `free-window`, `seed-upgrade`, `billing-summary` tests; `policy-content` test |
| 27 | The video interview is promoted: on the home page (a section with the plans that include it), in the footer of every page, in the first quick answer of every plan card on Pricing, on a page of its own (`/video-interview`, with FAQ markup, listed in the sitemap), and in the site title and description. All of it reads `packages/seo/video-interview.js`, which reads the plan catalog, so a number, a price or a day count is never typed twice. A "Start free" button next to a video promise always says what the Free plan does and does not include (the Free plan has no video interview). The set-up steps, the recording answer and the browser note repeat the real interview screen and the Privacy Policy, and tests compare them with those files | DONE+TESTED | `policy-content`, `site-copy` tests; `policy-pages` and `video-interview` specs |

## 2. NOT DONE, and things to know before relying on it

* Not built: a printable receipt (the optional part of item 8). The payment history shows the date, what was bought, the amount,
  the status and the Razorpay payment id, and Razorpay emails its own receipt for each payment.
* Not built: switching plans in one step (Basic to Premium, monthly to yearly), and any credit for the unused part of a plan.
  With passes (the default), someone who holds a running Basic or Premium pass and starts a checkout for the OTHER paid plan
  gets a 409 `ALREADY_SUBSCRIBED` that names their plan and the day it ends, and says they can write to billing@ to switch
  sooner. The same plan can be bought again (it starts when the running one ends), and a Trial Pass can be followed by a paid
  plan at once. A Trial Pass is refused while a paid plan is running. With renewing plans (`NCJ_BILLING_MODE=subscriptions`),
  starting another recurring checkout gets the same 409, which says to cancel the renewal in Settings, then Billing, and choose
  the new plan when the paid period ends. The extra video interview can be bought at any time.
* A Trial Pass is not sold to someone it would not help. Its 20 AI actions are the same monthly pool a plan uses, so a person who
  has already used 20 or more this month (for example a lapsed Basic subscriber) gets a 409 `TRIAL_POOL_USED` that names the day
  their allowance starts again, and nothing is charged. Someone who has used, say, 15 can still buy it and gets what is left of
  the pool (5 more actions); that is accepted rather than changing the approved price or pool.
* The Free plan is a two-day taste, not a product (catalog version 4, because the owner does not want much to be free). For 2
  days from sign-up a person has 4 AI actions, which is 2 resume checks and 2 ATS matches (the pool figure is also 4, so the pool
  is never a second, hidden limit), and 5 job searches, with the resume builder, job tracker and analytics dashboard without a
  limit. There are no typed or video interviews, no Word or PDF download, and no resume rewrite, cover letter, LinkedIn review,
  coach, interview preparation or skill-gap analysis. After the 2 days the tools lock: the person can still sign in and see what
  they saved (the analytics dashboard stays open), the Trial Pass or a paid plan opens the tools again, and an extra video
  interview can still be bought. The 402 that says so carries the code `FREE_WINDOW_ENDED`. The two days are counted per person
  and start at the LATER of the day the account was opened and the day the plan update (section 11, step 2) was applied, so
  people who already have an account get 2 days from the day the switch is turned on; the deploy by itself locks nobody out. The
  rule exists only while the stored Free plan carries `access_days` and `access_window_from`, which only that explicit update
  writes; the app never stamps them by itself. `/pricing` and its FAQ say all of this, worded from the catalog. To give Free
  more, raise those caps or the number of days, or switch on more features in `plan.catalog.js`. Interviews never draw from the
  pool.
* Plan gates that were missing, found by an independent read of the routes on 2 Nov 2026, and what Release 18 did about them (section 14
  has the detail). Three gaps were found: (1) the resume check (`POST /api/resume/upload`, feature `resume_analysis`) and job search
  (`GET /api/jobs/search`, feature `job_search`) had no allowance gate, so the 2 resume checks and 5 job searches that the Pricing
  page quotes for Free were not counted and neither tool locked after the 2 days; (2) the catalog lists the resume builder and the
  job tracker as locked after the 2 days, but no route checked that; (3) interview allowances (typed, video) are enforced only while
  `NCJ_INTERVIEW_LIMITS=on` (section 11, step 5). Release 18 closes (1) and (2) in the code, for those four tools and for the other
  AI and download doors that had no plan check either (every door of the API now has a decision in `services/gating/route-policy.js`
  and a test that fails when a door has none). Gap (3) is NOT changed: it stays the owner's switch in step 5.
  **Release 18 is inert until it is switched on, and it is switched on only after the plan update.** Every new check goes through
  `planGuard()` in `services/gating/feature-gate.js`, which refuses nothing, counts nothing, audits nothing, writes nothing and adds no
  rate limit unless BOTH are true: the master switch `NCJ_PLAN_GATES` is `on` (any capitals, spaces ignored; unset or any other word means off; section 8), AND the person's
  stored plan row has been through the explicit catalog upgrade (`catalog_version` at `PLAN_CATALOG_VERSION`). So deploying Release 18
  changes nothing for any existing account, and neither does the plan update on its own. The switch is there because "the plan is on
  the current catalog" is not safe by itself: a plan row that is missing, or first inserted by a server that already knows catalog
  version 5, is current by definition and would have been enforced the moment the code was deployed. The order is therefore: deploy with
  the switch unset, read the plan-update preview, apply the plan update, and only then set `NCJ_PLAN_GATES=on` together with
  `NCJ_INTERVIEW_LIMITS=on` (section 11, steps 1, 2 and 5), each on the owner's fresh yes. Rollback is to unset `NCJ_PLAN_GATES`; until
  it is on, the resume check, job search, resume builder and job tracker stay open after the two days.
* `POST /api/voice/interview/start` answers 503 `VOICE_DISABLED` before it reaches the allowance gate when the realtime voice
  service is not configured on the server. Nothing can start in that state, so there is nothing to charge.
* A paid video-interview connection (the Simli avatar) can only be opened for a video interview that is running: not for a typed
  or audio interview, and not for one that has finished or been abandoned. Without that a signed-in person could open paid
  sessions without having an interview.
* The label that said "Founding Member · Beta" now says "Early Member" (sidebar, mobile menu, the chip and banner in
  `packages/ui/os/BetaChip.jsx`, the feedback box, search, the community page and the picture shown when a link is shared). A
  few marketing pages still use "Founding" on purpose, because they name programmes: the ambassadors page ("Founding Ten"), the
  referral page ("Founding+" and the `FOUNDING100` code) and the waitlist, plus short mentions such as "Founding Members shape
  the roadmap" on the mission, why, about, vision and testimonials pages. Whether to rename those too is a product decision.
  Internal planning notes in `ops/` and `marketing/` still say "Free during Beta"; they are not shown to anyone.
* Allowances are counted in calendar months, not from the day of payment (the Free plan's two days are the exception). A 30-day
  pass bought in the middle of a month sees two allowance months, and in the worst case that pulls the margin below the 40
  percent rule. Since the video interview allowances were raised on 3 Nov 2026 two plans can lose a little in that worst case:
  Premium Monthly about 3.5 percent (about Rs 18 on Rs 600) and the Trial Pass about 15 percent (about Rs 25 on Rs 199). It needs
  a customer who buys near the end of a month and uses every allowance in full, twice. The figures, and what could be done, are under
  "Allowances and passes" in section 13.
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
| Free window | `services/entitlements/free-window.js` | Works out each person's two Free days: when they start (the later of the day the account was opened, looked up once from Clerk and kept in `account_opened`, and the day the plan update was applied), counts the Free allowances for those days, and says what stays open afterwards. |
| Voice credits | `services/entitlements/voice-credits.service.js` | The balance of extra video interviews, with an append-only ledger. |
| Interview gate | `services/entitlements/interview-limits.js` | One charge per interview start; gives it back on failure or technical fault; the kill switch. |
| Plan guards | `services/gating/feature-gate.js` | `featureGate` / `consume` (the check that existed before Release 18) and, new in Release 18, `planGuard` / `softGuard` / `planSettle` / `denialBody` and the master switch `planGatesEnabled()`: check a tool before the work, take ONE use only after the work succeeded, answer inert unless `NCJ_PLAN_GATES=on` and the plan has had the plan update (section 14). `softGuard` is for the doors that only shape an answer: it writes no audit row, and if the check itself cannot be made it answers inert and logs one warning a minute. |
| Table of every door | `services/gating/route-policy.js` | One line for each of the 254 doors of the API, saying what stands in front of it (open, secret, signed in, admin, a plan tool, ...). `tests/billing/gating-coverage.test.mjs` fails when a door has no line or the code does not do what the line says. |
| Job search rule | `services/gating/job-search-guard.js` | What counts as one search (a new query on whatever page it is first asked for, page 2 or page 9 included), taken before the claim is written and before the job boards are asked, and handed back when they fail or all of them are down. |
| Work marker | `services/gating/work-flag.js` | `workDone(result, ran)` marks a result as "the paid work really ran" or "it did not"; the route takes a use only for the first (the canned Nova reply after an AI failure, a skill diff with the embeddings down, the copilot's no-resume card and a search every job board failed cost nothing). The mark is invisible in the JSON. |
| Studio rule | `services/gating/studio-policy.js` | Which plan tool each Studio step uses, and the locked marker a step stores when its tool is not in the plan. |
| Indexes | `services/entitlements/billing-indexes.js` | Unique keys that make every money operation safe to repeat. |
| Checkout and verify | `services/payments/checkout.service.js` | Makes the Razorpay order or subscription from a plan code; checks the "payment done" proof. |
| Voice pack, passes | `services/payments/voice-pack.service.js`, `pass.service.js` (called `trial-pass.service.js` before 2 Nov 2026), `order-fulfilment.js` | One order, one fulfilment, however many times verify and the webhook both arrive. A pass is written once, under `subot_<order id>`. |
| Order of passes | `services/subscriptions/pass-chain.js` | Where a new period of a plan starts (now, or when the running one ends), and moving the later passes forward when one is paid back. |
| Webhook | `services/payments/webhook.service.js`, `providers/razorpay/event-handler.js` | Signature, replay window, "seen this event?", then what to do about each event. |
| Cancel | `services/payments/subscription-cancel.js` | "Cancel renewal" for a person (always at the end of the paid cycle); an operator's cancel. Only renewing plans can be cancelled, so with passes it has nothing to do. |
| Razorpay plans | `services/payments/providers/razorpay/plan-ensure.js`, `sync-plans.js` | Makes a Razorpay Plan lazily and only when the price matches. Only for renewing plans: with passes none is made and `sync-plans` reports `sold_as_pass`. |
| Summary for the page | `services/payments/billing-summary.js` | What Settings, then Billing shows. |
| Operator routes | `services/payments/admin-billing.js` | The admin tools in section 7. |
| Page parts | `components/billing/BillingSection.jsx`, `LimitReachedNotice.jsx`, `razorpay-checkout-button.jsx`, `app/pricing/PlanCta.jsx`, `lib/billing/limit-error.js` | What people see. |

## 4. Allowances (approved 1 Nov 2026; Free, prices and the Free window changed on 2 Nov 2026; video interviews raised on 3 Nov 2026)

| Plan | Price | AI actions / month | Typed interviews | Video interviews | Job searches | Word and PDF downloads |
| --- | --- | --- | --- | --- | --- | --- |
| Free (2 days from sign-up) | free | 4 in the 2 days (2 resume checks, 2 ATS matches) | 0 | 0 | 5 in the 2 days | 0 |
| Trial Pass (7 days, one payment) | Rs 199 | 20 | 2 | 2 | 20 | 5 |
| Basic monthly (30 days) | Rs 499 | 150 | 5 | 3 | 200 | 50 |
| Premium monthly (30 days) | Rs 600 | 400 | 15 | 4 | unlimited | unlimited |
| Basic yearly | Rs 2,500 | 150 | 5 | 1 | 200 | 50 |
| Premium yearly | Rs 3,500 | 250 | 8 | 2 | unlimited | unlimited |

Extra video interview: Rs 99, one credit, never expires, no cash value (the code is still `voice_pack_1` and the feature key
`voice_interviews`). Audio-only and video interviews both count as video interviews. The allowances of the paid plans start again
on the first day of each calendar month (UTC), also for yearly plans and for a pass bought in the middle of a month (section 13
says what that does to the margin). The Free plan is different: its allowances are counted over its two days (item 22 in
section 1), not by calendar month. The shared "AI actions" pool is for AI features only (resume and ATS analysis, rewrite, cover
letter, coach, LinkedIn, skill gap, mock-interview preparation, future AI features); interviews are counted on their own. The
Free plan's 4 AI actions are the 2 resume checks and 2 ATS matches it allows, and nothing else. A "download" is any resume (Word
or PDF), cover letter (Word) or ATS report (PDF) the person saves to their device.

Margins at these prices are checked by `tests/billing/margin-model.test.mjs`: every paid plan and the extra video interview earn
at least 40 percent after GST, Razorpay fees and the cost of the whole allowance used (a middle cost of about Rs 44 for each
video interview, speech and the Simli face together, at Rs 95.09 to the dollar). At the middle cost the margins are: Trial Pass
41.1 percent, Basic Monthly 57.7, Premium Monthly 45.5, Basic Yearly 54.6, Premium Yearly 41.1 and the extra video interview
44.5 (before the video allowances were raised on 3 Nov 2026 they were 67.3, 78.6, 62.9, 54.6, 59.0 and 44.5). At the top of the
cost range (about Rs 61 an interview) they are 21.4, 46.0, 32.4, 45.2, 27.6 and 24.7. The test prints
the extra video interview's top-range figure as a labelled warning, not a failure, because it says "look at the price or
allowance again if the real bill comes in that high" (the price that gives exactly 40 percent is Rs 91.2 at the middle cost and
Rs 125.4 at the top, against the Rs 99 pack). The same warning is printed for the Trial Pass, Premium Monthly and Premium Yearly
now, because their margin at the top of the range is under 40 percent: the video interview is the one cost that moves, and these
plans carry the most of them. Its one-month figures use the fee for a renewing plan (3.528 percent), the cautious
case; a pass is an ordinary order that pays 2.36 percent, so a pass earns a little more. Simli, the video service, costs a flat
Rs 951 a month on its Hobby plan (about 10 dollars) on top of that: five sales of the paid plan that leaves the least cover it,
one sale of the one that leaves the most. The Free plan has no cost line to protect: its whole allowance of 4 AI actions costs
under one rupee, and it has no interviews.

## 5. How an interview is charged

1. The plan's monthly allowance is used first.
2. Then one extra-video-interview credit (for video and audio-only interviews).
3. Then a 402: `QUOTA_EXCEEDED`, or `VOICE_NOT_INCLUDED` on a plan with no video interviews at all. The body carries what the page needs to
   offer "Buy extra video interview, Rs 99" and "See plans" (`limit_reached`, `feature`, `used`, `limit`, `resets_at`,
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
* A pass is written once. Its id is `subot_<order id>`, inserted only if absent, and a payment id that already has a pass is
  recognised, so verify, the webhook and a retry hours later cannot make two passes or stretch one. What was bought comes from OUR
  order row: if `NCJ_BILLING_MODE` is changed while a payment is open, a paid order for a plan with a period is still honoured as
  the pass it was ordered as.
* Passes are bought one after the other, not on top of each other (section 13): the same plan again starts when the running one
  ends; a different paid plan is refused until it ends; no more than 400 days ahead (`MAX_PASS_AHEAD_DAYS`). A double click or a
  runaway script cannot park years of paid time.
* `NCJ_BILLING_MODE` counts only the exact word `subscriptions` (any case, spaces trimmed). Unset, empty, a typo or any other
  word means passes, so a mistake in the setting can never start charging people again.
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
| `GET /api/billing/summary` | Everything Settings, then Billing shows: plan, status, renewal or end date, usage meters, credit balance, the voice pack, payment history, and `billing_mode` so the page words things for a pass or a renewal. |
| `POST /api/payments/checkout` `{ planCode }` | Starts a Razorpay order: every plan with passes (the default), and `voice_pack_1`. With `NCJ_BILLING_MODE=subscriptions` the four paid plans start a subscription instead, and only `trial_pass` and `voice_pack_1` are orders. Refusals: 409 `ALREADY_SUBSCRIBED` (another paid plan is running, or this one already runs 400 days ahead), 409 `TRIAL_POOL_USED`, 503 `CHECKOUT_UNAVAILABLE`. Without payment keys: 503 `PAYMENTS_NOT_CONFIGURED`. |
| `POST /api/payments/verify` | The browser's "paid" proof. Checked, then confirmed with Razorpay, then fulfilled. May answer `pending` while Razorpay is still confirming. The answer says what was bought: `kind` is `pass`, `trial_pass`, `voice_pack` or `subscription`. |
| `POST /api/payments/subscription/cancel` | "Cancel renewal". Always at the end of the paid cycle. Only renewing plans can be cancelled: with passes the page shows no such button and the route answers 404 `NO_SUBSCRIPTION`. |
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
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | unset | Same value as `RAZORPAY_KEY_ID`; the pricing page only shows buy buttons when it is set. It is baked in at build time, so a change needs the site to be built again, not only restarted: on Render use "Save, rebuild, and deploy" when you add, change or remove it (the `Dockerfile` passes it to the build as an argument, `ARG NEXT_PUBLIC_RAZORPAY_KEY_ID`, because a Render dashboard value reaches a Docker build only that way). While it is unset, the pages that quote a price or name a paid plan say "Payments are opening soon": `/pricing` and `/video-interview` (read on every request), and the footer, the home page's video section and the FAQ answer about video interviews (`paymentsSoonNote()` in `packages/seo/video-interview.js`, read when the site is built). Setting it removes all of those lines once the rebuild is done. |
| `RAZORPAY_MODE` | `test` | `live` or `test`. A key that starts with `rzp_live_` or `rzp_test_` decides by itself; this is only the fallback. |
| `PAYMENT_PROVIDER` | unset | Which provider checkout uses. Leave it unset: Razorpay is used as soon as its keys are present, and the do-nothing mock provider (payments off) otherwise. |
| `NCJ_BILLING_MODE` | passes | How the four paid plans (Basic and Premium, monthly and yearly) are sold. Unset, empty or any other word: `passes`, one payment per period, nothing renews. Exactly `subscriptions` (any case): they renew through Razorpay Subscriptions, which needs that product switched on in the Razorpay account. The Trial Pass and the extra video interview are one payment in both modes. The Pricing page and Settings, then Billing follow it when the server restarts. The public policy pages are built when the app is built, so after changing it the app needs a full rebuild and deploy ("Save, rebuild, and deploy" on Render), not only a restart. |
| `NCJ_INTERVIEW_LIMITS` | off | `on` (also `1`, `true`, `yes`, `enabled`) starts the interview limits at `/interview/start` and `/voice/interview/start`. Unset or anything else leaves them off: nothing is checked and nothing is charged for interviews. Putting this code on the server does still do the small things listed in section 11, step 1, so read that before deploying. Set it back to `off` to stop the limits in a hurry. |
| `NCJ_PLAN_GATES` | off | The master switch of the Release 18 plan checks (section 14). Exactly `on` (any capitals, spaces around it ignored) turns them on; unset, empty or ANY other word, `1`, `true`, `yes` and `enabled` included, leaves them off: nothing is refused, counted, audited or rate-limited by them, for every plan, whatever the plan table holds. Turn it on only after the plan update, together with `NCJ_INTERVIEW_LIMITS` (section 11, step 5). Unset it to stop the checks in a hurry; allowances already counted stay counted. As with any environment variable, a change takes a restart. |
| `ENTITLEMENTS_AUTO_SEED` | `1` | `0` stops the app from seeding at start at all. With `1` (the default) the app, on its first start, INSERTS plans and features that are missing, fills in fields a stored plan does not have yet, and switches the old plan codes off. It never rewrites the prices or allowances of a stored plan (section 11 has the exact list). |
| `NCJ_APPLY_CATALOG_AT_BOOT` | off | `on` makes the app apply a new catalog version to stored plans at start (the old behaviour). Leave it off: use the script or the admin route, which preview first. |

## 9. Setting up Razorpay, and what to do day to day

Opening the Razorpay account without a registered company (checked 2 Nov 2026; Razorpay's screens change, so read each one):

* Business type: **Individual** (the screen may also call it an unregistered business): someone selling in their own name. Do not
  pick a company type; those ask for company papers that do not exist yet. On 4 Nov 2026 the sign-up first asked for a PAN ("If you
  are not registered, enter your personal PAN"), then offered "Individual" (freelancer or home-based service without registration)
  or "Sole Proprietorship" (a small business that already holds GST or Udyam); Individual is the one that fits while there is no
  registration.
* Use your own PAN and your own legal name as the seller, and a savings account in your own name for the settlements.
* Test mode needs no documents and no website, so the whole test run below can happen first.
* For live keys Razorpay checks a website that shows what is sold and at what price, and the Terms, Privacy, Cancellation and
  Refund, Shipping and Delivery and Contact pages (all on notcookedjobs.com), and it asks for the seller's details. The operator
  details in `packages/seo/business.js` (legal name, address, phone, the Grievance Officer's name) were filled in on 4 Nov 2026
  with the owner's own details, so the pages show them; change them there if anything changes (for example when a company is
  registered).
* Do NOT ask for the Subscriptions product. Passes need only normal checkout.
* If Razorpay declines the account, the fallback is another Indian gateway that accepts individuals (Cashfree or PayU). The
  checkout code reaches Razorpay through `provider.factory.js`, so another gateway is a new provider behind it plus its own
  webhook. Merchant-of-record services were looked at and not chosen.

First time, in Razorpay TEST mode (nothing real is charged):

1. Create test keys. Put the key id in `RAZORPAY_KEY_ID` and `NEXT_PUBLIC_RAZORPAY_KEY_ID`, the secret in `RAZORPAY_KEY_SECRET`.
2. Add a webhook in Razorpay: URL `https://www.notcookedjobs.com/api/webhooks/razorpay`, a secret of your choice (the same value
   in `RAZORPAY_WEBHOOK_SECRET`), and tick these events: `payment.captured`, `payment.failed`, `payment.authorized`,
   `order.paid`, `refund.processed`, `refund.created`, `refund.failed`, and the six chargeback events
   `payment.dispute.created`, `payment.dispute.under_review`, `payment.dispute.action_required`, `payment.dispute.won`,
   `payment.dispute.lost`, `payment.dispute.closed`. These are all that passes need. The subscription events
   (`subscription.activated`, `subscription.authenticated`, `subscription.charged`, `subscription.completed`,
   `subscription.cancelled`, `subscription.paused`, `subscription.resumed`, `subscription.halted`, `subscription.pending`) are
   needed only with `NCJ_BILLING_MODE=subscriptions`; ticking them now does no harm and saves a step later. An event that is not
   ticked is simply never sent, so a missing tick is silent: after saving, send a test from Razorpay's webhook screen and look
   for a 200.
3. Leave payment capture on Automatic. This one matters: the voice pack, the Trial Pass and every pass give access only when the
   payment is CAPTURED. With manual capture a customer can pay, get nothing, and have the payment refunded by Razorpay after its timeout.
   The webhook secret must be exactly the value typed into Razorpay's webhook screen: with a wrong one every message is refused
   with a 400 and nothing is ever fulfilled except through the browser's own "paid" check. The failed deliveries show on that
   Razorpay screen.
4. You do not create Razorpay Plans by hand. With passes the server makes none: every paid plan is an ordinary order. With
   renewing plans (`NCJ_BILLING_MODE=subscriptions`) it makes one the first time someone starts a checkout for a renewing plan,
   and makes a new one if the catalog price ever changes.
5. Try each purchase with Razorpay's test card or UPI and look at Settings, then Billing: the Trial Pass shows as the plan for 7
   days; a Basic or Premium pass shows "runs until <date>. It does not renew, so nothing is charged again" and an "Add another
   30 days" button; buying the same plan again moves the end date out by a whole period; buying the other paid plan is refused
   and the message names the end date; the extra video interview adds 1 to the balance exactly once. Refund a test payment from
   the Razorpay dashboard and see the pass or the credit taken back. (Only with renewing plans: "Cancel renewal" shows "Renewal
   cancelled" and the plan stays until the date shown.)
6. Going live later, once Razorpay has approved the account, means swapping in the live keys and the live webhook secret, and
   redeploying.

Day to day:

* Look at `GET /api/admin/billing/attention` once a day, and whenever the Render log shows a `[billing]` line at error level. It
  is the one list of everything the code has marked for a person to decide (section 12).
* Refund a payment: do it in the Razorpay dashboard. Our code never moves money. The refund events then act on the TOTAL that has
  come back on that payment (it can be refunded in parts; section 12). Once that is the whole price, an unspent extra video
  interview is taken back and a Trial Pass or a Basic or Premium pass ends (the passes of the same plan that had not started yet
  move forward, section 13); a charge on a renewing plan is marked for you, and the plan is NOT cancelled for you. If the credit
  was already used, a flag appears in `GET /api/admin/voice-credits?user_id=`. The public promises are in section 13 ("Refunds
  and passes"); for example, an unused extra video interview is refunded if asked for within 7 working days of paying.
* A customer holds one paid plan and writes to billing@ to switch to the other one: checkout refuses it until the running pass
  ends (section 13). If they are inside the refund window, or you agree, refund the running pass in the Razorpay dashboard (it
  ends at once) and they can buy the other plan; otherwise ask them to wait for the end date. There is no pro-rata credit.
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
| `npm run test:billing` | the 28 files in `tests/billing/` (443 tests): catalog, engine, checkout, passes (stacking, refunds, re-chaining), webhook, refunds and disputes, voice credits, interview gate, export gate, limit notice, admin tools, plan sync, seed and upgrade, the two-day Free window, margin model, and the seven plan-gate files below | all pass |
| `npm run test:gating` | the seven Release 18 files (140 tests): `gating-coverage` (every door of the API against its line in `route-policy.js`, then 22 deliberately broken copies of the handler or the table that must each be caught), `gating-plans` (inert for every plan before the plan update, with a whole-database before-and-after comparison; the right answer for each of the six plans after it; settle and audit rules), `gating-job-search` (20: page 2 of a new query counts, the use is reserved before the claim, six identical requests at once at zero or one left, six different ones, a refused request leaves no claim, expiry after 30 minutes), `gating-master-switch` (22: unset or off is inert for every plan, tool and mode even with the plan update applied; on is enforced as before; soft checks are quiet and survive a database error; a source check that route.js calls `planGuard` only from `planGate` and the three soft doors use `softGuard`), `gating-route-work` (13: the real route handler in process with every outside service stubbed: a use only for work that ran, the salary look-up, the job-board outage, the rate limits, every plan door with the switch off), `gating-studio`, `gating-ui` (the refusal readers and the locked-scene card). The same seven files are part of `test:billing` (they are not copied): use `test:gating` while working on the gates, `test:billing` for a full run, and never both in one run (a runner that goes through every `test:*` script should skip `test:gating`) | all pass |
| `npm run test:policy-content` | the five policy pages, the pricing page, its plan cards with their quick-answer dropdowns, its plan finder and its FAQ against the catalog and `packages/seo/business.js`, run twice: passes mode, then `NCJ_BILLING_MODE=subscriptions` | 1,980 and 1,934 pass |
| `npm run test:site-copy` | the public pages promise nothing the plans no longer give ("free during Beta", "unlimited", "Founding Access"), describe no page or button that does not exist, link only to mailboxes that are read, show no retired name, take every price from the catalog, and leave no visitor without JavaScript stuck on the loading screen | 89 pass |
| `npm run test:e2e:billing` | Settings, then Billing in a browser, desktop and phone width: a renewing plan, a one-time pass, the Trial Pass, the Free plan during its two days and after them, adding time end to end, cancel flow, errors | 25 pass |
| `npm run test:e2e:pricing-checkout` | `/pricing` to checkout to Billing, with a stand-in for Razorpay's window | 6 pass |
| `npm run test:e2e:billing-api` (needs the throwaway MongoDB above) | the real API route on a real dev server and database: summary, 410, 503, 402s, signed webhook once, failed start gives the allowance back, admin routes refuse non-admins. Run in passes mode and with `NCJ_BILLING_MODE=subscriptions` | 7 pass, both modes |
| `npm run test:e2e:plan-gates-api` and `npm run test:e2e:plan-gates-api-off` (need the throwaway MongoDB above; the first runs with `NCJ_PLAN_GATES=on`, the second with it removed; both point the AI endpoints at a closed local port and refuse to run otherwise) | the Release 18 gates over real HTTP: the real route handler on a real dev server and database, only sign-in stubbed, no model, job board or payment service called. Both runs: with every stored plan from before the plan update the job tracker, Studio, resume check and similar jobs behave as they always did and nothing is counted or audited; the real admin route (`upgrade-plans`) previews, then applies the plan update and starts the Free person's two days. Switch on: once the days are over, ten gated doors answer the plain 402 (`FREE_WINDOW_ENDED`, `error`, `upgrade_url`) before any work and count nothing, reading and removing what was saved stays open, the daily briefing writes no audit row, and a paid plan never meets the window. Switch unset: with the plan update applied and the days over, no door refuses, counts or audits anything | on: 7 pass (5 skip); unset: 5 pass (7 skip) |
| `npm run test:e2e:policy-pages` | the five policy pages, the site footer and `/pricing` at desktop, tablet and phone width: the footer "Cookie settings" button, the small footer at the end of the home page, the plan cards with their quick-answer dropdowns (open, close, one at a time, keyboard, reduced motion, no JavaScript), the plan finder, the compare table, the section bar (one row that scrolls sideways on a phone) and what a paid plan's button asks the checkout API for. Run without the public key, with it, and with it in subscriptions mode | 61 pass and 1 skips without the key; all 62 pass with it, in both modes |
| `npm run test:e2e:interview-limit-notice` | the "limit reached" notice on the interview page | 3 pass |
| `node --import ./scripts/lib/register-at-alias.mjs tests/billing/margin-model.test.mjs` | the 40 percent margin rule on the real catalog, including the worst case of a pass bought mid-month (section 13) | 8 pass |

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
   Release 18 (section 14) adds plan checks to the resume check, job search, resume builder, job tracker and the other AI and download
   doors that had none. They are INERT at this step because `NCJ_PLAN_GATES` is unset: they refuse nothing, count nothing, audit nothing,
   write nothing and add no rate limit, for every plan and every tool, even for a plan row that is already on the current catalog (tests
   prove it, with the plan update applied and the allowances used up). Leave `NCJ_PLAN_GATES` unset until step 5. The one thing a person
   can see of Release 18 before then is small: the 402 answer of the 20 doors that already refused before Release 18 (ATS analysis, the
   resume rewrites and cover letter, the Word and PDF downloads, LinkedIn, the career tools, the interview tools) carries one extra
   field, `error`, with the same words as `message`; every other field is as it was (`gating-route-work`, "402 BODIES", checked on the
   cover letter, LinkedIn and skill-gap doors).
   Everything else people see is unchanged until the next steps. One exception is the pages: the Pricing page, its FAQ and the
   policy pages are written from the catalog and the billing mode, so they change the moment the code is deployed. Until step 2
   they show the new prices and describe the two-day Free plan while the stored plans still hold the old prices and the old,
   larger Free allowance, so nobody is refused anything new in the meantime, with one exception: the ATS report PDF is now
   counted as a download like the resume and cover-letter downloads, so a Free person who has already made the stored plan's
   monthly number of downloads (2 today) is refused the next one. Checkout refuses to sell until step 2 is done, so nobody can
   pay an old price while the page shows a new one.
2. Apply the catalog to the production database on purpose: run the upgrade script as a preview, read what it says (it lists
   every plan and what would change, including any Razorpay plan id it would clear), then apply (or use the admin route).
   Do this BEFORE step 3: until it is applied, checkout refuses to sell any plan whose stored row is older than the catalog
   (503 `CHECKOUT_UNAVAILABLE`, with an error line in the log naming the plan and saying what to run), so nobody can be charged
   an old price. Plans that did not exist before are inserted at the current version and are not held back. Applying the current catalog (version 5)
   sets the new prices, the larger video interview allowances and the Trial Pass's included video interviews, and it is also what switches the Free window on (section
   4): it stamps `access_window_from` on the stored Free plan with the day it is applied. From that moment Free people lose the
   Word and PDF downloads, the resume rewrite and the other tools Free no longer includes, and everyone who already has an account
   gets two days from that day (see "What could hurt existing users" below). Release 18 (section 14) must be live BEFORE this step, with
   `NCJ_PLAN_GATES` still unset: it is what, once switched on in step 5, makes the resume check, job search, resume builder and job
   tracker lock after the two days and count their allowances, and the plan update on its own switches none of that on. Before applying,
   read the preview: every plan must show the action `upgrade` with a `stored_catalog_version` below 5. A plan that shows `current`
   would be enforced by Release 18's checks as soon as step 5 is done, and a plan that shows `insert` is not stored at all, which the
   engine treats as current (the catalog is the plan), so it would be enforced too. In both cases say so before going on.
3. Put the Razorpay TEST keys and the webhook secret in the environment, add the webhook in Razorpay with the events in
   section 9 and payment capture on Automatic, redeploy (the public key id is built into the page). Try a Trial Pass, a Basic
   pass, adding time to it, buying the other paid plan (it must be refused), an extra video interview and a refund in test mode, and look at
   Settings, then Billing after each. (With renewing plans, try a renewing plan and "Cancel renewal" instead.)
4. The "Founding Member · Beta" label is now "Early Member" (section 2). The interview pages already show the limit notice.
5. Set `NCJ_INTERVIEW_LIMITS=on` and `NCJ_PLAN_GATES=on` together (one environment change, one restart), and only after step 2 has been
   applied. The first starts the interview limits; the second turns on every Release 18 plan check (section 14): the two-day lock and the
   allowances of the resume check, job search, resume builder, job tracker and the other tools that had no check. Switching either back
   (unset `NCJ_PLAN_GATES`, set `NCJ_INTERVIEW_LIMITS` to `off`) is the way to stop it in a hurry; allowances already counted this month
   stay counted, and a use is never taken for a check that was not enforced. Do not set `NCJ_PLAN_GATES=on` before step 2: for a plan that
   has not been upgraded it would still do nothing, but a plan that is missing or was just inserted is current by definition and would be
   enforced at once.
6. Going live with real money is its own step, later: swap in the live keys and the live webhook secret and redeploy. Spend a
   small real payment on yourself, refund it from the Razorpay dashboard, and check that the credit or pass was taken back.
   Then keep an eye on `GET /api/admin/billing/attention` for the first weeks.

What could hurt existing users when this goes out. Once the catalog is applied (step 2), every Free person has 2 days from that
day, with 4 AI actions (2 resume checks, 2 ATS matches) and 5 job searches, and no resume rewrite, cover letter, LinkedIn review,
coach, interview preparation, skill-gap analysis, or Word or PDF download; after the 2 days every tool is locked (402
`FREE_WINDOW_ENDED`). Anyone who has been using the site for nothing will meet that, so it is worth telling them before step 2. (The
Release 18 checks themselves, the allowances of the resume check and job search and the lock of the resume builder and job tracker after
the two days, start only when `NCJ_PLAN_GATES` is switched on in step 5, so people meet them then and not at step 2.)
From the moment the interview limits are on (step 5), a Free person has no typed interview and no video interview, where today
every signed-in person can start typed interviews without a limit. People who were using more than that for nothing will see a
402 whose way forward is the Rs 199 Trial Pass or a plan. That is why steps 1 to 4 come first and why the switches exist. Their
saved data is untouched; the pages only refuse the next action.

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
| Extra video interview (Rs 99) | The credit stays; a `partial_refund` flag is raised for a person (it is not closed by itself) | The credit is taken back if unspent; if it was spent, a `refund_after_spend` flag is raised and nothing is deducted | The credit comes back, even if it was another refund that completed the total |
| Trial Pass (Rs 199) | The pass stays: a part refund is a goodwill adjustment | The pass ends | The pass is active again with its old end date (if that date has passed, it is simply over) |
| Basic or Premium pass (passes mode) | The pass stays, the same goodwill adjustment | The pass ends, and the passes of that plan that had not started yet move forward so no gap is left | The pass is active again with its old dates and the later passes are put in order again |
| Renewing plan charge | Nothing | The subscription is marked `payment_refunded` (or `payment_disputed`) with the payment id, and an error is logged. It is NOT cancelled: a person decides | The mark is removed |

What is marked, and where `GET /api/admin/billing/attention` reads it:

| Where | `needs_attention` / flag | Meaning |
| --- | --- | --- |
| A payment | `dispute_open` | A chargeback is open; answer it in Razorpay by the date shown (`dispute.respond_by`) |
| A payment | `dispute_lost` | The bank took the money; the refund accounting above has run; look at the payment |
| A subscription | `payment_refunded`, `payment_disputed` | One of its charges was paid back in full; decide whether to cancel it (renewing plans only: a pass that is paid back simply ends) |
| A subscription | `duplicate_subscription` | The person holds two renewing plans; settle it (section 9) |
| A voice-credit account | `partial_refund`, `refund_after_spend` | A video interview was part-refunded, or refunded after it was used |

Not built: automatic cancelling of a renewing plan after a refund or a lost chargeback, an automatic reply to a chargeback (the
evidence is always uploaded by a person in Razorpay's dashboard), and a screen for the attention list (it is an API route for
now). The dispute message layout follows Razorpay's published documentation and has been tested with messages built from it,
but has not yet been seen from a live Razorpay account; the first real one is worth watching.

## 13. Passes: how a paid plan is sold without renewals

Why. The company is not registered yet. Razorpay's ordinary checkout works for an individual account; what a renewing plan needs
is Razorpay Subscriptions, a product Razorpay switches on per account. Selling every paid plan as one payment lets the product
open for real money now. If it works and the company is registered later, `NCJ_BILLING_MODE=subscriptions` brings renewing plans
back with no code change (see the end of this section).

### What a pass is

* One Razorpay order, one payment, one row. `POST /api/payments/checkout` makes the order at the stored plan's price; the person
  pays in Razorpay's window; `POST /api/payments/verify` and the webhook both finish the job, and whichever arrives first writes
  the pass.
* The row sits in `subscriptions` with `kind: 'one_time'`, status `active`, `current_start` and `current_end`, the order and
  payment ids, and no Razorpay subscription id. Its id is `subot_<order id>`. The Trial Pass uses the same kind of row.
* A pass counts while its end date is in the future. The entitlement engine reads the date each time, so no job has to end a
  plan. When a person holds more than one, the better plan counts, and between two of the same plan the later end counts.
* No card or UPI mandate is stored, nothing is charged later, and there is nothing to cancel. Settings, then Billing says the
  plan "runs until <date>. It does not renew, so nothing is charged again" and offers "Add another 30 days, Rs 499" (or "a
  year").

### Buying again, and other plans

| Situation | What happens |
| --- | --- |
| No plan, or only the Free plan | The pass starts when the payment is captured. |
| A Trial Pass is running and a Basic or Premium plan is bought | The paid plan starts at once, and the better plan counts while both run. |
| A paid plan is running and the SAME plan is bought again | The new period starts when the running one ends (after every pass of that plan that is already bought), so no paid day is lost. |
| A paid plan is running and the OTHER paid plan is bought | Refused with 409 `ALREADY_SUBSCRIBED`. The message names the plan and the day it ends and says to write to billing@ to switch sooner. Nothing is charged. |
| The same plan already runs 400 days (`MAX_PASS_AHEAD_DAYS`) or more ahead | Refused, with the end date. A slip of the finger cannot park years of a plan. |
| A Trial Pass is bought while any plan is running | Refused: it would add nothing. |
| An extra video interview | Always allowed. |

### Refunds and passes

* A refund in the Razorpay dashboard is applied to the payment (section 12). Paid back in whole, the pass ends, and the passes of
  that plan that had not started yet move forward, so no gap is left and the person is never left with more time than they have
  paid for. A pass that has already started is never moved. A part refund leaves the pass in place. A refund that fails, or a
  chargeback that is won, puts the pass back with its old dates and the later passes are put in order again.
* The windows promised on the public pages are numbers in `packages/seo/business.js` (`policy`), read by every page and checked
  by a test:
  * first purchase of a paid plan: a full refund if asked for within 7 working days of paying, when the person has used no more
    than 10 percent of the plan's AI actions and has not started an interview;
  * a plan bought again after the earlier one ended: a full refund within 48 hours if not used since;
  * time added to a plan that is still running: a full refund within 7 working days, before the added time starts;
  * an unused extra video interview: a refund within 7 working days;
  * a duplicate or wrong charge, or a plan that did not activate: a full refund, whatever the usage;
  * the Trial Pass: not refundable, except for the case just above.
  A working day is Monday to Friday excluding public holidays in India, counted from the day after the payment. The numbers say
  when a person may ask; the refund itself is made by a person in the Razorpay dashboard (our code never moves money), and
  normally reaches the payer within 7 working days of approval. "7 working days" for the first purchase is how the owner's
  instruction "refund in 7 working days" was read; the 48 hours for a repeat purchase was our own decision.

### Allowances and passes

Allowances are counted in calendar months (UTC): they start again on the first day of each month, whatever day the payment was
made. A pass starts the day it is paid for. So a 30-day pass bought on the 20th of a month sees that month's allowance for ten
days and the next month's for twenty, a yearly pass can see thirteen months, and the 7-day Trial Pass bought in the last days of a
month sees two months of allowances in its 7 days. This is deliberate and the public pages say "each calendar month" (the Trial
Pass says "during the 7 days", which is what one month's allowance gives; a customer who straddles a month end can use more).
What it costs: in the worst case, a customer who uses every allowance in full in both months costs us two months of allowances
for one price.

| Plan | Allowance months in one pass (worst case) | Margin if every allowance is used in full in each of them | Margin when one month's allowance is used |
| --- | --- | --- | --- |
| Trial Pass | 2 | -15.1% | 41.1% |
| Basic Monthly | 2 | 21.0% | 57.7% |
| Premium Monthly | 2 | -3.5% | 45.5% |
| Basic Yearly | 13 instead of 12 | 52.6% | 54.6% |
| Premium Yearly | 13 instead of 12 | 37.9% | 41.1% |

(From `tests/billing/margin-model.test.mjs`, at the middle video interview cost, after GST and Razorpay's fee. The 40 percent rule
holds when an allowance is used once, not twice. Two plans can LOSE money in the worst case: Premium Monthly by about 3.5 percent
(about Rs 18 on Rs 600; 8 video interviews, 800 AI actions and 30 text interviews in 30 days) and the Trial Pass by about 15
percent (about Rs 25 on Rs 199; 4 video interviews in 7 days). The test fails if either gets worse than that: its floors are -5
and -17 percent.) These losses appeared when the video allowances were raised on 3 Nov 2026 (before that, the worst case for
Premium Monthly was 31.3 percent and nothing lost money). Options if this matters once real usage is known: (1) leave it, since it
needs a customer who buys near the end of a month and also uses every allowance to its limit in both months (roughly one purchase in
five of a Trial Pass lands across a month end, and few people use every allowance); (2) count each allowance from the day the pass
starts instead of the calendar month, which removes the double month, makes "2 during the 7 days" exactly true, and gives every
customer a different reset date, but needs different wording on every page and is not built; (3) lower the Premium Monthly or Trial
Pass video allowance by one, or raise their prices.

### What the pages say

The Terms, Refund, Shipping, Privacy, Contact and Cookie pages, the Pricing page with its FAQ, and the structured data on Pricing
are written from the catalog, `packages/seo/business.js` and the billing mode. With passes they say "Nothing renews", show "Rs
499 for 30 days" instead of "Rs 499 / month", and leave out "Cancel renewal" and the failed-renewals section. With
`subscriptions` they say what they said before. `tests/policy/policy-content.test.mjs` runs in both modes (`npm run
test:policy-content` runs it twice). The policy pages are built when the app is built, so a change of `NCJ_BILLING_MODE` reaches
them only through a full rebuild and deploy; Pricing and Billing read it when the server starts.

### Switching to renewing plans later

1. Register the company, and ask Razorpay to switch on Subscriptions for the account (it is a separate product).
2. Tick the subscription events in the webhook screen (section 9), set `NCJ_BILLING_MODE=subscriptions`, and rebuild and deploy.
   From then on a purchase of one of the four paid plans makes a Razorpay Plan and a Subscription.
3. Passes bought earlier keep running to their end date; they are not converted, and nothing more is charged for them. A person
   with a running pass can start a renewing plan, and the better plan counts while both run.
4. Read the pages once more: the refund and renewal wording changes with the mode, and so does what Settings, then Billing
   shows.

## 14. Plan gates for every tool (Release 18)

Until Release 18 only some tools checked the person's plan. This release gives every door of the API a decision and puts the missing
plan checks in front of the tools that had none: the resume check, job search, the resume builder and the job tracker (the four the audit
named), and the other AI and download doors that were found the same way. It is written so that **deploying it changes nothing for any
existing account**: it stays off until the owner sets `NCJ_PLAN_GATES=on`, which comes after the plan update (section 11, steps 2 and 5).

### How a gate works

* `planGuard(userId, tool)` asks the entitlement engine "is this tool in the person's plan, are the free days open, is there allowance
  left (and room in the AI pool)?" and answers with the plain 402 body every page already reads (`error` is the sentence, `code` says why:
  `PLAN_REQUIRED`, `QUOTA_EXCEEDED`, `FAIR_USAGE_EXCEEDED`, `FREE_WINDOW_ENDED`; `upgrade_url` is `/pricing`).
* `planGuard(userId, tool, { mode: 'access' })` asks only "is the tool in the plan and are the free days open?". The allowance is not looked
  at and nothing is counted. It is used where the work is not the paid part (saving a note, accepting a version) and where a person who has
  just used their last allowance must still be able to finish and read what they started.
* `planSettle(guard, userId, tool)` takes ONE use, and the route calls it only after the work succeeded and its result was saved. A failed
  AI call costs nobody a use. It does nothing for an access check, a refusal, an inert guard, or while the master switch is off.
* A use is taken only when the paid work really ran. The service marks its result (`services/gating/work-flag.js`) and the route reads the
  mark: Nova's personal coach takes a use only when the model wrote the answer (the canned "temporary snag" reply costs nothing); the
  skill diff only when the embedding comparison ran (with the embeddings down the answer is lexical only and free); the copilot only when
  it is not the fixed "upload a resume" card; a job search only when at least one job board answered (below). The salary look-up reads a
  table and calls no model, so it is an access door: the Career Coach must be in the plan and nothing is counted. Offers' readiness makes
  no model call at all.
* A few doors shape their answer instead of refusing (`plan_soft`): Nova answers a person without the Career Coach as the public product
  guide and says so, and the morning briefing and its refresh leave out their AI polish. They use `softGuard`: it writes no audit row (a
  Free person chatting with Nova would otherwise fill the log with "refusals" that only switch the answer to the guide), and if the check
  itself cannot be made (a database error) it answers inert and logs one warning a minute, so Nova and the briefing keep working. The hard
  doors still fail closed on a guard database error, as they did before Release 18, and every real refusal is still audited.

### What is gated

| Tool (feature) | Doors | Kind | What is counted |
| --- | --- | --- | --- |
| Resume check (`resume_analysis`) | `POST /api/resume/upload`, `POST /api/intelligence/resume-review` | use | one use per check, after the analysis |
| Job search (`job_search`) | `GET /api/jobs/search` (own guard, below), `GET /api/jobs/similar` | own guard, access | one use per NEW search |
| Resume builder (`resume_builder`) | variants, accepting / rejecting / restoring / editing a version, promoting a master resume, opening a Studio session | access | nothing |
| Job tracker (`job_tracker`) | adding, applying, and changing an application or an offer (stage, notes, reminders, documents, events, link) | access | nothing |
| ATS match (`ats_analysis`) | resume project score, company match, career score, semantic role and skill matching, opportunity analysis, the re-score of a finalised version | use or access | one use per run that really scored |
| Resume rewrite (`resume_rewrite`) | rewrite and optimise a resume | use | one use per run |
| Career Coach (`career_coach`) | offer negotiation and decision, copilot, job strategy, weekly report, daily brief, Nova's personal coach; salary is access only | use (salary: access) | one use per answer the AI wrote; none for the canned reply, the salary look-up or the copilot's no-resume card |
| Cover letter, interview preparation, LinkedIn, skill gap, bullet and section rewrites, Word and PDF downloads | the doors that already had `featureGate` and `consume` are unchanged; Release 18 adds the same tool to the doors beside them that had none (the intelligence cover letter, the mock-interview steps, the company summary) | before, use, access | as before |
| Studio PDFs and the voice report PDF (`pdf_export`) | the three Studio exports and the voice interview report | use | one download |
| The Studio's own steps | `POST /api/studio/session/:id/step/:step/run` | own guard | below |

Every other door is open on purpose, needs only sign-in, or is admin or secret; `services/gating/route-policy.js` says which, one line each.
At hand-over the 254 doors are: 12 public, 4 secret, 103 signed in, 61 admin, 21 use, 20 access, 19 the pre-Release-18 check, 3 soft,
4 with a guard of their own (job search, the Studio steps, the two interview starts) and 7 that depend on the method or the sub-route.

### Inert until it is switched on, and until the plan update

Two things must both be true before a new check does anything. First, the master switch: `planGatesEnabled()` in `feature-gate.js` is true
only when `NCJ_PLAN_GATES` is `on` (any capitals, spaces ignored). With it unset, empty or any other word, `planGuard` and `softGuard` answer `ok`, `enforced: false`,
code `NOT_ENFORCED` without reading the database, `planSettle` takes nothing, the job-search guard and the Studio's step policy let everything
through, and the per-minute caps that came with the checks (below) do not apply. Second, the plan: a new check enforces only a plan whose stored
row carries the current catalog stamp (`catalog_version` 5), which only the explicit catalog upgrade writes. For any other plan the answer is the
same inert one. In both cases nothing is refused, counted, audited or written. `tests/billing/gating-master-switch.test.mjs` proves the first
for each of the six plans, each tool and both modes, with the plan update applied and the allowances used up, for a plan table that was upgraded,
one that is missing and one a current boot inserted; `tests/billing/gating-plans.test.mjs` proves the second (switch on) for each older stamp
(none, 1, 2, 3, 4) by comparing the whole database before and after; `gating-route-work.test.mjs` goes through the real route handler door by
door with the switch off, and `npm run test:e2e:plan-gates-api-off` does the same over real HTTP after the plan update has been applied. A use
that was never enforced is never counted, so nobody starts the new plans with their allowance already spent. Starting the app does not switch
anything on either: the start only inserts plans that are missing.

One edge to know, and the reason for the switch: a plan that is not stored at all, or one first inserted by this build, is current by
definition (the catalog is the plan) and so would be enforced as soon as the switch is on; without the switch it would have been enforced at
deploy. The app inserted the six plans at its first start, so they should all be stored with an older stamp and this should not apply; reading
the preview in section 11, step 2 is what confirms it before the switch is turned on.

### Job search: what counts as ONE search

A new job title, place, country or scope counts, on whatever page it is first asked for (page 1, 2 or 9: starting at page 2 does not get a
search for free), and so does the Refresh button, every press. Reading further (page 2, 3, ...) in a search already paid for in the last 30
minutes, narrowing or re-sorting, asking the very same thing again within 30 minutes, and the empty search the page makes when it first opens do
not count. The order matters, and each step is why a second tab, a bot or a parallel burst cannot get searches for free:

1. Read only: has this person paid for this query (title, place, country, scope; never the page) in the last 30 minutes? Then it is free.
2. Otherwise it is a new search: take the use FIRST (atomically, so two tabs cannot both take the last one). With none left, look once more,
   read only, whether an identical request running at this very moment has just paid for it (then this one rides on it); if not, the person
   is refused and nothing is left behind, no claim and no count.
3. Only then write the claim "this person has paid for this query" (one atomic write). If an identical request wrote it first, this one gives
   its own use back and rides on the other: six identical requests at once cost one use, and with none left all six are refused.
4. If the job boards fail, the use is handed back and the claim deleted, so a failed search costs nobody a use. That includes an outage in
   which every board answers "not ok" without throwing: the route detects it from the result (`workDone`), so a person who met the outage is
   not charged. A search that healthy boards answered with no results is still a search and still counts.

Once the allowance is used up, what the person already searched stays readable (the same query, any page); only a new query is refused.
`tests/billing/gating-job-search.test.mjs` covers each rule and `gating-route-work.test.mjs` the outage.

### The Studio

Each of the Studio's sixteen steps that does paid work uses the tool of the stand-alone page (ATS scan, interview preparation, bullet
writing, job-description match, recruiter roadmap, LinkedIn, cover letters, learning plan), so the Studio never hands out a use the page would
refuse. A step whose tool is not in the plan is stored as a LOCKED card (it says so in plain words and links to the plans) and still counts as
done, so the guided walk goes on to the free steps after it. Running the step again after an upgrade replaces the card with the result. The
recruiter step runs without the coach; the job-description step is locked only when both of its tools are missing. When the Free days are over the whole
request is refused with `FREE_WINDOW_ENDED`. Locked cards never appear in the export bundle or the career report.

### Left open on purpose, and limits to know

* Deleting your own saved things (applications, offers, reminders, documents), reading them, and the employer link stay open on every plan and
  after the free days: the plan decides what a person can start, not what they can take away or read.
* Offers' compensation and readiness cards run when the page opens. They are access checks, so opening a page never spends an allowance, and
  the readiness score makes no model call at all.
* `POST /api/nova/briefing/refresh` asks the model for its one polish sentence on every press when the plan has the Career Coach (the
  morning briefing is kept for the day, the refresh button is not), and it takes no use. That is why it has a per-minute cap (next section).
* On a plan that is enforced, opening a company page shows the saved match, or a "Calculate my match" button when there is none; nothing is
  spent by opening the page. On a plan that is not enforced yet it works as before (computed on open).
* A cover-letter step in the Studio can write up to six letters after one check, so a person with only a little room left in the AI pool can end
  a single run up to five actions over it. The next check is refused.
* The interview allowances (typed and video) are still enforced only while `NCJ_INTERVIEW_LIMITS=on` (section 11, step 5). Release 18 does not change that.

### One change that is not a plan check, and the limits that came with the checks

* The 20 refusals of the doors that already used `featureGate` (ATS analysis, the resume rewrites and cover letter, the Word and PDF
  downloads, LinkedIn, the career tools, the interview tools) now return the same body as before **plus** the sentence under `error`, the field
  the pages read. Nothing else about them changes. This applies to every plan and is the only change a person can see before the switch is on
  (`gating-route-work`, "402 BODIES", checks the cover letter, LinkedIn and skill-gap doors field by field).
* Three per-minute caps came with the checks and apply only while the checks are enforced (switch on and plan updated): `POST /api/career/salary`
  and `POST /api/nova/briefing/refresh` take the existing `ai_light` limit (60 a minute), and job search has a new `job_search` limit (30 a
  minute) that applies only to a search that is counted against the plan. Until then nothing about rate limiting changes.

### Known, pre-existing, not changed in Release 18

Found while checking the doors; none of them is a plan check, so Release 18 leaves them alone.

* `GET /api/applications/:id/intelligence` makes a model call and has no plan check, so it neither refuses nor counts.
* The Studio's recruiter step calls `careerRoadmapService.build`, which does not exist, so that step fails when it reaches the call.
* `services/jobs/jobs.service.js` keeps the answer to a search for an hour even when every job board failed, so an outage's empty list can be
  served for that hour. Release 18 does not charge for it (the cached answer keeps its "every board failed" mark), but the list stays empty
  until it expires or the Refresh button is pressed.
* A use handed back for a feature the plan has without a limit (Premium's job search) leaves the usage count kept for analytics one higher; no
  allowance is involved.
* The hard doors, and the Studio's step policy, fail closed when the guard cannot read the database (an error, not an open door), as every door
  with a check did before Release 18; only the soft doors fail open.

### Adding a route later

Add the `if (route === ...)` to `app/api/[[...path]]/route.js`, then ONE line to `services/gating/route-policy.js` choosing the kind that is true.
`npm run test:gating` fails with the door named when a door has no line, when a gate the line promises is missing from the code, when
the code has a gate the line does not declare, when a plan answer is computed and never looked at, when a use is taken before the work or never
taken, or when a tool is not in the registry or on a plan. Each of those checks is proved by a deliberately broken copy of the handler in the same test file. A door that only shapes its answer
(kind `soft`) calls `softGuard`, not `planGuard`; a door whose paid work can fail to happen without throwing marks its result with
`workDone(result, false)` and takes the use only for `didWork(result)`.
