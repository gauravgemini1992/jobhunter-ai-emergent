# NotCookedJobs — Product Master Map

**Purpose**: one map of the complete intended user journey, with an honest
status per stage based on actually reading the code — not on what any
phase report claimed, and not on what would be nice to say is true. Where
a claim in this document could not be directly verified this pass, that's
stated explicitly rather than folded into a green checkmark.

**Status legend**: CURRENT (built, wired end-to-end, working code path) ·
PARTIALLY COMPLETE (real code exists but a meaningful piece is missing or
disconnected) · MISSING (no code found) · BROKEN (code exists but produces
a wrong/dead/inconsistent result) · PLANNED (intentionally deferred, not a
gap).

---

## The journey

```
Visitor → Homepage → Understand NotCookedJobs → Sign up → Onboarding →
Career profile → Dashboard → Find jobs → Analyze job → ATS → Master Resume →
Job-specific Resume → Interview preparation → Text interview → Audio
interview → Video Presence → Evaluation → Nova → Career Roadmap →
Application → Application tracking → Interview outcome → Career
intelligence → Next Best Action
```

### Visitor → Homepage — **CURRENT**
Live and rendering real content, confirmed twice this session: once via a
read-only fetch of the actual production site (headline "Your AI Career
OS, powered by JobHunter AI," working nav, a primary CTA, example
content), and once via this checkout's own local build (raw SSR HTML
confirmed to contain the same real marketing copy, not a placeholder).

### Understand NotCookedJobs — **PARTIALLY COMPLETE**
The homepage states a real value proposition, but the pricing page (live,
checked this session) shows three of four tiers as "Coming Soon" with no
prices, and the deeper "why NotCookedJobs, concretely, in one screen" case
this pass's own marketing item (item 17) asks for has not been built or
audited yet — that's real, scoped work still ahead, not done as part of
this pass.

### Sign up — **PARTIALLY COMPLETE**
`app/(auth)/sign-up/[[...sign-up]]` exists and is wired to Clerk
(`@clerk/nextjs`), matching the standard Clerk catch-all sign-up pattern.
**Not live-tested end-to-end this session** — doing so would mean creating
a real account on production, which requires the user's explicit
permission (see `PRODUCTION_LIVE_SITE_AUDIT.md`). Marked partially
complete because the code path is real and standard, but "a person can
actually complete this today" has not been directly observed.

### Onboarding — **PARTIALLY COMPLETE, and narrower than it looks**
`packages/ui/onboarding/BootSequence.jsx` (295 lines) exists and auto-mounts
on first dashboard visit. Reading it directly: it is an explicitly
"cinematic," **narration-only, no-backend-calls** feature tour — Nova
"walks the user through" 7-8 modules (Career Health, Resume Intelligence,
ATS, Roadmap, Interview Studio, Applications, etc.) with no data entry at
any step, skippable, tracked only by a `localStorage` flag. **There is no
structured onboarding flow that captures a target role, seniority,
industry, or career goal before the user reaches the dashboard.** This
matters because several downstream personalization features (role-aware
interview questions, career-roadmap targeting) need exactly that
information, and today it can only come from whatever gets inferred later
from a resume upload — there's no explicit "tell us your goal" step. This
is a real gap, not a phase-report exaggeration.

### Career profile — **PARTIALLY COMPLETE**
A `career_profile` collection/repository exists and is read across many
services (`services/nova/context.engine.js`, `services/intelligence/*`,
`services/jobs/jobs.service.js`, `services/company/company-match.service.js`,
and others — confirmed by a direct grep this pass, 14 files reference it).
**No dedicated page or form for a user to directly view/edit "my career
profile" was found** in the `app/(dashboard)` route list — it appears to be
populated/inferred as a byproduct of other actions (resume upload,
Studio sessions) rather than something a user consciously fills in and
reviews. Worth a direct verification pass (open `/settings`, check for a
career-profile section) before assuming this is fully missing versus just
not surfaced as its own page.

### Dashboard — **CURRENT**
`app/(dashboard)/dashboard` exists, protected by Clerk middleware, and is
the aggregation point for the composite scores (`career_health_score`,
`interview_readiness`) computed in `app/api/[[...path]]/route.js`'s
dashboard-summary handler (read directly this pass) from real ATS/resume/
application data — not hardcoded placeholders.

### Find jobs — **CURRENT, with a caveat on data freshness**
`app/(dashboard)/jobs` exists; `services/jobs/providers/` has 9 real
provider adapters (Adzuna, Arbeitnow, Jobicy, Jooble, Reed, RemoteOK,
Remotive, TheMuse, USAJobs). Per the earlier Phase 1 audit, only Arbeitnow
and RemoteOK were confirmed live without extra API keys; the rest need
keys and **have not been independently re-verified live in this session**
— treat "9 providers" as real code, not as "9 confirmed-live sources,"
until re-checked.

### Analyze job — **CURRENT**
Job-match scoring exists (`services/company/company-match.service.js` and
related), described in the earlier audit as career-profile-aware rather
than pure keyword overlap — not re-verified line-by-line this pass, but
the service is real and wired into the jobs flow, not a stub.

### ATS — **CURRENT, the strongest subsystem in the codebase**
`services/ats/engine/` (analyzers, aggregator, sections, parser,
dictionaries, narrator, cache) plus `services/ats/semantic.service.js` is
real, deterministic, and rule-based with an AI narrator layer explaining
results — not a black box. This is consistently the most mature part of
the product across every phase's own audit, and nothing this pass found
contradicts that.

### Master Resume — **CURRENT**
`is_master`/`variant_of`/`provenance` fields on the `resumes` collection,
with `variantService.getMaster()`/`promoteToMaster()`/`createVariant()`/
`listVariants()` — built and smoke-tested in Phase 6/11 (this session's own
prior work), not aspirational.

### Job-specific Resume — **CURRENT**
`services/studio/variant-eligibility.js` + `StudioService
.finalizeJobSpecificVariant()` (Phase 11, this session) implements the real
loop: an AI-drafted rewrite only becomes a saved job-specific resume once
the user has actually approved it (`accepted`/`edited` status), traced back
to the true master (never a variant-of-a-variant). 14 passing smoke-test
assertions back this, not just a description.

### Resume Gap Intelligence — **CURRENT**
6-tier evidence classification (`already_present` / `present_but_weak` /
`other_experience_evidence` / `transferable` / `genuinely_missing` /
`would_fabricate`) via `gapIntelligenceService.analyze()`, wired into the
ATS workspace UI (Phase 11, this session). This is the real backbone the
"actionable resume builder" request (item 7 of the current instructions)
should build on — it already does most of steps 1-3 of that 10-step loop
(identify the gap, explain why via tier classification, find existing
evidence). Steps 4-10 (propose the improvement text itself, accept/edit/
reject into the actual resume section, re-score, show the diff) are the
real next-build target — see `NOTCOOKEDJOBS_PRODUCT_STATUS.md` for the
specific gap.

### Interview preparation — **PARTIALLY COMPLETE, three disconnected backends**
Three real, separate interview systems exist in this codebase, not one:
- **System A** (`/interview`, `interview_sessions` collection) — nav-linked,
  the most complete: deterministic rubric scoring (`rubrics.js`,
  `DEFAULT_RUBRIC_WEIGHTS`), question bank designed to be role-family-
  driven and LLM-augmented (not hardcoded to one job title).
- **System B** (`/mock-interview/browser`) — a free, browser-native
  (SpeechRecognition) voice mock interview, uses `interview_sessions` too
  but with an incompatible shape per an earlier phase's audit (not
  re-verified this pass).
- **System C** (`/mock-interview`, `mock_interview_sessions`) — gated
  behind `VOICE_INTERVIEW_ENABLED` (default `false`), real server-side
  session/token minting against a live OpenAI Realtime endpoint, but **no
  client-side WebRTC room exists at all** — confirmed by reading the page's
  own code comment this pass: even when enabled, starting a session shows
  a toast admitting "the live voice room is still being built" and points
  the user at System B instead. Not linked in `packages/config/navigation.js`.

**Fixed this pass**: Nova's own recommendation engine (`services/nova/
recommendation.engine.js`) was sending users to System C (`/mock-interview`)
for "Practice interview" / "Rehearse again" / "Rehearse now" — despite
reading its own interview-activity signal from System A's `interview_sessions`
via `repos.interview`. A user acting on Nova's advice would have landed on
the one system Nova wasn't even measuring. All three CTAs now point at
`/interview` (System A), proven by a new smoke test
(`scripts/smoke-test-nova-interview-routing.mjs`, 8/8 passing).

### Text interview — **CURRENT** (this is System A, see above)

### Audio interview — **PARTIALLY COMPLETE / UNVERIFIED ON REAL DEVICES**
System B is real code, not a stub, but an earlier phase's audit explicitly
recorded that 7 identified browser-`SpeechRecognition` bugs were fixed *per
code comments* while **real-device voice recording was never confirmed by
an actual automated test** (Playwright cannot produce real speech audio).
That gap has not been closed since — this session did not attempt a real-
device check either. Per the user's own instruction, this must not be
described as "voice interview complete."

### Video Presence — **PLANNED, by deliberate design (not a gap)**
Per the standing Phase 9 decision, video is intentionally a zero-cost
"presence" mode — no `MediaRecorder`, no video upload/storage, no facial
analysis, no third-party video infra. `packages/ui/nova/NovaVideoPresence.jsx`
exists as a UI component; whether it currently renders a working presence
experience end-to-end was not re-verified this pass.

### Evaluation — **CURRENT**
Interview scoring is deterministic (rubric-weighted), with the LLM writing
narrative coaching rather than the raw scores themselves — confirmed by
`services/interview/config.js`'s own comments (`DEFAULT_RUBRIC_WEIGHTS`,
`DEFAULT_READINESS_WEIGHTS`). This matches the "AI never invents a score"
requirement already, for System A.

### Nova — **CURRENT, one intelligence layer already, not several**
`services/nova/recommendation.engine.js` (12 deterministic, evidence-
attributed rules, each carrying `sources: []`), `context.engine.js`
(aggregates resume/ATS/applications/interview/Studio/skills/preferences/
readiness via one `gather()`), plus `daily-briefing.engine.js`,
`coaching.engine.js`, `timeline.engine.js`, `tone.engine.js`. There is a
separate `services/coach/coach.service.js` backing `/coach/chat` and
`/coach/conversations` (a chat surface, not a second recommendation
engine) — rendered as a widget (`NovaAssistant.jsx`) inside the dashboard
shell (`packages/ui/layout/Shell.jsx`), not as a competing product. **No
second Career Mentor or duplicate analysis engine was found** — the
architecture already matches what item 12 of the current instructions
asks for.

### Career Roadmap — **CURRENT**
`app/(dashboard)/roadmap` + `services/intelligence/career-roadmap.service.js`
+ an admin-manageable `roadmap_items` collection (`RoadmapMongoRepositoryPublic`,
confirmed this pass) exist and are wired together, not placeholders.

### Application — **CURRENT**
`app/(dashboard)/applications` + `services/applications/` (service,
analytics, documents, intelligence, reminders, timeline) implement a real
application-tracking concept, per the earlier audit and not contradicted
by anything found this pass.

### Application tracking — **CURRENT**
Same module as above — funnel stages (`saved` → `applied` → `interview_r1`/
`interview_r2` → `hr`/`manager` → outcome) are read directly in the
dashboard-summary handler (`app/api/[[...path]]/route.js`, confirmed this
pass) to compute `career_health_score`/`interview_readiness` — this is
real, live-wired data flow, not a mockup.

### Interview outcome — **PARTIALLY COMPLETE**
The application funnel stages above include interview rounds, but a
dedicated "record what happened in this interview and feed it back into
Nova/roadmap" loop (item 15 of the current instructions: outcomes should
improve future recommendations) was not found as a distinct, closed loop
in `services/nova/` — Nova reads current interview *scores*, but whether
a real outcome (offer/rejection) measurably changes future recommendations
was not traced end-to-end this pass. Likely partially true through the
readiness composite scores, not confirmed as an explicit outcome-learning
mechanism.

### Career intelligence — **CURRENT**
`services/intelligence/` (career-intelligence, career-roadmap, cover-letter,
momentum, opportunity, resume-review, success-probability) is a real,
multi-module layer, not a single stub service.

### Next Best Action — **CURRENT**
This is exactly what `recommendationEngine.rank()`/`.top()`/`.hero()`
already deliver (see Nova above) — a ranked, deduplicated, dismissal-aware
list of concrete next actions with real CTAs into the actual product,
fixed this pass to point at the systems that actually back their own
underlying signals.

---

## What this map changes about how to think of the product

The user-journey stages that are genuinely weakest are not the ones with
the most phase-report attention (ATS, Resume, Nova are all in good shape).
The real gaps cluster at the **edges of the journey**: a cinematic-but-
empty onboarding, an unclear/unsurfaced career-profile step, three
interview backends that don't share state with each other, and an
interview-outcome feedback loop that isn't closed yet. `NOTCOOKEDJOBS_PRODUCT_STATUS.md`
turns this into a module-by-module table with concrete next actions.
