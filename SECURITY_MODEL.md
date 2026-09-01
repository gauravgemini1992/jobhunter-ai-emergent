# NotCookedJobs Security Model

Documented 2026-09-01 (Round 11). This describes what the codebase actually
enforces today, verified against the real route/repository code — not an
aspirational design. Where a level doesn't exist, it says so plainly rather
than describing something that isn't built.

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

## Level 2 — Admin (operational, not unrestricted)

Access: `userId`/`email` in the `ADMIN_USER_IDS`/`ADMIN_EMAILS` env
allowlist, or a matching record in the `admin_users` collection (granted
via the allowlist or, only when `ADMIN_BOOTSTRAP_ENABLED=true` is
explicitly set, once to the very next caller on an empty collection —
Round 10 fix; default is **deny**).

Enforcement: `route.startsWith('/admin/')` is gated once
(`isAdminUser(...) || isAdmin(...)`, 403 otherwise) before any admin
branch runs, and the `admin` rate-limit bucket now applies there too
(Round 10).

What admin routes actually expose: system health, aggregate usage/cost
stats, pricing management, SEO page management, feature-entitlement
config, payment/subscription operational data, the public roadmap
content editor, and the admin-user roster itself. **Admin routes do not
read or return any individual candidate's resume, ATS report,
application, or interview content** — confirmed by reading every
`/admin/*` branch (Round 9 + this round): none of them call
`repos.resume.*`, `repos.ats.*`, `repos.application.*`, or
`repos.interview.*` for a target user. The two intentionally cross-user
aggregate methods (`AiFeedbackMongoRepository`, `AiUsageMongoRepository`
when `userId` is omitted) return only counts/aggregates, never resume or
application text (Round 9).

Admin mutations are audited (`admin.add`, `admin.remove`,
`admin.role_change`, dataset changes → `admin_audit_log` with userId,
action, resource, IP, user-agent, timestamp). Admin *reads* are not yet
uniformly audited — see Level 3/audit-logging note below.

**Status: IMPLEMENTED as "operational admin," matching the requirement
that admins do not automatically get unrestricted candidate-data access.**

## Level 3 — Restricted support/security access

**Status: NOT IMPLEMENTED. DEFAULT DENY.**

There is no code path anywhere in this application that lets an admin (or
anyone) view a specific candidate's private resume/ATS/application/
interview data on another user's behalf. No "view as user," no support
impersonation, no `targetUserId` parameter accepted by any resource-read
route. This is a deliberate absence, not an oversight to be filled in
automatically: per instruction, this level is documented rather than
built, because building it means designing new privileged functionality
(actor/target/reason/scope/timestamp capture, time-limited grants,
mandatory logging) that doesn't exist yet and shouldn't exist just to
check a box. If a real support need arises, build this deliberately, with
the audit and time-limiting designed in from the start — not retrofitted
after ad-hoc access is granted the first time someone needs it.

## Level 4 — Break-glass / security super-admin

**Status: NOT IMPLEMENTED. DEFAULT DENY.**

Same reasoning as Level 3, doubled: there is no emergency-access code
path, no MFA-gated override, nothing resembling "god mode." The
`super_admin` role that exists today (`admin_users` collection) controls
who can manage *other admins and operational config* — it does not grant
candidate-data access, because no admin route touches candidate data
(Level 2, above). Nothing to shut off, nothing to lock down further; it
simply isn't there.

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
