# Production Live-Site Audit — Migration Reference

**Purpose**: establish "what must continue working after DNS moves," per
the user's explicit instruction not to treat an HTTP 200 as proof a feature
works. **Read-only. Nothing on the live site was modified, submitted, or
signed up for.**

## Method and honest limitations

This session has two ways to reach the live site: `WebFetch` (renders and
summarizes a page's content — works for anything public, no login) and a
direct DNS lookup (`socket.gethostbyname_ex`, a name-resolution query, not
a content fetch). It has **no test credentials** for notcookedjobs.com and
**no browser session** that could sign in. Per this session's own safety
rules, creating a brand-new real account is an action requiring the user's
explicit permission — not something to do silently while "auditing." So:
public, unauthenticated pages were audited directly; authenticated product
surfaces (dashboard, jobs, ATS, resume, interview, applications, Nova) were
**not** driven end-to-end this pass, and that gap is reported honestly
below rather than glossed over.

## DNS / edge (read-only lookup, not a content fetch)

`notcookedjobs.com` and `www.notcookedjobs.com` currently resolve to
`172.66.2.113` and `162.159.142.117` — both Cloudflare anycast ranges. This
means Cloudflare is proxying the edge today. It does not, by itself, prove
or disprove that Emergent is the origin behind Cloudflare (see
`EMERGENT_DEPENDENCY_AUDIT.md` §2) — it's reported here as exactly what it
is: a real DNS fact, not an interpretation.

## Public surfaces (checked this pass, read-only)

| Page/endpoint | Result |
|---|---|
| Homepage (`/`) | Loads live content, not a placeholder — real headline ("Your AI Career OS, powered by JobHunter AI"), working nav sections (Choose Opportunities, Resume, Interview, Career OS), a primary CTA ("Enter the OS"), and example content (a sample user profile). No errors or broken links observed in the fetched content. |
| `robots.txt` | Returns a real, complete file — `Allow: /` plus explicit `Allow` overrides for public SEO sections (`/resume-examples/`, `/interview-questions/`, `/career-roadmap/`, `/company/`, `/salary/`) and `Disallow` entries for every authenticated section. **Cross-checked against `middleware.js`'s `isProtectedRoute` list from this session's own code reading — they match exactly** (dashboard, resume, ats, jobs, applications, coach, interview, roadmap, timeline, achievements, reports, analytics, settings, admin). This is a real, working consistency check, not just "the file exists." |
| `sitemap.xml` | Returns a real sitemap with roughly 800+ URLs (e.g. `/salary/android-engineer-sg`, `/resume-examples/product-manager`, `/blueprints/become-a-product-manager`). **Confirms, live, the `<lastmod>` bug already flagged in an earlier phase**: every single entry currently carries the identical timestamp (`2026-08-26T22:13:44.408Z`) regardless of the page's actual content or edit history — this is not fixed yet and should stay on the SEO backlog independent of hosting. |
| Pricing page (`/pricing`) | Loads correctly. Shows four tiers: Starter (free forever, live), Pro / Career+ / Enterprise (all marked "Coming Soon," no prices shown). Explicitly states "No credit card required today" and frames the product as in beta with founding-member pricing to come. **This means Razorpay is very likely not processing any live production transactions right now** — directly relevant to how much risk the Business/Razorpay item on the cutover checklist actually carries. |
| Features / role / job pages | Not individually spot-checked this pass beyond the sitemap sampling above — the sitemap's URL patterns (salary/, resume-examples/, blueprints/, company/) confirm these route families are live and generating real content, consistent with `services/seo/` and the SEO route segments found in the codebase audit. |
| SEO metadata / canonical / schema | Not independently re-verified against the live HTML `<head>` this pass (would need a raw HTML fetch with metadata extraction, not just a rendered-content summary) — flagged as a follow-up for the SEO workstream, not claimed as checked. |

## Account surfaces (NOT driven this pass — explicit limitation)

- **Signup, login, logout**: not tested against the live site. Testing
  signup would mean creating a real account on production, which this
  session will not do without the user's explicit go-ahead (per the
  standing "account creation requires explicit permission" rule) — and a
  throwaway test account still leaves a real row in whatever the
  production user database turns out to be, which seems like the wrong
  thing to do silently while the very question on the table is "we don't
  yet know what that database is." If the user wants this actually
  exercised before cutover, the two safe options are: (a) the user does it
  themselves and reports back what happened, or (b) the user explicitly
  authorizes a throwaway test signup and tells this session it's fine to
  create one.

## Product surfaces (NOT driven this pass — same limitation)

Dashboard, jobs, ATS, resume, interview, applications, Nova all require an
authenticated session. None were exercised this pass for the same reason as
above. What can be said instead, from the codebase (not the live site):
these are exactly the routes `middleware.js` protects (cross-checked
against `robots.txt` above), and every one of them has a corresponding
service-layer implementation described in `NOTCOOKEDJOBS_MIGRATION_BASELINE.md`
§1 and this session's own Phase 11 work. That's evidence the *code* exists
and is wired up — it is not the same as confirming the *live production
deployment* currently serves all of it correctly end-to-end.

## Integrations (as observed from outside, not instrumented)

- **AI**: no direct evidence from the live site this pass (would require an
  authenticated action, e.g. running an ATS scan) — see Product surfaces
  above.
- **Email**: per `EMERGENT_DEPENDENCY_AUDIT.md`, no working send path was
  found in the codebase at all, independent of what the live site does or
  doesn't do — this is a code-level finding, not a live-site one.
- **Payments**: confirmed via the live pricing page that paid tiers are not
  yet purchasable ("Coming Soon") — consistent with the codebase finding
  that Razorpay was "pending keys" as of the last internal audit.

## What this establishes for "what must continue working after DNS moves"

At minimum, based on what was actually confirmed live this pass: the
homepage, the public SEO route families (salary/resume-examples/blueprints/
company/etc.), `robots.txt`, and `sitemap.xml` (bug and all — don't
accidentally fix the `lastmod` issue *and* call that part of the hosting
migration; they're unrelated changes) all need to render identically on
the new host before DNS moves. The account and authenticated-product
surfaces are the real unknowns going into cutover — not because there's
reason to think they're broken, but because this pass genuinely could not
check them without either credentials the user would need to supply or an
account-creation action requiring the user's explicit permission first.
**This is the single biggest gap in the migration-readiness picture right
now, bigger than any hosting choice**: before cutover, someone needs to
walk through sign-in → dashboard → one real action in each major module
(ATS scan, resume upload, a job search, starting an interview) against the
*current* Emergent production, and record what "working" actually looks
like, so the same walkthrough can be repeated against the new host as the
literal acceptance test. That walkthrough is a natural fit for the
`PRODUCTION_CUTOVER_CHECKLIST.md`'s own PRODUCT section.
