# NotCookedJobs Security Model

Documented 2026-09-01 (Round 11); reviewed and re-verified live Round 13
(commit `5d2b6e8` and later, tested against the actual deployed preview,
not just the repository). Describes what the codebase actually enforces
today, verified against the real route/repository code and, this round,
live API behavior — not an aspirational design. Where a level doesn't
exist, it says so plainly rather than describing something that isn't
built.

**Round 13 terminology note**: this document's levels were written
Round 11 as (0) Public, (1) Authenticated-own-data, (2) Admin-operational,
(3) Restricted support access, (4) Break-glass. A later round described
the desired hierarchy slightly differently — (0) Public, (1) Authenticated
User, (2) User-Owned Sensitive Operations, (3) Support/Internal,
(4) Break-Glass/Super Admin — with Level 2 as a named subset of ordinary
authenticated access (resume generation, ATS, interview data, exports,
AI-generated career information) rather than admin. The underlying
enforcement is identical either way (same global auth gate, same
userId-scoped repositories, same admin allowlist/default-deny bootstrap);
only the labels differ. Both are reconciled below: Level 2 now names the
sensitive-operations subset explicitly, and what was Level 2 (admin) is
folded into Level 4, matching the newer hierarchy without re-describing
already-verified enforcement.

## Level 0 — Public

Access: anyone, no session.

What's reachable: the 9 explicitly-public route branches listed in
`P0_AUTHORIZATION_MATRIX.md` — health checks, public pricing, the public
roadmap page, anonymous analytics/error/perf beacons, the beta waitlist
form, the signature-verified Razorpay webhook, and the anonymous-visitor
Nova marketing widget. None of these return any authenticated user's
private data — verified by reading each handler, not inferred from route
naming.

**Status: IMPLEMENTED.**

## Level 1 — Authenticated user, own data only

Access: any signed-in Clerk user.

Enforcement mechanism: a single global gate
(`app/api/[[...path]]/route.js` line 271-273) rejects every request past
this point with `401` unless `auth()` returns a `userId`. From there,
every read/write of a user-owned resource (resumes, resume versions,
resume variants, ATS reports, applications, offers, interview sessions,
career profile, Nova state/conversations, job history, favorites, saved
searches, notifications, subscriptions, exports) is scoped to that
server-derived `userId` — either through `BaseMongoRepository`'s
hard-coded `{id, userId}` filter (verified for every repository file,
Round 9), or through a service function that takes `userId` as an
explicit, non-overridable argument (verified for the applications/offers/
jobs family, Round 11).

**Ownership is never taken from the client.** This was violated on 26
routes until this round (client JSON body could override the session
`userId` via unsafe object-spread ordering) — found, reproduced live, and
fixed in commit `d388207`. See `P0_AUTHORIZATION_MATRIX.md` for the full
list and the reproduction.

**Status: IMPLEMENTED**, with the Round 11 fix closing the one confirmed
gap. Full endpoint-by-endpoint proof is in `P0_AUTHORIZATION_MATRIX.md`;
that document also names what it has *not* yet individually traced.

## Level 2 — User-Owned Sensitive Operations

Access: same as Level 1 (any signed-in Clerk user, own data only) — this
level names a specific, higher-sensitivity subset of Level 1 rather than
a separate access tier: resume generation/rewrite, ATS analysis, interview
session data (including voice transcripts where recorded), exports
(DOCX/PDF), and any AI-generated career information (roadmap, gap
analysis, career profile). Every one of these is enforced by the exact
same mechanism as Level 1 — the global auth gate plus userId-scoped
repository/service calls — verified this round with live requests against
the real deployed application (Round 13, see the live-verification report):
`POST /api/interview/readiness`, `POST /api/jobs/save`,
`POST /api/settings/preferences`, `POST /api/career-profile`, and
`POST /api/resume/export/docx` were all tested live with a client-supplied
`userId` different from the authenticated session, and in every case the
returned document's `userId` field (or the 404/empty result for a
nonexistent resource id) proved the server-derived Clerk identity was used,
never the client-supplied one.

**Status: IMPLEMENTED, live-verified Round 13** — not just code-reviewed.

## Level 3 — Support / Internal

**Status: NOT IMPLEMENTED. DEFAULT DENY.**

There is no code path anywhere in this application that lets an admin (or
anyone) view a specific candidate's private resume/ATS/application/
interview data on another user's behalf. No "view as user," no support
impersonation, no `targetUserId` parameter accepted by any resource-read
route, no hidden backdoor, no accidental bootstrap into this tier. This is
a deliberate absence, not an oversight to be filled in automatically: per
instruction, this level is documented rather than built, because building
it means designing new privileged functionality (actor/target/reason/
scope/timestamp capture, time-limited grants, mandatory logging) that
doesn't exist yet and shouldn't exist just to check a box. If a real
support need arises, build this deliberately, with the audit and
time-limiting designed in from the start — not retrofitted after ad-hoc
access is granted the first time someone needs it.

## Level 4 — Break-Glass / Super Admin

Access: `userId`/`email` in the `ADMIN_USER_IDS`/`ADMIN_EMAILS` env
allowlist, or a matching record in the `admin_users` collection (granted
via the allowlist or, only when `ADMIN_BOOTSTRAP_ENABLED=true` is
explicitly set, once to the very next caller on an empty collection —
Round 10 fix; default is **deny**). **Live-verified Round 13**: fetched
`GET /admin/security-audit` against the real deployed application —
`admin_bootstrap_enabled: false` (opt-in bootstrap is currently off, as it
should be after initial setup) and the admin roster shows exactly one
account, created via that legitimate one-time bootstrap, not silently or
automatically. No accidental promotion of an ordinary authenticated user
observed or possible by code path.

Enforcement: `route.startsWith('/admin/')` is gated once
(`isAdminUser(...) || isAdmin(...)`, 403 otherwise) before any admin
branch runs, and the `admin` rate-limit bucket applies there too (Round 10,
live-confirmed still in effect Round 13). Unauthenticated users cannot
reach any admin branch — the global Level 1 auth gate runs first for every
route, admin included.

What admin routes actually expose: system health, aggregate usage/cost
stats, pricing management, SEO page management, feature-entitlement
config, payment/subscription operational data, the public roadmap content
editor, the security/beta-readiness summaries added Round 11, and the
admin-user roster itself. **Admin routes do not read or return any
individual candidate's resume, ATS report, application, or interview
content** — confirmed by reading every `/admin/*` branch (Round 9 through
this round): none of them call `repos.resume.*`, `repos.ats.*`,
`repos.application.*`, or `repos.interview.*` for a target user. The two
intentionally cross-user aggregate methods (`AiFeedbackMongoRepository`,
`AiUsageMongoRepository` when `userId` is omitted) return only
counts/aggregates, never resume or application text (Round 9).

No separate break-glass or "god mode" path exists beyond this ordinary
admin tier — there is no emergency-access code path, no MFA-gated
override. The `super_admin` role in `admin_users` controls who can manage
*other admins and operational config*; it does not grant candidate-data
access, because no admin route touches candidate data (see above).
Every privileged mutation is auditable: admin add/remove/role-change and
dataset changes write to `admin_audit_log` with userId, action, resource,
IP, user-agent, timestamp — never silent. Admin *reads* are not yet
uniformly audited beyond the one view-event added Round 11 — see
audit-logging coverage below, stated honestly as a remaining gap.

**Status: IMPLEMENTED as "operational admin, default-deny, no silent
promotion," live-verified Round 13. No unnecessary privileged capability
was built to make this level look more complete than it is** — there is
still no impersonation, no break-glass override, and no path from
ordinary authenticated user to admin other than the explicit allowlist or
a one-time, explicitly-enabled bootstrap.

## Default-deny, stated explicitly

Every ownership check in this codebase fails to "not found" or
"forbidden," never to "here's the data, hope that's right." Concretely:
`BaseMongoRepository.findById(id, userId)` returns `null` (not the
document, not an error with details) when the `{id, userId}` pair doesn't
match a real document — proven by the Round 9 two-user isolation test
(32/32) and reconfirmed for the export/download routes this round. There
is no code path in this app that "guesses" ownership or falls back to
returning a resource when the ownership check is ambiguous or fails.

## Audit logging — current coverage, honestly scoped

**Covered today** (`services/security/rate-limit.js`'s `auditLog()` →
`admin_audit_log`): admin user add/remove/role-change, salary-dataset
changes, and (new, Round 11 read) a view event for `/admin/security-audit`.
Also covered: `logEncryptionAudit()` (`services/security/audit.js`) →
`encryption_audit`, for resume decryption failures specifically (event,
reason, userId, resumeId — never plaintext).

**Not covered today, and not claimed as covered:** ordinary resume
access/download, ATS analysis runs, application/interview access, or
failed-authentication events (Clerk handles authentication itself;
this app never sees failed login attempts to log). Building this out is
P0.6's remaining work, tracked in `NOTCOOKEDJOBS_PROGRESS.md` as OPEN, not
silently treated as done because *some* audit logging exists.

**Never logged, verified by reading every `auditLog`/`logEncryptionAudit`
call site:** passwords, API keys, Clerk secrets, MongoDB connection
strings, full resume text, full authorization tokens. The encryption
audit log's `cipher_prefix` field is explicitly capped to 24 characters
specifically to avoid this.
