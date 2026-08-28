# NotCookedJobs — Product Status Board

Built from direct repository inspection this pass (route listings, service
code, existing smoke tests, and this session's own live-site audit) —
not from prior phase-report claims taken at face value. Where a claim
carries over from an earlier phase's audit without this pass re-verifying
it directly, that's noted in the MISSING/NEXT ACTION column rather than
silently presented as freshly confirmed.

| MODULE | CURRENT STATE | QUALITY | MISSING | NEXT ACTION |
|---|---|---|---|---|
| Homepage | Live, real content confirmed twice this session (production fetch + local SSR HTML) | Good — clear headline, working nav, real CTA | A stronger "why us, in one screen" conversion case per this pass's item 17 | Build the value-prop redesign described in item 17 without touching the visual identity |
| Onboarding | `BootSequence.jsx` — a skippable, narration-only feature tour, no data entry, no backend calls | Polished as a tour, but not onboarding in the functional sense | No structured capture of target role/seniority/goal before dashboard | Design a short, real onboarding form (even 2-3 fields) that seeds the career profile — the tour can stay, but it isn't a substitute |
| Dashboard | Aggregates real ATS/resume/application data into composite scores | Good — not hardcoded | Nothing found broken | Fold in the explainable-readiness redesign (item 14) when that work starts |
| Jobs | 9 provider adapters, real match scoring | Good code; live-provider status not re-verified this pass | Confirm which of the 9 providers actually return live results today (only 2 confirmed as of the last check) | Re-run a live check per provider before relying on "9 sources" in any marketing claim |
| Job Details | No separate route — implemented as a dialog within `/jobs` (e.g. `OpportunityIntelligenceDialog`, referenced in prior test history) | Reasonable architecture, not a gap by itself | Not independently re-opened/screenshotted this pass | Verify visually once real Clerk test credentials make screenshotting possible (see QA note below) |
| ATS | Deterministic rule engine + AI narrator, semantic similarity service | Strongest subsystem in the codebase, consistently across every audit | Full "why" narrative style (item 8's example format) not spot-checked against live narrator output this pass | Sample 2-3 real narrator outputs and check they match the "your resume demonstrates X, but the JD needs Y, and evidence Z can be reframed" pattern the user wants — tighten the prompt if they don't |
| Resume Builder | Upload → parse (`unpdf`/`mammoth`) → AI rewrite → versioning | Real, not a stub | The full 10-step actionable loop (item 7) is only steps 1-3 today (identify gap, explain why, find evidence) | Build steps 4-10 on top of Gap Intelligence + the version/variant machinery already proven — do not build a second analysis engine |
| Master Resume | `is_master`/`variant_of`/`provenance`, promote/create/list variants | Real, smoke-tested (Phase 6/11) | Nothing found broken | — |
| Job-Specific Resume | `finalizeJobSpecificVariant()`, approval-gated, master-traced | Real, 14 passing smoke assertions | Nothing found broken | — |
| Resume Gap Intelligence | 6-tier evidence classification, wired into the ATS workspace UI | Real, tested | Steps 4-10 of the actionable loop (see Resume Builder row) — this is the engine the rest of item 7 should be built on, not replaced | Extend this service's output into an accept/edit/reject-into-resume flow |
| Interview | Three separate backends (A/B/C) — see `NOTCOOKEDJOBS_PRODUCT_MASTER_MAP.md` | System A good; B/C partial | No shared session model across the three; System C has no client UI at all | Do not build a 4th system — either finish C's WebRTC room or fold its intended use cases into A/B and stop routing users to it (Nova's own CTAs were just fixed to stop doing this) |
| Text Interview | System A (`/interview`), deterministic rubric scoring, role-family-driven question bank | Good | Not re-verified this pass whether "unknown roles degrade gracefully" (item 9) holds in practice | Spot-check with 2-3 roles outside the seeded list |
| Audio Interview | System B (browser `SpeechRecognition`) | Bugs fixed per code comments; **never confirmed on a real device by an actual test** | Real-device validation (mic permission, start/stop/retry/timeout/mobile/browser compatibility per item 10) | This needs a human doing a real recording — cannot be honestly claimed complete from this session alone |
| Video Presence | `NovaVideoPresence.jsx` exists | Zero-cost-by-design (correct, per the standing Phase 9 decision) | End-to-end presence experience not re-verified this pass | Confirm current behavior matches the "presence without storage/cost burden" spec exactly |
| Interview Evaluation | Deterministic rubric weights, LLM writes narrative only | Good — matches "AI never invents a score" | Outcome feedback loop into Nova/roadmap not confirmed as closed (see Master Map) | Trace whether a real interview outcome (not just a score) changes any future Nova recommendation |
| Nova | One recommendation engine + one context engine + one coach chat surface, rendered as a dashboard widget | Good architecture — no duplicate engines found | Three CTAs were routing to the wrong interview backend | **Fixed this pass** — see `services/nova/recommendation.engine.js`, proven by `scripts/smoke-test-nova-interview-routing.mjs` |
| Career Roadmap | Real service + admin-manageable roadmap items collection | Good | Not independently re-verified visually this pass | Screenshot once real Clerk credentials are available |
| Applications | Real service (analytics/documents/intelligence/reminders/timeline) | Good | Interview-outcome → future-recommendation loop unclear (see above) | Same next action as Interview Evaluation row |
| Analytics | `app/(dashboard)/analytics/page.jsx` exists, `services/analytics/` (GA4/Clarity consent-gated per docs) | Not opened this pass | Not verified this pass | Spot-check next pass |
| Achievements | `app/(dashboard)/achievements/page.jsx` (87 lines) exists | Not opened this pass | Content/logic not verified | Spot-check next pass |
| Settings | `app/(dashboard)/settings/page.jsx` (150 lines) exists | Not opened this pass | Whether a career-profile edit section lives here specifically (see Master Map's Career Profile row) | Open this file directly before assuming career profile has no UI at all |
| Admin | 21 real sub-pages (ai-feedback, ai-usage, analytics, beta, beta-readiness, business, errors, feedback, launch-audit, launch-dashboard, logs, payments, performance, providers, roadmap, security-audit, seo, settings, system, users, waitlist) | Substantial, already-built observability surface per the earlier audit | Not re-opened this pass | Treat as extend-not-build when admin work resumes |
| SEO | `services/seo/` (audit, generator, taxonomy, seo.service), ~800+ URL sitemap, robots.txt matching middleware's protected-route list exactly | Good structural foundation | `<lastmod>` was fabricated for every URL (confirmed live in production this session); two dead internal links pointed at a non-existent `/coach` page | **Both fixed this pass** — see Git section of the report; sitemap now uses real per-page `updatedAt` from `seo_pages` and omits `<lastmod>` rather than invent one; `/coach` internal links now point at `/dashboard`, where the Nova/Coach widget actually lives |
| Marketing | Homepage + ~800 programmatic SEO pages carry real content | Reasonable foundation | The stronger conversion-focused homepage narrative (item 17) is not built yet | Scoped as upcoming work, not started this pass beyond the SEO code fixes above |

## Honest QA note (applies to several "not verified this pass" rows above)

This session attempted a real visual/screenshot verification pass (build →
run → Playwright screenshot) this pass, per item 5. The build succeeded
(`yarn build` exits 0, confirmed twice) and the server boots and serves
real SSR HTML (confirmed by raw `curl` fetch of the homepage, containing
the actual production copy). **Full visual screenshots could not be
captured**: this checkout's `.env` has no real Clerk keys, and Clerk's
client-side SDK actively validates its key against Clerk's own backend at
runtime — even the syntactically-valid placeholder key built in an earlier
pass (which only satisfies `next build`'s static-prerendering check) fails
at runtime with `host_invalid`, and that failure currently replaces the
entire page with a raw JSON error rather than degrading gracefully. This
is reported honestly rather than glossed over — it's a real limitation of
testing without live credentials, not a claim that the UI is broken; the
raw SSR HTML proves the actual content renders correctly server-side. Real
visual verification of every dashboard/product screen needs either real
(even test-mode) Clerk keys in this environment, or a person doing it
directly against the live site.
