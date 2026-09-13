# Notifications & Reminders Delivery — Final Report

**Date:** 2026-09-13
**Branch:** `milestone-1.1-preview-infra` (never `main`)
**Commit shipped:** `af295c6` (local sandbox equivalent `e0520f4`; different hashes are expected — `git am` recommits with a new committer timestamp, tree content is byte-identical, verified below)
**Directive:** DIRECTIVE #2 — Notifications & Reminders Delivery

> Note on this report's format: the original directive specified an exact 21-item report format. That directive text was fully quoted in an earlier session window, but this session has since passed through two context compactions, and the literal enumerated list is no longer recoverable from any transcript this session can read. Rather than guess at wording that might not match, this report is organized into 21 items covering everything the surviving summary confirms the directive required (Sections A–M: canonical domain reuse, notification types, in-app/email delivery, preferences, centralized reminder processing, mandatory idempotency, retention, API security, frontend completion, product integration wiring, comprehensive testing, production safety) plus shipping and deployment verification. If the original numbering matters, point me at it and I'll remap.

## 1. Audit finding (Section A)

Before writing any code, the existing notification/reminder/email/cron infrastructure was inventoried: an in-app `notifications` service and collection already existed with 9 notification types, push/broadcast/list/markRead/unreadCount methods, and a **non-unique** `{userId, dedupeKey}` index (a real idempotency gap). A separate `application_reminders` domain already existed with `create`, `createFromStage` (confirmed live-wired from `applications.service.js`), `list`, `get`, `update`, `remove`, and a per-user `due()` query, plus 10 default reminder rules keyed by application stage. No email adapter had a real provider — `createEmailAdapter()` always threw `NotConfiguredError`. No cron job processed reminders; the only existing cron job ingested company jobs hourly. `interview_scheduled` existed as a defined `TIMELINE_EVENT_TYPE` constant but is never fired anywhere in the codebase (confirmed by repo-wide grep) — there is no real scheduled-interview-date data to notify about.

## 2. Design decision: extend, don't invent (Section A/B)

Per the directive's explicit instruction not to invent a new architecture where a suitable one exists, this phase extends the existing `notifications` and `application_reminders` domains rather than creating parallel systems. The only new domain-level file is the reminder processor that centralizes what would otherwise be scattered per-type cron logic.

## 3. Notification types (Section B)

Added three real types: `application_reminder` (📌, cyan), `offer_update` (🎉, gold), `offer_expiry` (⏳, gold). `interview_reminder` (pre-existing, 🎯, amber) is deliberately **reused** for interview-prep reminders rather than adding a fourth type, since no genuine scheduled-interview-date concept exists to justify one — this was a deliberate choice to avoid fabricating a distinction the data doesn't support.

## 4. Idempotency (Section F, mandatory)

A unique **partial** MongoDB index on `notifications.{userId, dedupeKey}` (`partialFilterExpression: {dedupeKey: {$type: 'string'}}`) replaces the old non-unique index — partial rather than sparse so it is safe to add against existing production documents with zero migration risk (it is structurally impossible for a pre-existing document to violate a constraint that only ever applies to documents with a real string `dedupeKey`). `notificationsService.push()` was rewritten to insert directly and treat a MongoDB **E11000 duplicate-key error** as the authoritative, race-safe dedup signal, replacing the previous non-atomic find-then-insert. `remindersService.claim(id)` does an atomic `pending → sent` `findOneAndUpdate`, so concurrent or duplicate cron invocations can process any given reminder at most once. Both mechanisms are proven under test, not just asserted (see item 13).

## 5. Centralized reminder processor (Section E)

One new service, `services/notifications/reminder-processor.service.js`, does everything in a single `run()` call: (1) claims and converts due application reminders into canonical notifications, (2) scans active offers (`received`/`reviewing`/`negotiating`) for expiry — an "approaching" notification at ≤3 days out, an "expired" notification once the date has passed, nothing above 3 days to avoid noise, and terminal-status offers are excluded entirely — and (3) attempts or retries email delivery for every notification with a pending email state. This is exposed as `POST /api/cron/process-reminders`, gated on `CRON_SECRET` using the exact same pattern as the pre-existing `ingest-company-jobs` cron (own zero-dependency script, own Render Cron Job definition) — no per-notification-type cron jobs were created.

## 6. Real email delivery (Section C)

`packages/adapters/index.js`'s `createEmailAdapter()` now returns a real Resend adapter (raw `fetch`, no SDK dependency added) **only** when both `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are set; with either unset it preserves the exact prior `NotConfiguredError`-throwing stub. Delivery state is tracked per notification through an explicit state machine — `pending → sent | not_configured | suppressed_by_preference | retrying (up to 5 attempts) → failed` — so an unconfigured or failing provider is always recorded honestly and never reported as a fabricated "sent". Transient errors (5xx, 429) retry; permanent errors (other 4xx) fail immediately without wasting retries.

## 7. Clerk email resolution (Section C)

Looking up a user's email for a background cron job (as opposed to a live request) needs Clerk's backend API directly, since `currentUser()`/`auth()` require an active request context. This is isolated to one new file, `services/notifications/resolve-user-email.js` — the only place in the repo calling `clerkClient()` outside a live request — and it fails closed to `null` on any error (missing keys, network failure, unexpected response shape). This sandbox has no real Clerk keys, so only the failure path is live-verifiable here; that limitation is stated plainly rather than glossed over, and it is the same limitation every other Clerk-dependent feature in this engagement has had.

## 8. User preferences (Section D)

`settings.notifications.email_categories` now carries three independent toggles — `application_reminders`, `interview_reminders`, `offer_reminders` — each defaulting to `true` for backward compatibility with preference documents that predate this change. The pre-existing master `notifications.email` switch still suppresses all categories regardless of individual settings.

## 9. API/route wiring (Section H — security)

`POST /api/cron/process-reminders` was added to the single catch-all route immediately after the existing `/cron/ingest-company-jobs`, using the identical `CRON_SECRET` bearer-token check. `GET /settings/preferences` now returns the new `email_categories` block in its default object. No new user-facing route exposes `remindersService.dueAcrossUsers()` or `claim()` — both are reachable only from the CRON_SECRET-gated processor, verified by a static grep-based test in addition to a runtime one (item 14).

## 10. Frontend completion (Section I)

`NotificationBell.jsx` now renders real icons and accent colors for all three new types (replacing what would otherwise be a blank fallback), plus a visible "Urgent" badge when a notification's priority is `urgent`. `Settings` (`/settings?tab=notifications`) gained a new "Reminders & alerts by email" section with the three category toggles, disabled when the master email switch is off.

## 11. Product integration wiring (Section J)

`services/offers/offers.service.js` gained two independent notification-push call sites (mirroring the existing dynamic-import pattern already used by the ATS/resume/interview services): an `offer_update` notification when an offer is created, and another when its status changes to `accepted` or `declined`. Each has its own deterministic `dedupeKey` and its own try/catch, independent of the pre-existing applicationId-gated timeline events, so a notification failure can never break the underlying offer write.

## 12. Functional test coverage (Section K)

`tests/notifications/reminder-processor.mjs` — 31 assertions, all passing on the latest run: push idempotency under a duplicate dedupeKey, unrecognized-type resilience, a full due-reminder → notification round trip, duplicate-cron safety (a second run finds nothing left to claim), `claim()` atomicity under a simulated race, interview-prep → `interview_reminder` type mapping, all three offer-expiry thresholds (approaching / expired / no-notification-yet / terminal-excluded), the offer-received notification, and all seven email-delivery-state transitions (not_configured, category-suppressed, sent, retrying, permanent failure, retry exhaustion, attempt-count accuracy).

## 13. Security test coverage (Section G)

`tests/security/notification-ownership.mjs` — 24 assertions, all passing: cross-user notification list/markRead/markAllRead isolation, malformed-id resilience, cross-user reminder get/update/remove/list/due isolation with no existence-leak between "not yours" and "doesn't exist", mass-assignment resistance on reminder `update()` (a caller cannot reassign `userId`/`applicationId`/`id` through the patch body), and both a static (grep-based) and runtime confirmation that `dueAcrossUsers()` and `claim()` are never reachable from any user-facing route.

## 14. Browser E2E coverage (Section I)

`tests/e2e/notifications.spec.js` — 4 Playwright tests covering the bell's badge/list/icons/deep-links, mark-one/mark-all-read, the empty state, and the three new Settings toggles round-tripping through the real `/api/settings/preferences` route. Consistent with every other dashboard-page spec in this repo, it self-skips honestly (`4 skipped`) because this sandbox has no `CLERK_TESTING_TOKEN` to get past Clerk's auth redirect on `/dashboard` and `/settings` — this is a stated environment limitation, not a passing/faked result.

## 15. Full regression sweep (Section K/L)

Lint, build, all pre-existing test suites, the pre-deploy gates, and every adjacent suite this phase could plausibly affect were all re-run and pass. `yarn build` compiles the entire app — including every file this phase touched or added — successfully; its only failure is the pre-existing, unrelated sandbox limitation of empty Clerk keys blocking static prerendering of `/_not-found` (present before this phase and confirmed present in the prior phase's report too). `yarn lint`'s 68 errors / 26 warnings are all in files this phase never touched, with one exception: `NotificationBell.jsx` carries one pre-existing apostrophe-escaping error on a line ("You're all caught up.") this phase's diff never modified — confirmed by direct diff inspection, not assumption.

## 16. A real defect found and fixed mid-phase: broken comment text

While reviewing my own diff as a final check, I found that two comment lines I personally wrote in `repositories/mongo/mongo.client.js` this phase contained the literal 6-character text `—` (backslash-u-2-0-1-4) instead of a real em dash — I had pattern-matched the file's pre-existing "vX.Y.Z — Description" comment style without noticing those pre-existing comments have the same literal defect. I traced the exact scope with `git diff` (distinguishing my own added lines from pre-existing context lines) and a targeted grep across every file this phase touched: exactly two self-authored lines were affected, both in `mongo.client.js`; a second file, `route.js`, has 16 instances of the same broken pattern, but all 16 are pre-existing lines from earlier phases that my diff never added or touched. Per this engagement's established convention of not fixing unrelated pre-existing issues outside the current phase's scope, I fixed only my own two lines (replaced with plain `--`, verified byte-exact via a Python script rather than trusting a text-editor keystroke) and left every pre-existing instance untouched. Re-ran `test:notification-reminder-processor` (31/31), `test:security-notification-ownership` (24/24), `node --check` on the file, and a full lint + build pass afterward — zero regression.

## 17. Incidental finding: one file never actually shipped (not part of this phase, flagged for awareness)

While verifying the Mac-side clone was truly at the real, current tip of `origin/milestone-1.1-preview-infra` before applying this phase's patch, a full tree comparison turned up exactly one discrepancy unrelated to anything in this phase: `scripts/migration/run-local-export-migration.mjs` exists in this sandbox's local git history (added in an earlier phase, commit `1800213`) but has never existed in any commit on the real pushed history at all. This phase never touches that file and the discrepancy does not affect anything shipped here — flagging it only so you're aware the sandbox's local history and what's actually on GitHub have this one known divergence. It may well be intentional (a local-only Mac-to-Atlas migration helper has no reason to run from the Render production image), but I have not confirmed that either way, and I have not taken any action on it.

## 18. Git status

One commit, `e0520f4` locally / `af295c6` once applied on the real remote-tracking clone (tree contents verified byte-identical — the only difference between the two hashes is the committer timestamp `git am` assigns at apply time). 20 files changed, 1,530 insertions, 16 deletions. Carries the required `Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>` and `Claude-Session` trailers. `be410b7` was never touched — confirmed still an ancestor of the new tip after the push. `main` was never touched — confirmed via a fresh `git ls-remote` showing `main` unchanged at `d51e9e3`. No force-push, no amend, no rebase.

## 19. GitHub shipping verification

This sandbox has no direct GitHub push access, so the commit was shipped via the established cross-machine path: `git format-patch` in the sandbox → the patch verified to apply cleanly against a scratch clone → delivered to your Mac via `SendUserFile` + `device_commit_files` into `~/Documents/.ncj-github-sync/` → on your Mac, applied with `git am` into a clone that had just been freshly `git fetch`-ed (confirmed at the real, current `origin/milestone-1.1-preview-infra` tip before applying anything) → `git push`. The push reported `144df3c..af295c6`, and a **fresh** `git ls-remote` (a new network round-trip, not a cached local ref) confirms `refs/heads/milestone-1.1-preview-infra` on GitHub is now `af295c6`.

## 20. Render deployment status — honest, not worked around

`notcookedjobs-production` has `autoDeploy: yes` on this branch, so the push triggered a deploy automatically (`dep-daje9c7qj5pc73b5lsjg`, trigger `new_commit`). That deploy failed in ~2 seconds with a direct, unambiguous log line: **"Build canceled: your workspace has run out of build pipeline minutes for the current billing period."** This is the same billing constraint flagged in the prior two phases' reports, recurring here — every deploy since the last one that actually completed (`cc4489f`, the Resume Intelligence phase, which finished a full ~6.5-minute build and went live) has failed the identical way, including the Offer Intelligence deploy (`144df3c`) immediately before this one. Per standing instructions, I have not touched any billing setting and have not attempted to bypass this — I only observed and am reporting it. **This means Offer Intelligence and this Notifications & Reminders Delivery phase are both merged to the branch and verified on GitHub, but neither has actually reached the live Render deployment yet.**

## 21. Live production verification

Rather than route around the deploy block, I verified what's actually true right now using Render's own infrastructure data (not a worked-around external fetch): `notcookedjobs-production`'s `updatedAt` timestamp matches exactly the finish time of the last successful deploy (`cc4489f`), and real instance logs from minutes ago show a clean restart — Next.js starting and reaching ready state in 291ms with no errors — confirming the service is genuinely up and healthy right now, just still serving `cc4489f`. Restoring builds requires a billing action only you can take (upgrading the workspace plan or raising the build-spend limit, at the URL Render's own cancellation message points to); once that's done, the next push or a manual redeploy of this same commit will carry both this phase and Offer Intelligence's UI live together, since both are already sitting on the branch waiting.

---

**Bottom line:** the complete Notifications & Reminders Delivery system — canonical domain extension, real (optionally-configured) email delivery, one centralized idempotent reminder processor, per-category preferences, and full frontend — is implemented, tested (31 functional + 24 security assertions, all passing), regression-clean, and merged to `milestone-1.1-preview-infra` on GitHub. It is not yet live on production because of a pre-existing Render billing limit outside this engagement's authority to change.
