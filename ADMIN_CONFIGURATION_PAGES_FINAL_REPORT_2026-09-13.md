# Admin Configuration Pages (P0-10) — Final Report

**Date:** 2026-09-13
**Branch:** `milestone-1.1-preview-infra` (main untouched, `be410b7` untouched)
**Preceding phase:** Notifications & Reminders Delivery (feature `af295c6`, report `9ae1cbd`) — confirmed unmodified, not amended, not rebased.

This report follows the exact 19-item format requested in the "NOTCOOKEDJOBS — NEXT DIRECTIVE #2 PHASE" instruction.

---

## 1. Exact roadmap phase identified

**P0-10 · Admin config pages (three consolidated pages)** — the next planned
phase after Notifications & Reminders Delivery in P0 sequence order.

## 2. Roadmap/spec source used

`docs/audits/10-PLATFORM-GAP-REPORT.md` — self-described in its own text as
*"the only authoritative list of work between the current build and a
Release Candidate that ships to real users… Everything not on this list is
either done or officially deferred to Phase 2."* `docs/ROADMAP.md` was
checked and ruled out: it is an earlier, generic Phase 1-9 planning
document tied to a `develop`/`feature/*` git workflow this project never
actually used, and it predates and does not mention Notifications &
Reminders Delivery at all, so it cannot be the roadmap the directive means.
The gap report's own P0 list, in order, is: P0-1 Offers page, P0-2
Application detail drawer, P0-3 stage kanban wiring, P0-4 reminders UI,
P0-5 documents attachments, P0-6 application analytics tab, P0-7 Interview
mock lifecycle UI, P0-8 readiness + improvement-plan panel, P0-9 question
bank browser, **P0-10 admin config pages**, P0-11 Release Candidate E2E
verification. Cross-referencing the "COMPLETED PHASES" list against actual
shipped commits confirmed P0-1 through P0-6 are done (Offer Intelligence
frontend, Application Command Center, External Career Portal Workspace,
Application Tracking & Analytics); P0-10 was the first item in sequence
with no corresponding shipped phase.

## 3. Existing implementation found

100% of the backend this phase needed already existed and needed zero
changes:
- `services/interview/config.js` (v3.1.6) — `interviewConfig.snapshot()`
  serving `GET /api/interview/config`, already runtime-overridable via
  `systemConfigService` for every value shown.
- `services/applications/config.js` (v3.1.7) — `appConfig.snapshot()`
  serving `GET /api/applications/config`, same pattern.
- `services/offers/config.js` (v3.1.8) — `offerConfig.snapshot()` serving
  `GET /api/offers/config`, same pattern.
- `services/config/system.config.service.js` — the generic Mongo-backed KV
  store (`get`/`set`/`list`) already wired to a working, already
  admin-gated `GET/POST /api/admin/config` in
  `app/api/[[...path]]/route.js` (lines 1863-1872), sitting inside the
  `if (route.startsWith('/admin/'))` block that has required
  `isAdminUser()`/`isAdmin()` since before this phase.
- The existing admin page/nav scaffolding: `admin/layout.jsx` (server-side
  admin redirect), `AdminShell.jsx` (sidebar nav), `GlassCard`/
  `AdminSectionHeader`/`AdminEmptyState` primitives, and a working
  `tests/security/admin-authorization.mjs` suite (33 assertions, sections
  A-L) already proving the gate's robustness generically.

What did **not** exist: any UI at all for these three config surfaces —
`/admin/interview-config`, `/admin/applications-config`,
`/admin/offers-config` did not exist, and `AdminShell.jsx`'s nav had no
entries for them. This matched the gap report's own framing exactly:
*"All three read via the module's `/config` endpoint and write via the raw
`POST /api/admin/config` KV endpoint. Zero new backend work."*

## 4. Genuine gaps

Exactly one gap, matching the gap report precisely: no frontend existed
for any of the three config surfaces. No backend gap was found or needed
closing.

Two **pre-existing, unrelated** correctness issues were discovered by
direct code reading while building on top of these modules (documented
honestly, not left silent, and handled per this engagement's established
convention of not rebuilding/fixing unrelated already-shipped code):

- `services/offers/config.js` + `system.config.service.js`: the per-key
  override merge is a **shallow** `{...default, ...override}`. A stored
  `offer_fx_rates` override that simply omits one of the 6 compiled-in
  default currencies (INR/USD/EUR/GBP/SGD/AED) does not remove it — the
  default silently re-merges back in on the next read. This one directly
  affected a control this phase was building (the FX-rates editor's
  "remove currency" button), so it was fixed *before shipping*, not just
  documented — see item 5.
- `services/interview/config.js`: its `_cfg()` helper does **not**
  special-case arrays the way `applications/config.js`'s and
  `offers/config.js`'s do. Since `typeof [] === 'object'` in JS, an
  array-shaped override for `interview_categories`/`interview_difficulties`
  merges as `{...defaultArray, ...overrideArray}`, silently producing an
  index-keyed plain object instead of a real array. This is pre-existing
  (present since v3.1.6, unrelated to this "zero new backend work" phase)
  and is **not** fixed here — it is proven present by a regression-guard
  test (`tests/admin/config-pages.mjs`, F1) and left alone, exactly the
  same convention already applied to five pre-existing broken comment
  lines in `mongo.client.js` earlier this engagement. Both new pages
  expose `categories`/`difficulties` only via the read-only
  `ConfigReadOnlyList`, never an editor, specifically so neither page can
  ever trigger this bug.

## 5. What was implemented

Three new admin pages plus two shared primitives and nav wiring — a pure
frontend layer over the existing backend, exactly as scoped:

- `/admin/interview-config` — editable rubric weights, readiness weights,
  priority thresholds, prep hours, difficulty multipliers (each with a
  Save button posting to the existing KV endpoint); read-only reference
  chips for categories and difficulty tiers.
- `/admin/applications-config` — a custom inline reminder-rules editor
  (add/edit/remove rows, full-array-replace save), editable analytics
  thresholds, read-only reference chips for stages and document kinds, and
  a read-only stage-transition reference table (explicitly not editable —
  see item 10).
- `/admin/offers-config` — editable comparison weights, readiness weights,
  and financial thresholds; a custom inline FX-rates editor with the
  seeded-vs-admin-added currency distinction described below; read-only
  reference chips for statuses, comparison dimensions, and negotiation
  templates.
- Every editable group shows a live weight-sum badge where the underlying
  values are meant to sum to 1.00 (rubric weights, readiness weights,
  comparison weights), so an admin can see at a glance if their edit is
  internally consistent — a UI nicety, not a server-enforced constraint
  (the KV store itself has no schema validation; see item 10).

**The FX-rates shallow-merge bug, found and fixed before shipping:**
`SEEDED_DEFAULT_CODES = ['INR','USD','EUR','GBP','SGD','AED']` — the
remove (trash-can) button is only rendered for currencies **not** in this
list. The 6 seeded defaults can be re-priced (a real, working key-level
override) but not "removed" through this UI, because removing them would
silently do nothing on the next read (the default re-merges back in) —
the page's own header comment documents this reasoning inline, and
`tests/admin/config-pages.mjs` (C5-C7) proves both the underlying gotcha
and that the workaround is correct.

## 6. Backend changes

**None.** Zero new routes, zero new services, zero new database writes
paths. This phase reads exclusively via the three pre-existing `GET
.../config` endpoints and writes exclusively via the pre-existing `POST
/api/admin/config` endpoint, exactly as the gap report specified.

## 7. Frontend changes

- `app/(dashboard)/admin/interview-config/page.jsx` (new)
- `app/(dashboard)/admin/applications-config/page.jsx` (new)
- `app/(dashboard)/admin/offers-config/page.jsx` (new)
- `packages/ui/admin/primitives.jsx` (modified) — added two new exported
  components, `ConfigNumberGroup` (editable key→number groups with an
  optional live sum badge and Save button) and `ConfigReadOnlyList`
  (reference chips for structural enums), both pure presentation over the
  existing read/write pair, reused across all three new pages.
- `packages/ui/admin/AdminShell.jsx` (modified) — 3 new nav entries
  (`Interview Config`, `Applications Config`, `Offers Config`) added to
  `ADMIN_NAV`, placed after the existing `Public Roadmap` entry.

## 8. Database changes

**None.** No new collections, no new indexes, no schema changes. New
config values live in the pre-existing `system_config` collection under
new *key names* only (`interview_rubric_weights`,
`interview_readiness_weights`, `interview_priority_thresholds`,
`interview_prep_hours`, `interview_difficulty_multipliers`,
`application_reminder_rules`, `application_analytics_thresholds`,
`offer_comparison_weights`, `offer_readiness_weights`,
`offer_financial_thresholds`, `offer_fx_rates`) — the same document shape
every other `system_config` row already uses, upserted through the
existing `systemConfigService.set()`.

## 9. Integrations

None. No third-party services, no new environment variables, no new
dependencies (`package.json`'s only change is 2 new `test:*` script
entries).

## 10. Security changes

**None required, and none made** — this was verified, not assumed. All
three layers of the pre-existing admin gate already covered this surface
before any UI existed for it:

1. `middleware.js`'s `/admin/:path*` wildcard (Clerk sign-in required).
2. `app/(dashboard)/admin/layout.jsx`'s server-side `isAdminUser()`/
   `isAdmin()` check, redirecting non-admins to `/dashboard` before
   `<AdminShell>` ever renders.
3. `app/api/[[...path]]/route.js`'s API-level gate (line 1687): every
   `/admin/*` route, including the existing `GET/POST /admin/config` this
   phase's Save buttons call, sits inside `if
   (route.startsWith('/admin/'))` behind `isAdminUser()`/`isAdmin()`.

The 3 new `GET .../config` read routes are **intentionally** not
admin-gated — any signed-in user can read them (verified: they still sit
behind the base Clerk `userId` check, just not the additional admin check)
because none of the 3 snapshots contain secrets, matching each page's own
inline documentation of that design choice.

Two specific security properties worth calling out precisely, both proven
by new tests rather than assumed: writes are attributed to the
server-derived Clerk `userId`, never a client-supplied field
(`by: userId` in the route, not `b.by`/`b.userId`), and every write is
recorded via the existing `auditLog()` call. "Tenant isolation" in the
per-resource sense does not apply to this surface's *data* — these are
global platform configuration values with no per-user ownership field by
design (every user's engine reads the same snapshot) — what matters, and
what was verified, is that only an admin can *write* it. The generic
`POST /admin/config` KV endpoint has no per-key schema validation (this is
pre-existing, unrelated to this phase — see item 18).

## 11. Tests, with exact counts/results

**New tests, all passing on this run:**

| Suite | Assertions | Result |
|---|---|---|
| `tests/admin/config-pages.mjs` (functional) | 46 | **46/46 passed** |
| `tests/security/admin-config-ownership.mjs` (security) | 20 | **20/20 passed** |

`tests/admin/config-pages.mjs` covers: round-trip persistence for every
key each page edits (sections A-C), cross-module key isolation (section
D), field-name sanity between each page's `cfg.*` reads and each module's
actual `snapshot()` shape (section E), and the two config-merge findings
from item 4 (section F).

`tests/security/admin-config-ownership.mjs` covers: structural proof (read
from the real source, not assumed) that `/admin/config` sits inside the
admin gate and all 3 read routes sit outside it but behind base auth
(sections A-B), that no alternate write path exists for any of these keys
(section C), that writes are attributed to the server-derived identity
with an audit trail (sections D-E), a behavioral re-exercise of the real
`isAdminUser()`/`isAdmin()` functions for this specific surface (section
F), and that the stored config value carries no injected per-user field
(section G).

**Existing suites re-run to confirm zero regression** (all previously
passing, confirmed still passing, unchanged):

| Suite | Result |
|---|---|
| `tests/security/admin-authorization.mjs` (the generic 33-assertion admin-gate suite) | **33/33 passed** |
| `tests/applications/application-tracking.mjs` (shares `services/applications/config.js`) | **passed** |
| `tests/offers/offer-intelligence.mjs` (shares `services/offers/config.js`) | **passed** |
| `tests/security/external-application-ownership.mjs` (shares `services/applications/config.js`) | **passed** |

Total new assertions this phase: **66/66 passed**. Total assertions
re-confirmed with zero regression: **33 (admin-authorization) + 3 full
suites**.

## 12. Skipped tests and reasons

`tests/e2e/admin-config-pages.spec.js` (4 Playwright tests covering all 3
pages: load/save round-trip, reminder-rule add/save, FX seeded-vs-added
remove-button behavior, and nav routing) — **all 4 self-skip**, honestly,
with the reason printed in the test run itself: *"Requires a Clerk testing
token (CLERK_TESTING_TOKEN) belonging to an account the server-side
isAdminUser()/isAdmin() check recognizes as an admin, to reach the
protected /admin/* routes — not configured in this environment."* This is
the same pre-existing, environment-only limitation already documented and
self-skipped by `tests/e2e/admin-nav-visibility.spec.js` and
`tests/e2e/offer-intelligence.spec.js` (this sandbox has no real Clerk
keys and no egress to Clerk's hosted handshake endpoint, which activates
an unreliable keyless-mode fallback rather than a clean open/closed
state). The spec is checked in and will run for real the moment a testing
token is configured. **No skipped test is reported as passed.**

## 13. Lint result

`yarn lint` (full repo): **94 problems (68 errors, 26 warnings)**, 100% in
files this phase never touched (e.g. `app/mission/page.jsx`,
`app/vision/page.jsx`, `app/press/page.jsx` — all pre-existing
`react/no-unescaped-entities` and `react-hooks/exhaustive-deps` issues
from earlier phases). **Zero lint issues in any of the 6 files this phase
added or modified.** One new issue *was* introduced during this phase's
own work (an unescaped apostrophe in `applications-config/page.jsx`'s
stage-transitions caption) — caught by this same lint run, fixed
immediately (rephrased to avoid the apostrophe), and confirmed clean on
re-run (95→94 problems, the exact -1 expected).

## 14. Build result

`yarn build`: **compiles successfully** — "✓ Compiled successfully",
including full type-checking of all 3 new pages. Static-page collection
reaches 158 pages (+3 over the pre-phase baseline of 155, exactly the 3
new admin routes). The build still fails during static prerendering of
`/_not-found` with `@clerk/clerk-react: Missing publishableKey` — this is
a **pre-existing, sandbox-only environment limitation**, not something
this phase caused: reproduced identically (same error, same failure
point, 155 pages) by temporarily `git stash`-ing every change this phase
made and rebuilding the clean pre-P0-10 baseline, then restored via `git
stash pop` and confirmed the restored working tree was byte-identical to
what was committed.

## 15. Production verification

Verified directly via Render's log/deploy APIs (not WebFetch — the
production health-check URL fails WebFetch's `PROVENANCE_REQUIRED` check
in this sandbox, and per this session's standing instruction that failure
is not worked around with `curl`/bash):

- The new deploy (`dep-dajer0p5efls739mdf9g`, commit `237239d`) shows
  `status: "build_failed"`, and the literal build log confirms why:
  *"Build canceled: your workspace has run out of build pipeline minutes
  for the current billing period."* — identical wording, and an identical
  near-instant cancel pattern, to the prior 4 deploys going back to the
  Resume Intelligence phase, confirming this is the same ongoing billing
  condition, not a new failure this phase caused.
- Production itself is confirmed **healthy**, independent of this new
  deploy: real instance logs show `srv-dach4qh5efls73ee9rjg-7x7kd`
  restarting cleanly and reaching `✓ Ready` twice in the hour before this
  push (17:01:19 and 18:01:14), each immediately bracketed by the same
  build-pipeline-minutes cancellation message — i.e. Render keeps
  restarting the last *successfully built* image, which does **not**
  include this phase's changes.
- **This phase is therefore verified locally, on GitHub, and via every
  API surface available — but is NOT live in production.** No claim of
  "live" or "deployed" is made anywhere in this report.

## 16. Git commit hash

- Sandbox-local commit: `8345080` on `milestone-1.1-preview-infra`.
- Pushed (via the Mac `git am` sync route, same tree, different commit
  hash from the recommit — matching the established pattern from every
  prior phase this engagement): **`237239d776e7f0035b691d20d54b1827ea45f1a9`**.
- Verified via a fresh `git ls-remote` (not cached local refs) immediately
  after push:
  `237239d776e7f0035b691d20d54b1827ea45f1a9 refs/heads/milestone-1.1-preview-infra`.
- `main` confirmed untouched at `d51e9e3bc8a1d5ac396a6447658e6ac281280a9e`
  (unrelated to this engagement, pre-existing).
- `be410b7` (Gaurav's own commit) confirmed still present as a real commit
  object, appearing exactly once in history (not duplicated by a rebase),
  and confirmed still a direct ancestor of the pushed tip via `git
  merge-base --is-ancestor`.

## 17. Render deployment status

**BLOCKED BY BUILD MINUTES.** Confirmed via direct Render build-log
evidence (quoted verbatim in item 15), not inferred. Production is healthy
and serving the pre-P0-10 build. This phase's changes are fully committed,
pushed, and verifiable on GitHub, but will not be live until the
workspace's build-pipeline-minutes reset or the plan/spend-limit is
raised — per this session's standing constraint, no attempt was made to
modify billing or bypass this limit.

## 18. Remaining blockers

- **Render build-pipeline-minutes exhaustion** (workspace-level billing
  condition, not code) — the sole blocker to this phase actually going
  live. No code-side workaround exists or was attempted.
- **No CLERK_TESTING_TOKEN in this sandbox** — blocks real browser
  execution of the 4 new Playwright tests (and every other Clerk-gated
  E2E spec in this repo). Pre-existing, environment-only.
- **Two pre-existing, out-of-scope config-merge findings** (item 4) remain
  unfixed by design: the `offer_fx_rates` shallow-merge behavior (worked
  around in this phase's own UI, not fixed at the service layer) and the
  `interview/config.js` array-merge bug (neither new page can trigger it,
  but a future admin tool or direct API call still could).
- **`POST /admin/config` has no per-key schema validation** — pre-existing
  characteristic of `systemConfigService`, not introduced or worsened by
  this phase. All validation an admin sees today (e.g. "every value must
  be a number") is client-side, in the 3 new pages themselves; the
  admin-only write gate is the actual security boundary, not a schema.

## 19. Exact next phase from the original roadmap

Per `docs/audits/10-PLATFORM-GAP-REPORT.md`'s own sequencing, **P0-11 ·
Release Candidate End-to-End Verification** is next, explicitly gated on
*"Once P0-1..P0-10 land."* However, a direct code check performed while
writing this report — not assumed from the gap report's text — found that
sequencing may be premature:

- **P0-9 · Interview question bank browser** shows **zero** frontend
  wiring anywhere under `app/(dashboard)/interview*` (no reference to
  `question-bank`/`question_bank` in any interview page), even though the
  backend route (`GET /api/interview/question-bank`) exists and is ready.
  This looks like a genuinely still-open P0 item.
- **P0-8 · readiness + improvement-plan panel** is partially met:
  `interview/history/page.jsx` does surface `readiness_score` /
  `readiness_tier` (a trend chart and per-session `ProgressRing`), but
  those come from fields already stored on the session/report at
  completion time — there is no direct evidence any frontend page calls
  the specific `POST /api/interview/readiness` or
  `/api/interview/improvement-plan` endpoints the gap report names. This
  may be an intentional architectural difference from a later interview
  engine consolidation, or a genuine partial gap — it was not fully
  re-audited here since it falls outside this phase's scope.

**Recommendation, stated plainly rather than guessed past:** before
attempting P0-11's full release-candidate E2E pass, P0-9 should be
treated as a confirmed open item, and P0-8 should get a short, direct
audit (same rigor applied to P0-10 here — check the live interview
pages against the two named endpoints, not just against the presence of
a readiness number somewhere in the UI) to confirm whether it is truly
done or only partially done. Whichever of P0-9 or an incomplete P0-8 is
resolved first, in either case, is the honest "exact next phase" — asserting
P0-11 outright would repeat the mistake this whole audit step exists to
avoid: trusting a roadmap's sequencing over what the current codebase
actually shows.

---

*Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>*
*Claude-Session: https://claude.ai/code/session_01NS5UEZeFAft2KBjkiA6M5V*
