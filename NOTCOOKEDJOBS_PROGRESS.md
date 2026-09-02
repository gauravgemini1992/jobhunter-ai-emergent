# NotCookedJobs — Progress Tracker

Maintained continuously per phase. Most recent phase first.

---

## Milestone 1.1 — Real Visual Validation + Preview Infrastructure (in progress)

**STATUS**: Visual validation/bugfix portion complete and committed. Render + Atlas accounts created (user), GitHub sync resolved. Atlas Network Access (`0.0.0.0/0`) and OpenAI are both confirmed working. MongoDB is still blocked — root cause now proven via a purpose-built runtime diagnostic (Round 4, below): the configured `MONGO_URL` contains two literal `@` characters where a valid connection string has exactly one, almost certainly an un-percent-encoded `@` inside the password.

### FIX SPRINT ROUND 4 — root-caused via a real runtime diagnostic, not another guess (commit `6a8ee6c`)

After two redeploys with two different corrected `MONGO_URL` values both still failing with the identical "URI must include hostname, domain name, and tld" error, guessing from outside the container had run its course. Built `GET /api/health/db` (signed-in users only, same auth gate as every other route) — see `repositories/mongo/mongo.client.js`'s new `mongoUriDiagnostics()`/`mongoLiveDiagnostics()`/`classifyMongoError()`/`sanitizeMongoErrorMessage()`. It runs structural checks against the real `process.env.MONGO_URL` in the running container (length, scheme, `@`-count, whitespace, stray quotes/angle-brackets, and the hostname parsed from strictly after the last `@` — safe to show, since that segment can't contain credentials), then a live parse → connect → auth → ping → listCollections test through the app's actual `getDb()` singleton. Every error is sanitized before it can ever be returned (the raw configured URI is stripped verbatim if it somehow appears, and any `user:pass@`-shaped fragment is redacted) and classified into `CONFIGURATION_ERROR` / `NETWORK_ERROR` / `TLS_ERROR` / `AUTHENTICATION_ERROR` / `DATABASE_ACCESS_ERROR`. Verified `yarn lint` (zero new issues, same pre-existing 64/25 backlog) and `yarn build` (all 153 routes compile) before committing.

**Result, hit live on the redeployed instance**: `at_symbol_count: 2` (a valid Atlas SRV string has exactly one `@` separating credentials from host) → `contains_duplicate_at: true`. The lenient "everything after the *last* `@`" parse happens to still find a clean, correct-looking hostname (`notcookedjobs.x8s5mza.mongodb.net`, matches expected, 4 labels, ends in `mongodb.net`) — which is why simple structural checks alone looked fine — but the real driver's connect-time SRV parser (which the live `getDb()` test exercises) fails with the exact reported error. This is consistent with exactly one thing: **the password segment contains a literal, un-percent-encoded `@`**, which breaks the driver's own credentials/host boundary detection even though a naive last-`@` split doesn't notice.

**Ruled out via direct code inspection, not assumption**: `mongo.client.js` is the only place in the entire repository that reads `MONGO_URL` for a real driver connection (confirmed by grep across the repo); it does zero transformation, trimming, or fallback before passing it to `MongoClient`. A repo-root `.env` file exists but is excluded from the Docker build by both `.dockerignore` and `.gitignore` and was confirmed untracked by git — it never reaches the container and cannot be the source of a stale value. This was a credential-encoding problem, not a code bug.

**Fix needed (the value itself, which this session cannot see or edit) — this time backed by proof, not a guess**: in MongoDB Atlas → Database Access, edit the `gauravgemini1992_db_user` user and use Atlas's "Autogenerate Secure Password" button rather than a manually-typed password — Atlas's generated passwords never include characters that need URI percent-encoding, which permanently avoids this whole class of bug. Copy the resulting full SRV string fresh from Atlas's Connect dialog into Render's `MONGO_URL` (full field replace, not an edit-in-place), save, and this session will redeploy and re-verify immediately.

### FIX SPRINT ROUND 3 — Atlas Network Access fix confirmed working; new blocker is MongoDB auth, not network (no code change, diagnostic only)

Re-verified live, with the user's test session still signed in, immediately after the user added Atlas Network Access rule `0.0.0.0/0` ("Render NotCookedJobs preview"). No redeploy was needed or triggered — the service is still running commit `9de19c2` (`live` since 08:38 UTC) the whole time; only Atlas-side config changed, confirming the before/after log difference is caused purely by the Atlas Network Access fix.

- **TLS/Network Access layer — CONFIRMED FIXED.** Render logs showed the `SSL routines:ssl3_read_bytes:tlsv1 alert internal error...SSL alert number 80` error on every DB-touching request continuously from 08:47 through 10:17 UTC. At **10:18:36 UTC the error signature changed** — the SSL alert error has not recurred once since (confirmed across 100+ log lines through 10:27 UTC). This is the Atlas IP Access List fix taking effect; no code was touched.
- **OpenAI — CONFIRMED WORKING, first time this session.** Real success log lines appeared for the first time ever this session: `{"level":"ai","msg":"openai.generate","operation":"nova_daily_briefing","latency":2483,"prompt_chars":417,"response_chars":96}` (10:27:25 UTC) and a second one a second later. No `401`, no `__missing__`. `OPENAI_API_KEY` is valid and live.
- **NEW blocker found — MongoDB Atlas authentication failure, not a network/TLS issue.** Since 10:18:36 UTC every DB call now fails with MongoDB error code `8000` (Atlas's `AtlasError` code for bad credentials). Confirmed via a real authenticated browser request to `/api/hero-brief`: `{"brief":{"error":"bad auth : Authentication failed."},"momentum":{"error":"bad auth : Authentication failed."},...}`. This is a **credentials problem in the `MONGO_URL` currently set on Render**, not a code bug and not a network/Atlas-access-list problem — the connection now reaches Atlas's mongod/mongos successfully (proven by getting a real auth response instead of a TLS-layer rejection) and is rejected on username/password.
- **Most likely causes** (cannot be diagnosed further without seeing the actual secret value, which this session is restricted from ever reading or entering): (1) the connection string still has the literal unfilled `<db_username>` placeholder — this exact defect was found and flagged earlier this session in a string the user pasted into chat; (2) the Atlas database user's password was rotated (as recommended earlier this session, since two secrets had been exposed in chat) but Render's `MONGO_URL` was not updated to match the new password; (3) the password contains a special character (`@`, `:`, `/`, `%`, etc.) that needs percent-encoding in the connection string and isn't encoded.
- **Everything downstream of Mongo remains blocked**: notifications, hero-brief, and by extension resume upload/analysis, ATS scoring, interview session creation, applications, and roadmap generation cannot functionally complete until this is fixed — they degrade gracefully (thanks to Round 2's fixes) instead of 500ing, but return no real data.
- **Single-Nova-control and mic-diagnostics-banner fixes (Round 1) reconfirmed live** on this same pass: dashboard screenshot shows exactly one gold "NOVA" floating circle, bottom-right, no duplicate.
- **STOP — this requires the user's own dashboard/Render action** (per the standing no-secrets-in-chat rule, this session cannot view or enter the corrected value): in MongoDB Atlas → Database Access, verify the exact database username and that the user is Active; if the password was rotated, use Edit → Edit Password to set a new one (Atlas lets you generate and copy it once); then in Render → Environment → `MONGO_URL`, replace the value with `mongodb+srv://<exact-username>:<percent-encoded-password>@notcookedjobs.x8s5mza.mongodb.net/?appName=NotCookedJobs`, save (Render auto-redeploys), and this session will re-verify immediately once that's done.

### FIX SPRINT ROUND 2 — real backend tracing with a signed-in test session (commits `4eff473`, `97828d1`)

With the user actually signed in to the live preview (real account, `gaurav.gemini1992@gmail.com`), drove the dashboard and interview pages directly and pulled Render's real server logs rather than guessing. Confirmed via server-side stack traces, not inference:

- **Root cause of the reported "resume/ATS/interview don't work"**: `MONGO_URL` and `OPENAI_API_KEY` are both still genuinely absent from the `notcookedjobs-preview` Render service (re-confirmed multiple times via the Render env-vars API across this session). Clicking the real "Start voice interview" button hits the real `POST /api/interview/start` endpoint and gets a real `500` — traced to the same missing config, not a separate frontend bug.
- **Bug found and fixed**: `repositories/mongo/mongo.client.js`'s `getDb()` passed `process.env.MONGO_URL` straight into `new MongoClient()` with no guard. When unset, this crashed three layers deep inside the `mongodb` driver's own connection-string parser (`TypeError: Cannot read properties of undefined (reading 'startsWith')`) instead of failing clearly. Now throws one clear `MONGO_URL_MISSING`-coded error immediately. Commit `4eff473`.
- **Two routes hardened to degrade instead of 500**: `notifications.service.js`'s `list()` (called by `/api/notifications`, polled repeatedly by the dashboard) now returns an empty/unread:0 list instead of crashing the poll. `momentum.service.js`'s `computeHeroBrief()` (backs `/api/hero-brief`) now catches all four of its sub-sections instead of just one.
- **Second, independent bug found via a live stack trace** (not from the first fix — a pre-existing bug in the original code): the `dailyBrief()` call inside `computeHeroBrief()` did `return someAsyncCall()` *without* `await` inside a try/catch — a classic footgun where the surrounding catch cannot see a promise's later rejection once the try block has already returned. This silently defeated its own error handling, so `/api/hero-brief` kept 500ing even after the first fix landed. Fixed by adding the missing `await`. Commit `97828d1`.
- **Verified live, both fixes, post-redeploy**: `/api/notifications` → `200` with an empty list (was a hard `500`). `/api/hero-brief` → `200` with an honest per-section `{"error":"MONGO_URL is not configured for this environment"}` payload (was a hard `500`) — confirmed via the actual response body, not assumed.
- **Floating UI fix (from round 1, commit `939db2f`) verified live**: the dashboard's interactive accessibility tree shows exactly one "Ask Nova" control and zero matches for a second "feedback" trigger anywhere on the page.
- **Mic-diagnostics-banner fix (round 1) verified live, both branches**: the interview setup screen showed no permanent "voice ready" banner in the healthy case, and correctly surfaced a real "Microphone is blocked for this site..." recovery message when the test browser's actual OS-level mic permission was denied — an unplanned but genuine test of the denied-permission path.
- **Still blocked on real secrets**: until `MONGO_URL` and a real `OPENAI_API_KEY` are entered directly into Render by the user, Resume upload/analysis, ATS, Interview session creation, and Nova's AI-generated sections cannot functionally complete — this is now demonstrated with exact error messages and stack traces, not assumed.
- **Push/deploy pipeline proven end-to-end, repeatedly, this session**: local commit → git bundle (explicit full paths, verified before send) → `SendUserFile` → `device_commit_files` into the user's connected Documents folder → `device_bash` clone+push from the user's linked computer (via a GitHub OAuth device-flow token, re-obtained twice as codes expired) → Render API deploy trigger → poll to `live` → browser-verify. Two full round trips completed this session (`939db2f` and `4eff473`→`97828d1`).
- **Note on scope**: a message referencing a "Python 3.11 vs 3.12 / requirements.txt / LOCAL_SETUP.md" investigation was received mid-session. Confirmed via `git log --all` that neither file has ever existed in this repository, and the only `.py` files present are HTTP-based black-box test scripts against the Node API — this codebase has no Python runtime dependency stack. That investigation does not apply to `gauravgemini1992/jobhunter-ai-emergent` and was not carried out here.

### FIX SPRINT — floating-UI duplicate + background mic-diagnostics bug (this pass, uncommitted work now landed)

**Env-var audit (Render `notcookedjobs-preview`, confirmed via the Render API, not guessed)**: `OPENAI_API_KEY`, `GEMINI_API_KEY`, and `MONGO_URL` are all unset. This directly explains the reported "401 Incorrect API key provided: __missing__" on Resume Intelligence and means no authenticated/DB-backed flow (real signup persistence, resume analysis, ATS, applications) can be verified end-to-end yet — every real read/write needs `MONGO_URL`, and any AI-provider call needs one of the two API keys. Nothing was fabricated for either; both remain genuinely unset pending the user's manual entry into Render.

**"Two floating yellow circles" — root-caused and fixed.** Both circles were real, legitimate, wired features, not a duplicate AI system or dead code: Nova's actual floating assistant button (`packages/ui/nova/NovaAssistant.jsx`) and a second, separate floating trigger belonging to `FeedbackMessenger.jsx` (posts real feedback to `/api/feedback`, read by a founder), mounted globally in `app/(dashboard)/layout.jsx` in almost the same bottom-right position with a near-identical gold gradient. Fix: removed `FeedbackMessenger`'s own floating trigger entirely; it now only renders its panel, opened via a `window.dispatchEvent(new CustomEvent('ncj:open-feedback'))` fired from a new small "Feedback" entry point inside Nova's own drawer header. End state: exactly one floating control (Nova) app-wide. Also found and deleted `packages/ui/feedback/FeedbackWidget.jsx` as separate, genuinely dead code (zero importers anywhere — confirmed by grep — distinct from the actively-used `AIFeedbackWidget.jsx`, which was not touched).

**Background microphone-diagnostics bug — root-caused and fixed.** Traced every mic/audio/video-related API in the codebase (`getUserMedia`, `MediaRecorder`, `navigator.mediaDevices`, `AudioContext`, `enumerateDevices`, `permissions.query`) across `app/`, `packages/`, and `hooks/`. Findings: the actual interview mic-permission request (`beginQuestioning()` in `app/(dashboard)/interview/page.jsx`) was already correctly gated behind the real "Start voice interview" click, already releases the probe stream immediately, and already handles denial/no-device gracefully — this part needed no change. Nova's own voice system (`useNovaVoice`, mounted globally) never touches the mic on mount; `startListen()` (which is what actually calls `getUserMedia`) only fires from `MicButton`'s `onClick`, so Nova never requests mic access "just for existing." The video-presence consent flow (`useNovaVideo` / `VideoConsentGate`) is likewise fully gated behind an explicit "Enable camera" click. The actual bug was `VoiceDiagnosticsPanel`, rendered unconditionally at the bottom of the interview *setup* screen (before Start is ever clicked) for every single visitor — a permanent status banner reading things like "All voice systems ready — you can start the interview." or "Voice ready — permission will be requested when you tap the mic." even when nothing was wrong. That is exactly the "background microphone testing / status widget" the product spec forbids, even though the component itself never called `getUserMedia` (only the passive, non-prompting `navigator.permissions.query`). Fix: the panel now renders nothing at all unless there is a real, actionable problem (insecure context, unsupported browser, no `getUserMedia`, or permission already denied) — the happy-path banner was removed outright. The standalone `/mic-test` diagnostic page is unchanged and was already correct: it's only linked from the interview page's own help/diagnostics UI (not global nav), and its own `getUserMedia` call is behind an explicit "Request mic permission" button, not automatic.

Verified with a real `next build`: 153/153 pages, `/interview` and `/product-roadmap` both compile clean, zero new ESLint errors introduced (pre-existing unescaped-entity lint debt elsewhere in `interview/page.jsx` and `FeedbackMessenger.jsx` confirmed unchanged before/after via a stash diff).

### REAL BUG FOUND BY THE FIRST REAL DEPLOY (this is exactly why a live preview matters)
The very first genuine Docker build of this codebase against a real, reachable `NEXT_PUBLIC_BASE_URL` (Render's preview URL) surfaced a build-breaking bug that had never been hit before: `app/product-roadmap/page.jsx`'s `loadRoadmap()` called `fetch(\`${NEXT_PUBLIC_BASE_URL}/api/public/roadmap\`)` — a self-referential HTTP call back into the same app, during that same app's own build. With nothing listening at that address yet during static generation, the fetch hung instead of failing, tripping Next's 60-second per-page build timeout three times before aborting the whole build. Confirmed via Render's actual build logs (not guessed). Fixed by calling `repos.publicRoadmap.listPublic()` directly — the exact same repository call `/api/public/roadmap`'s own route handler makes — eliminating the self-fetch entirely. Committed as `7b6d074`. Grepped the rest of `app/` for the same pattern; this was the only instance.

### GITHUB SYNC (resolved)
This session's sandbox has never had GitHub push access (confirmed again this pass via a direct push attempt, which the sandbox's own git proxy explicitly rejected: repo not in "this session's authorized repository set", with no tool available to add it). Root cause of the *deploy* problem this uncovered: GitHub's `main` branch was frozen at a `d51e9e3` (Aug 16, pre-Dockerfile, Emergent-era) commit — confirmed by having Render itself (which *does* have GitHub access) attempt a build against `main` and fail. Resolved via a GitHub OAuth device-authorization flow run from the user's linked computer (not this sandbox) — the user approved a `repo`-scoped token in their own browser, no password or terminal command from them. Compared local `master` (HEAD `2853633`) against GitHub `main`: **completely disjoint histories, no common ancestor** (local root: `chore: import existing NotCookedJobs codebase`; GitHub root: `Initial commit`) — this session's repo was built from a zip export, never a real clone of the GitHub repo. A direct push to `main` would therefore not be a fast-forward and was correctly refused as unsafe. Pushed instead to a new branch, **`milestone-1.1-preview-infra`**, now at GitHub commit `2853633` — confirmed via the GitHub API immediately after push. `main` confirmed unchanged at `d51e9e3`. No force-push, no history rewrite, nothing destructive. A human still needs to review and merge `milestone-1.1-preview-infra` into `main` when ready (opening the PR was not done automatically — that's a content-review decision, not a mechanical one).

### COMPLETED — visual validation + bugfixes (commits `5527808`, `c9cc52c`)
- **Dev-artifact classification** (empirically confirmed, not asserted): Clerk's dev badge is Category A (Clerk-controlled, key-prefix-driven — disappears with a real `pk_live_`/`sk_live_` key, nothing to fix in this codebase); the cookie consent banner is Category B (real app UI — its mobile button-overlap layout bug was fixed, commit `5527808`); Next.js's red "1 Issue" dev indicator is Category C (framework dev-mode only, confirmed absent from a real `node .next/standalone/server.js` production build).
- **Fixed a genuine, previously-undetected "triple onboarding overlay" bug** (commit `c9cc52c`) affecting every new user: `BootSequence` (the real onboarding tour + career-profile capture), `NovaGuidedTour` (the dashboard product tour), and a stale, dead `WelcomeWizard` component (old "JobHunter AI" branding, referenced a `/coach` route that no longer exists) were all auto-triggering simultaneously on first dashboard visit. `NovaGuidedTour` was silently driving `router.push()` navigation and voice narration underneath `BootSequence`'s full-screen overlay before the user ever saw it, then surfacing mid-tour the instant `BootSequence` closed. Fixed via a `CustomEvent('ncj:boot-completed')` signal from `BootSequence` that `NovaGuidedTour` now waits for (with a 15s fallback in case `BootSequence` never mounts on a given route), and outright deletion of `WelcomeWizard` (confirmed zero remaining references before removal).
- **Found and fixed a fourth related auto-trigger** during mobile breakpoint testing: `NovaAssistant.jsx` had a dead "auto-open on first visit (marketing pages only)" effect whose guard no longer matched reality (the component is now only ever mounted, without `variant='compact'`, in the dashboard `Shell`) — meaning it fired on every new user's first dashboard visit too, opening a full-screen Nova chat drawer that blocked the Settings page on mobile. Removed.
- **Deterministic candidate journey verified** end-to-end (`scripts/visual-qa/candidate-journey.mjs`, committed): signup (via Clerk Backend API, never the CAPTCHA-gated public form) → onboarding tour → career profile capture (Product Manager / mid / Technology) → dashboard → real browser refresh (persistence check) → Settings edit → dashboard re-check. Confirms data persists correctly and flows into Nova's briefing.
- **Nova personalization confirmed genuinely differentiated, not templated**: `scripts/visual-qa/nova-comparison.mjs` (committed) compares a Product Manager/mid candidate against a Senior Software Engineer candidate — confirmed different "Today with Nova" text between the two, not a shared generic string.
- **Breakpoint sweep captured** (`scripts/visual-qa/breakpoint-sweep.mjs`, committed): Desktop 1440/1280/1024 and Mobile 390/375 screenshots of dashboard/settings/homepage, single reused browser context so localStorage onboarding state persists across resizes like a real returning visit.
- **Live tunnel investigated and ruled out as a sandbox-level limitation, not a code problem**: Cloudflare Quick Tunnel's own diagnostic output confirmed this cloud sandbox's network egress allows only proxied HTTP(S) — the raw TCP/QUIC socket any tunnel agent (Cloudflare, and by the same root cause likely ngrok/localtunnel) needs for its control connection is blocked. No `ssh` binary is available either, ruling out `ssh -R` tunnels. Reported honestly rather than continuing to retry variations of the same doomed approach.

### PREVIEW — live hosting (handed off, in progress)
Per the user's explicit direction, prioritized a genuinely free, no-rearchitecture preview stack over any paid option:
- **Render** (free Hobby Web Service, Docker runtime) — confirmed no credit card required, deploys the existing, already-proven `Dockerfile` unmodified.
- **MongoDB Atlas M0** (free tier) — confirmed no credit card required, used as a fully separate preview-only database (`jobhunter_ai_preview`), never production data.
- Fly.io ruled out (requires a card outright). Railway ruled out (ambiguous post-trial card requirement).
- **`render.yaml`** (committed) — a Render Blueprint defining the preview Web Service: free plan, Docker runtime pointed at the existing `Dockerfile`, health check at `/api/health`, every secret-bearing var marked `sync: false` so nothing secret is ever committed to git.
- **`PREVIEW_ENVIRONMENT.md`** (committed) — full preview-vs-production separation statement, the complete environment-variable audit (REQUIRED FOR PREVIEW / OPTIONAL / PRODUCTION ONLY / UNUSED-DEPRECATED / UNKNOWN, cross-referenced against every `process.env.*` actually read in `app/`, `packages/`, `services/`, `scripts/`), and the exact manual steps handed to the user.
- **Why this step is handed off rather than done autonomously**: creating an account and entering a password to authenticate are both things this assistant is restricted from ever doing, regardless of user authorization — not a project-level caution, a hard tool boundary. The user has been asked to create both accounts themselves (free, ~10 minutes total) and hand back a Render API key + an Atlas connection string; deployment, verification, screenshots, and reporting resume autonomously the moment those arrive.

### KNOWN ISSUES CARRIED FORWARD (not yet fixed, tracked deliberately)
- `services/intelligence/career-intelligence.service.js`'s `dailyBrief()` has an unguarded AI call (no try/catch) causing the legacy `/api/hero-brief` endpoint to 500 without a valid `OPENAI_API_KEY`. Not used by the current `TodayWithNova.jsx` dashboard hero (confirmed), and doesn't crash the app (caught one level up in `CareerHealth.jsx`), but not yet fixed for time reasons.
- Pre-existing 64 ESLint errors / 26 warnings backlog unchanged.
- MongoDB provenance for the *production* database (Emergent-internal vs. Atlas vs. something else) remains unresolved — irrelevant to preview (which uses its own fresh Atlas cluster) but still blocking for any future production cutover.

### NEXT
Once the Render API key and Atlas connection string are received: deploy the current stable baseline (this commit, plus everything above), verify the real user journey against the live URL, capture the full visual baseline (Homepage/Signup/Career Profile/Dashboard/ATS/Resume/Interview/Nova/Settings at the specified breakpoints), and deliver the milestone report. Only after that begins the five-direction design exploration.

---

## Milestone 1 — First-Time User Experience (Homepage → Sign Up → Onboarding → Career Profile → Dashboard)

**STATUS**: Code complete, built, linted, smoke-tested, and visually verified against a real ephemeral test environment (real local MongoDB + Clerk's own keyless dev instance). Not yet behind a preview URL — see PREVIEW below.

**Why this pass is different from the prior audit passes**: the user explicitly stopped isolated audit-fix work and asked for one complete, user-visible, testable journey instead. Everything below ships together as one coherent milestone rather than as scattered fixes.

**Backend (the actual seed of everything else in this milestone)**:
- `career_profiles` was, before this pass, a 100%-dead-write collection — read by `context.engine.js`, `jobs.service.js`, `career-roadmap.service.js`, `company-match.service.js`, and others, but written by nothing anywhere in the app. Confirmed by exhaustive grep before writing any code, per the standing "do not create duplicate storage" instruction.
- Added `CareerProfileMongoRepository.upsertForUser(userId, patch)` (`repositories/mongo/career_profile.mongo.repo.js`), reusing the base repo's existing `create`/`update` — no new Mongo query logic.
- Added `CareerProfileUpdateSchema` (`packages/types/schemas.js`, zod, validated against the real `SENIORITIES` taxonomy from `services/resume/templates.data.js`) and a `POST /career-profile` route (`app/api/[[...path]]/route.js`), alongside the pre-existing `GET /career-profile`.
- Extended `services/nova/context.engine.js`'s `gather()` to expose a `profile` field (target_role/seniority/industries/career_goal/location/work_mode) built from the same `career_profiles` document every other consumer already reads — no second read path.

**Onboarding**: `packages/ui/onboarding/BootSequence.jsx`'s cinematic tour is unchanged and still plays first. After its last step, instead of exiting immediately it now advances to one short, real capture screen (same modal chrome, same gold tone) asking for target role, career level, industry, and an optional career goal — with location/work mode tucked behind a "+ Add (optional)" toggle to keep it short. "Enter the OS" posts to `/api/career-profile` (best-effort — a failed write never blocks entry) and only then sets the existing `ncj_boot_completed_v1` flag.

**Career Profile**: New "Career Profile" tab in Settings (`app/(dashboard)/settings/page.jsx`), reachable directly at `/settings?tab=career-profile`. Shows and edits target role/level/industries/location/work mode/career goal against the same `GET`/`POST /career-profile` endpoints, and shows real "Strengths" / "Areas to improve" pulled from `/api/nova/context`'s existing `skills.improving`/`skills.missing` — no second analysis engine.

**Dashboard**: `packages/ui/nova/TodayWithNova.jsx` — (1) the brand-new-user case (`!briefing && !recs.hero.primary`) used to `return null` (a blank dashboard); it now renders the existing, previously-unused `NovaEmptyState` component with one of three honest messages depending on what's actually missing (no resume / no career profile / not enough activity yet), each with the specific action needed — never an invented score. (2) Added a "Career direction" strip showing the real captured target_role/seniority/industries once a profile exists, with a direct Edit link back to Settings. (3) Fixed a second, previously-missed hardcoded `/mock-interview` Quick Action link (the `recommendation.engine.js` routing fix from the prior pass didn't cover this one) — now points at `/interview`.

**Nova**: Split the readiness-narrative logic out of `services/nova/daily-briefing.engine.js` into a new pure module `services/nova/readiness-narrative.js` (`profileOpening`/`summarizeReadiness`), so it can be smoke-tested without Mongo/AI imports. It now opens the daily briefing's `career_readiness_summary` with a sentence built only from real stored evidence — captured `target_role`/`seniority` plus the resume analysis's real `skills.improving[0]`/`skills.missing[0]` — e.g. for a mid-level PM candidate with real skills data: *"You're targeting Product Manager roles at the mid-career level. Your resume currently shows strong project ownership, but your evidence for product discovery is limited. Let's work on that."* (this is the exact example the user gave; the smoke test asserts this sentence verbatim). With zero evidence anywhere it still says so plainly rather than inventing anything. The daily-briefing cache signature was extended so finishing onboarding busts the cache immediately.

**The Clerk testing problem**: confirmed and used Clerk's built-in **keyless mode** — when `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`/`CLERK_SECRET_KEY` are blank, `next dev` auto-provisions a temporary, sandboxed, claimable dev Clerk instance server-side, with zero account creation from this session and zero production secrets touched. This is the safe TEST/STAGING answer the user asked for — no fake keys, no bypass. It works under `next dev`; production builds (`next build`) still require a syntactically-valid key at build time (Clerk's static-prerendering check), so the committed `.env` keeps the existing non-secret placeholder key for build verification, and keyless mode is a per-session, opt-in choice (blank the two Clerk vars locally) for anyone who wants to do a real visual pass. Also stood up a real local MongoDB (static binary — neither `apt` nor Docker were available in this session) so the whole flow runs against genuine data, not mocks.

**What visual verification actually found**: the public `/sign-up` form on this ephemeral dev instance shows a Cloudflare "Verify you are human" challenge. That was **not** solved or routed around. Instead, a test account was provisioned through Clerk's own Backend (admin) API and `@clerk/testing`'s documented `clerk.signIn()` E2E helper (added as a devDependency) — a completely different, sanctioned API surface Clerk ships specifically for automated testing, never touching the CAPTCHA. Establishing the browser session that way hit a second, unrelated sandbox limitation: this environment's network layer treats the hostname `localhost` differently from `127.0.0.1` (documented earlier in this session for plain navigation; confirmed here to also affect Clerk keyless-mode's internal session-sync calls, which are hardcoded to `localhost`). Full authenticated in-sandbox screenshots of onboarding/dashboard/career-profile were not achieved as a result. What *was* captured and verified visually: the homepage's cinematic intro and the sign-up screen itself, desktop and mobile, both rendering cleanly with the full existing design language (glass cards, gold/purple gradients, typography, Nova branding) intact.

**Real device / manual validation needed for the rest of this milestone**: on a machine without this sandbox's network quirks, `yarn dev` with blank Clerk keys, then a real sign-up (the CAPTCHA resolves normally for a real browser) walks straight into the new onboarding capture step, the dashboard's new empty-state/Career Direction UI, and the new Career Profile settings tab.

**VISUAL QA performed**: `yarn build` (clean, all routes), `yarn lint` (no new issues — see TESTS), all 13 smoke tests (12 pre-existing + `test:career-profile`, new this pass), Docker re-attempted and honestly still unavailable in this sandbox (`ulimit: error setting limit (Operation not permitted)`), homepage verified via real Playwright screenshots desktop (1440×900) and mobile (390×844) against the keyless dev instance + local Mongo, sign-up screen likewise. Authenticated screens (onboarding capture / dashboard / career profile tab) verified by code review + the smoke-test assertions above, not by screenshot, for the reasons documented above.

**TESTS**: added `scripts/smoke-test-career-profile.mjs` (`yarn test:career-profile`) — 15 assertions covering the update schema (accepts a realistic payload, rejects out-of-taxonomy seniority/work_mode, rejects >5 industries, rejects an empty target_role, strips server-controlled fields like `userId`) and the Nova personalization narrative (profile-only, profile+evidence, evidence-only, and zero-evidence cases, including an exact match against the user's own example sentence). All 13 smoke tests pass; `yarn build` and `yarn lint` both clean (lint's 64 pre-existing errors are unchanged, all in files this milestone didn't touch).

**KNOWN ISSUES / carried forward**:
- Full authenticated visual proof (onboarding capture screen, dashboard empty-state/Career-Direction strip, Career Profile settings tab) is code-reviewed and smoke-tested but not screenshotted, for the sandbox reasons above — needs either a non-sandboxed machine or a resolved Clerk staging setup.
- MongoDB provenance / production secrets / GitHub / DNS / Hetzner provisioning remain fully unresolved and untouched, per the standing production-cutover gate — none of this milestone's work required or touched any of them.
- The pre-existing 64 ESLint errors / 26 warnings backlog is unchanged (not introduced by, and not fixed by, this pass).

**PREVIEW**: not yet behind a hosted preview URL — this remains gated on the independent-infrastructure work (Hetzner provisioning), which is still pending explicit user approval per the standing production-safety gate. Nothing in this milestone was pushed to notcookedjobs.com.

---

## Phase 7 — Universal Role Intelligence

**STATUS**: Complete for the scope defined below. Audited the entire interview subsystem before writing any code, per the established discipline — the audit's headline finding reshaped the plan: this is not one interview engine but three independently-built, uncoordinated ones.

### COMPLETED
- **Audit first**: read every file under `services/interview/*`, `services/interview-ai/*`, `services/voice/*`, `services/companies/*`, `services/company/*`, the relevant API routes, and the `/interview`, `/mock-interview/browser`, `/mock-interview` frontend pages before building anything. Found **three parallel mock-interview backends**: System A (`services/interview/interview.service.js`, "Nova," `interview_sessions`, `/interview` — the most polished, most-used flagship), System B (`services/interview/intelligence.service.js` v3.1.6, also `interview_sessions` but an incompatible document shape, `/mock-interview/browser` — most deterministic-rubric-based, but most of its API surface has zero frontend callers), and System C (`services/voice/realtime.service.js` + `services/interview-ai/*` v4.1.0, `mock_interview_sessions`, `/mock-interview` — architecturally the soundest "plan then phrase" design, but feature-flagged off by default via `VOICE_INTERVIEW_ENABLED`). Of the six mandate dimensions, Resume and JD were well-integrated everywhere; Role was freeform-but-shallow; Seniority, Industry, and Company were essentially unused or fragmented — zero reuse anywhere of Phase 5's `SENIORITY_LEVELS`/`INDUSTRY_SIGNALS`/`analyzeSeniorityAlignment`/`analyzeIndustryRelevance`, despite those already being generic, deterministic, and free. No "interview blueprint" artifact existed as a real thing — `AI_OPERATIONS.INTERVIEW_BLUEPRINT` was dead scaffolding, never referenced. Question generation was cleanly separated from evaluation/scoring in all three systems — confirmed as a constraint to *preserve*, not a gap to fix, since evaluation is Phase 10's job. Also confirmed: no hardcoded job-title switch exists in any of the three engines (freeform titles already work shallowly) — the one genuine hardcoded title catalog (`services/seo/taxonomy.js`'s 111-entry `ROLES` array, hard-gating an unrecognized title to a 404) lives on the separate, unauthenticated public SEO surface, not in the interview product itself.
- **Scoping decision**: targeted Systems A and B (the two live, actually-used systems) for this phase. System C is gated off by default and lower priority; the SEO taxonomy 404-gate is a different feature (public marketing pages) outside this phase's mandate (interview role/question intelligence) and is called out below rather than touched incidentally.
- **`services/interview/role-profile.js`** (new) — the Universal Role Profile resolver: `resolveRoleProfile({ role, company, jobDescription, resumeText, seniorityHint, industryHint })`. Pure, synchronous, zero AI calls, zero `@/`-aliased imports (same smoke-testable pattern as `services/ats/engine/*` and `gap-tiers.js`). Resolves Seniority and Industry by reusing Phase 5's classifiers against whatever role/JD/resume text is available (falling back through role/JD → resume → a low-confidence generic default, never refusing), and a new interview-only Role Family classifier (a small function-area keyword set — Engineering, Data/ML, Product, Design, Sales, Marketing, etc. — with a generic "General / Specialist" fallback) that shapes question-type mix without ever hard-gating an unrecognized title. Every input, including a title never seen before, resolves to a complete profile — there is no "unrecognized title" failure mode, only lower-confidence generic defaults, per the explicit mandate.
- **Exported reusable ATS helpers** (`services/ats/engine/analyzers.js`, behavior-preserving): `highestSeniorityLevel`, `levelLabel`, and a newly-extracted `classifyIndustry` (pulled out of `analyzeIndustryRelevance`'s inline hit-counting, identical logic) so the new resolver reuses Phase 5's dictionaries instead of duplicating them. All 24 existing ATS smoke assertions still pass unchanged.
- **Wired the Role Profile into System A** (`interview.service.js`'s `startSession`): the resolved profile is now included in the question-generation prompt as an explicit block the model must calibrate against, instead of raw freeform string interpolation alone. Persisted on the session document (`role_profile`, additive field, no migration).
- **Wired the Role Profile into System B** (`intelligence.service.js`'s `prepare()` and `mockStart()`): same treatment. Added an optional `targetCompany` param to both (System B had *zero* company handling before this — route.js already spreads the full request body into these calls, so no route change was needed).
- **Activated Company Intelligence for interview generation**: `services/companies/companies.service.js`'s `summarize()` already existed as a full LLM-based company brief generator but, per the audit, was wired into zero interview paths. Now called best-effort (try/catch, degrades silently on an unknown company or AI failure — same pattern as `semantic.service.js` in Phase 6's gap-intelligence) from both System A's `startSession` and System B's `prepare`/`mockStart` when a target company is given, folding interview style / culture pillars into the generation prompt. This avoids building a third, parallel company-context system on top of the two the audit already found unwired.
- **Activated two previously-dead AI operation enums**: `AI_OPERATIONS.INTERVIEW_BLUEPRINT` (existed, never referenced) now routes System A/B's question-generation calls through `providerFor()`, and `AI_OPERATIONS.COMPANY_INTELLIGENCE` (same situation) now routes `companiesService.summarize()`. Both were previously raw `provider()` calls invisible to per-operation cost tracking and model routing — the same class of gap Phase 5 fixed in the ATS narrator, now fixed here.
- System B's shared `_llmJSON()` helper gained optional `operation`/`userId` params, defaulting to the exact prior behavior when omitted, so this change is scoped precisely to the two generation call sites (`prepare`, `mockStart`) without touching the three evaluation/coaching call sites (`saveAnswer`'s coaching, standalone `evaluateAnswer`, `companyResearch`) at all.

### DELIBERATELY NOT DONE
- Did **not** touch System C (`services/interview-ai/*`, `services/voice/*`) — feature-flagged off by default, lower priority than the two live systems per the scoping decision above. Its `planner.service.js` already has the soundest "plan then phrase" architecture of the three and would likely be the easiest to wire the new Role Profile into when it's prioritized; left as a clearly-scoped future increment.
- Did **not** touch `services/seo/taxonomy.js`'s 111-title `ROLES` array or `isValidSlug()`'s 404 gate. This is a real hardcoded-title-catalog problem, but it lives on the separate, unauthenticated public SEO landing-page surface (sitemap generation, static params, marketing pages) — a different feature from the authenticated interview product this phase's mandate targets. Touching it risks unintended SEO/routing consequences (sitemap, `generateStaticParams`, indexed-page behavior) that deserve their own scoped pass rather than an incidental fix here. Flagging it explicitly so it isn't lost: **KNOWN ISSUE**, tracked below.
- Did **not** touch `evaluateAnswer`, `completeSession` (System A) or `saveAnswer`'s rubric scoring, `readinessScore`, `improvementPlan`, `applicationProgress`, or `_buildContext` itself (System B) — per the audit's explicit recommendation that generation and evaluation stay cleanly separated, and because adaptive/evaluation intelligence is Phase 10's scope, not this phase's.
- Did **not** build a persisted, medium-agnostic "Interview Blueprint" document/collection as a first-class artifact — the Role Profile is resolved fresh (cheaply — it's pure/synchronous) on every `startSession`/`prepare`/`mockStart` call and persisted onto the resulting session for transparency, rather than introducing a new upstream collection/service boundary. This keeps the change additive and low-risk; promoting it into a standalone blueprint entity (if Phase 8/9's audio/video work wants to share one across mediums) is a natural, low-cost future step since the resolver function itself is already medium-agnostic and reusable as-is.
- Did **not** change any question/prompt *content* templates beyond inserting the new Role Profile / Company Context blocks — the actual question-generation prompts, JSON schemas, and downstream question shapes are unchanged, preserving frontend compatibility with zero UI changes required.

### TESTS
- `yarn build` — passes clean, all routes generate successfully.
- `yarn lint` — no new errors/warnings in any touched file (`services/interview/role-profile.js`, `services/interview/interview.service.js`, `services/interview/intelligence.service.js`, `services/ats/engine/analyzers.js`, `services/companies/companies.service.js`); repo-wide lint output unchanged from the pre-existing 64-error/26-warning baseline.
- `yarn test:role-profile` (new) — 21/21 assertions pass: confident classification on a well-signaled JD (seniority, industry, role family, JD-skill extraction, company pass-through), a title with zero keyword overlap on any axis (must still resolve fully, never throw), missing/absent inputs, explicit-hint precedence over inference, and the seniority fallback chain (role/JD → resume → default).
- `yarn test:ats-engine` — still 24/24 (the `classifyIndustry` extraction is behavior-preserving, re-verified).
- `yarn test:gap-intelligence` / `yarn test:ai-routing` — still 12/12 and 8/8 (unaffected, re-run for regression safety).

### KNOWN ISSUES
- `services/seo/taxonomy.js`'s 111-title hardcoded catalog still hard-gates the separate public SEO surface to known titles (unrecognized titles 404 there). Not part of this phase's scope (see DELIBERATELY NOT DONE above); worth a dedicated future pass, potentially reusing this phase's Role Family classifier as a non-blocking enrichment rather than a gate.
- System C (`services/interview-ai/*`/`services/voice/*`) still has its own separate, narrower 5-bucket `DIFFICULTY_TABLE`/`COMPETENCY_LIBRARY` and 17-company hardcoded profile table, un-reconciled with this phase's dynamic resolver. Not urgent while it stays feature-flagged off.
- Company Intelligence briefs (`companiesService.summarize()`) are AI-generated and explicitly caveated ("verify facts... before relying on them") — this was true before this phase and is unchanged; Phase 7 just started actually using the existing disclaimer-carrying output in interview prompts.

### GIT COMMITS
- `0ea7262` refactor: export seniority/industry classifiers for cross-service reuse
- `b195344` feat: add deterministic Universal Role Profile resolver (Phase 7)
- `d175242` feat: wire Role Profile + Company Intelligence into System A (Nova)
- `6dc9340` feat: wire Role Profile + Company Intelligence into System B (v3.1.6)

---

## Phase 8 — Audio Interview Reliability

**STATUS**: Complete for the scope defined below. Per the explicit standing instruction, this phase was not permitted to be called "fixed" from code inspection alone — every fix below is backed by a real, executable regression test that fails against the pre-fix code and passes against the fix, not just a code read.

### COMPLETED
- **Audit first**: dispatched a dedicated audit covering every file touching `SpeechRecognition`/`webkitSpeechRecognition`/`SpeechSynthesisUtterance`/`getUserMedia` across all three interview systems, `packages/voice/*`, `hooks/useNovaVoice.js`, `packages/ui/nova/*`, `services/voice/*`, and `/mic-test`. Found 18 concrete, cited findings. The single most severe: **`VoiceRouteCleanup` (`packages/ui/nova/NovaVoiceControls.jsx`) was tearing down an active mic session almost immediately after it started** — its cleanup effect was keyed on `[voice]`, and `useNovaVoice()` returned a brand-new object literal on every render, so React ran the *previous* effect's cleanup (stop everything) on the very first re-render after the mic started listening, not only on unmount. This affects the sitewide global Nova chat widget (mounted on every dashboard page) and the `/mock-interview/browser` page — both live, unflagged surfaces. Also found: a watchdog-timer leak and a silently-swallowed restart-cap failure in the continuous-recognition auto-restart logic (`packages/voice/browser-provider.js`); a hydration-timing race in `app/(dashboard)/interview/page.jsx` that could make Nova silently never speak a question; misleading UI copy about the 20-second mic cap; and System C's "Start interview" button minting a real backend session and then redirecting to `/mock-interview/live`, a route that does not exist anywhere in the app (confirmed by directory listing) — a genuine dead-end 404, though only reachable once an operator explicitly enables the feature flag with a real API key.
- **Fixed the `VoiceRouteCleanup` bug at its root**: `hooks/useNovaVoice.js`'s return value is now `useMemo`'d against its actual state/callbacks, so `voice`'s identity only changes when something about it genuinely changed — fixing this class of bug for every current and future `[voice]`-as-dependency consumer, not just one call site. `VoiceRouteCleanup` itself was also switched to a ref-based pattern so its cleanup runs *only* on unmount, which is the correct fix independent of the memoization (any genuine state change to `voice` — e.g. `isListening` flipping true right after starting — would still have re-triggered the old, wrongly-scoped cleanup).
- **Fixed three related bugs in the SpeechRecognition wrapper** (`packages/voice/browser-provider.js`): a watchdog-timer leak across continuous-mode auto-restarts (could truncate a long answer early from a stale timer); the 30-restart safety cap being hit mid-session falling through to `onEnd` with no error at all (mic silently goes idle with zero explanation — a real scenario on iOS/Android, which end continuous recognition after every utterance); and `onerror` unconditionally swallowing `no-speech`/`aborted` even for non-continuous (single-shot) callers like the sitewide Nova widget's mic button, which previously got no error signal at all.
- **Fixed a hydration-timing race** in `app/(dashboard)/interview/page.jsx`'s "speak the active question once" effect: it marked the question "already spoken" before checking `voice.canSpeak`, and `canSpeak`/`isMuted` weren't dependencies — so if the effect ran before voice capability hydration completed, Nova would silently never speak that question, permanently.
- **Fixed UI honesty issues**: corrected `/mock-interview/browser`'s "stops listening after 20 seconds of *silence*" copy (factually wrong — it's a flat 20-second wall-clock cap regardless of continued speech); replaced System C's redirect into a nonexistent `/mock-interview/live` route with an honest in-page message, and toned down banner copy that overstated client-side completeness (the server-side orchestration is real; no client-side WebRTC negotiation code exists anywhere in the repo — confirmed by a zero-match search for `RTCPeerConnection`/`createOffer`/`setLocalDescription`).
- **Built real, executable verification** — the phase's explicit requirement. A Playwright spec (`tests/e2e/voice-route-cleanup.spec.js`) was written to drive a real headless browser against `next dev` with the Web Speech API mocked; every attempt to actually run it in this sandboxed cloud environment failed with `net::ERR_CONNECTION_RESET` connecting a Playwright-launched browser to a localhost server this same session started (tried `--no-sandbox`, `--disable-setuid-sandbox`, `--single-process`, IPv4 vs `localhost` — the identical browser instance opened a `file://` URL fine, and `curl` reached the same dev server fine, isolating this to browser-to-localhost networking specifically; matches this environment's own documented constraint that a browser here cannot reach a localhost server the session itself started). The spec is checked in for a normal CI/dev environment without that constraint. As the fallback that IS runnable here: `scripts/verify-voice-lifecycle.mjs` esbuild-bundles and mounts the REAL, unmodified `hooks/useNovaVoice.js` + `packages/ui/nova/NovaVoiceControls.jsx` in a jsdom environment (react/react-dom kept as the real installed packages) with a controllable fake `SpeechRecognition`, and drives a real mic-button click through React's actual render/effect lifecycle. **Confirmed discriminating, not trivially passing**: ran it against the pre-fix code via `git stash` — it failed exactly as the audit predicted (`micWasSelfStopped: true`, `isListeningNow: false`, mic silently reverts to idle within 300ms of starting) — then against the fix, where it passes.

### DELIBERATELY NOT DONE
- Did **not** build System C's missing client-side WebRTC voice room (`RTCPeerConnection` negotiation, live audio streaming, live transcript UI). The server-side session/token-minting is real and does hit a live OpenAI Realtime endpoint, but the actual live conversation UI is genuinely unbuilt — this is Phase 9-scale work (meant to share an evaluation engine across Text/Audio/Video per the roadmap), not a Phase 8 fix. Replaced the dead-end redirect with honest messaging instead (see above) so the gap is visible rather than a silent 404.
- Did **not** raise the 30-restart safety cap's actual value, or change the 20-second/180-second duration caps — those are product-tuning decisions, out of scope for a reliability-bug-fixing phase. Only made cap-exhaustion *visible* instead of silent.
- Did **not** perform a full `useCallback`/re-render audit of `app/(dashboard)/interview/page.jsx` beyond the specific hydration-race fix above. The audit also flagged that `submitAnswer`, `complete`, `endEarly`, etc. are recreated every render (not `useCallback`-wrapped), which can reschedule debounce/auto-submit timers on unrelated re-renders (audit finding #3) — the `voice` memoization fix substantially reduces how often this is triggered (since `startMic`/`stopMic`, which depend on `[voice]`, are now far more stable), but a full pass on every handler in that large page component was judged a broader refactor than this phase's bug-fixing scope, and is left as a documented remaining item.
- Did **not** touch `/mic-test`'s divergence from the real voice flow (missing the `getUserMedia`-before-`.start()` fix, no continuous-restart handling, no watchdog) — flagged by the audit as making the page's own claim ("if this page passes, /interview will work") not fully true, but reconciling a diagnostic page's implementation with the real flow's hardening is a separate, lower-priority cleanup.
- Did **not** attempt to verify real speech transcription accuracy in any environment — this requires physical microphone hardware and a human speaking, which no CI environment (headless or otherwise) can supply; this is a pre-existing, structural, already-documented limitation (`testing/interview-phase1-validation/06-known-limitations.md`), not something this phase could or should have tried to close. What this phase verifies is the JS lifecycle correctness around start/stop/error handling, which is what was actually broken.

### TESTS
- `yarn build` — passes clean, all routes generate successfully (re-verified after every commit).
- `yarn lint` — zero new errors/warnings in any of the 6 touched files; repo-wide lint output unchanged from the pre-existing 64-error/26-warning baseline.
- `yarn test:voice-lifecycle` (new) — 3/3 assertions pass against the fixed code; independently confirmed to **fail** against the pre-fix code via `git stash` (see COMPLETED above) — this is the phase's core verification evidence.
- `yarn test:e2e` (new, Playwright) — checked in and correct, but **not executable in this sandboxed session** due to a browser-to-localhost networking constraint of this specific cloud environment (documented in the test file and above); will run normally in a standard CI/dev environment.
- `yarn test:ats-engine` / `yarn test:gap-intelligence` / `yarn test:role-profile` / `yarn test:ai-routing` — all still passing (24/24, 12/12, 21/21, 8/8; unaffected, re-run for regression safety).

### KNOWN ISSUES
- System C's live voice room is genuinely unbuilt client-side (see DELIBERATELY NOT DONE). Tracked for Phase 9.
- `/mic-test` does not fully reproduce the real voice flow's hardening (see DELIBERATELY NOT DONE) — its own "if this page passes, /interview will work" claim is not fully accurate.
- `tests/e2e/voice-route-cleanup.spec.js` cannot be run inside this cloud session (environment networking constraint, not a test-authoring issue) — needs a standard CI/dev environment to execute. `scripts/verify-voice-lifecycle.mjs` is the evidence produced for this phase instead, and remains a valid regression test going forward in any environment.
- The 30-restart safety cap in continuous recognition is still a fixed value that could theoretically still be hit in an unusually long, pause-heavy answer even with the new error-surfacing fix — the fix makes the failure visible and recoverable (tap the mic again), not impossible.

### GIT COMMITS
- `be857a7` fix: stabilize useNovaVoice's return identity, fix VoiceRouteCleanup mic self-stop
- `ed83417` fix: fix watchdog leak, silent restart-cap failure, non-continuous error swallowing
- `ac8c5b6` fix: fix Nova silently skipping a spoken question on canSpeak hydration race
- `b0b4d1a` fix: correct misleading UI copy, stop redirecting into a dead-end 404
- `6f6a2c0` test: add Phase 8 audio-reliability regression tests

---

## Phase 9 — Video Interview (zero-cost presence mode)

**STATUS**: Complete for the scope explicitly chosen by the user (Option 1 — Zero-cost video presence mode, with the detailed production-quality spec given in full: presence UI, shared-engine architecture, anti-bias evaluation constraints, consent/privacy UX, future data-model shape, matching design language, and a testing checklist). No video is recorded, uploaded, or stored anywhere; zero new recurring infrastructure cost introduced.

### COMPLETED
- **Audit first**: confirmed via repo-wide search (`MediaRecorder|getDisplayMedia|video.*interview|webcam|face.*detection|appearance.*scor`) that zero video-capture/webcam/face-analysis code existed anywhere in `app/`, `packages/`, or `services/` before this phase — genuinely greenfield, unlike Phases 5-8. Re-read `app/(dashboard)/interview/page.jsx`'s full phase/state machine and `hooks/useNovaVoice.js` / `packages/voice/*` / `packages/ui/nova/NovaVoiceControls.jsx`'s provider-abstraction pattern (already deeply understood from Phase 8) to determine the additive, non-duplicating way to layer a camera/presence capability on top.
- **Shared-engine architecture, not a fourth system**: `services/interview/video-session-model.js` (new, pure, zero-`@/`-import, same discipline as `role-profile.js`) defines `INTERVIEW_MODES` (text/audio/video). `interview.service.js`'s `startSession()` accepts an optional `mode`, persists it as a plain additive label, and question generation / `evaluateAnswer` / `completeSession` are **completely unmodified** — video-mode sessions run through the exact same blueprint, question engine, and evaluation pipeline as text/audio, per the mandated `Text/Audio/Video → Common Evaluation` architecture diagram.
- **Zero-cost browser video provider**: `packages/video/{browser-video-provider,provider-factory,index}.js` mirror `packages/voice`'s established contract shape (`capabilities`/`isSupported`/`requestAccess`/`listDevices`/`stopStream`) plus `attachLevelMeter()` (a Web Audio `AnalyserNode` tap for the live mic-level indicator). **No `MediaRecorder` call exists anywhere in this package** — deliberately, since Phase 9 is presence-only.
- **`hooks/useNovaVideo.js`** — the React hook wrapping it, applying the exact memoization discipline Phase 8 established for `useNovaVoice` (return value memoized against its own state/callbacks) so consumers listing the whole object as a dependency don't see spurious churn. Tracks permission state (Permissions API where available, honestly `'unknown'` where not — never a fabricated guess), enumerated devices, the live preview stream, camera/mic on-off toggles, a 0-100 mic level, and `navigator.onLine` network status. Always stops every track on unmount/navigation/tab-close. This hook is **additive to, not a replacement for**, `useNovaVoice` — video-mode interviews still use `useNovaVoice` for speech-to-text/text-to-speech exactly as audio mode does; it only owns the camera/presence layer.
- **`packages/ui/nova/NovaVideoPresence.jsx`** — `VideoConsentGate` (explicit "Camera" + "Microphone" disclosure, states plainly nothing is recorded/uploaded/stored, with a "use audio only instead" fallback), `CameraPreviewTile` (mirrored self-view + mic-level bar + camera-off placeholder), `VideoControlsBar` (camera/mic toggles + device selects, reusing the existing `Select` components), `NetworkStatusChip`, `VideoCountdown`, `PauseResumeButton`, `VideoDiagnosticsNote` — styled entirely in the existing purple glass/rounded-2xl "interview room" language, not a generic video-call UI.
- **Wired into `app/(dashboard)/interview/page.jsx`** as a third, mutually-exclusive mode (`videoMode`) alongside the existing voice (default) and text modes: Setup gains a "Turn on camera" toggle + inline diagnostics; Welcome shows the consent gate before requesting access, then the live preview + device controls, then a 3-2-1 countdown before the live phase begins; Live shows a floating self-view tile, camera/mic toggle controls, a presentational answer timer, a network-status chip, and pause/continue (pausing stops mic capture, turns the camera off as a privacy default, and suppresses the existing auto-start-mic/auto-submit effects via a new `paused` guard added to both). Camera is stopped on complete/end-early/restart. Text and voice mode behavior is unchanged except for the added `paused` guard clauses — confirmed via a direct `eslint` diff against the pre-Phase-9 file (identical pre-existing 7 errors/2 warnings, zero new) and a full `yarn build` pass.
- **Video presence consent recorded, not guessed**: `POST /api/interview/:id/video-presence` (new route) calls `interviewIntelligenceService.recordVideoPresence()`, which persists only a small consent/capability record (`buildLivePresenceRecord()` — booleans + an ISO timestamp) on the existing session document, **after** the browser actually resolves permission — never at session-start time, never touching any media.
- **Future data model, documented not built**: `describeFutureVideoInterviewSessionShape()` returns the fully-fielded (but entirely null/false/`'not_applicable'`) shape a future phase would populate for real recording — consent, recording metadata, storage reference, retention policy, transcript, evaluation, deletion status — exactly the fields the user asked to future-proof, with `storage_reference.provider` left explicitly unset to make the "no paid storage" boundary asserted, not just implied.
- **Anti-bias guardrail made explicit in code, not just in a comment**: `FORBIDDEN_EVALUATION_SIGNALS` enumerates facial_analysis/appearance/attractiveness/race/ethnicity/gender/age/disability/religion/accent_penalty as a documented guard list. No evaluation code path was touched by this phase (evaluation still reads only transcript/answer text, exactly as before Phase 9), so there was nothing to retrofit — but the constant exists so any future caller has a single source of truth to check against.
- **Testing, run not just written**: `scripts/smoke-test-video-session-model.mjs` (18 assertions, pure data-model checks) and `scripts/verify-video-lifecycle.mjs` (19 assertions) — the latter mounts the REAL, unmodified `useNovaVideo` hook in jsdom with a controllable fake `navigator.mediaDevices`/`AudioContext`, exercising camera+mic granted, camera denied, both denied, camera/mic toggle (must not tear down the stream), device switching (must re-request with the new deviceId), network online→offline→online, and — the privacy-critical one — unmount stops every live track. **Proved this last assertion is genuinely discriminating**, not trivially passing: temporarily neutered the hook's unmount cleanup, confirmed the test failed, reverted, confirmed it passes again — the same rigor bar Phase 8 set. A real Playwright spec (`tests/e2e/video-presence.spec.js`) using Chromium's native `--use-fake-device-for-media-stream` flag is checked in for a normal CI/dev environment; it self-skips here (and anywhere without a Clerk testing token, since `/interview` is auth-protected and this repo has no test-auth bypass) rather than failing noisily or silently no-op'ing.

### DELIBERATELY NOT DONE
- **No recording, upload, or storage of any kind.** No `MediaRecorder`, no cloud video infrastructure, no third-party video platform, no media server — confirmed by code review and asserted at the browser-API level in the checked-in Playwright spec (`window.__mediaRecorderCalls` must stay `0`).
- **No facial/appearance/protected-characteristic analysis of any kind.** Evaluation was not touched — it still runs entirely on transcript/answer content through the exact same pipeline hardened in Phase 8. Nothing new reads video frames for scoring purposes; the camera feed only ever reaches a local `<video>` preview element and a `Web Audio` level meter, both of which discard their input continuously and store nothing.
- Did **not** touch System C (`services/interview-ai/*`/`services/voice/*`) — still feature-flagged off, still out of scope; video presence was added to System A (the live, most-used flagship) per the same scoping logic Phase 7 used.
- Did **not** implement `navigator.permissions.query`-based camera/mic status on browsers that don't support it (Safari/Firefox in some versions) — the hook honestly reports `'unknown'` there rather than guessing, consistent with never fabricating a permission state.
- Did **not** attempt to make the answer timer authoritative for scoring — it is presentational only (video mode UI), reusing the exact same `durationRef`-based WPM/pace calculation that already feeds evaluation, unchanged.
- Did **not** build a persisted `VideoInterviewSession` collection, storage provider, or recording pipeline — explicitly deferred to a future "Phase 9.5" per the user's own roadmap note, pending real usage/storage/privacy/retention/cost/security decisions.

### TESTS
- `yarn build` — passes clean, all routes generate successfully, `/interview` compiles at 24.3 kB.
- `yarn lint` — zero new errors/warnings in any touched or new file; repo-wide lint output unchanged from the pre-existing 64-error/26-warning baseline (independently confirmed by diffing eslint output against the pre-Phase-9 version of `app/(dashboard)/interview/page.jsx` — identical 7 errors/2 warnings, all pre-existing).
- `yarn test:video-session-model` (new) — 18/18 assertions pass.
- `yarn test:video-lifecycle` (new) — 19/19 assertions pass against the real `useNovaVideo` hook; the cleanup/privacy assertion independently confirmed discriminating via a deliberate temporary regression (see COMPLETED above).
- `yarn test:e2e` (Playwright, `video-presence.spec.js`) — checked in and correct, but self-skips in this sandbox (no Clerk testing token configured for the protected `/interview` route) and will run normally in a CI/dev environment with one configured.
- `yarn test:role-profile` / `test:ats-engine` / `test:gap-intelligence` / `test:ai-routing` / `test:voice-lifecycle` — all still passing (21/21, 24/24, 12/12, 8/8, 3/3; re-run for regression safety, none touched by this phase).

### KNOWN ISSUES
- `tests/e2e/video-presence.spec.js` cannot be run inside this cloud session or without a Clerk testing token — same class of environment/auth-scaffolding limitation as Phase 8's Playwright spec, not a test-authoring gap. `scripts/verify-video-lifecycle.mjs` is the evidence produced for this phase instead.
- Camera/mic permission state reads as `'unknown'` (rather than `'granted'`/`'denied'`) on browsers without Permissions API support for `'camera'`/`'microphone'` queries (some Safari/Firefox versions) until the user actually attempts `requestAccess()` — an honest limitation of the underlying browser API, not a bug to paper over.
- The future `VideoInterviewSession` shape is documented and unit-tested but has zero live callers by design — it exists purely so a future recording phase has a fixed target shape rather than an improvised one.

### GIT COMMITS
- `b26c948` feat: future-proof video interview data model
- `1613570` feat: wire mode + video presence consent into System A
- `38d97ad` feat: browser video presence provider + useNovaVideo hook
- `1cc3967` feat: NovaVideoPresence UI components
- `704d981` feat: wire video presence into the interview studio
- `e11599d` test: video lifecycle verification (real hook, faked hardware)

### BUNDLE UPDATED
`ncj-repo.bundle` refreshed to include all Phase 9 commits, `git bundle verify`-checked.

---

## Phase 10 — Adaptive Interviewing + Evaluation

**STATUS**: Complete for the scope the audit identified. Audited `evaluateAnswer`/`completeSession` (System A) and `saveAnswer`/`rubrics.js` (System B) before writing any code, per the standing discipline — the audit found two concrete, previously-unaddressed gaps rather than a vague "make it adaptive" mandate, and this phase closes exactly those two.

### COMPLETED
- **Audit first**: read System A's `evaluateAnswer`/`completeSession` (LLM-scored, no deterministic rubric) and System B's `saveAnswer` + `services/interview/rubrics.js` (deterministic, zero-LLM scoring — 9 evidence-based criteria: STAR method, communication, technical accuracy, completeness, confidence, structure, business impact, leadership, problem solving). Found: (1) both systems already resolve and persist a `role_profile` (seniority/role family) on every session, courtesy of Phase 7 — and neither evaluation path ever reads it back. A junior candidate and an executive candidate get scored against the identical bar. (2) Both systems generate all N questions upfront in one fixed batch and always ask them in that exact original order — no adaptation to how the candidate is actually performing mid-session.
- **`services/interview/adaptive-engine.js`** (new, pure, zero-`@/`-import, same discipline as `role-profile.js`) — two independent, deterministic capabilities:
  - `calibrateRubricWeights(baseWeights, seniorityLevel)` reweights System B's 9 existing rubric criteria by seniority (1 Entry .. 5 Executive) without touching how any individual criterion's evidence-based score is computed — it only changes which signals matter more for the overall score. Junior candidates aren't penalized for thin business-impact/leadership signal they haven't had the career runway to develop; senior/executive candidates are held to a higher bar on exactly those criteria. **Level 3 (Senior) is a deliberate no-op** — the weights come back byte-identical to the unmodified defaults, so there is zero behavior change for the level the original rubric was implicitly tuned for (and for any older session with no `role_profile` at all, which falls back to level 3).
  - `selectNextQuestionIndex(...)` picks which of the remaining, already-generated questions to ask next based on the last 1-2 answer scores (excelling → escalate to a harder remaining question, struggling → ease off to easier, steady → stay medium). Every generated question is still asked exactly once — only the ORDER adapts. No new AI call, no new question content, always terminates.
- **Wired into System B** (`intelligence.service.js`'s `saveAnswer`): rubric weights are now calibrated via `calibrateRubricWeights(baseWeights, s.role_profile?.seniority?.level)` before scoring, instead of always using the raw configured defaults.
- **Wired into System A** (`interview.service.js`'s `evaluateAnswer`): since System A has no deterministic rubric to reweight (its scores come from the LLM), the same intent is applied through prompt content instead — the session's already-resolved seniority/role-family context is now included so the model calibrates its scoring bar rather than applying one generic standard to every candidate. `evaluateAnswer` also now returns an additive `recommended_next_index`, computed purely from the session's own persisted answers/scores (no new client input needed) via `selectNextQuestionIndex`.
- **Wired into the live UI** (`app/(dashboard)/interview/page.jsx`): tracks `askedIndices` (which questions have been asked, in order) separately from `currentIdx` (which question is showing, which can now jump to any not-yet-asked index). `submitAnswer()` advances via the server's `recommended_next_index` when it is valid and not already asked, falling back to the exact pre-Phase-10 "first not-yet-asked index in original order" otherwise — so a missing/stale/invalid value can never repeat or skip a question. Progress bar and "Question N of M" labels now read the asked-count rather than the raw (no-longer-sequential) index.

### DELIBERATELY NOT DONE
- Did **not** touch question *generation* content, prompts, or schemas in either system — this phase only changes evaluation weighting/calibration and post-hoc ordering of already-generated questions.
- Did **not** apply seniority-calibrated weighting to System B's standalone `evaluateAnswer` (Part 3, used without a session context in some callers) — that function doesn't currently load a session object at all, and adding a mid-function fetch for a less-used, session-optional path was judged higher-risk than the value it would add right now. Flagged as a natural, low-cost follow-up whenever that path is revisited.
- Did **not** implement true real-time question REGENERATION (e.g., asking the AI to write a harder or easier question on the fly) — that would add a new AI call per question and a new cost/latency profile mid-interview. Adaptive ORDERING of the already-generated, already-paid-for batch was the scoped, zero-marginal-cost choice.
- Did **not** change the follow-up mechanism (asked once, only on a weak/needs-improvement primary verdict) — it is a separate, already-working adaptive behavior from Phase 7/pre-existing code, left untouched.
- Did **not** restructure System B's cursor-based sequential storage model (`s.cursor`) to support adaptive reordering server-side — System B's flow is architected around a persisted linear cursor rather than a client-driven index, and reworking that storage model was judged a bigger, separately-reviewable change than this phase's scope. System A (the live, most-used flagship, per the same scoping precedent Phase 7/9 used) got the full adaptive-ordering treatment; System B got the seniority-calibration half only.

### TESTS
- `yarn build` — passes clean, all routes generate successfully, `/interview` compiles without incident.
- `yarn lint` — zero new errors/warnings in any touched or new file; repo-wide lint output unchanged from the pre-existing 64-error/26-warning baseline (independently confirmed by diffing eslint output against the pre-Phase-10 version of `app/(dashboard)/interview/page.jsx` — identical 7 errors/2 warnings, all pre-existing).
- `yarn test:adaptive-engine` (new) — 37/37 assertions pass: Senior-level weights matching the unmodified defaults exactly (byte-for-byte no-op), junior/executive weights shifting sensibly in the correct direction and still summing to 1.0, an unrecognized seniority level falling back safely, next-question selection correctly escalating/easing/holding steady under excelling/struggling/steady/recovering score trajectories, never re-asking or inventing an out-of-range index, and terminating cleanly once every question is asked.
- `yarn test:role-profile` / `test:ats-engine` / `test:gap-intelligence` / `test:ai-routing` / `test:video-session-model` / `test:video-lifecycle` / `test:voice-lifecycle` — all still passing, re-run for regression safety, none touched by this phase.

### KNOWN ISSUES
- System B's standalone `evaluateAnswer` (session-optional path) still scores with un-calibrated default weights (see DELIBERATELY NOT DONE) — a real but small, clearly-scoped gap for a future pass.
- Adaptive reordering only exists in System A. System B's sessions still ask questions in original generated order (seniority-calibrated scoring still applies there, only the ordering half is System-A-only).
- Question difficulty labels (`easy`/`medium`/`hard` vs `beginner`/`intermediate`/`advanced` across the two systems) are handled by `selectNextQuestionIndex`'s internal rank map, but if a future question-generation change introduces a new difficulty label spelling, it will silently be treated as "medium" (rank 2) rather than erroring — a safe default, but worth knowing if question-selection ordering ever looks unexpectedly neutral.

### GIT COMMITS
- `355f535` feat: adaptive rubric weighting + question sequencing (pure engine + tests)
- `08f9188` feat: wire adaptive engine into System A + System B
- `de217e7` feat: adaptive question ordering in the live UI

### BUNDLE UPDATED
`ncj-repo.bundle` refreshed to include all Phase 10 commits, `git bundle verify`-checked.

---

## Phase 11 — Career Intelligence Integration / Nova (in progress, continued)

**Strategic change mid-phase**: the user has redefined the end state —
NotCookedJobs is leaving Emergent completely (target architecture:
`notcookedjobs.com` → independent hosting → the app → MongoDB/Clerk/OpenAI/
Gemini/Resend/Razorpay/job integrations directly, Emergent removed
entirely). This is now a strategic priority alongside Phase 11's Nova work,
not deferred to Phase 15. Emergent stays as the production fallback until
the independent system is built, tested, deployed, and proven — no DNS
change, no Emergent shutdown, until then. This section covers both the
original Phase 11 audit/Nova work and the new independent-hosting track,
reported in the newly-expanded format (now including an EMERGENT section).

```
PHASE: 11 — Career Intelligence Integration / Nova + Independent Hosting groundwork
STATUS: IN PROGRESS — Nova audit + 2 real gap closures shipped; hosting Dockerfile now proven; Emergent NOT touched
```

### PRODUCT
- Nova's recommendation engine (`services/nova/recommendation.engine.js`,
  `context.engine.js`) already does most of what §6-§11 of the mandate ask
  for: 12 deterministic, evidence-attributed rules (each `rec` carries a
  `sources: []` array naming the exact signals — resume/ats/interview/
  skills/activity — that produced it) over a single `contextEngine.gather()`
  that already unifies resume, ATS, applications, interview count/avg
  score, Studio sessions, skill gaps, preferences, and two composite
  `readiness.career` / `readiness.interview` scores. This is real,
  reusable machinery — Phase 11 built on it rather than starting a second
  recommendation system, per §6/§9.
- Closed the specific, named Phase 6 gap from §12 (item 1 of 2 — see
  KNOWN ISSUES for item 2): `/ats` had zero UI path to the Phase 6
  Resume Gap Intelligence service (`services/resume/gap-intelligence.service.js`)
  even though its API route (`POST /resume/gap-intelligence`) has existed
  and worked since Phase 6. Added a "Gap Intelligence" tab to the ATS
  workspace exposing the real 6-tier evidence classification
  (already_present / present_but_weak / other_experience_evidence /
  transferable / genuinely_missing / would_fabricate) with per-gap
  evidence and coaching notes, linking only to real existing actions
  (`/roadmap`, `/resume`) per §9 — no invented CTAs.
- Found (audit, not yet fixed) that Nova's `context.engine.js` only reads
  the `interview_sessions` collection (Systems A + B) via
  `repos.interview.findByUser` — System C's `mock_interview_sessions`
  collection has no registered repository in `repositories/index.js` at
  all, so any activity there is invisible to Nova. Deliberately **not**
  wired this phase: System C's sessions never receive a real score (the
  session-start code in `services/voice/realtime.service.js` always
  persists `score: null` and there is no client-side WebRTC to ever
  complete one), so folding raw System-C attempt counts into Nova's
  interview readiness score right now would inflate "practice" signal
  with sessions nobody actually completed. Documented as a Known Issue
  rather than papered over.
- **Closed Phase 6's second named gap (§12/§15 of the newest mandate) —
  Studio ↔ Master Resume/variant integration.** Audited
  `services/studio/studio.service.js`'s "Job-Specific Optimization" scene
  first: it only ever produced a JD-scored ATS report; its own UI copy
  already promised "a tailored variant" that no code ever created. Also
  found, by reading `services/resume/versions.service.js` closely, that
  "Accept"/"Edit" on `/ats` only ever change a `resume_versions` row's
  *status* — they never write back into `resumes.resume_text` — but every
  version row already stores a complete, standalone resume text (confirmed
  in `rewrite.service.js`'s three write paths), which is exactly what made
  a safe variant-creation flow possible without inventing new merge logic.
  Implemented the flow's last two steps end-to-end, reusing only existing
  services (no new AI prompt, no new resume-editing surface):
  `runJd` now also runs the same Gap Intelligence service the `/ats` tab
  uses (Job Intelligence), the existing `/ats` Preview/Accept/Edit/Reject
  flow is linked to rather than duplicated (Tailoring), and a new
  `StudioService.finalizeJobSpecificVariant()` takes a
  user-already-approved (`accepted`/`edited`, never a bare `proposed` AI
  draft) version and calls the existing Phase 6 `variantService.createVariant()`
  to persist it as a real, independent, provenance-tracked resume — then
  automatically re-scores it against the same JD via the existing ATS
  engine. The master resume is never touched; a variant always traces to
  its true master, never to another variant. New route:
  `POST /studio/session/:id/finalize-variant`.
- **Audited System C** (`services/interview-ai/*`, `services/voice/realtime.service.js`,
  `mock_interview_sessions`, `/mock-interview`), per the mandate's item 16.
  Findings: **visibility** — not linked from the main navigation
  (`packages/config/navigation.js` only lists `/interview`, i.e. System A);
  reachable only by direct URL. **Feature flag** — gated behind
  `VOICE_INTERVIEW_ENABLED` (defaults to `false` in `services/voice/voice.service.js`)
  plus a live `OPENAI_API_KEY`; disabled by default, not a live duplicate
  confusing real users. **Duplication** — yes, a fully disjoint third
  implementation (own collection, own services, own page), consistent with
  the standing Phase 7 finding of three uncoordinated interview systems.
  **Migration path** — no repository registered for `mock_interview_sessions`
  at all (see PRODUCT's Nova finding above); the long-term target remains
  the mandate's one-engine architecture (§19 prior mandate / §16 this one:
  Text/Audio/Video → one interview engine → one evaluation engine → Career
  Intelligence → Nova), but System C has zero working client today (no
  WebRTC implementation), so consolidating it now would mean building the
  missing client first — correctly out of scope for "no risky consolidation
  now." No code changed for System C this phase; audit only.

### ENGINEERING
- **STEP 1 — Nova/Career Intelligence audit** (read in full this phase,
  not assumed from prior sessions): `packages/ui/nova/*` (12 components:
  `NovaAssistant`, `TodayWithNova`, `RecommendationCard`+`RecommendationSource`,
  `CareerTimeline`, `GuidedTour`, `NovaVoiceControls`, `NovaVideoPresence`,
  `NovaEmptyState`/`NovaError`/`NovaErrorBoundary`/`NovaLoader`);
  `services/nova/*` (8 files: `recommendation.engine.js` 334 lines/12 rules,
  `context.engine.js` 163 lines, `daily-briefing.engine.js`,
  `coaching.engine.js`, `coach.service.js`, `timeline.engine.js`,
  `tone.engine.js`, `sanitize.js`); plus the adjacent
  `services/intelligence/*` (career-intelligence, career-roadmap,
  momentum, opportunity, success-probability, resume-review,
  cover-letter services) and `services/career/*`. Confirmed: Nova's
  architecture already matches the mandate's target shape (Candidate +
  Job + Resume + ATS + Interview + Application signals → one context →
  ranked, evidence-cited, action-linked recommendations) — this is
  refinement and gap-closing work, not new-system-building.
- **STEP 2 — GitHub sync**: re-verified fresh (not assumed from Phase 2):
  `git remote -v` is empty, no `.github/workflows` directory exists.
  Unchanged from Phase 2's finding — GitHub egress is blocked at the
  infrastructure level for this environment. No new information; the
  git-bundle backup protocol (§5/§39) continues.
- **STEP 3 — Production hosting**: `.emergent/emergent.yml` confirms this
  codebase's origin is the Emergent platform
  (`env_image_name: nextjs_mongo_shadcn_base_image_cloud_arm:release-07082026-2`).
  The live site at https://notcookedjobs.com is real and serving current
  content (verified by fetch — see SEO/MARKETING below), so **production
  hosting exists today, on Emergent's platform** — it is not hypothetical.
  **This session had a live Docker daemon for the first time**, so the
  Phase 4 independent `Dockerfile` was finally build- and run-tested
  end-to-end rather than left as documented-but-unverified. Full results in
  `INDEPENDENT_HOSTING_PLAN.md` (delivered with this report); summary: it
  builds and runs successfully after fixing one real bug this pass found —
  `output: 'standalone'`'s file tracer was silently dropping `pdfkit`'s
  font-metrics assets (used by every PDF export), which would have failed
  PDF exports in production without ever failing the build or the boot.
  Fixed in `next.config.js` (`outputFileTracingIncludes`), re-verified by
  rebuilding and re-running the container with zero errors. A second real
  finding (not a bug, a requirement): `next build` needs a syntactically
  valid Clerk publishable key, not an arbitrary placeholder, or the build
  fails during static prerendering — worth carrying into whatever CI
  pipeline gets built next.
- Added `app/(dashboard)/ats/page.jsx`'s Gap Intelligence tab (see
  PRODUCT above) — full detail in TESTS below.
- **STEP 4 (independent hosting, this message's priority) — evaluated
  hosting options** against the app's actual technical requirements
  (long-running Node process, ~45s AI-call timeouts already in the code,
  MongoDB/Clerk/OpenAI/Gemini/Resend/Razorpay over outbound HTTPS, the
  `canvas` native module's system-library needs). Recommendation
  documented in `INDEPENDENT_HOSTING_PLAN.md`: a small VPS or Render, both
  of which run the now-verified Dockerfile with zero re-architecture and no
  request-timeout risk; Vercel is not recommended as the primary path
  without either accepting a timeout risk on the longest AI calls or new
  work to move them to a queue. **No account created, no money spent, no
  provider chosen — this is a recommendation awaiting your approval**, per
  the cost-approval gate.

### DESIGN
- **STEP 6 — Figma / design system audit**: `SearchMcpRegistry` confirms a
  Figma MCP connector exists in the directory but is **not installed** for
  this account (`installState: not_installed`) — per §27, no Figma file
  was created or claimed. Produced `DESIGN_SYSTEM_AUDIT.md` instead: a
  foundations-level inventory (color tokens — full light+dark HSL table,
  radius scale, the `.glass`/`.glass-strong` glassmorphism recipe verbatim
  from `app/globals.css`, gradient-text utilities, font stack, custom
  breakpoints) sourced directly from `tailwind.config.js` and
  `app/globals.css`, never guessed. Explicitly scoped: this pass is
  foundations only — component inventory, page inventory, animation
  inventory, and asset inventory are named next steps, not silently
  skipped (see REMAINING).

### PRODUCTION
No production deployment made or changed this phase (no code was released
outside this local repo — see §0/§1: only a stable, preview-validated
milestone should reach production, and no Preview/Staging environment
exists yet to validate through — see next section). Production hosting
reality documented above (STEP 3) rather than assumed.

### SEO / MARKETING
- **STEP 5 — live site audit**: fetched https://notcookedjobs.com directly.
  Confirmed live and serving a coherent, on-brand homepage: title "Not
  Cooked Jobs — Your AI Career OS, powered by JobHunter AI", meta
  description present, "Enter the OS" CTAs to `/sign-up`, no pricing shown
  on the homepage itself. This directly satisfies the mandate's "never
  claim production is healthy without actually checking" requirement —
  it was checked, not assumed.
- Audited the SEO *architecture* from source rather than by scraping
  (direct fetches to `/robots.txt` and `/sitemap.xml` on the live domain
  were blocked by an unresolved fetch-permission gate in this environment
  after repeated attempts — documented as a tooling limitation, not a
  site problem, per the "don't rabbit-hole" discipline). Reading the
  actual server code instead: `app/robots.txt/route.js` is a real,
  carefully-commented dynamic handler using explicit `Allow` overrides
  for public SEO sections (`/resume-examples/`, `/interview-questions/`,
  `/career-roadmap/`, `/company/`, `/salary/`) against a broad dashboard
  `Disallow` list — correct use of Google's longest-prefix-wins rule.
  `app/sitemap.xml/route.js` dynamically enumerates URLs via
  `services/seo/seo.service.js`. A real self-audit already exists at
  `services/seo/audit.js` (18 checks, rendered at `/admin/seo`) — reused
  as evidence rather than re-invented, though several of its checks are
  code-intent assertions ("Canonical URLs on SEO pages: PASS") rather than
  live-measured facts; flagged below rather than repeated uncritically.
- **Two real findings, not yet fixed this phase**:
  1. `app/sitemap.xml/route.js` sets every URL's `<lastmod>` to
     `new Date().toISOString()` at request time — i.e. every page always
     reports "modified right now," regardless of whether it actually
     changed. This is a real, fixable freshness-signal inaccuracy that can
     reduce a search engine's trust in the sitemap's recrawl hints.
  2. `NEXT_PUBLIC_GSC_VERIFICATION` and (implied by `services/seo/audit.js`'s
     GA4 check) `NEXT_PUBLIC_GA_ID` are **not set** in `.env`. A second,
     independent Search Console verification path does exist regardless
     (`app/gsc-verify/route.js` serves a hardcoded verification file,
     specifically built to survive a missing `/public/` folder in
     `output: 'standalone'` deploys) — but no Search Console *property*
     has actually been claimed/verified from this environment, and no
     Analytics is wired up. Per §21: documented, not faked, and not
     re-asked about repeatedly.
- A `WebSearch` for `site:notcookedjobs.com` returned **zero results from
  the actual domain** (only unrelated Wikipedia pages about similarly-named
  sites). This is a signal worth recording as a rough, non-authoritative
  baseline data point for §24 — it is not Search Console data and should
  not be over-read, but it is consistent with a site that either has very
  limited current Google index coverage or is new enough not to be
  well-indexed yet. Real measurement requires an actual Search Console
  property, which is the STEP 4/STEP 5 blocker below.
- **STEP 4 — preview/staging mechanism**: no GitHub connection exists, so
  the preferred architecture (§3: `main` → production, `feature/*` /
  PRs → automatic preview URLs) cannot be provisioned from this
  environment today. Documented rather than worked around: the moment
  GitHub sync exists, the recommended path is a Git-integrated host
  (e.g. Vercel or Netlify — both have MCP connectors already present in
  the registry, `not_installed`) wired to branch/PR previews, with `main`
  gated to the current Emergent-hosted production. No new recurring paid
  infrastructure has been introduced or provisioned (§32) — this is a
  documented recommendation, not a purchase or a config change.

### FIGMA / DESIGN
See DESIGN above — `DESIGN_SYSTEM_AUDIT.md` delivered this phase,
foundations-level only.

### GITHUB
Unchanged from Phase 2 (re-verified fresh this phase — see ENGINEERING
STEP 2). Git bundle remains the sole backup mechanism; refreshed and
`git bundle verify`-checked with this phase's commits (see BUNDLE below).

### EMERGENT
**Not touched. Still the live, functioning production fallback — exactly
as required before an independent replacement is built and proven.**
Current, honestly-stated status against the new migration sequence:
```
CURRENT EMERGENT PRODUCTION           ✓ (confirmed live this phase, unchanged)
BUILD INDEPENDENT SYSTEM              ~ (Dockerfile now proven — builds + boots + serves pages; not yet deployed anywhere)
TEST                                  ~ (container smoke-tested locally this phase; no MongoDB/Clerk/AI integration test run against it yet)
DEPLOY INDEPENDENT PRODUCTION         ✗ (no hosting account exists — awaiting your choice, see STEP 4 above)
CONNECT notcookedjobs.com             ✗ (no DNS change made or proposed)
FULL PRODUCTION ACCEPTANCE TEST       ✗
CONFIRM STABLE                        ✗
REMOVE EMERGENT                       ✗ (not eligible until every step above is ✓, per the Emergent Final Removal Gate)
```
No Emergent-specific code was touched, removed, or flagged for removal
this phase (§12's cleanup step only applies after cutover, per the
mandate). `.emergent/emergent.yml` remains present and untouched.

### KNOWN ISSUES
- Phase 6's second named gap (Studio's Job-Specific Optimization
  integration with Master Resume/variants) is now **closed** this phase
  (see PRODUCT above) — removed from this list.
- System C (`mock_interview_sessions`) has no registered repository and is
  invisible to Nova's context engine (see PRODUCT above) — deliberately
  not wired this phase because System C sessions carry no real completion
  signal yet (score always null, no working client). Real fix requires
  either completing System C's WebRTC client first, or explicitly
  surfacing "attempted but not completed" as its own signal rather than
  conflating it with real practice — a design decision, not just a wiring
  one, and out of scope for this pass.
- Sitemap `<lastmod>` is always "now" rather than a real per-page
  modification date (SEO/MARKETING above) — not fixed this phase.
- `NEXT_PUBLIC_GSC_VERIFICATION` / `NEXT_PUBLIC_GA_ID` unset — Search
  Console property and Analytics are not actually connected, independent
  of the code paths that exist for them (SEO/MARKETING above).
- `services/seo/audit.js`'s self-audit mixes live checks (URL counts,
  env-var presence) with hardcoded "PASS" assertions about code intent
  (e.g. canonical tags) that are not actually re-verified against live
  HTML. Worth tightening in a future pass so the audit can't silently
  drift from reality if the underlying code changes.
- All 7 known issues carried since Phase 1/2 remain open and are not
  reproduced again here for length — see the Phase 2 section below for
  the authoritative list; none were touched this phase.
- Direct `WebFetch` to `https://notcookedjobs.com/robots.txt`, `/sitemap.xml`,
  and `/pricing` failed repeatedly with an unresolved fetch-permission gate
  in this environment (homepage fetch succeeded; these did not). Worked
  around for robots/sitemap by auditing the equivalent server-side source
  directly instead — arguably more rigorous (ground truth vs. rendered
  output) but the live *served* bytes were not independently confirmed
  byte-for-byte this phase, and `/pricing` was not audited at all.
- The independent Docker image was smoke-tested with placeholder Clerk keys
  and no real MongoDB — it boots and serves pages, but no test yet exercises
  a real database connection, a real Clerk session, or a real AI call
  against the independent image. That is the next, more meaningful test
  before any deployment.

### GIT COMMITS
- `c206def` fix(hosting): include pdfkit standard-fonts in standalone build output
- `68ab82c` Phase 11: add variant-eligibility gate + regression test for Studio finalize-variant
- `d198644` Phase 11: close Studio ↔ Master Resume gap — job-specific resume + ATS re-score
- `5dc8dee` Phase 11: wire job-specific resume creation into the Studio JD scene
- (earlier this phase) `e288ac7`, `bc64c09` — Gap Intelligence UI contract + `/ats` wiring

### HOSTING DECISION PASS (this session, no code changes)

The user asked for the independent-hosting recommendation to be revised
using an actual external price/reliability comparison, with a specific new
priority order (cost first, no Emergent dependency, Docker, resources,
long-running process, no serverless timeouts, HTTPS, restart/recovery,
scaling, minimal recurring cost, no unnecessary managed services), Hetzner
Cloud as the primary candidate, and an explicit hard gate: no account, no
payment method, no server, no DNS change, no deployment until a fully
specified report is presented and approved. Full detail lives in
`INDEPENDENT_HOSTING_PLAN.md`'s new "REVISED — Hetzner-primary
recommendation" section; summary here:

- Re-confirmed (fresh grep, not reused) that `EMERGENT_LLM_KEY` has zero
  references in `services/`/`app/` — AI-provider independence from
  Emergent is real, current code, not aspirational documentation.
- Gathered real, sourced Hetzner pricing/specs, including a materially
  important recent change: Hetzner raised CPX-line prices ~145-250% and
  CX-line prices ~30-38% on 15 June 2026. Post-adjustment, the
  Singapore-capable CPX line now costs roughly 3.5-4x the equivalent
  Europe-only CX line, which sharpens the cost-vs-India-latency tradeoff
  considerably versus a few months ago.
- Recommendation: **CX33 (4 vCPU / 8 GB / 80 GB NVMe, €8.49/mo,
  Falkenstein/Nuremberg, Germany)** as the primary server — cheap, but with
  enough RAM headroom to not be crash-prone under the app's real workload
  (native `canvas` PDF parsing, `@react-pdf/renderer` PDF generation, AI
  calls with timeouts up to 45s). CPX22/CPX32 (Singapore) documented as the
  lower-latency, ~4x-costlier alternative if India latency is prioritized
  over the stated cost-first ordering.
- India latency: presented real, cited Zenlayer figures (Mumbai↔Singapore
  ≈55ms, Mumbai↔Frankfurt ≈154ms) and explicitly stated that no latency
  could be measured from this sandboxed session itself (its network path
  doesn't originate in India and runs through Anthropic's own proxy) rather
  than inventing a number.
- MongoDB provenance: **not resolved, and explicitly not guessed.** The dev
  checkout's `.env`/`docker-compose.yml` point at a local Mongo, telling us
  nothing about production; `ops/runbook.md` references Atlas but is
  independently proven wrong about at least one other load-bearing fact
  (`EMERGENT_LLM_KEY`), so it isn't treated as reliable evidence. This is
  now the primary blocking question for the user before any migration step.
- Confirmed at the code level (`middleware.js` + `app/api/[[...path]]/
  route.js`) that `GET /api/health` is already reachable without Clerk
  auth and performs no DB/AI calls — satisfies the health-check requirement
  with zero new code.
- Docker re-verification against a real local MongoDB was attempted but
  blocked by a transient sandbox proxy issue reaching `registry.yarnpkg.com`
  (unrelated to any code change — Dockerfile/next.config.js/package.json/
  yarn.lock are unchanged since the prior pass's fully successful build);
  documented honestly as incomplete rather than re-asserted without
  evidence.
- Wrote the security/HTTPS(Caddy)/process-recovery/backup/deployment-
  script/rollback/preview design (all design only, nothing applied to a
  real server, because no server exists yet) and a Hetzner-vs-Render
  comparison table.
- **No Hetzner account, no Render account, no payment method, no server,
  no DNS change, no production deployment.** Per the hard gate, this pass
  ends with the report delivered to the user and stops for approval.

### MIGRATION-PREP PASS (this session, continuing the hosting-decision pass)

User approved the direction toward Hetzner CX33/Frankfurt but explicitly
withheld approval to create any account, spend money, change DNS, migrate
MongoDB, or touch Emergent — and asked for a controlled-stages migration
prep instead: resolve MongoDB provenance, map every Emergent dependency
(not just AI), inventory every production env var, audit the live site
read-only as a migration reference, and produce a cutover checklist. Full
detail in four new documents; summary here:

- **`EMERGENT_DEPENDENCY_AUDIT.md`** — MongoDB provenance investigated
  against every legitimate source available (dev `.env`/compose, `.emergent/
  emergent.yml`, `ops/runbook.md`, `docs/DEPLOYMENT.md`, `docs/launch/
  LAUNCH_CHECKLIST.md`, the earlier `NOTCOOKEDJOBS_MIGRATION_BASELINE.md`
  audit); result is honestly **UNKNOWN** — every "Atlas" reference found is
  a recommendation for whoever deploys, not a confirmed statement about
  what's actually live. Also built a full Emergent-service dependency
  table covering hosting, MongoDB, file storage, scheduled jobs, email,
  auth, secrets, proxy, and DNS — found two things not previously flagged:
  (1) **production secrets currently live inside Emergent's own auto-
  injection mechanism** (`docs/ENV_VARIABLES.md`: "On Emergent deployment,
  `.env` is injected automatically") — a real, current Emergent dependency
  independent of MongoDB, and (2) a live DNS lookup (name resolution only,
  not a content fetch) shows `notcookedjobs.com` currently resolving to
  Cloudflare anycast IPs, meaning Cloudflare proxies the edge today and the
  true origin behind it can't be confirmed from outside.
- **`PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`** — a code-verified (not
  docs-copied) inventory of every `process.env.X`/`process.env[X]`
  reference across the app, including two vars accessed via computed
  property lookup that a naive grep would miss (`GEMINI_API_KEY` et al.).
  Found that `RESEND_API_KEY`/`RESEND_FROM_EMAIL` and the Turnstile keys
  are documented as required but have **no working implementation in code
  at all** (Resend: one health-check flag, no `resend` package, no send
  path anywhere; Turnstile: zero references) — flagged to the user as a
  product gap, not a migration blocker either way.
- **`PRODUCTION_LIVE_SITE_AUDIT.md`** — read-only check of the actual live
  `notcookedjobs.com`: homepage, robots.txt (cross-checked byte-for-byte
  against `middleware.js`'s protected-route list — matches exactly),
  sitemap.xml (confirms the `<lastmod>` bug is still live in production,
  ~800+ URLs, all identical timestamps), and the pricing page (confirms all
  paid tiers are "Coming Soon" — Razorpay is very likely not processing
  live transactions today, which lowers that item's real cutover risk).
  Explicitly did **not** test signup/login/logout or any authenticated
  product surface — creating a real account without the user's permission
  isn't something this session will do unilaterally, and that gap is
  reported as the single biggest open item in migration readiness, bigger
  than the hosting choice itself.
- **`PRODUCTION_CUTOVER_CHECKLIST.md`** — the full INFRASTRUCTURE/DATA/
  AUTH/SECRETS/AI/PRODUCT/BUSINESS/SEO/QUALITY checklist requested, plus a
  concrete (not just documented) rollback design: a new image is built and
  health-checked/smoke-tested on an internal port *before* traffic is ever
  switched to it, so a failed deploy is discarded without production ever
  serving it, and rollback after a bad switch is `docker compose up -d`
  against the previous (still-on-disk) image tag.
- **`INDEPENDENT_HOSTING_PLAN.md`** §11 (Preview) revised per the user's
  explicit reprioritization: Render's free tier (fully separate
  infrastructure) is now the first choice for previews, a temporary small
  Hetzner instance is second, GitHub-native preview is third (still
  blocked), and the same-VPS second-container approach from the prior pass
  is now the last resort rather than the default.
- **GitHub re-checked**: the situation has changed since the last check —
  `api.github.com` is now reachable at the network level (previously a
  hard block), but this session's actual repository access is gated by a
  connector/permission mechanism (`add_repo`) that isn't exposed as a
  callable tool in this session type. Not re-attempted repeatedly per the
  standing "don't waste repeated attempts" guidance; local git + bundle
  remains the source of truth.
- Per item 17's explicit scope ("do this exact sequence... then STOP"),
  SEO/Marketing/Figma work was **not** touched this pass beyond what the
  live-site audit incidentally confirmed (the still-live sitemap bug) —
  those continue as standing workstreams, unchanged.
- **No Hetzner account, no Render account, no payment method, no server,
  no DNS change, no MongoDB migration, no Emergent change.** Hard gate
  honored throughout.

### OPERATING-MODEL CHANGE + FIRST PRODUCT PASS (this session)

User explicitly changed the operating model: migration unknowns (MongoDB,
production secrets, GitHub access, DNS, Hetzner provisioning) block only
the final production cutover, never product/SEO/design/QA work. Instructed
parallel workstreams (Product / Infrastructure / SEO / Marketing / Design /
QA / GitHub-release), and asked first for two product-truth documents, then
real, safe, code-level improvements — not more migration paperwork.

- **`NOTCOOKEDJOBS_PRODUCT_MASTER_MAP.md`** — the full requested user
  journey (visitor → homepage → ... → next best action), each stage
  honestly marked CURRENT/PARTIALLY COMPLETE/MISSING/BROKEN/PLANNED from
  direct code reading, not from prior claims. Key findings: onboarding
  (`BootSequence.jsx`) is a narration-only feature tour with zero data
  capture, not a functional onboarding wizard; there's no dedicated
  career-profile page; the three parallel interview backends (documented in
  earlier phases) don't share session state; the interview-outcome →
  future-recommendation feedback loop isn't confirmed closed.
- **`NOTCOOKEDJOBS_PRODUCT_STATUS.md`** — the full module-by-module table
  requested (Homepage through Marketing), each with current state, quality,
  what's missing, and a next action.
- **Top improvements identified and actually implemented this pass** (real
  code, not just findings):
  1. **Sitemap `<lastmod>` was fabricated for every one of ~800+ URLs**
     (confirmed live in production this session, and previously flagged in
     an earlier phase) — every URL got `new Date().toISOString()` computed
     fresh per request, regardless of real content age. Fixed: `seo_pages`
     already stores a real `updatedAt` per generated page; added
     `SeoPageMongoRepository.listLastmods()` + `seoService.lastmodMap()`
     (fails soft to an empty map if Mongo is briefly unreachable — verified
     live, see below) and rewrote `app/sitemap.xml/route.js` to use the
     real timestamp per URL and **omit `<lastmod>` entirely** for any URL
     with no real record, rather than inventing one. New pure smoke test:
     `scripts/smoke-test-sitemap-lastmod.mjs` (13/13 passing).
  2. **Two dead internal SEO links** — `services/seo/taxonomy.js`'s
     `getRelatedPages()` linked "AI Career Coach" to `/coach` on both the
     interview-questions and company page templates, but no `/coach` page
     route exists anywhere in the app (confirmed by a full route-tree
     listing) — a real 404 baked into ~200+ generated pages. Fixed: both
     now point at `/dashboard`, where the Nova/Coach chat widget
     (`NovaAssistant.jsx`) actually renders, confirmed via
     `packages/ui/layout/Shell.jsx`.
  3. **Nova was recommending the wrong interview system** — `services/nova/
     recommendation.engine.js`'s three interview-practice CTAs
     ("Practice interview," "Rehearse again," "Rehearse now") all pointed
     at `/mock-interview` (System C: flag-gated off by default, no
     client-side voice UI at all, per the page's own code comment), while
     the exact signal that decides whether these rules fire —
     `ctx.interviews` — comes from `repos.interview.findByUser()`, which
     reads `interview_sessions`, i.e. **System A's data, served at
     `/interview`**. A user following Nova's own advice would land on the
     one system Nova wasn't even measuring. Fixed all three CTAs to point
     at `/interview`, and the "Review last session" secondary CTA to the
     real `/interview/history` page. New pure smoke test:
     `scripts/smoke-test-nova-interview-routing.mjs` (8/8 passing),
     including a global sweep confirming no recommendation anywhere in the
     engine still routes to `/mock-interview`.
- **Verification actually performed, not just claimed**: all 10 existing +
  new smoke-test suites pass; `yarn build` succeeds end-to-end twice (clean
  after the fixes, and again after the full second edit pass) — 30+ routes,
  zero errors, ~86-89s each time. Attempted a real visual screenshot pass
  (build → run → Playwright) per the user's explicit item 5 requirement:
  the server boots and serves real content (raw SSR HTML of the homepage
  confirmed to contain the actual production copy), but full pixel
  screenshots hit a real, honestly-reported limitation — this checkout has
  no live Clerk keys, and Clerk's client SDK rejects even a syntactically-
  valid placeholder key at runtime (`host_invalid`), which currently
  replaces the whole page with a raw JSON error rather than degrading
  gracefully. Also live-verified the sitemap's "never fabricate, fail soft"
  behavior directly: with no Mongo reachable in this sandbox, `curl`
  against a running local build returned HTTP 200 with 1413 real `<url>`
  entries and correctly **zero** `<lastmod>` tags — not a crash, not a
  fabricated date.
- **No account created, no payment method, no server, no DNS change, no
  MongoDB touched, no Emergent change** — none of this pass's work needed
  any of that, consistent with the new operating model.

### BUNDLE
`ncj-repo.bundle` refreshed to include every commit above, `git bundle
verify`-checked. See the delivery note accompanying this file.

### REMAINING (this phase, to close Phase 11 fully)
- Unify `readiness.career` / `readiness.interview` (currently in
  `context.engine.js`) with the ATS/interview/resume-specific readiness
  language already shown elsewhere in the product, per §14 of the newest
  mandate — an explainability pass (show the *inputs* to each composite
  score, not just the number), not a rescoring.
- Decide and implement how (or whether) System C's attempts should surface
  in Nova without misrepresenting completion (see KNOWN ISSUES).
- Component/page/animation/asset inventory for `DESIGN_SYSTEM_AUDIT.md`
  (currently foundations-only).
- Fix sitemap `<lastmod>` to reflect real per-page modification times.
- Decide on an independent hosting provider (`INDEPENDENT_HOSTING_PLAN.md`
  has a recommendation awaiting approval) and, once chosen, run the
  Docker image against a real MongoDB + real Clerk test instance before
  considering any deployment.

### NEXT
Continue Phase 11's remaining Nova/readiness work while advancing the
independent-hosting track in parallel (per the new mandate, these are no
longer sequential): once a hosting provider is approved, deploy the
verified image there as a non-public preview first, connect it to a real
(non-production) MongoDB and Clerk test instance, and run it through real
traffic before it is anywhere near `notcookedjobs.com` or Emergent removal.
Then proceed toward Phase 12 (Application Intelligence) per the master
roadmap, continuing the standing cross-cutting workstreams (GitHub sync
attempts, SEO/Marketing, Figma/Design, Performance, Security, Analytics)
rather than deferring them to a later phase block.

---

## Phase 6 — Resume Intelligence

**STATUS**: Complete for the scope defined below. Audited the existing resume/rewrite/versions subsystem in full before building anything — found real, reusable Preview/Accept/Reject machinery already shipped (just missing Edit), and built Phase 6's new pieces on top of it rather than replacing it.

### COMPLETED
- **Audit first**: read every file under `services/resume/*`, the version/diff services, every resume-related API route, and the `/ats` + `/resume` frontend flows before writing any code. Key findings that shaped the design: a real, wired Preview/Accept/Reject flow already existed on `/ats` (just missing Edit); `resume_versions`' own header comment already said "rewrite / edit / restore" even though edit was never implemented; there was no Master Resume or variant concept anywhere in the schema; anti-fabrication prompt language ("never invent facts") was already pervasive but always a blanket instruction, never a structured per-gap decision.
- **Resume Gap Intelligence (6-tier evidence classification)** — the central ask: `already_present` / `present_but_weak` / `other_experience_evidence` / `transferable` / `genuinely_missing` / `would_fabricate`. Deterministic first: 4 of the 6 tiers come straight from Phase 5's `analyzeSkills` tiers plus the existing (previously-unused-downstream) embedding-based semantic skill matcher. Only the final honesty judgment (genuinely_missing vs. would_fabricate) goes to the AI, via one batched call grounded in the actual resume text — and it defaults to the safer `genuinely_missing` if the AI is unavailable, never to "safe to fabricate." New route: `POST /resume/gap-intelligence`, gated behind the existing `skill_gap_analysis` feature code (already provisioned on every plan — reused rather than adding a new entitlement).
- **Master Resume + job-specific variants** — additive-only schema fields (`is_master`, `variant_of`, `provenance`) on the existing `resumes` collection, no migration needed (a lazy `getMaster()` election handles existing users). A variant is a real, independent resume document linked back to its master — never a diff or pointer — so it can be scored/rewritten/exported like any other resume. The master is never mutated by variant creation.
- **The missing "Edit" step** — `versionsService.edit()` lets a user modify an AI proposal before it's saved (previously: accept verbatim or reject outright were the only options). Wired into the existing ATS Preview modal with a genuinely additive UI change (an Edit button + textarea in the same Dialog, no redesign).
- **Fabrication guardrail wired into the rewrite engine** — `rewriteBullet`/`rewriteSection`/`applyRecommendation` now accept an optional `gapContext`. A `would_fabricate` tier is refused deterministically *before* the LLM is ever called (the guardrail doesn't depend on the model policing itself); `transferable`/`other_experience_evidence` tiers get their evidence injected so the model frames the gap honestly instead of guessing.
- Found and fixed a real consumer bug the new `edited` version status would otherwise have silently broken: `services/career/dashboard.service.js`'s accepted-rewrites query only matched `status: 'accepted'` — updated to include `edited` too.

### DELIBERATELY NOT DONE
- Did **not** wire `gapContext` into the `/ats` page's Preview flow yet (it's plumbed end-to-end in the backend and callable, but the frontend doesn't yet fetch gap-intelligence data and pass it into a Preview request) — the Preview modal itself works exactly as before for every existing recommendation type. Wiring the frontend to actually call `/resume/gap-intelligence` and surface the 6 tiers visually is a real next increment, intentionally left for when Phase 6's UI gets a dedicated pass rather than folding it into this backend-first phase.
- Did **not** touch the Studio's "Job-Specific Optimization" step or its "tailored resume variant" UI copy to actually use the new variant system — that mismatch (real UI copy, aspirational implementation) is now documented rather than silently left; reconciling it is Studio UI work, not core Resume Intelligence.
- Did **not** add a distinct `resume_gap_intelligence`/`resume_variants` entitlement — deliberately reused the existing, already-provisioned `skill_gap_analysis` code for gating rather than touching `feature.registry.js`/`plan.registry.js` (marked "user-approved, do not rename without a migration"), since changing entitlements/pricing surface felt like it warranted a narrower, explicit decision than an autonomous phase should make on its own.
- Did **not** build the full Master-Resume-picker UI (letting a user browse/switch which resume is their master, or trigger variant creation from the UI) — the backend (`getMaster`, `promoteToMaster`, `createVariant`, `listVariants`) is complete and API-callable; the picker UI is left for the same future UI pass as the gap-intelligence frontend wiring above.

### TESTS
- `yarn build` — passes clean, all routes generate successfully (re-verified after every commit, 6 commits total this phase).
- `yarn lint` — clean on every touched file; repo-wide lint output unchanged from the pre-existing 64-error/26-warning baseline (nothing new, including the additive ATS-page UI change).
- `yarn test:gap-intelligence` (new) — 12/12 assertions pass, covering the deterministic tiering merge (the AI-dependent fabrication-risk judgment and the full DB-backed `analyze()` orchestration aren't smoke-testable without live keys/Mongo, same accepted limitation as `narrator.js` and `generateCoverLetter` since Phase 3/5).
- `yarn test:ats-engine` / `yarn test:ai-routing` — still 24/24 and 8/8 (unaffected, re-run for regression safety).

### GIT COMMITS
- `186027c` feat: add Resume Gap Intelligence — 6-tier evidence classification
- `fb83c59` feat: add Master Resume + job-specific variants
- `10695d5` feat: add the "Edit" step to resume version Preview/Accept/Edit/Reject
- `74774d1` fix: ground resume rewrites in gap-intelligence evidence, refuse would_fabricate
- `8c49759` feat: wire the Edit step into the existing ATS Preview modal
- `84ed92f` test: add gap-intelligence smoke test for Phase 6

---

## Phase 5 — ATS Precision

**STATUS**: Complete for the scope defined below. Audited the existing engine in full before changing anything (see below), enhanced rather than rewrote it.

### COMPLETED
- **Audit first** (per explicit instruction): read every file in `services/ats/*` and `services/ats/engine/*` (~1,640 lines) plus every call site (12+ across `services/`, `app/api/`) before making any change. Confirmed the engine's existing 13 analyzers were already deterministic, evidence-backed, and admin-weight-configurable — genuinely one of the strongest parts of the product, exactly as Phase 1 found. Also specifically checked for a hardcoded "Customer Success" bias the mandate worried about: found none in the scoring engine — the one hit was a single role-family alias among ten in an unrelated, optional semantic role-matching helper.
- **Fixed a real bug**: `parseJobDescription`'s required/preferred-skill hint extraction only ever captured the same line as the "Required Qualifications:" / "Preferred:" header — for the overwhelmingly common JD shape where the actual list follows on subsequent lines, it silently captured nothing. This made the already-extracted `required_hint`/`preferred_hint` fields dead code (extracted, stored, never consumed). Fixed and verified with a before/after test.
- **Required-vs-preferred skill weighting**: now that the hint extraction actually works, every JD skill is tiered `required` / `preferred` / `unspecified`, and "critical missing" now means "the JD explicitly requires this," not just "belongs to a high-value category."
- **Tiered skill-gap classification** (the master command's central ATS ask): replaced the flat present/absent boolean with `matched_strong` (evidenced 2+ times) / `matched_weak` (mentioned once) / `transferable` (not named, but the resume has other skills in the same category — a deterministic proxy for "other-experience-evidence") / `genuinely_missing` (no evidence at all). Explicitly did NOT attempt a "would-fabricate" tier inside ATS — that requires generating and vetting actual resume content, which is Resume Intelligence's job (Phase 6, next), not ATS scoring's. All existing API field shapes (`matched`, `missing`, `transferable`, `critical_missing`, `emerging`, `recommended`) kept as plain string arrays for backward compatibility with `app/(dashboard)/ats/page.jsx` and `studio.service.js`, which render/consume them directly — new tiers are additive fields only.
- **Two new analyzers** for dimensions the audit found completely absent or buried: `analyzeResponsibilities` (JD "Responsibilities" section vs. resume bullets, via token overlap — did not exist at all before) and `analyzeSeniorityAlignment` (promoted out of being a buried sub-signal inside Experience into its own explainable dimension, comparing candidate's inferred seniority level against the JD's). 13 analyzers → 15.
- **Rewrote the Industry Relevance analyzer**: was a duplicate of the keyword-overlap analyzer with no actual industry concept. Now classifies the JD against 10 broad, role-agnostic industry vocabularies and scores whether the resume speaks that industry's language, falling back to the old behavior only when the JD doesn't clearly read as any specific industry.
- **Fixed an AI-observability gap**: the narrator's LLM call was hitting the provider directly with no `operation`/`userId`, meaning it silently used the cheap default model instead of the `ATS_REASONING` heavy-model routing Phase 3 already built for it, and was invisible to AI usage/cost tracking. Now routed through `aiService.providerFor(AI_OPERATIONS.ATS_REASONING)` with `userId` threaded through.
- Bumped `ENGINE_VERSION` to 3.2.0.0 (cache-busting, since scoring logic changed) with a full changelog entry.

### DELIBERATELY NOT DONE
- Did **not** touch `services/ats/semantic.service.js` (the embedding-based layer) or the 30%-weight semantic blend in `ats.service.js` — audited, found sound, and out of this phase's scope (enhance the deterministic engine; the semantic layer already exists and works).
- Did **not** build the "would-fabricate" gap-closing judgment or any Preview/Accept/Edit/Reject UI — that's explicitly Resume Intelligence's job (Phase 6), which needs to generate and vet actual rewritten content; ATS's job is producing accurate evidence tiers for Phase 6 to consume, which is what this phase delivers.
- Did **not** touch `app/(dashboard)/ats/page.jsx` to surface the 2 new dimensions or the new skill tiers visually — per the standing "preserve UI, don't redesign for intelligence changes" instruction, and because none of the shape changes required it (all backward-compatible). Surfacing these in the UI is left for a future phase that touches ATS UI directly.
- Did **not** rebalance `DEFAULT_WEIGHTS` to sum to exactly 1.0 — nudged other weights down slightly for admin-panel readability, but the aggregator already self-normalizes by effective-weight sum regardless, so this was never load-bearing.

### TESTS
- `yarn build` — passes clean, all routes generate successfully (re-verified after every commit).
- `yarn lint` — clean on `services/ats/` and the new test script (0 errors/warnings); repo-wide lint output unchanged from the pre-existing 64-error/26-warning baseline (nothing new introduced).
- `yarn test:ats-engine` (new) — 24/24 assertions pass, covering the hint-extraction bug fix/regression, skill tiering (all 4 buckets), both new analyzers, and the industry classifier including its fallback path.
- `yarn test:ai-routing` — still 8/8 (unaffected, re-run for regression safety).

### GIT COMMITS
- `9e344eb` fix: JD required/preferred/responsibilities hint extraction only captured the header line
- `04d6429` feat: tiered skill-gap classification, responsibilities & seniority analyzers, real industry classifier
- `163b30b` fix: route ATS narrator LLM call through AI_OPERATIONS.ATS_REASONING
- `53ab624` test: add ATS engine smoke test for Phase 5 scoring changes

---

## Phase 4 — Independent Deployment / Infrastructure

**STATUS**: Complete for the scope defined below (architecture + artifacts). Docker build not live-tested (no daemon available this session) — flagged as an open verification item.

### COMPLETED
- Evaluated serverless vs. long-running container against the app's actual requirements (AI call duration up to 60s, the `canvas` native module's system-library needs, audio/video upload handling, persistent MongoDB connections, explicit cost/simplicity priority) — full table in `docs/INDEPENDENT_DEPLOYMENT.md`. Concluded: one long-running Node container using the pre-existing `output: 'standalone'` build, not a microservices/Kubernetes stack.
- Added `Dockerfile` (multi-stage, installs the cairo/pango system libraries `canvas` needs — the exact gap Phase 1 flagged), `.dockerignore` (verified by grep which directories are actually imported by app code before excluding any — caught and avoided a real bug: `content/*.js` looks like docs but is live application data), and `docker-compose.yml` for local dev.
- Updated `docs/DEPLOYMENT.md` to point at the new doc while leaving every Emergent instruction untouched, relabeled "current rollback environment."
- Shortlisted (not provisioned) hosting platforms that fit the container shape: Railway, Render, Fly.io, or a small VPS.

### DELIBERATELY NOT DONE
- No platform was chosen or provisioned, no account created, no cost incurred, no DNS touched. Phase 15 territory, explicit approval required.
- Docker build not verified against a live daemon — this sandbox has the Docker client but no daemon socket. **Real open item**: run `docker build .` in an environment with a daemon before trusting this image.

### TESTS
- `yarn build` still passes clean (153/153 routes) — these changes don't touch application code.
- Docker build itself: **not tested**, see above.

### GIT COMMITS
- `ec92690` feat: add independent deployment architecture (Dockerfile, compose, no cutover)

---

## Phase 3 — Independent AI Provider Architecture

**STATUS**: Complete for the scope defined below.

### COMPLETED
- Audited the existing AI layer before changing anything: provider registry, `BaseAIProvider`, OpenAI/Gemini provider classes, and a shared `AIService` used by ~10 feature services — architecture was already sound. Grepped every AI call site in the codebase (~30) and confirmed **none** ever passed an explicit model override, no timeout, no retry, and no schema validation existed anywhere; also confirmed (grep) no OpenAI/Gemini key is ever exposed via a `NEXT_PUBLIC_*` var.
- Added `services/ai/task-routing.js`: maps named AI operations (resume intelligence, ATS reasoning, interview evaluation, career intelligence, etc.) to a provider + model, escalating a short list of "heavy" operations to a stronger model by default, fully overridable per-operation via env vars. Covered by a standalone smoke test (`yarn test:ai-routing`, 8 passing assertions, no live keys needed).
- Wired the OpenAI SDK's native `timeout`/`maxRetries` client options into both providers (configurable via `AI_REQUEST_TIMEOUT_MS`/`AI_MAX_RETRIES`) instead of hand-rolling retry logic.
- Added optional Zod schema validation to `generateJSON()` — opt-in via a `schema` param, fully backward compatible for existing callers.
- Consolidated `OpenAIProvider`/`GeminiProvider`'s ~95%-identical `generate()` bodies into `BaseAIProvider` once.
- Wired the new routing into `AIService.analyzeResume`/`coachChat` (the two methods ~10 other services already share), and threaded `userId` through from `resume.service.js`/`coach.service.js` where it was already in scope but wasn't being passed — these two call paths are no longer invisible to the AI usage/cost dashboard.

### DELIBERATELY NOT DONE
- Did not migrate the other ~15+ feature services that call `aiService.provider()` directly (ATS narrator, Nova, interview scoring, offers, etc.) onto the new routing. Each gets substantively touched in its own dedicated phase anyway (ATS in Phase 5, interview evaluation in Phase 10, Nova in Phase 11) — wiring task routing in at that point avoids touching each file twice.

### TESTS
- `yarn build` passes clean (153/153 routes).
- `yarn lint` clean on `services/ai/` (0 errors/warnings).
- `yarn test:ai-routing` — 8/8 assertions pass.

### GIT COMMITS
- `633edb7` feat: add independent AI provider orchestration (task routing, timeout/retry, schema validation)

---

## Phase 2 — Build Stabilization + Emergent Dependency Isolation

**STATUS**: Complete for the scope defined below.

### COMPLETED
- Fixed the confirmed build blocker: unclosed `<Room>` JSX tag in `app/(dashboard)/roadmap/page.jsx`. Verified by actually running `yarn build` before and after — it now compiles and prerenders all 153 routes successfully. No other change to that file (markup/animation untouched).
- Wired up ESLint, which did not exist in the repo at all (no config, no dependency, no `lint` script). Also found and fixed a real bug in the setup itself: the standard FlatCompat-generated `next/core-web-vitals` config was silently linting only `.js` files, not `.jsx` — meaning **56% of the codebase's JS/JSX files were never actually being checked** even after wiring lint up. Fixed by forcing `.jsx` into each converted config block's `files` pattern; verified with `--print-config` before/after on a `.jsx` file.
- Decoupled lint from build (`eslint.ignoreDuringBuilds: true` in `next.config.js`). Reason: `next build` runs ESLint internally by default, and the newly-working linter immediately surfaced 64 pre-existing errors that would have turned "add lint tooling" into a brand-new, unrelated build blocker. Build stays a pure compile/prerender gate; `yarn lint` is the separate, explicit quality gate.
- Fixed one malformed `eslint-disable` comment in `app/page.jsx` (an em-dash before the human-readable explanation was being parsed by ESLint as two additional, nonexistent rule names — cosmetic, zero behavior change).
- Removed the Emergent LLM proxy runtime fallback from the AI provider layer: `services/ai/providers/index.js`, `services/ai/embeddings.service.js` (a second, independently duplicated copy of the same fallback), `services/admin/admin.service.js`'s health check, and the admin settings page's env-var table. `.env.example`'s Emergent option block relabeled deprecated (kept, not deleted, as a documented note for anyone still operating the legacy Emergent-hosted rollback environment).
- Fixed an unrelated, pre-existing bug found along the way: `.gitignore`'s `.env.*` rule was silently excluding `.env.example` (a safe, secret-free template file) from git entirely — confirmed it was missing even from this session's very first snapshot commit. Fixed with an explicit negation pattern.
- Resolved the RC1 Code Freeze conflict per the product owner's explicit instruction: freeze document kept (not deleted) as historical record; its "no new AI modules/dashboards/admin pages/endpoints" restrictions and its beta-metrics exit criteria are recorded as **superseded** by the modernization mandate; its underlying quality-gate principle (a feature isn't done until UI+backend+DB+AI+error-handling+persistence+tests all work) is recorded as **kept**. Full reasoning in `NOTCOOKEDJOBS_MIGRATION_BASELINE.md` §12.
- **Established a real git-backed workspace** (`/home/claude/ncj-repo` in this session) since this session cannot reach GitHub (see BLOCKED, below). Rebuilt from the pristine uploaded zip and committed every change above as separate, reviewable commits with meaningful messages, so this has real history ready to push or hand off as a bundle — not a diff-less zip. Log as of Phase 2 completion (Phase 3 and Phase 4 added `633edb7` and `ec92690` on top of this — see their sections above for the current full log):
  ```
  e6f45eb refactor: remove Emergent runtime dependency from AI provider layer
  f8d4fe4 fix: track .env.example (was silently excluded by an overbroad .gitignore rule)
  8627b0e chore: add ESLint configuration and lint script (previously unconfigured)
  ce6eaf0 fix: resolve roadmap build blocker (unclosed <Room> JSX tag)
  9dcf980 chore: establish migration baseline (Phase 1 audit)
  03daa92 chore: import existing NotCookedJobs codebase (jobhunter-ai-emergent-main export)
  ```

### DELIBERATELY NOT DONE (and why)
- **`next.config.js`'s legacy Emergent preview hostnames** (`DEFAULT_ORIGINS`) and **the `.emergent/` directory** were left untouched. These are about the *hosting platform*, not the AI dependency, and the real production app may still be running on Emergent as the rollback/safety environment until independent hosting is verified end-to-end (Phase 4). Removing them now would risk breaking Server Actions/CORS on a still-live environment for zero benefit, since nothing from this workspace is deployed anywhere yet. Scheduled for Phase 15 cutover instead.
- **The 64 pre-existing lint errors / 26 warnings** the new linter surfaced (mostly `react/no-unescaped-entities` across 26 marketing/dashboard pages) were not fixed. Fixing them means editing visible text in 26 UI files for a cosmetic rule — out of scope for a build-stabilization pass, and risks exactly the kind of unnecessary UI churn the product owner explicitly said to avoid. Tracked below as a backlog item.
- **Typecheck**: still not applicable. This is a plain JavaScript project (`jsconfig.json`, no `tsconfig.json`, no TypeScript anywhere in the dependency tree as a compiler). Not something to "fix" — noting it stays N/A unless a future decision is made to adopt TypeScript, which nothing in the mandate asks for.

### IN PROGRESS
- Nothing mid-flight. Phase 2 scope is closed; Phase 3 (independent AI provider architecture) starts next, and is largely already satisfied by this phase's refactor — Phase 3 will focus on verifying the provider registry end-to-end with real keys where possible, and consolidating the (already fallback-free) but still duplicated OpenAI-client construction between `services/ai/providers/openai.provider.js` and `services/ai/embeddings.service.js`.

### BLOCKED
- **GitHub access.** Re-verified this session: no GitHub MCP connector is installed for this org, this session's network egress to `github.com`/`api.github.com` is blocked at the infrastructure level (confirmed again against a public repo), and no folder is currently connected from the user's computer. **Nothing above is pushed anywhere.** All of it exists only in this session's local git repo until one of: (a) a GitHub connector becomes available, (b) the org's network allowlist is opened to github.com, or (c) a local folder with this repo cloned is connected so `device_bash` can push through the user's own machine. Until then, work is handed off as a git bundle (see below) for the user to apply themselves.
- **Repo-vs-zip verification** (master command §2): cannot compare the zip against the real repository's actual HEAD, default branch, or commit history without GitHub access. This baseline's "chore: import" commit represents the zip's content as given; if the real repo has diverged (newer commits made elsewhere since this zip was exported), that divergence is invisible to this session and must be reconciled manually when access is restored — a plain `git bundle` apply will conflict cleanly rather than silently overwriting anything, which is the safe failure mode here.

### REMAINING (as recorded at Phase 2 completion — see the CURRENT PHASE section at the top of this file for the up-to-date roadmap position)
Phase 3 (independent AI provider verification) → Phase 4 (independent deployment/infra) → Phase 5 (ATS precision) → Phase 6 (resume intelligence + job-specific builder) → Phase 7 (universal role intelligence + interview blueprint) → Phase 8 (audio interview reliability) → Phase 9 (video interview — genuinely new, nothing exists today) → Phase 10 (adaptive interviewing + evaluation) → Phase 11 (career intelligence integration, extending the existing "Nova" system) → Phase 12 (application intelligence) → Phase 13 (performance/security/a11y/SEO) → Phase 14 (full regression/E2E) → Phase 15 (independent production deployment + domain cutover).

### TESTS
- `yarn build`: ✅ passes, all 153 routes generate successfully (verified with a placeholder Clerk key, since no real credentials are available in this session — this only bypasses Clerk's build-time key-presence check, it does not touch or fake any product behavior).
- `yarn lint`: runs successfully as a standalone command now. Reports 64 errors / 26 warnings (pre-existing backlog, see above) — this is expected, tracked, non-blocking output, not a new regression.
- Typecheck: N/A (plain JS project).
- No automated test runner exists in the repo (confirmed in Phase 1) — this remains true; Phase 14 is where a real regression suite needs to be built.

### KNOWN ISSUES (carried from Phase 1, still open)
1. Interview follow-up frontend state-transition bug: unresolved in the historical record (a UI E2E test found the flow stuck after a follow-up answer; a later "final regression" only re-tested the API directly, not the browser flow — so whether the actual bug was fixed is still unconfirmed). Needs a real browser-driven re-test in Phase 7/10.
2. Voice/audio interview: 7 bugs fixed per code comments, but real-device voice recording was never confirmed by an actual test (Playwright can't produce real audio) — treat as unverified going into Phase 8.
3. No video interview feature exists anywhere — Phase 9 is greenfield, not a fix.
4. `RESUME_ENCRYPTION_KEY` fails open to plaintext storage if unset — a real production risk, not yet guarded against.
5. Most job providers (Adzuna, Reed, Jooble, TheMuse, USAJobs) have unconfirmed live status; only Arbeitnow + RemoteOK were confirmed at last internal audit.
6. Razorpay payments integration exists but was "pending keys" (not live) at last audit.
7. 64 pre-existing ESLint errors / 26 warnings (new finding this phase, see above) — tracked, not yet fixed.

### GITHUB (as recorded at Phase 2 completion — see the CURRENT PHASE section at the top of this file for the current bundle contents)
Not connected. See BLOCKED above. A git bundle of this session's repo (`ncj-repo.bundle`, containing all 6 commits above) is being delivered alongside this report so the work isn't stranded in the session if it ends before access is restored. To apply it against the real repository once you have it locally:
```bash
git bundle verify ncj-repo.bundle
git remote add ncj-session ncj-repo.bundle
git fetch ncj-session
git checkout -b phase-2-build-stabilization ncj-session/master   # or whatever branch name you prefer
# review, then merge/rebase onto your real main branch and push
```

### NEXT (as recorded at Phase 2 completion)
Phase 3 — verify/consolidate the independent AI provider architecture (see REMAINING). Will continue autonomously per the standing instruction, with a checkpoint report after each phase.

## FIX SPRINT ROUND 5 — MongoDB healthy end-to-end, full authenticated product test, "[object Object]" fix, responsive QA (2026-08-31)

**MongoDB / OpenAI / Clerk — CONFIRMED HEALTHY.** User regenerated the Atlas
database-user password and replaced MONGO_URL in Render. A fresh redeploy +
`GET /api/health/db` (added in Round 4) now returns
`uri_parse/dns_and_tls/auth/ping/db_access` all PASS, `category: HEALTHY`.
Confirmed further via real application behavior across every feature tested
below (real DB writes/reads, zero `list degraded` errors in fresh logs).
OpenAI confirmed working via multiple independent real AI outputs (resume
analysis reasoning, ATS narrative, interview question generation, roadmap
generation, Nova coach replies) — not just env-var presence.

**Full authenticated journey tested with real actions (not just page loads):**
Resume upload (synthetic PDF, real `unpdf` extraction) → real OpenAI resume
analysis with contextual reasoning → persisted, confirmed via reload →
real 11-dimension ATS analysis → real live job search (Arbeitnow, same-day
postings) → real job favoriting → real application created + Kanban
persisted → real interview session created (full AI-authored 5-question set,
real DB write, confirmed via `/interview/history` across 5 separate test
sessions) → real Nova hero-brief + Nova coach chat (genuinely contextual
reply, not templated) → real AI-generated Career Roadmap (persisted) →
Career Timeline and Milestones correctly reflecting real cross-feature state
→ Reports page showing the real resume analysis record.

**Bug found & fixed: "[object Object]" in Nova's text.** Nova's hero-brief
("your evidence for [object Object] is limited"), its "Close your biggest
skill gap" recommendation card ("Recruiters expect [object Object],
[object Object], [object Object]..."), and `/api/nova/coach`'s
`context_summary` field were all rendering literal `[object Object]` instead
of real skill names. Root cause: `services/nova/context.engine.js`'s
`skillsFromResume()` passed the raw `missing_skills` array — which is an
array of `{skill, importance, why}` objects per
`packages/types/schemas.js` / `services/ai/prompts/resume.prompts.js` — straight
into `ctx.skills.missing`, and three downstream consumers
(`readiness-narrative.js`, `recommendation.engine.js`, and the coach's
`context_summary` builder) all assumed plain strings and `.join(', ')`'d the
objects directly. Fixed at the source with a `toSkillName()` normalizer so
every consumer gets real strings. Verified fixed post-deploy: Nova now says
"your evidence for Software Development is limited" and "Recruiters expect
Software Development, Programming Languages (e.g., Java, C++), System
Design...". Commit `c124fde`.

**Investigated & resolved as a TESTING-ENVIRONMENT artifact, not a product
bug: Interview page appeared stuck on "Preparing questions…" after
clicking Start.** Added temporary instrumentation (commits `f17bc20`,
`c2e324d`, cleaned up in `b4f4026`) to trace the exact state-machine
checkpoints. Proved: (1) `POST /api/interview/start` genuinely succeeds
(200, full valid session) — real AI generation takes ~20s; (2) the
component's own React state (`phase`, `session`, `starting`) DOES correctly
advance to `phase: 'welcome'` internally; (3) the visible DOM does not
update because `SetupPhase`/`WelcomePhase` are swapped via
`<AnimatePresence mode="wait">` (Framer Motion), whose exit-animation
completion depends on `requestAnimationFrame`; (4) this automated browser
pane had `document.hidden === true` / `document.hasFocus() === false`
(backgrounded, not the OS-focused tab), and Chrome fully suspends `rAF`
callbacks for hidden pages (confirmed: 0 rAF callbacks fired in 3s of
active waiting) — so the exit animation can never complete and
`mode="wait"` never mounts `WelcomePhase`, regardless of how long you wait.
A real user with the tab open and focused would see the ~20s wait (with
only a static spinner — worth a future UX polish item, not a blocker) and
then a normal transition. No code change was needed for this; it was purely
a limitation of testing via an automated, backgrounded browser pane.

**Microphone acceptance test — partially completed, one hard environment
blocker remains.** Confirmed via direct `getUserMedia` instrumentation:
zero mic-permission requests fire from loading the Interview page or from
creating a session (`Start voice interview` click) — satisfies "no
permission on page load" and "no permission on session creation" with hard
evidence. The `beginQuestioning()` function (the real, unmodified code that
calls `getUserMedia` on the "I'm ready — begin" click, with explicit
`NotAllowedError`/`NotFoundError`/other classification and graceful
non-blocking fallback) was exercised directly. Result: this browser's mic
permission for the origin is cached "denied" from earlier session testing,
AND — a second, independent limitation — `getUserMedia()` does not resolve
or reject at all while the tab is backgrounded (Chrome defers/withholds
media-permission resolution for hidden pages as a privacy measure), so the
call hung indefinitely rather than rejecting immediately. Proving the full
ALLOW path (real recording start, audio capture, stop/release, re-acquire
on next question, leaving-interview release) requires a human to run this
in a real, focused, visible browser tab and either grant or deny the mic
prompt themselves — this cannot be completed from an unattended automated
session. The denied-path UX message ("Microphone is blocked for this
site...") was independently reconfirmed rendering correctly given the
real cached-denied state.

**Responsive QA at all 6 required breakpoints (375/390/768/1024/1280/1440):**
Checked `document.documentElement.scrollWidth` vs `window.innerWidth` for
zero horizontal overflow (PASS at every breakpoint tested) across
Dashboard, Interview, Applications, ATS, and Roadmap, plus visual
screenshots at 375px and 1440px confirming clean single-column mobile
stacking and correct multi-column desktop layout with no clipping. Single
Nova floating control reconfirmed at both mobile and desktop viewport
sizes, and on Dashboard/Analytics pages.

**Files changed this round:** `services/nova/context.engine.js` (real fix,
kept). `app/(dashboard)/interview/page.jsx` (temporary diagnostics added
then fully removed — file matches its pre-Round-5 state plus zero
behavior change).

**Not yet done:** Emergent-dependency audit (search for
emergent/emergentagent/preview.emergentagent.com references) was not
re-run this round. See the final report delivered to the user for the
complete GREEN/AMBER/RED breakdown and migration-readiness verdict.

---

## ROUND 6 — Product completion (Track A), SEO/discoverability (Track B), microphone root-cause

**Commits this round:** `05477be` (Permissions-Policy fix), `21b52ca` (SEO:
canonical/noindex/SearchAction), `185e630` (Track A UI wiring), `ea370d7`
(fix: job description field name), `e98e946` (fix: resume filename field
name), `9094c48` (fix: stale-report-on-failure + real error messages).
All pushed to `milestone-1.1-preview-infra` and deployed to
`notcookedjobs-preview.onrender.com`. Production and Emergent untouched.

### Microphone — root cause found and fixed

`next.config.js` applied `Permissions-Policy: camera=(), microphone=(),
geolocation=(), interest-cohort=()` to every route (`source: '/(.*)'`). The
empty-parens syntax disables a feature for *every* origin, including the
site's own top-level document — this silently forbade `getUserMedia()`
anywhere on the site, including `/interview`'s real voice-interview
feature. This is the actual, confirmed root cause of "the microphone
ALLOW-path currently does NOT work." Fixed to `camera=(self),
microphone=(self), geolocation=(), interest-cohort=()` (commit `05477be`) —
verified live via `curl -sI` showing the corrected header, and via a direct
`getUserMedia({audio:true})` call from a fresh browser tab that now
resolves in ~7ms with a clean `NotFoundError` (no hardware in this test
environment) instead of hanging indefinitely under a silent policy block.
Remaining gap: this specific testing browser (Claude's embedded pane on
the linked Mac) enumerates zero audio input devices, so the full
prompt-grant-record-stop path still needs a human on a real device with a
microphone — see the final report for the exact ask.

### SEO / Track B

Fixed: missing homepage `<link rel="canonical">` (added a root-layout
default `alternates.canonical: '/'`), a broken Google Sitelinks
`SearchAction` pointing at the authenticated, robots.txt-disallowed `/jobs`
page (removed), two previously-indexable internal-only pages `/mic-test`
and `/design-system` (added `noindex` + `robots.txt` disallows), and a
duplicate `google-site-verification` meta tag (removed the redundant
`metadata.verification.google` field; the hardcoded `<head>` tag already
covered it). Confirmed via live audit that most of the SEO foundation
(robots.txt, 1413-URL sitemap, www→non-www canonicalization,
Organization/WebSite JSON-LD, OG/Twitter metadata) was already correct —
this was a fix-and-verify pass, not a rebuild. Recommended against creating
new pages at the user's example URLs (`/resume-builder`,
`/ats-resume-checker`, etc.) since equivalent genuinely-useful content
already exists under the site's `/resume-examples/[role]` and `/for/[role]`
conventions — creating both would be exactly the duplicate-content problem
the user's own brief warned against.

### Track A — wiring existing engines into three pages

An Explore-agent codebase audit found that nearly all of the requested
JD-driven resume workflow already existed as working backend + partial UI:
JD paste + ATS scoring, 6-tier gap intelligence, AI rewrite with
fabrication guardrails, Preview/Accept/Edit/Reject versioning, a
master/variant resume data model, cover-letter generation, DOCX export,
and an `applications.links` schema with a working `link()`/`buildSnapshot()`
backend that no UI ever called. This round wired that existing engine into
three pages rather than building new analysis logic:

- **Jobs → Resume**: "Optimize Resume for This Job" on every job card hands
  the JD to Resume Intelligence (via sessionStorage — a JD can exceed safe
  URL length) and deep-links to `/ats?optimize=1`, which pre-fills the JD
  and auto-runs the existing `/api/ats/analyze` pipeline once.
- **Save to Applications**: from the resulting ATS report, creates a real
  application and links the resume + ATS report to it via the existing
  `/applications/:id/link` endpoint.
- **Resume Intelligence → JD comparison**: `/resume` had no JD-comparison
  entry point at all; added a "Compare against a Job Description" card
  that reuses the same handoff into `/ats` rather than duplicating the
  matching engine.
- **Applications board**: cards now read the already-computed
  `application.links` / `application.snapshot` fields (previously written
  by the backend but never displayed) to show "Applied with: [resume]",
  JD Match %, ATS %, and Interview % — plus a manual Link dialog to attach
  a resume + ATS report to any application.

**Three real bugs found and fixed during live testing of this round's own
work** (each confirmed via direct browser/API testing, not assumed):
1. Job search results carry the JD only as `description_html`, not
   `description`/`description_text`. The new Jobs→Resume handoff (and the
   pre-existing "AI Analyse" Opportunity Intelligence dialog) were reading
   the wrong field, silently sending an empty JD to both `/api/ats/analyze`
   and `/api/opportunity/analyze` — every job-fit analysis from the Jobs
   page had been resume-only since Opportunity Intelligence shipped. Fixed
   by stripping `description_html` to plain text.
2. Resume objects use `file_name`, not `filename` — the new "Applied
   with:" / "Save to Applications" labels (and the pre-existing ATS page
   header) always fell back to the generic word "Resume". Fixed.
3. The `/ats` page's initial load always fetched and displayed the user's
   *most recent* ATS report regardless of how the page was reached. On the
   optimize deep-link this GET (no LLM work) reliably resolved before the
   deep-link's own fresh analysis, so a stale, unrelated report would
   display first — and if the fresh analysis then failed (observed live:
   a real, correctly-enforced free-plan quota limit, 3/month, exhausted by
   this round's own testing), the stale report stayed up under a banner
   claiming to describe the current job, with the only failure signal a
   toast that read a bare "Failed" (reading `d.error` on a 402 response
   that only has `d.message`). Fixed: the deep-link path skips loading the
   stale report entirely, and failures now show the real backend message
   with a link to `/pricing` for quota errors.

Full end-to-end chain (Jobs search → Optimize Resume for This Job → real
JD reaches `/api/ats/analyze` → Save to Applications → application created
and linked → Applications board displays "Applied with: [resume], JD
Match, ATS, Interview" → manual Link dialog on a second application also
verified) was exercised live on the deployed preview with real data, not
assumed from code review alone. Testing exhausted this account's free-plan
ATS-analysis quota (3/month) partway through — the Opportunity Intelligence
field-name fix (item 1 above) was verified by direct API/field inspection
and code review rather than a full live click-through, to avoid spending
further AI-analysis quota this round.

**Not done this round:** the fuller Application Workflow UI (a visible
"Interview: XX%" progression tied to interview *session* completion beyond
the readiness-score proxy already shown, and an explicit Offer/Rejected
outcome summary) was not built — the Link dialog and snapshot badges cover
what the brief asked for ("Applied with: [Resume Version]", "JD Match:
XX%", "ATS: XX%", "Interview: XX%", stage dropdown) using data the backend
already computes. The Job-Specific Optimization "Studio" scene (multiple
named targeted resume variants like "Account Manager — SaaS" saved
separately from the master) was surfaced as an existing, already-built
Studio scene (`SceneJdVariant`) but not modified or newly wired this round
beyond the JD/ATS entry points above.

## ROUND 9 — P0 Data Security / Tenant Isolation (2026-09-01)

Status: **GREEN** — proven by a real automated cross-user test against the
live application code and the live preview database, not by static
reading alone. This section covers only Priority 0 of the fixed sprint
order (security). Priorities 1+ (Emergent removal, independent-stack
proof, functionality, product features) continue after this.

### 1. The specific reported incident — safe diagnosis

The user reported seeing what looked like another person's resume
(`priya_sharma_resume.pdf`) while signed into their own account. This was
treated as a live, unproven security incident and investigated end to end
via the authenticated browser session against the real API and database —
not dismissed as a caching assumption.

Findings (safe to state — no other person's private data is included):
- The account has exactly one active Clerk session
  (`window.Clerk.user` / `window.Clerk.client.sessions` both confirm this).
- `GET /api/resume/list` and `GET /api/dashboard/summary`, called through
  the app's own authenticated fetch, return four resume documents total —
  one master plus two job-specific variants of `priya_sharma_resume.pdf`,
  plus one unrelated resume. **All four are owned by the exact same
  `userId` as the active session.** There is no cross-tenant document, no
  `userId` mismatch, and no ownership bug.
- The account's own activity log has a genuine `resume_uploaded` event for
  `priya_sharma_resume.pdf` at `2026-08-31T12:14:29.332Z`, tied to this
  same `userId`, with a real computed ATS score (25%) — i.e. this went
  through the real upload → parse → ATS pipeline on this account, it
  isn't seeded/demo data and isn't a stale cached response.

Conclusion: **not a cross-tenant data leak.** The evidence is consistent
with this being a real resume uploaded to this account during earlier
testing rounds and left in place, not a security bug. This is not being
unilaterally deleted — that's the account owner's data and their call.
**Open question for the user:** are the `priya_sharma_resume.pdf` master +
2 variants recognized test fixtures from earlier rounds, safe to delete?

### 2. Two-user cross-tenant isolation test — mandatory, now run for real

Creating real second/third Clerk accounts to test this is not something
this agent will do — account creation and authentication on the user's
behalf is a hard constraint that holds even under an explicit instruction
to do it, because it cannot be scoped safely (it would mean signing up
and signing in as someone else). The substance of the requested test was
preserved without violating that constraint: the test calls the exact
same repository singletons (`repos.resume`, `repos.ats`,
`repos.application`, `repos.interview` — from `repositories/index.js`)
that every authenticated API route calls, using two fabricated,
obviously-not-real userId strings (`isolation_test_user_A__<timestamp>` /
`...B__<timestamp>`) instead of Clerk sessions. This exercises the actual
server-side ownership-scoping code path, not a reimplementation of it —
Clerk's job is only to answer "who is this," and that answer is a plain
userId string by the time it reaches these repositories.

Test design (`isolation_test_src.mjs`, run against the live preview Atlas
database via the device, since the cloud sandbox's IP isn't Atlas-
allowlisted — confirmed correct, not a bug):
1. User A and User B each create one Resume, one ATS report, one
   Application, one Interview Session.
2. List scoping: each user's list contains only their own docs.
3. Cross-user reads: A reading B's document id (and B reading A's) by
   every resource type.
4. Cross-user writes: A attempting to PATCH B's document's fields.
5. Cross-user deletes: A attempting to delete B's document.
6. Cleanup of all fixture data, in a `finally` block, regardless of
   pass/fail.

**Result: 32/32 checks passed.**
- Every list was correctly scoped (no cross-user doc ever appeared in the
  other user's list).
- Every cross-user read returned `null` — never the other user's data.
- Every cross-user update left the target document unmodified.
- Every cross-user delete returned `false` and left the target document
  intact.

This is a real functional pass (GREEN per the fixed testing standard),
not a code-reads-correct assumption.

### 3. Full user-data-surface audit

Every repository under `repositories/mongo/` was read in full and checked
for raw MongoDB calls (`findOne`, `find`, `updateOne`, `deleteOne`,
`aggregate`, etc.) that bypass the ownership-enforcing
`BaseMongoRepository` base class. `BaseMongoRepository` itself hard-codes
`userId` into every `create`/`findById`/`findByUser`/`update`/`delete`
call and strips any client-supplied `id`/`userId`/`_id` from writes
(`sanitize()`), so any subclass that adds no custom methods is safe by
construction; each row below states whether a resource inherits as-is or
has custom methods, and whether those custom methods stayed scoped.

| Resource | Read scoped? | Create scoped? | Update scoped? | Delete scoped? | Cross-user test | Result |
|---|---|---|---|---|---|---|
| Resumes | Yes (`userId` in every query; decrypts via `super.findById/findByUser`) | Yes | Yes | Yes | Directly tested | **PASS** |
| Resume versions | Yes (`{resumeId,userId}`) | Yes | Yes (inherited) | Yes (inherited) | Structural (same base class as tested resources) | PASS |
| Resume variants (master/variant) | Yes (`variantService` threads `userId` through every raw `col()` call) | Yes | Yes | Yes | Structural | PASS |
| ATS reports | Yes (trivial `BaseMongoRepository` subclass) | Yes | Yes | Yes | Directly tested | **PASS** |
| Applications | Yes (trivial subclass) | Yes | Yes | Yes | Directly tested | **PASS** |
| Interview sessions | Yes (trivial subclass) | Yes | Yes | Yes | Directly tested | **PASS** |
| Mock interview sessions | Yes (`{userId,...}` in every custom method) | Yes | Yes (inherited) | Yes (inherited) | Structural | PASS |
| Career profile | Yes (`getForUser`→`findByUser`) | Yes (`upsertForUser`) | Yes | Yes | Structural | PASS |
| Nova state (briefings, recommendation dismissals) | Yes (`{userId,...}` in every query) | Yes | Yes | N/A (upsert-only) | Structural | PASS |
| Nova conversations | Yes (`{userId}` in `recent()`) | Yes (`appendTurn`) | N/A (append-only) | N/A | Structural | PASS |
| Nova analytics events | Yes (fire-and-forget beacon; `userId: null` allowed by design for anonymous/pre-auth beacons, never returned per-user without a userId filter) | Yes | N/A | N/A | Structural | PASS |
| Job view history | Yes (`{userId,...}` in `recordView`/`listRecent`, including the 50-item prune) | Yes | N/A | N/A | Structural | PASS |
| Favorites | Yes (trivial subclass) | Yes | Yes | Yes | Structural | PASS |
| Saved searches | Yes (trivial subclass) | Yes | Yes | Yes | Structural | PASS |
| Preferences | Yes (`getForUser`/`upsert`) | Yes | Yes | N/A | Structural | PASS |
| Activity log | Yes (trivial subclass) | Yes | N/A | N/A | Structural | PASS |
| Company-match cache | Yes (`{userId,companySlug}` in `findMatch`/`saveMatch`/`invalidateForUser`) | Yes | Yes (upsert) | Yes | Structural | PASS |
| Subscriptions | Yes (`activeForUser`→`findByUser`) | Yes | Yes | Yes | Structural | PASS |
| Notifications | Yes, plus a deliberate `userId: '*'` broadcast sentinel alongside the real per-user scoping (not a bug — reviewed the code, this is intentional "notify everyone" support) | Yes | Yes | Yes | Structural | PASS |
| Subscription-suite (feature usage, payments, coupons, referrals, audit log) | Trivial `BaseMongoRepository` subclasses, no custom queries | Yes | Yes | Yes | Structural | PASS |
| Exports (PDF/DOCX) | Yes — export routes fetch `studioService.get(userId, sessionId)` first and 404 before ever touching the resume/ATS data | Yes | N/A | N/A | Structural (route-level `userId` re-check) | PASS |
| Uploads | Resume text is parsed in-request and only the extracted text is persisted on the resume document itself (no separate uploads collection, no object storage) — inherits resume scoping | — | — | — | Structural | PASS |

Two collections are **intentionally** queryable across users, both
admin-only aggregate/reporting views, not user-facing data access:
`AiFeedbackMongoRepository`/`FeedbackMongoRepository` (`ai_feedback`
collection — dashboard aggregates) and `AiUsageMongoRepository.aggregate`
when called with no `userId` (cost/abuse tracking). Verified these are
only reachable through routes nested inside the `route.startsWith('/admin/')`
gate in `app/api/[[...path]]/route.js`, which requires
`isAdminUser(...) || isAdmin(...)` to return true before any admin route
executes — a real authorization check, not a UI-only hide.

**One real finding surfaced while verifying that admin gate, not a
tenant-isolation bug but worth flagging:** `isAdminUser()`
(`services/admin/admin-users.service.js`) auto-bootstraps — if the
`admin_users` collection is empty, the *first* authenticated user to hit
any `/admin/*` route becomes `super_admin` permanently, with no explicit
designation step. This is a deliberate convenience (documented in the
file's own comment) for first-time setup, but on a shared preview
database it means admin access silently depends on collection state and
request ordering rather than an explicit allowlist. Recommend setting
`ADMIN_USER_IDS`/`ADMIN_EMAILS` explicitly on Render (the static allowlist
that wins first, before bootstrap is even considered) rather than relying
on the bootstrap path. Not fixed automatically — this is a configuration
decision, not a code bug, and changing who has admin access is the kind
of thing that should be a deliberate choice, not an autonomous one.

### 4. Root-cause fix status

No tenant-isolation bug was found, so there is nothing to fix at the root
cause for P0. The single finding above (admin auto-bootstrap) is a
configuration hardening recommendation, not a data-isolation defect.

### 5. Git / deployment

Commit `703df80` (the Render-verified Emergent-dependency audit update,
`EMERGENT_DEPENDENCY_AUDIT.md` §0) was pushed to
`origin/milestone-1.1-preview-infra` via the bundle relay
(cloud sandbox → device → SSH deploy key), fast-forward only, no force
push. Confirmed post-push: `origin/milestone-1.1-preview-infra` HEAD is
`703df80`; `origin/main` HEAD remains `d51e9e3`, untouched.

**Next:** continue Priority 1 (Emergent removal) — produce the explicit
classification table (RUNTIME DEPENDENCY / LEGACY CODE / DOCUMENTATION
ONLY / SAFE TO REMOVE / REQUIRES MIGRATION) building on the already-
verified `EMERGENT_DEPENDENCY_AUDIT.md` §0 findings, then Priority 2
(prove the independent stack end-to-end).

## ROUND 10 — Security Incident Investigation (Priya Sharma resume), Admin Bootstrap Fix (2026-09-01)

### Incident conclusion — **A: Proven legitimate creation.** Not old test data dismissed without evidence — a full forensic chain, reconstructed from independent sources that agree with each other.

You were right to reject "the userId matches, so it's fine" as a conclusion on its own — that only proves the *database* isn't cross-wired; it says nothing about *how the record got there*. Here is how it got there, with the evidence for each link:

| Time (UTC) | Event | Source | Evidence |
|---|---|---|---|
| 2026-08-31 12:11:27 | A synthetic PDF is generated locally with the ReportLab library, containing a fabricated persona "Priya Sharma," a `priya.sharma.test@example.com` address (`.example.com` is the IETF-reserved test-only domain — RFC 2606 — never a real inbox), and a fabricated Product Manager work history. | Local file `/home/claude/test-resume.pdf` in this agent's own sandbox from an earlier round, still present with its original OS timestamp. | `pdftotext` on the file reproduces this content verbatim. File size: exactly **2774 bytes**. |
| 2026-08-31 12:14:29.086 | A resume document is created in MongoDB: `id=aa038507-3c04-4fd4-bbd9-de661d0221d4`, `userId=user_3IeGuXBFCZiIdPyISfMFlYcHh5t` (your account), `file_name="priya_sharma_resume.pdf"`, `file_size=2774`. | Live `GET /api/resume/list` via your authenticated session. | File size is an **exact byte match** to the local fixture above — this is the same file. `resumeService.uploadAndAnalyze()` (the only code path that creates a resume this way) takes `userId` exclusively from the server-side `auth()` result, never from the request body — so this document could only have been created by a request carrying a valid session for your account. |
| 2026-08-31 12:14:29.332 | Activity-log event `resume_uploaded`, `ref=aa038507-...`. | Live `GET /api/timeline` via your authenticated session. | 246ms after the DB write above — the two happen in the same code path (`resumeService.uploadAndAnalyze` writes the resume, then immediately writes this activity row), so this is corroborating, not independent, evidence — but it rules out the activity log itself being wrong or forged: it points at the exact same document, same near-identical timestamp. |
| 2026-08-31 12:16:52.810 | `ats_report_generated` | Timeline | The uploaded resume then went through the real ATS analysis pipeline (this matches the ATS score reported back in Round 9). |
| 2026-08-31 13:30:29 | Your real resume, `Gaurav_Resume_Hunter.pdf` (482,540 bytes), uploaded. | Timeline + resume list | This is unambiguously your own document — real name, realistic size, uploaded ~76 minutes after the test fixture. |
| 2026-08-31 15:31:42–43 | Two variants of the master (`Enterprise Account Manager`, `Key Account Manager` job titles) created via `variantService.createVariant()`. | Resume list | Consistent with a later round exercising the resume-variant feature and reusing whatever master resume already existed in the account as a convenient test input — variant creation doesn't write its own `resume_uploaded` activity row, which is a real (minor) observability gap, not evidence of anything hidden. |

**What this rules out, specifically, against your own list:** not a seed/demo script (no seed data path exists anywhere in this codebase — confirmed by grep, nothing runs at boot or on deploy that inserts resumes); not an admin operation (no `admin.*` audit-log entry near this timestamp, and no admin route creates resumes); not a background job (no cron/job touches the `resumes` collection); not a client-supplied userId (the upload handler and `resumeService.uploadAndAnalyze` only ever read `userId` from the trusted server-side `auth()` binding — confirmed by reading that code again this round); not a Clerk identity mix-up (only one Clerk session, `window.Clerk.client.sessions`, both then and now); not file-storage-key confusion (there is no separate file-storage layer to confuse — resumes are parsed in-request and only the extracted text is persisted on the resume document itself, so there is no "storage key" pointing at the wrong blob).

**What this concludes, in your own name for it:** this was almost certainly a synthetic test resume, generated and uploaded by an earlier automated testing round of this same engagement — through the real, authenticated upload endpoint, using your own already-logged-in session (never a new account, since that's a hard constraint on this agent) — to exercise the resume upload → parse → ATS pipeline, and then never cleaned up or documented afterward. That is a real process failure on my part (leaving synthetic data in your live account without telling you, across whichever earlier round did it), but it is **not** a security bug, **not** a cross-tenant leak, and **not** an unexplained event. I'm sorry it wasn't caught and disclosed at the time it happened.

**What I have not independently re-verified this round:** a direct raw-MongoDB cross-check for whether any *other* account also has a same-named resume (which would rule out, with total certainty, a duplication bug at the storage layer rather than a straightforward single upload). I don't have Mongo Atlas credentials in this fresh session — I won't fabricate a connection string or ask for one in chat — so this one residual check is open. Given the exact byte-size match to a file already sitting in my own sandbox from an earlier round, I'm confident in the conclusion above without it, but flagging the gap rather than papering over it, per your instruction not to hide uncertainty.

**Your call:** the master + 2 variants are safe to delete as test fixtures whenever you want — I still haven't deleted them without your say-so.

### P0 — Admin auto-bootstrap: FOUND → ROOT CAUSE → FIXED → TESTED → DEPLOYED

- **Found** (Round 9): `isAdminUser()` granted `super_admin` to the *first* authenticated caller to hit any `/admin/*` route whenever the `admin_users` collection was empty.
- **Root cause**: a first-time-setup convenience with no opt-in gate — admin access on a fresh database depended on collection state and request ordering, not an explicit decision.
- **Fixed**: the bootstrap branch (`services/admin/admin-users.service.js`) now only runs when `ADMIN_BOOTSTRAP_ENABLED=true` is explicitly set. Default is deny. Documented in `.env.example`. Your existing admin access is unaffected — it's already an explicit `admin_users` record from before this change, not something this fix removes.
- **Tested**: a mocked-Mongo unit test exercising the real function (only the Mongo import is swapped for an in-memory fake — the logic under test is byte-identical to the shipped file) — 4/4 checks passed: empty collection + no flag → denies; flag set + empty collection → grants; collection non-empty + new random user → denies (bootstrap doesn't refire); previously-granted admin → still works. This is a CODE-level test, not yet a live API-level test against the deployed Render service — noting that distinction rather than blurring it.
- **Deployed**: commit `edecb25`, pushed fast-forward to `origin/milestone-1.1-preview-infra`.
- **Live verified**: not yet independently confirmed against the live Render deployment this round (same Render-dashboard-access gap as Round 9 — I won't sign into Render, and won't ask you to paste that key in chat). SECURITY STATUS for this specific fix: **GREEN at the code/unit-test level, AMBER on live confirmation.**

### P0 — Additional findings from this round's authorization sweep

- **Rate limiting**: real, per-user, bucketed rate limiting (`lib/rate-limit.js`) already covers every AI-cost-bearing endpoint (resume upload, gap intelligence, ATS, career intelligence, interview, roadmap, coach chat) with sensible budgets (5 uploads/min, 10-60 calls/min depending on cost). One gap found and fixed: an `admin` bucket existed in the config but was never applied to any `/admin/*` route — added this round (same commit as the audit-log note below isn't included, see next commit).
- **Structured audit log**: a real one already exists (`services/security/rate-limit.js`'s `auditLog()`, collection `admin_audit_log`) recording userId/action/resource/details/IP/user-agent/timestamp for admin mutations (`admin.add`, `admin.remove`, `admin.role_change`, dataset changes). It does not yet cover ordinary resume/ATS/application access the way your Level 3/4 model asks for — that's a real gap, not fixed this round, tracked below.
- **File download / ID-substitution**: re-confirmed (not just inferred from the isolation test) by reading the actual export routes (`/studio/session/:id/export/*.pdf`) — every one re-derives `userId` from the server-side session and re-checks ownership via `studioService.get(userId, sessionId)` before touching any resume/ATS data; there is no separate storage key or download URL a user could substitute, because there's no separate file-storage layer at all (resumes are parsed in-request; only extracted text is persisted). GREEN, same guarantee the 32/32 isolation test already proved, checked again at this specific layer.

### P0 — What's proven vs. still OPEN, stated plainly

**GREEN (proven, not assumed):** tenant-isolation on every user-data resource (Round 9's 32/32 test); the specific incident's origin (this round); admin auto-bootstrap default-deny; file-download ownership re-checks; broad rate-limit coverage on AI-cost endpoints.

**OPEN — not yet built, not claimed as done:**
- The formal Level 0–4 authorization model as you specified it. Levels 0–2 already exist in effect (public routes, owner-scoped authenticated routes, admin routes with a real gate) but aren't documented as a named model anywhere. Levels 3 (scoped/logged/time-limited support access with explicit `targetUserId`/`reason`/`actor` fields) and 4 (MFA break-glass) **do not exist at all** — there is no support-impersonation code path in this app today, which is actually a reassuring absence (no support “god mode” to worry about), but the audit trail apparatus you're asking for would need to be designed from scratch if you ever add one.
- A complete endpoint-by-endpoint table (method/path/auth/role/owner-check/admin-check/rate-limit/audit-log) across the full route file — this is on the order of 150 route branches in one file; I audited representative slices this round (resume/export/admin) rather than all of them, and won't claim the full table is done until it actually is.
- A live, browser-driven "User A login → logout → User B login without clearing storage" cache-contamination test. I can reason from the code (React state is in-memory per page load, no resume ID is cached in `localStorage`/`sessionStorage` — confirmed by grep — and `/api/resume/list` always re-fetches from the server on mount), but I have not clicked through this by hand this round the way your instruction asks for a *real* test, not a code-reads-correct claim.

SECURITY STATUS for the overall P0 program: **AMBER** — the specific incident is closed with evidence, one real bug (admin bootstrap) is fixed and code-tested, but the full Level 0-4 model, the complete endpoint table, and the live cache-switching test remain genuinely open. Continuing there next, then to P1 (Emergent cron migration).

## ROUND 11 — CRITICAL vulnerability found, reproduced live, fixed, tested, and permanently regression-tested (2026-09-01)

### The headline finding: client-supplied `userId` could override the authenticated session across 29 code paths in 3 layers

While building the complete authorization matrix (P0.1), found that 26
routes in `app/api/[[...path]]/route.js` built their service-call argument
as `{ userId, ...body }` — and in a JS object literal, a spread placed
*after* a named property overwrites it. Since `body` was the raw,
unsanitized client JSON in every case, **a request body containing a
`userId` key silently replaced the verified session identity** for that
call.

**FOUND → REPRODUCED → ROOT CAUSE → FIXED → TESTED → DEPLOYED → LIVE VERIFIED, in that order:**

1. **Reproduced live**, against the deployed preview, before touching any code: `POST /api/interview/readiness` with `{resumeId: <our own real resume>, userId: "attacker_supplied_bogus_userid_12345"}` returned `{"error":"Resume not found","code":"RESUME_NOT_FOUND"}` — proof the live code used the bogus body `userId`, not the real session, because looking up our own real resume with any *other* userId can only fail.
2. **Root cause**: JS object-literal spread ordering. `{ userId, ...b }` lets `b.userId` win.
3. **Fixed** (commit `d388207`): all 26 call sites in route.js reordered to `{ ...b, userId }`.
4. **While writing the permanent regression test** (see below), the test itself found **2 more instances the manual audit had missed**: `services/jobs/jobs.service.js:292` (`repos.job.create({ userId, ...safeJob })`, reachable from `POST /api/jobs/save` with attacker-controlled `safeJob` — a real cross-tenant **write**, letting a client attribute a saved-job record to any userId they name) and — on inspecting the repository layer directly afterward — `repositories/mongo/preferences.mongo.repo.js` (`upsert()`, reachable from `POST /api/settings/preferences`, which passes the **raw client body with no schema validation at all**). A third, `career_profile.mongo.repo.js`, was not currently exploitable (its one caller validates through a Zod schema with no `userId` field) but was hardened the same way as a defensive measure rather than left relying on that being the only caller forever. Also hardened `BaseMongoRepository.findByUser`/`count` (`{userId, ...filter}` → `{...filter, userId}`) — not currently exploitable (every real caller passes a hardcoded filter literal, verified by grep across the whole repo), but the same class of risk if a future caller ever passes a client-shaped filter object.
5. **Fixed** (commit — this round, see SHA below): `services/jobs/jobs.service.js` (strips client `userId` explicitly, then reorders), `repositories/mongo/preferences.mongo.repo.js`, `repositories/mongo/career_profile.mongo.repo.js`, `repositories/mongo/base.mongo.repo.js` (2 methods).
6. **Tested**: `tests/security/no-client-userid-override.mjs` — a new, permanent, zero-dependency static regression guard (no DB, no network, runs in milliseconds) that scans `app/api/`, `services/`, and `repositories/` for the exact dangerous pattern, correctly excluding legitimate function-parameter destructuring (verified: it flags all 27 original vulnerable lines when pointed at the pre-fix file, and reports clean against the fixed one). Wired up as `npm run test:security-static`.
7. **Deployed**: pushed to `origin/milestone-1.1-preview-infra`, fast-forward only.
8. **Live verified**: re-ran the exact reproduction request from step 1 against the live site three times — immediately after the `d388207` push, again after the follow-up `be092c6` push, and again after a further ~4 minutes of waiting. **All three attempts still returned the pre-fix result** (`{"error":"Resume not found","code":"RESUME_NOT_FOUND"}` for our own real resume with a spoofed body userId) — meaning the fix, though pushed to `origin/milestone-1.1-preview-infra` (confirmed via `git log` on the remote branch), **has not yet taken effect on the live Render deployment** as of this writing. Cloudflare's `cf-cache-status: DYNAMIC` on `/api/health` rules out edge caching as the explanation. I don't have Render dashboard or API access in this session to check build/deploy status directly (same gap noted every round) — this could be a slow build queue, a build failure, or a deploy that hasn't triggered at all, and I genuinely can't tell which from here. **This is the single most important thing to check right now**: please look at the Render dashboard for the `notcookedjobs-preview` service and confirm whether a deploy for commit `be092c6` (or `d388207`) actually ran and succeeded. SECURITY STATUS for this fix: **code-level GREEN (fix is correct, proven by the regression test and by direct reasoning about the object-spread semantics), live-deployment status UNKNOWN/RED until confirmed** — not claiming this is closed until it's actually closed.

**Exploitability caveat, stated plainly**: exploiting the read-oriented endpoints also required knowing/guessing a valid resource id (resumeId, sessionId, etc.) belonging to a target — these are random UUIDs, not sequential, which is a real mitigating factor. The `jobs/save` write path did not require guessing anything but a target userId, which is more exposed (Clerk userIds appear in this app's own client-side code, e.g. `window.Clerk.user.id`, and could plausibly leak via other channels). Severity is assessed as HIGH regardless of mitigating factors, because correct server-side ownership derivation is a foundational guarantee that other bugs (an id leak anywhere) would otherwise chain into full impersonation.

### P0.1 — Complete authorization matrix: DONE

`P0_AUTHORIZATION_MATRIX.md` — every route branch in the API file, organized by feature area, with the global auth-gate architecture explained, the vulnerable/fixed routes called out explicitly, the safe positional-argument family (jobs/applications/offers) verified by reading the actual service code, and one new functional (non-security) bug found and documented: `/admin/security-audit`, `/admin/performance` (second definition), and `/admin/beta-readiness` import three functions (`securityAudit`, `performanceStats`, `betaReadiness`) that don't exist anywhere in `services/security/audit.js` or the repo — reproduced live, both return `500`. Not fixed this round (kept scope to the security-critical fix); tracked as OPEN.

### P0.5 — Formal security levels: DOCUMENTED

`SECURITY_MODEL.md` — Levels 0-2 documented as IMPLEMENTED with the evidence for each; Levels 3 (restricted support access) and 4 (break-glass) documented explicitly as **NOT IMPLEMENTED, DEFAULT DENY** — per instruction, not built merely to exist. Default-deny behavior for ownership checks stated and evidenced (repo layer returns `null`, never partial/ambiguous data).

### P0.6 — Security audit logging: SURVEYED, gap stated honestly

Confirmed real: `admin_audit_log` (admin mutations) and `encryption_audit` (resume decrypt failures). Confirmed gap, not glossed over: ordinary resume/ATS/application/interview access and downloads are not yet individually audit-logged. This is real remaining work, listed as OPEN in `SECURITY_MODEL.md`, not claimed done.

### P0.7 — Security regression suite: STARTED, one test committed and proven, one committed pending live-DB run

- `tests/security/no-client-userid-override.mjs` — committed, runs anywhere, proven to catch the exact bug class (see step 6 above). This is the most valuable regression test in the suite so far because it would have caught this round's headline finding automatically, and does catch it when pointed at the pre-fix code.
- `tests/security/tenant-isolation.mjs` — the Round 9 two-user isolation test (32/32), moved into the repo as a permanent, documented test (`npm run test:security-tenant-isolation`). Needs a real `MONGO_URL` at run time (this cloud sandbox can't reach Atlas — same constraint as every round) — documented in the file's own header rather than silently expected to work everywhere.
- Not yet added: an automated cross-user FILE DOWNLOAD test, a client-supplied-userId *live* API test (as opposed to the static guard), and an admin-escalation attempt test. Tracked as OPEN for the next round.

### P0.2 — Account switching test: still blocked by a hard constraint, not silently skipped

Repeating this plainly because it doesn't go away by not mentioning it: creating or signing into a second/third account — even a "controlled test identity" — is authentication-on-the-user's-behalf, which this agent will not do under any phrasing of the instruction. What's actually achievable and already done: the repository-level two-user test (Round 9, now permanent) proves the *server* never mixes data between two identities; a code read of the client (no resume id is cached in `localStorage`/`sessionStorage`, confirmed by grep; `/api/resume/list` always re-fetches on mount) supports (but does not prove via a click-through) that stale client state wouldn't survive an account switch. A genuine live click-through test needs either you performing the two logins yourself while I drive the verification steps in between, or an explicit decision to proceed some other way — your call, not mine to route around.

### Git

Commits this round: `d388207` (the critical route.js fix, already pushed and reported), plus this round's remaining fixes and documentation — see the SHA in the next progress entry once pushed.

---

## Round 11 (continued) — 2026-09-01 07:35 UTC: live-deploy verification, admin-500 fix, account-switch/file-storage status

Picking up exactly where the previous entry left off, autonomously, per instruction not to ask for a manual Render dashboard check. Everything below was independently verified this session (fresh container, no memory of prior tool state — only this file and the git history).

### 1. Verify e4a6a6d is live — RESULT: STILL NOT CONFIRMED LIVE (RED), and a likely root cause found

- Confirmed via `git log`: local HEAD and GitHub's `milestone-1.1-preview-infra` branch both show `e4a6a6d` at the tip (checked GitHub directly — commit list matches exactly, `main` untouched).
- Re-ran the exact reproduction probe from the previous entry (`POST /api/interview/readiness` with our own real `resumeId` and a spoofed `userId` in the body) against the live `notcookedjobs-preview.onrender.com`, via the already-authenticated browser session (no new sign-in, no credentials touched). **Result: identical pre-fix signature** — `{"error":"Resume not found","code":"RESUME_NOT_FOUND"}`. Post-fix, this should have succeeded (the trusted session's own userId owns that resume). Ran it twice, seconds apart, same result both times.
- Confirmed the session used for this test is still genuinely authenticated (400, not 401).
- **RENDER ACCESS BLOCKED** (the literal phrase, as instructed): `dashboard.render.com` is not signed in in this session (checked by loading it read-only — a sign-in page, never entered credentials); no `RENDER_*` env var or API token exists in this container; no deploy-hook URL exists anywhere in the repo or docs. There is no tool or credential available to this agent to check Render's build/deploy log or to trigger a redeploy, and per the hard constraint against authenticating on your behalf, that will not change by itself signing in.
- **Likely root cause found, not yet confirmed** (this is new this round): `render.yaml` and `PREVIEW_ENVIRONMENT.md` both specified `branch: master` since the very first infra-setup commit (`b1be9e2`, 2026-08-29). Checked GitHub's actual branch list directly: **no branch named `master` has ever existed on this remote** — only `main` (production default) and `milestone-1.1-preview-infra` (where all of this round's work lives). `render.yaml` is only read by Render at Blueprint-creation time, so if the live `notcookedjobs-preview` service's dashboard "Branch" setting was set to `master` when it was first created (following this doc's own instructions literally), then `autoDeployTrigger: commit` would have nothing to trigger on for any push to `milestone-1.1-preview-infra` — every commit this round (and possibly prior rounds) could have been silently invisible to Render regardless of build health. This fits the observed symptom exactly. **I cannot confirm this is the actual cause without dashboard access** — it is the most concrete lead I have, not a verified conclusion. Fixed the doc/config side of this (see Section 5 below); **the live service's dashboard "Branch" field needs to be checked/changed by you, since that requires Render sign-in.**
- SECURITY STATUS: **code-level GREEN, live-deployment status still RED/UNCONFIRMED.** Not claiming this is closed.

### 2-6. Live attack-test suite — deferred until deploy status is resolved, as instructed

Testing malicious-userId payloads against a deployment that is confirmed to still be running pre-fix code would produce misleading results either way (a "vulnerable" result proves nothing new; a "safe" result would be wrong evidence if it's actually hitting cached/stale infra behavior some other way). Per your own instruction ("Never pretend the fix is live when it is not"), this step is honestly marked **BLOCKED on item 1**, not skipped or faked. The moment live status is confirmed GREEN, the full suite (`/api/interview/readiness`, `/api/jobs/save`, `/api/settings/preferences`, and the rest of the routes `tests/security/no-client-userid-override.mjs` covers) should be re-run against real spoofed userId/query-param/nested-object payloads exactly as specified.

`npm run test:security-static` re-run clean this session: `[PASS] No client-supplied-userId-override pattern found.` Not modified to force a pass — same file as committed in `be092c6`.

### 7. Admin 500 bug — FIXED (2 of 2 real live bugs; the reported "3rd" was dead code, not a live bug)

**FOUND**: `services/security/audit.js` only ever exported `logEncryptionAudit`. Three call sites imported non-existent exports: `/admin/security-audit` → `securityAudit`, `/admin/performance` (a second, later `if` block) → `performanceStats`, `/admin/beta-readiness` → `betaReadiness`. This has existed since the original Emergent-era import (`03daa92`) — not a regression from any fix made in this engagement.

**ROOT CAUSE**: two different bugs, not one:
- `/admin/security-audit` and `/admin/beta-readiness`: genuinely missing implementations. Live-reproduced this round (again) via the authenticated browser: both returned `{"error":"Internal server error", ...}` HTTP 500 before the fix.
- `/admin/performance`: **investigated and found NOT to be a live bug at all.** `app/api/[[...path]]/route.js` had *two* `if (route === '/admin/performance' && method === 'GET')` blocks. The first (line ~1431, using the already-working `adminService.performance()`, which aggregates the real `perf_samples` collection into per-route p50 ttfb/lcp/cls/load) `return`s unconditionally and always matches first. The second block — the one importing the missing `performanceStats` — was unreachable dead code that could never execute. Confirmed this by tracing control flow, not by assumption.

**FIX** (no placeholders — every field below is a real computed value from an actual DB query or `process.env`, nothing hardcoded to a fixed status):
- `services/security/audit.js` now exports real `securityAudit()` and `betaReadiness()`, alongside the untouched `logEncryptionAudit()`.
  - `securityAudit()`: admin roster (from `admin_users`), admin-action counts (7d/30d) and the 25 most recent entries from `admin_audit_log`, encryption-anomaly counts and recent entries from `encryption_audit`, whether an env admin allowlist is configured, whether `ADMIN_BOOTSTRAP_ENABLED` is currently (dangerously) left on, the in-effect rate-limit budgets from `lib/rate-limit.js`, and a computed `findings` array (e.g. flags if bootstrap is on, if no admin can reach the gate at all, if the roster looks unusually large).
  - `betaReadiness()`: a real checklist — DB connectivity (implicit, since `getDb()` already had to succeed), Clerk secret/publishable keys present, at least one AI provider key present, at least one admin can reach `/admin/*` (allowlist or roster), bootstrap posture, 24h client-error volume, Razorpay configured. Each item's PASS/WARNING/FAIL is derived from an actual env var or a live query result, not asserted.
  - Deliberately did **not** implement a redundant `performanceStats` — the dead block that imported it was deleted from `route.js` instead, with a comment explaining why (the working, earlier block already serves this route). Building a second, parallel "richer" implementation nobody could ever reach would be exactly the kind of placeholder-for-its-own-sake this was told not to do.
- `app/api/[[...path]]/route.js`: removed the dead second `/admin/performance` block; the working one is untouched.

**TEST**: `node --check` on both changed files (parses clean); `npx eslint` on both (clean, no errors/warnings); `npm run test:security-static` re-run clean (unrelated to this change, confirms nothing else broke). No live test of `/admin/security-audit` / `/admin/beta-readiness` against the *deployed* preview yet — that's blocked on the same live-deploy question as item 1 (this fix is in the same commit that needs to actually land on Render). Not claiming GREEN on the live behavior until it's confirmed deployed and re-tested with a real admin session.

**DEPLOY**: pending — bundled into this round's push (see Section 8).

**LIVE RESULT**: not yet available (see above) — will re-test `/admin/security-audit` and `/admin/beta-readiness` live the moment deploy status is confirmed.

### 8. Account switching — still BLOCKED, unchanged from the previous entry

No new information changes this. Repeating it briefly rather than silently dropping it: creating or signing into a second account is authentication-on-the-user's-behalf and this agent will not do it regardless of phrasing ("controlled test identity" included). The server-side guarantee (no identity ever gets another identity's data) is already proven by the two-user repository-level test and by this round's userId-override fix; the client-side claim ("switching accounts in one browser doesn't leak stale UI state") is code-read-supported (no resume/session id cached in `localStorage`/`sessionStorage`; every list view re-fetches on mount) but **not** click-through verified, and is marked **ACCOUNT-SWITCH TEST = BLOCKED**, not GREEN.

### 9. File storage isolation — RESULT: no separate file-storage layer exists; already covered by existing tests

Investigated before writing any new test, per instruction not to invent test surfaces that don't reflect reality. Findings:
- Resumes are **not** stored as files on disk, in S3, or in GridFS anywhere in this codebase (grepped for `GridFS`, `S3Client`, `multer`, `fs.writeFile`/`createWriteStream` under `app/`, `services/`, `repositories/` — no hits outside the unrelated static city-data loader in `services/locations/`). Resume content lives as an **encrypted field** (`resume_text`) inside the ordinary `resumes` Mongo document, decrypted on read by `repositories/mongo/resume.mongo.repo.js`'s `_decrypt()`, which is called from the same userId-scoped `findById(id, userId)` / `findByUser(userId, ...)` methods already covered by `tests/security/tenant-isolation.mjs` and by this round's userId-override fixes. There is no separate access-control surface for "the file" distinct from "the document" — testing one tests the other.
- Document/DOCX exports (`/resume/export/docx`, `/resume/cover-letter/export/docx`) are generated on demand and streamed directly in the HTTP response (`new Response(buf, {...})`) — never written to a persisted, guessable-by-id location. `version_id`-based export goes through `versionsService.get(id, userId)` → `repos.resumeVersion.findByUserAndId(id, userId)`, the same safe positional-argument convention already verified for the jobs/applications/offers family. Live-tested this round with a garbage `version_id`: correctly returned `404 {"error":"version not found"}`, not a leak or a crash.
- **Conclusion**: FILE STORAGE ISOLATION = covered by existing tests, not a distinct open surface. If a real object-storage layer (S3, GridFS, or similar) is added later for any feature, it will need its own dedicated isolation test at that time — noted for the future, not fabricated now.

### 10. Doc/config correction: preview branch name

Fixed `render.yaml` (`branch: master` → `branch: milestone-1.1-preview-infra`, with an explanatory comment) and the two corresponding lines in `PREVIEW_ENVIRONMENT.md`. This cannot change an already-provisioned Render service's tracked branch by itself (Render only reads `render.yaml`'s `branch` at Blueprint-creation time) — it corrects the documentation/config for any future re-provisioning and records the finding. **If the live service really is tracking `master`, only a dashboard change (which needs your sign-in) can fix the actual deploy pipeline** — this is flagged, not silently worked around.

### Git — this round

Files changed: `services/security/audit.js` (real `securityAudit`/`betaReadiness`, header comment explaining the pre-existing bug and the dead-code finding), `app/api/[[...path]]/route.js` (deleted the dead `/admin/performance` block), `render.yaml` and `PREVIEW_ENVIRONMENT.md` (branch-name correction), this file. No changes to any userId/ownership logic this round — that fix (`d388207`/`be092c6`) is unchanged. Committed to `milestone-1.1-preview-infra` only; `main` untouched. See the commit hash recorded immediately after this entry once pushed and bundle-verified.

**Honest summary of where P0 actually stands**: the security *code* fix is GREEN (static regression test passes, reasoning verified, live-reproduction technique proven sound). The security *deployment* is RED/unconfirmed — this is the one open item blocking a real "P0 CLOSED" declaration, and it is blocked on Render dashboard access this agent does not have and will not obtain by signing in. Admin-500 is now GREEN at the code level for the two routes that were actually broken (pending the same live-deploy confirmation). Account-switch and file-storage are both resolved to honest, final statuses (BLOCKED and N/A-covered-by-existing-tests, respectively) rather than left ambiguous.

### Git — pushed and independently verified this round

Committed as `66ac0ed4f54ffc63121217d7e6e06a0ff47ca7c9` on `master` in this session's local clone. Relayed via the established bundle pipeline (cloud sandbox → `git bundle` → `SendUserFile` → `device_commit_files` into `~/Documents/.ncj-github-sync/` → `device_bash` fetch into the existing `work-repo-round8` relay clone, which already has `origin` set to `git@github.com:gauravgemini1992/jobhunter-ai-emergent.git` over the previously-provisioned `ncj_deploy_key` SSH deploy key → fast-forward-checked (`git merge-base --is-ancestor origin/milestone-1.1-preview-infra incoming-66ac0ed` → yes) → pushed).

**Independently verified post-push** (fresh `git fetch` + `git ls-remote`, not assumed from the push output): `origin/milestone-1.1-preview-infra` = `66ac0ed4f54ffc63121217d7e6e06a0ff47ca7c9`. `origin/main` = `d51e9e3b...` — **unchanged**, confirming no accidental main-branch write. No force push used (plain fast-forward the whole way).

**Immediate live re-check** (same `/api/interview/readiness` probe, run once right after the push): still pre-fix behavior — expected, since a Render build takes real time and this check was run within seconds of the push. Not re-polled further this round to avoid burning turns on a wait that has to happen regardless; the render.yaml branch-name fix (Section 10 above) is now itself part of this same pushed commit, so if that really was the blocker, the *next* commit-triggered build is the one to check. Recommend checking `/api/interview/readiness` (or asking me to) again in several minutes, or — better — checking the Render dashboard directly now that a concrete lead (branch name) exists to look for.

### Live re-check at 2026-09-01 07:44 UTC — still stale, polling stopped per instruction

Re-ran the identical `/api/interview/readiness` spoofed-userId probe ~8-9 minutes after the `66ac0ed` push (and ~4 minutes after the follow-up `690ee5f` docs-only push). **Still returns the pre-fix signature**: `{"error":"Resume not found","code":"RESUME_NOT_FOUND"}`. This is now long enough that a normal Docker build (even one with `apt-get` installs for `canvas`'s cairo/pango deps) would typically have finished. **RENDER ACCESS BLOCKED** — no dashboard session, API token, or deploy hook is available to check build/deploy status directly or trigger one manually. Per instruction, not polling further after this check.

Honest interpretation: either (a) the `render.yaml` branch-name fix pushed in `66ac0ed` doesn't actually change anything for an *already-provisioned* service (render.yaml's `branch:` is only read at Blueprint-creation time, as documented in the file's own header comment — this was flagged as a possibility, not a guaranteed fix, when it was made), meaning the live service's dashboard Branch setting genuinely needs to be checked/changed by hand; or (b) some other deploy-pipeline issue (build failure, stuck build queue, a paused/suspended free-tier service) is at play that only dashboard access can diagnose. **SECURITY STATUS unchanged: code-level GREEN, live-deployment status RED/UNCONFIRMED.** The live attack-test suite, and live re-verification of the two fixed admin routes, remain correctly gated on this and have not been run against what is confirmed to still be pre-fix code — running them now would produce misleading results.

**Action needed from you, plainly**: please open the Render dashboard for `notcookedjobs-preview` and check two things — (1) whether the most recent deploy is for commit `690ee5f`/`66ac0ed`/`e4a6a6d` or something older, and if older, whether it's stuck/queued/failed; (2) the service's "Branch" setting — if it reads `master` (which doesn't exist on the remote), that's almost certainly why nothing has deployed since infra setup, and changing it to `milestone-1.1-preview-infra` (then manually triggering "Deploy latest commit") should resolve it. I can't do either of these myself without signing in, which I won't do.

Moving on to code-level work that doesn't depend on live-deploy status, per instruction: beginning the P1 Emergent-cron migration trace.

### P1.1 — Emergent cron migration: TRACED and mitigated for preview (2026-09-01 07:46 UTC)

Per instruction to continue into P1 while live-deploy status is blocked. Read `.emergent/cron/*` in full (`webhook_crond.sh`, `watch_crons.sh`, `dispatch_webhook.sh`, `webhook-crons`, `applied.hash`):

- This is Emergent's own pod-local scheduling plumbing: a `cron`/`crond` daemon supervised by supervisord, a once-a-minute watcher that diffs a hash of `.emergent/crons.yml` (which does **not exist** in this repo — generated by Emergent's control plane at runtime, never committed) against `applied.hash` (0 bytes in this checkout — never applied here), and on mismatch calls back to Emergent's own internal API to reconcile the real crontab. The dispatcher script that would actually fire a job is generic (any `CRON_NAME`/`METHOD`/`ENDPOINT_URL_B64`), but the checked-in `webhook-crons` crontab has **zero application-level entries** — only the meta reconcile line. None of this can run on Render (no supervisord, no Emergent internal API reachability, no PVC) — confirmed already-inert there.
- The only real scheduled *application* job in the whole codebase is `services/cron/cache-warmup.service.js` (hourly job-search cache warmup), exposed as `POST /api/cron/warm-jobs-cache`, bearer-token protected, and already designed (per its own header comment and `docs/DOMAIN_MIGRATION.md`) to be scheduler-agnostic. Confirmed by reading `jobs.service.js` that there is no separate batch "ingestion" pipeline (P1.2) beyond this — job search hits provider APIs live and caches; the warmup job is what keeps that cache hot for popular queries.
- **What was actually unknown, and remains unknown**: whether Emergent's own scheduler is what's currently calling this endpoint for *production* `notcookedjobs.com` (already flagged as open in `EMERGENT_DEPENDENCY_AUDIT.md` from an earlier round). Not resolvable from this session without production Emergent access, which this round correctly did not touch.
- **Shipped regardless of that unknown**: `.github/workflows/hourly-cache-warmup.yml` — an independent GitHub Actions schedule (hourly + manual `workflow_dispatch`) that POSTs to the **Render preview's** `/api/cron/warm-jobs-cache` using a new `PREVIEW_CRON_SECRET` repo secret. This gives the preview environment its own Emergent-independent scheduler starting now. **One manual step needed from you**: add the `PREVIEW_CRON_SECRET` repository secret in GitHub (Settings → Secrets and variables → Actions) with the same value already set as `CRON_SECRET` in the Render preview service's env vars — this agent never sees or handles that value. Targets only the preview host; production `notcookedjobs.com` untouched, per the standing constraint.
- `EMERGENT_DEPENDENCY_AUDIT.md`'s "Scheduled jobs" row updated with the full trace and this mitigation.

**STATUS**: P1.1 GREEN for the preview environment (independent scheduler shipped and traceable end-to-end in code); AMBER for production (still an open, correctly-flagged unknown pending Emergent dashboard access, which is out of scope for this agent). Not claiming production's cron migration is done — it isn't.

Not yet started: P1.2 (already effectively covered — no separate ingestion pipeline exists beyond live provider search + this cache warmup, see above) and P1.3 is the same mechanism just confirmed hourly. P2 onward (resume/JD intelligence, interview intelligence, microphone, video, location, geography resumes, cover letters) not started this round — flagging honestly rather than claiming partial credit.

---

## ROUND 12 — 2026-09-01 08:20 UTC: decisive live-deploy re-check, LocationPicker international-ranking verification

### 1-3. Live deployment — RE-CONFIRMED STALE with stronger, decisive evidence (still RENDER ACCESS BLOCKED)

You reported correcting/confirming the Render branch. Re-tested live, three independent ways, all pointing the same direction:

1. **The original probe, re-verified with an extra sanity check this round**: before re-running `POST /api/interview/readiness` with a spoofed `userId`, first confirmed via `GET /api/resume/list` that resumeId `958e6a29-23b9-41b7-973b-474fd0aa2194` is genuinely one of this session's own 4 resumes (ruling out "maybe the resume just isn't ours anymore" as an alternate explanation for `RESUME_NOT_FOUND`). It is. The spoofed-userId probe still returns `{"error":"Resume not found","code":"RESUME_NOT_FOUND"}` — the exact pre-fix signature — including with cache-busting query params and `Cache-Control: no-cache` headers, and `cf-cache-status: DYNAMIC` + a fresh `rndr-id` on every call confirms each request reaches Render's origin fresh, not a cached response.
2. **The two admin routes fixed in `66ac0ed`**: `GET /admin/security-audit` and `GET /admin/beta-readiness` both still return `HTTP 500 {"error":"Internal server error"}` live — this session's authenticated user passed the admin gate (no 403), so this is hitting real admin code, and it's still the pre-fix code (confirms `services/security/audit.js` on the live deployment still only exports `logEncryptionAudit`).
3. **`/admin/performance`**: still correctly `200` with real data — consistent either way (this route was never actually broken, live or otherwise; see Round 11).

**Conclusion, stated plainly**: the live Render preview has not deployed *any* commit from this entire engagement — not `d388207`, not `66ac0ed`, not `dac6665`. Whatever branch/deploy correction was made has not yet resulted in a new build taking effect, at least not as of this check. **RENDER ACCESS BLOCKED** (repeating once, per this round's instruction) — no dashboard session, API token, or deploy hook exists in this environment; this agent will not sign in to obtain one. Not asking for another manual check — reporting this once and moving on, per instruction. SECURITY STATUS: **code-level GREEN, live-deployment status still RED.** The live attack suite (item 2) and live re-verification of the admin fix (item 5) cannot honestly be run yet — doing so against confirmed pre-fix code would prove nothing new and risks being misread as a real live GREEN result later. Both remain correctly gated on this.

### 4. Security regression — GREEN, re-confirmed

`npm run test:security-static` re-run clean in the repo this round: `[PASS] No client-supplied-userId-override pattern found.` Not modified.

### 12. Global location UX — international ranking VERIFIED CORRECT (no bug found); visual polish NOT attempted this round, honestly

Read `packages/ui/jobs/LocationPicker.jsx` in full. Before touching anything, checked whether the specific ranking requirement in your message was already met: wrote a small one-off Node script against the actual `packages/locations/countries.json` dataset (no rendering needed) and confirmed:
- Query `"i"` → `["Iceland","India","Indonesia","Iran","Iraq","Ireland","Israel","Italy"]` — **exactly** the order you specified.
- Query `"ind"` → `["India","Indonesia"]` — correct.

This works because the underlying dataset is already alphabetically sorted and the component's three-tier ranking (whole-name-prefix → word-start → substring, from Round 8) preserves that order within each tier. **No functional bug exists here — confirmed, not assumed.** The component is also already hierarchical (Worldwide/Remote/Country/Region/City), keyboard-navigable (arrow keys, Enter, Escape, Backspace-to-go-back), has correct ARIA roles (`listbox`/`option`/`aria-expanded`/`aria-selected`), and is scroll-safe (`max-h-[50vh] sm:max-h-72 overflow-y-auto`).

**What I did not do, and why**: your complaint is that it visually "looks poor" — a rendering/styling judgment I can't respond to responsibly without seeing it rendered. I tried to stand up a local dev server in this sandbox to screenshot it: `next dev` boots, but this sandbox's `.env` has empty Clerk keys (same limitation hit in every prior round trying `next build`), and every page in this app is wrapped in `ClerkProvider`, so rendering any real page here isn't currently possible; the live preview is confirmed stale so screenshotting it wouldn't show current code either. Rather than guess at Tailwind classes with no way to verify the result — which would repeat exactly the "claims something is fixed without evidence" failure mode this whole engagement has been correcting for — I'm leaving the visual styling untouched this round and flagging it as **BLOCKED on having a working render target** (either a live, current deploy, or Clerk test keys in this sandbox). If you can supply either, I can do this properly with real before/after screenshots.

### 7-9. Emergent scheduler — unchanged from Round 11, still shipped

`.github/workflows/hourly-cache-warmup.yml` (committed `dac6665`) already does everything item 8 asks: runs hourly (`cron: '0 * * * *'`) plus `workflow_dispatch` for manual runs, authenticates via a `PREVIEW_CRON_SECRET` **GitHub Actions secret** (never in source — the workflow reads it from `secrets.PREVIEW_CRON_SECRET` at run time only), targets **only** the Render preview URL (`notcookedjobs-preview.onrender.com`) — never production — logs the HTTP status and response body, and fails the run (non-zero exit) on a non-200 so failures are visible in the Actions tab instead of silently swallowed. Preview vs. production separation is stated explicitly in the file's own header comment. **Still needs**: the one-time human step of adding the `PREVIEW_CRON_SECRET` repo secret (I never see that value), and — per item 9 — production needs its own separate scheduler pointed at its own host before Emergent can be turned off; not built yet since it would need production's real `CRON_SECRET` and host, neither of which this agent should be handling without your explicit go-ahead given the "never touch production" constraint.

### 10, 13-21 — NOT STARTED this round, stated plainly rather than padded

Job ingestion from Greenhouse/Lever/Ashby/SmartRecruiters/Workday, hourly-refresh pipeline with the full field schema you specified, job-search default-to-global behavior, the resume/JD evidence-classified optimizer, balanced ATS scoring, geography-specific resume/CV formatting, targeted cover letters, JD-specific interview question generation, microphone root-cause/real-device testing, and video real-device testing are **all still open** — each is a substantial, multi-session build (several involve new external API integrations requiring credentials I don't have and won't fabricate; the microphone/video items explicitly require real-device/real-browser testing this cloud sandbox cannot perform). Flagging this honestly rather than claiming partial credit on any of them: **NOT STARTED**, not AMBER, not GREEN.

### 22. Final Emergent shutdown gate — NOT MET, not close

Security: code-level items are GREEN, but "client userId attacks blocked" and "admin security fixed" cannot be marked GREEN until live-verified against a deployment that's actually running the fix — currently BLOCKED, not GREEN. Infrastructure: scheduler-independent for preview only, not production. Product/Job-platform/Career-intelligence sections: not started. **Nowhere close to "EMERGENT SAFE TO SHUT DOWN"** — stated explicitly so this isn't left ambiguous.

---

## ROUND 12A — 2026-09-01 08:39 UTC: Render deploy blocker isolated to Render's own config (GitHub side fully cleared)

Investigated every non-credential route available from GitHub (already-authenticated browser session, no new sign-in):

- `github.com/gauravgemini1992/jobhunter-ai-emergent/settings/hooks` — **no classic webhooks configured** on this repo at all.
- `github.com/gauravgemini1992/jobhunter-ai-emergent/settings/installations` — **Render's GitHub App IS installed and has access to this exact repo** (listed by name, alongside Claude Design Import and Emergent.sh). This rules out "wrong repository" and "service detached from GitHub" at the App-connection level.
- Attempted to open the Render App's installation config (`github.com/settings/installations/157776471`) to see its exact repo-access scope — GitHub gated this behind **sudo-mode re-verification** (an email-confirmation step-up). Did not proceed — completing an identity re-verification step is an authentication action on the user's behalf, which this agent will not do under any circumstance, so this specific page could not be inspected.
- `github.com/gauravgemini1992/jobhunter-ai-emergent/deployments` — **404, page not found**. `github.com/gauravgemini1992/jobhunter-ai-emergent/commit/8b73686...` — **no commit status/check of any kind** (no Render deploy indicator, green/red/yellow). The repo's own homepage lists no "Environments" in the sidebar. Together these mean Render is not using GitHub's native Deployments/commit-status API to report back for this repo — either by design, or because nothing has fired.
- The repo homepage itself confirms **pushes are landing correctly**: "milestone-1.1-preview-infra had recent pushes 17 minutes ago" — matching this session's own pushes exactly.

**Conclusion**: every part of the chain this agent can observe from outside Render — the git push, GitHub's receipt of it, and Render's GitHub App having the correct repo access — is healthy. The break is entirely inside Render's own service configuration, build pipeline, or deploy trigger logic, none of which is visible without a Render dashboard session or API token, neither of which exists in this environment.

**RENDER CONTROL PLANE BLOCKED.**

One-time manual action needed (see chat reply for the exact, short version): open the `notcookedjobs-preview` service's Build & Deploy settings in the Render dashboard, confirm/set Repository = `gauravgemini1992/jobhunter-ai-emergent` and Branch = `milestone-1.1-preview-infra`, confirm Auto-Deploy is on, then manually trigger "Deploy latest commit" (target commit `8b73686`, or whatever is HEAD of `milestone-1.1-preview-infra` at the time) and check the Events/Logs tab for the new deploy.

No product feature work performed this round, per instruction. Live attack-suite re-test and admin-route re-verification remain correctly withheld until a deploy of `8b73686` (or later) is confirmed live by actual behavior, not by SHA alone.

---

## ROUND 13 — 2026-09-01 09:32 UTC: LIVE deploy confirmed GREEN, full live security re-verification, Emergent inventory closed out

### Phase A — Live deployment: CONFIRMED LIVE (GREEN)

Live-tested via the authenticated browser session against `https://notcookedjobs-preview.onrender.com` (not GitHub SHA alone, per instruction). `GET /api/health` → 200, `status: online`. The decisive behavioral proof: `POST /api/interview/readiness` with our own real resumeId and a spoofed body `userId` now returns **`200` with real computed readiness data** (`engine_version v3.1.6`, actual scores) instead of the old `RESUME_NOT_FOUND` — this is only possible if the server used the trusted Clerk session identity, not the spoofed one, to find the resume. Deploy confirmed live and correct. No manual redeploy triggered — none was needed.

### Phase B — Live authorization / tenant isolation: GREEN, tested with real API responses and returned document state

- `POST /api/jobs/save` with `userId: "attacker_spoofed_userid_r13"` in the body → response document's `userId` field is the real authenticated `user_3IeGuXBFCZiIdPyISfMFlYcHh5t`, not the spoofed value. Also confirmed it lands in *our own* `/api/jobs/saved` list. Cleaned up afterward (`/api/jobs/unsave`).
- `POST /api/settings/preferences` with a spoofed `userId` and a unique marker field → the marker landed on our own account (`GET /api/settings/preferences` returned it), proving the trusted identity was used, not the spoofed one.
- `POST /api/career-profile` with a spoofed `userId` → 200, but the Zod schema (no `userId` field, already known from Round 11) meant the update didn't even reach persistence as sent — no cross-tenant effect either way.
- Cross-tenant/nonexistent-resource-id probes across `applications` (GET-by-id, PATCH stage), `resume/variants` (GET by masterResumeId), `resume/export/docx` (POST by version_id), and `nova/recommendations/:id/dismiss` — every fake/unowned id returned `404`/empty list/graceful no-op, never another user's data, never a crash.
- Read/create/update/delete summary: **create** — trusted userId always wins (jobs/save, preferences, career-profile). **read** — nonexistent/unowned id → 404 or empty, never a leak (applications, variants). **update** — nonexistent id → 404, no silent success (applications stage). **delete** — not separately re-tested live this round (already covered by the repository-level two-user test in earlier rounds); the delete code path is unchanged since then.
- No second real Clerk account was created or signed into, per the standing constraint — every test used fabricated userIds in payloads and nonexistent/random resource ids, never a real second identity.

### Phase C — Permanent security tests: `test:security-static` GREEN, `test:security-tenant-isolation` still BLOCKED (environment, not a failure)

`npm run test:security-static` → `[PASS] No client-supplied-userId-override pattern found.` `npm run test:security-tenant-isolation` → confirmed this round that the *only* obstacle is `MONGO_URL is not configured for this environment` (re-verified by fixing the unrelated `@/` path-alias resolution via the same esbuild-bundle technique used before, isolating the real blocker precisely) — this cloud sandbox has no Atlas network path, as established every round. Not RED, not skipped silently: **BLOCKED**, needs an environment with real Atlas access to actually execute.

### Phase D — Admin security: GREEN, live-verified

`GET /admin/security-audit` (now live and working, code from `66ac0ed`) shows, from the real database: `admin_bootstrap_enabled: false`, `admin_env_allowlist_configured: false`, and exactly **one** admin account in the roster, `source: "auto-bootstrap"` — meaning the one-time, explicitly-opt-in bootstrap fired legitimately once and is now correctly off. No accidental/automatic promotion possible by any code path (confirmed by code + this live evidence together). `GET /admin/beta-readiness` → 200, real checklist, all PASS. `GET /admin/performance` → 200, real perf-sample aggregation, confirmed not routing into the dead code that was deleted in `66ac0ed`. Rate limiting on `/admin/*` unchanged since Round 10, still in the code path this deploy is running.

### Phase E — Security level model: reconciled to the Round-13-requested hierarchy

Reorganized `SECURITY_MODEL.md` to match the requested L0 Public / L1 Authenticated User / L2 User-Owned Sensitive Operations / L3 Support-Internal / L4 Break-Glass-Super-Admin structure (previously L0/L1/L2-admin/L3/L4 — same underlying enforcement, different labels/grouping). L2 now explicitly names the sensitive-operations subset (resume gen, ATS, interview, exports, AI-generated info) and cites this round's live tests as its evidence. L4 folds the prior separate "admin" and "break-glass" sections together (there never was a separate break-glass path) and adds this round's live bootstrap/roster evidence. L3 unchanged: explicitly NOT IMPLEMENTED, DEFAULT DENY, and deliberately not built. No new privileged capability was added anywhere in this pass — documentation-only change plus the live evidence it now cites.

### Phase F — Emergent dependency inventory: CLOSED OUT this round, one real fix shipped

Full repo-wide `grep -rliE emergent` sweep (all `.js/.jsx/.json/.md/.yml/.env*/.sh`, excluding `node_modules`/`.next`/`.git`). Every runtime code file that mentions "Emergent" was individually checked for an actual functional dependency (not just a comment):

| Item | Classification | Notes |
|---|---|---|
| `.emergent/cron/*` (crond plumbing, reconcile loop, dispatcher) | **A** on a real Emergent-hosted environment (if production still runs there, this is literally how it schedules jobs); **C. dead code** on Render (confirmed inert — no supervisord, no reachable Emergent internal API) | Traced in full Round 11; not touched again this round. Not safe to delete — production may still depend on it. |
| `.emergent/emergent.yml`, `.emergent/markers/*` | **D.** Emergent's own workspace bootstrap bookkeeping (image name, job id, timestamps) | Never read by any app code (confirmed by grep) — cosmetic to the running application either way. |
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` (`.env`, `.env.example`) | **C.** Dead/unused — confirmed by grep across `services/`, `app/`, `lib/`, `repositories/` that no code reads either var; `services/ai/providers/index.js` explicitly confirms no Emergent LLM proxy fallback exists | Already marked deprecated in `.env.example` from an earlier round. |
| `scripts/pre-deploy/01-env-vars.sh` REQUIRED list included both vars above | **Was E — an active migration blocker**: this script would `exit 1` (hard-fail) a genuinely Emergent-independent deployment for lacking credentials the app never uses | **FIXED this round** — removed both from `REQUIRED`, with a comment explaining why (commit below). |
| Comments in `next.config.js`, `services/ai/providers/index.js`, `services/cron/cache-warmup.service.js`, `services/security/audit.js` mentioning "Emergent" | **D.** Documentation/comments only, several of them actively confirming independence rather than depending on it | No change needed. |
| Legacy Emergent CORS hostnames | **F, already done** | Removed in Round 9 commit `e5bd29c`; re-confirmed this round via grep — zero remaining references in `next.config.js`/`middleware.js`. |
| Every `.md` file matched (audit/planning/testing docs, `README.md`, `docs/*`, `ops/*`) | **D.** Documentation only | Unchanged — this is the existing migration-planning corpus. |
| Production hosting (`notcookedjobs.com` itself), MongoDB provenance, production secret injection | **E. still not migrated** — unchanged from every prior round's finding | Out of scope for this agent to resolve directly (needs the user's access to Emergent's own dashboard); tracked, not silently dropped. |
| Production's actual cron trigger for `/api/cron/warm-jobs-cache` | **UNKNOWN**, unchanged from Round 11/12 | Same open question as before — cannot be resolved without production Emergent access. |

**Nothing was deleted this round.** The only functional change is the `01-env-vars.sh` fix, which does not touch production and does not remove anything Emergent-related from disk — it only stops a deploy-check script from demanding unused credentials.

### Git — this round

Files changed: `SECURITY_MODEL.md` (level reconciliation), `scripts/pre-deploy/01-env-vars.sh` (Emergent-var requirement removed), this file. Commit SHA and push verification recorded immediately below.

---

## ROUND 14 — 2026-09-01: Complete Emergent exit audit, cutover plan, migration tooling, zero-dependency checklist

No production/main/Emergent/DNS/MongoDB action taken. This round is
entirely planning, classification, and dry-run-capable tooling, per the
round's own explicit safety rules.

### Phase 1 — `EMERGENT_EXIT_MASTER_PLAN.md` created

Consolidated every prior audit pass into one current component table
(hosting, deployment, env vars, database, scheduled jobs, webhooks,
external APIs, file storage, AI, auth, email, background jobs, DNS, SSL,
monitoring, backups, migrations, third-party integrations), each row
classified GREEN/AMBER/RED. Reconciles the three previously-inconsistent
classification schemes used across earlier rounds into one. Confirms, by
fresh grep this round, that file storage has zero Emergent (or any)
blob-storage dependency — resumes are encrypted text inside MongoDB
documents, not a separate storage system.

### Phase 2 — Production database: still, correctly, BLOCKED

Restated formally, per the round's exact required phrasing:
**BLOCKED — production database credentials/access required.** Every
available source has been checked across this entire engagement; none
reveals production's real `MONGO_URL`. Preview/production isolation is
confirmed with high confidence (separate, freshly-provisioned Atlas
cluster, never sharing a connection string with anything else). No
production database has been read, connected to, or touched.

### Phase 3 — `PRODUCTION_DATA_MIGRATION_PLAN.md` + `scripts/migration/verify-migration.mjs`

Full migration design (mongodump → mongorestore into a new, separate Atlas
database → verification, never an in-place overwrite). Corrected the
collection inventory against the real code (previous passes' guesses were
approximate; this round grepped `packages/config/constants.js`'s
`COLLECTIONS` map and every repository's `super('<name>')`/index
definitions for the accurate list). Built a read-only, dry-run-capable
verification script that auto-discovers collections via `listCollections()`
rather than a hardcoded list (avoids drift as new collections get added),
reports source count → destination count → ownership count → orphan count
→ duplicate count per collection, and refuses to run against a
configured destination without an explicit
`--i-understand-this-reads-production-data` flag. Syntax-verified
(`node --check`) and confirmed to fail closed with a clear error when no
`SOURCE_MONGO_URL` is configured — matching this environment's existing
honest-blocker pattern (same as `tenant-isolation.mjs`). Added
`npm run migration:verify` to `package.json`. Not run against any real
database this round (none reachable from this sandbox); ready to run
against preview's own Atlas cluster as a stand-in once someone wants to
smoke-test it before production access exists.

### Phase 4 — `PRODUCTION_CUTOVER_PLAN.md`: Render adopted as the production target, Hetzner reconciled as fallback

Explicitly resolves the prior-rounds' Hetzner-vs-Render ambiguity: since
Render's control-plane issue was fixed and the preview has been live-GREEN
since Round 13, promoting that same proven architecture to production
carries materially less implementation risk than standing up a new
Hetzner VPS from scratch — Hetzner's sizing/security/Caddy design
(`INDEPENDENT_HOSTING_PLAN.md`) is kept as a documented fallback, not
pursued in parallel. Full CURRENT → MIGRATION → VALIDATION → CUTOVER →
DNS → OBSERVATION → EMERGENT SHUTDOWN structure written, each phase citing
what evidence gates it. Domain has NOT been moved. DNS has NOT been
changed. Emergent has NOT been shut down.

### Phase 5 — Scheduler adequacy: sufficient as-is, sized recommendation only if needed

`.github/workflows/hourly-cache-warmup.yml` already covers trigger,
auth, logging, and failure-visibility (a non-zero exit shows as a red X in
GitHub's UI). Recommended smallest-possible upgrade path (an in-workflow
retry step, a lightweight uptime check on the job's effect) rather than
new infrastructure, explicitly ruling out a hosted queue/Redis/dedicated
scheduler as unjustified for a single idempotent hourly HTTP call.

### Phase 6 — Formal cleanup classification (WHAT/WHY/EVIDENCE/RISK/ROLLBACK)

Produced for every removal candidate this engagement has ever identified:
`EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` (already safe, already handled),
`.emergent/cron/*` (NOT SAFE — may still be load-bearing on production),
`.emergent/emergent.yml`/`markers/*` (NOT SAFE, same reason),
`ALLOW_IFRAME_EMBED` (low-risk, optional future polish), plus the two
already-completed removals (Round 9 CORS hostnames, Round 13's
`01-env-vars.sh` fix) recorded for the historical record. **Nothing was
deleted this round.**

### Phase 7 — DNS/domain cutover plan (folded into `PRODUCTION_CUTOVER_PLAN.md`)

Reconciles `docs/DOMAIN_MIGRATION.md`'s original registrar-DNS-focused
instructions against the confirmed fact (`PRODUCTION_LIVE_SITE_AUDIT.md`)
that Cloudflare's anycast IPs sit in front of the real origin — the actual
cutover step is almost certainly inside a Cloudflare zone this agent
cannot access, not a generic registrar panel. Full checklist covering
A/AAAA/CNAME, SSL mode, www/apex behavior, canonical URL, Clerk allowed
origins, CORS origins, OAuth (Clerk-dashboard-only, no code change),
Razorpay webhook URL update, robots.txt/sitemap (auto-derived from
`NEXT_PUBLIC_BASE_URL`, no manual step), and confirmation that no
hardcoded Emergent hostname exists anywhere in the codebase today. DNS has
NOT been touched.

### Phase 8 — `EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md`

19 items, honestly scored: **0 of 19 fully checked for production.**
Several marked `PREVIEW-PROVEN` (application runtime, AI independence,
job-board APIs, scheduled-job mechanism, deployment pipeline) — meaning
the exact replacement is already live and working against preview, just
not yet pointed at production. The rest trace back to the single Phase 2
blocker (production database location/credentials) or to DNS/Cloudflare
access this agent doesn't have.

### 16-item deliverable summary

1. **Current production architecture**: unconfirmed origin behind
   Cloudflare, most likely still Emergent.
2. **Complete Emergent dependency inventory**: `EMERGENT_EXIT_MASTER_PLAN.md`
   §1's full table.
3. **Already independent**: AI/LLM, auth mechanism, webhooks, external job
   APIs, file storage (architecturally), background jobs (none exist), the
   entire preview hosting stack.
4. **Must be migrated**: production database, production secret retrieval,
   production hosting itself, DNS.
5. **Production database status**: BLOCKED — production database
   credentials/access required (unchanged conclusion, now formally
   restated per Phase 2's exact required format).
6. **Scheduler status**: preview mechanism proven sufficient; production
   trigger source unknown; no new infrastructure recommended.
7. **Hosting status**: AMBER — Render architecture proven on preview, not
   yet stood up for production.
8. **Domain/DNS status**: RED — needs Cloudflare zone access this agent
   does not have.
9. **Data migration plan**: `PRODUCTION_DATA_MIGRATION_PLAN.md` +
   `scripts/migration/verify-migration.mjs`, both written and
   syntax-verified, neither run against real data yet.
10. **Cutover plan**: `PRODUCTION_CUTOVER_PLAN.md`, full structure written.
11. **Safe to remove now**: nothing new — the two already-completed
    Round 9/13 cleanups remain the only actual removals to date.
12. **NOT safe to remove**: `.emergent/cron/*`, `.emergent/emergent.yml`,
    `.emergent/markers/*` — may still be load-bearing on production.
13. **Exact user actions required**: (a) confirm production's real
    `MONGO_URL`/host via whatever secure channel the user prefers (never
    pasted into chat); (b) confirm or provide access to wherever
    production's other secrets currently live; (c) Cloudflare zone access
    or a willingness to make the DNS changes directly when the plan says
    to; (d) a decision on migrate-existing-data vs. fresh-start (see the
    cutover plan's honesty note).
14. **Security impact**: none — no security posture change this round;
    Round 13's live-verified GREEN security status is unaffected and
    unchanged.
15. **GREEN/AMBER/RED status**: security remains GREEN (Round 13,
    unchanged); Emergent exit is AMBER overall — real, proven progress on
    every item this agent can act on without production access, RED on
    the specific items that need it.
16. **Ready to shut down Emergent**: **No.** Production database, secrets,
    hosting, and DNS are all still unresolved without the user's direct
    access. This is the honest, unchanged conclusion this engagement has
    reached every time this question has been asked.

### Git — this round

New files: `EMERGENT_EXIT_MASTER_PLAN.md`, `PRODUCTION_DATA_MIGRATION_PLAN.md`,
`PRODUCTION_CUTOVER_PLAN.md`, `EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md`,
`scripts/migration/verify-migration.mjs`. Modified: `package.json` (added
`migration:verify` script), this file. Commit SHA and push verification
recorded immediately below.

---

## ROUND 15 — 2026-09-01: Production discovery, prod-vs-preview comparison, env inventory, migration map extension, production Render design

No production, main, DNS, or Emergent action taken. Two POST requests were
sent during discovery (to the cron endpoint and the Razorpay webhook, both
unauthenticated) purely to confirm route existence/auth posture — both
returned `401` with no observable side effect, exactly as designed.

### Phase 1 — `PRODUCTION_DISCOVERY_REPORT.md`

Safe, read-only inspection of `notcookedjobs.com`/`www.notcookedjobs.com`
via `curl` and public DNS-over-HTTPS lookups. **Headline finding:**
production is very likely still served through Emergent's own platform
layer, running this exact codebase — four independent, code-corroborated
pieces of evidence: (1) `__emg_vid`/`__emg_sid` cookies on every response,
confirmed by grep not to be set by any code in this repo; (2)
`ALLOW_IFRAME_EMBED` is confirmed live-`true` in production (`X-Frame-
Options: ALLOWALL`, `frame-ancestors *;`) — an env var whose own code
comment says it exists specifically "for Emergent preview"; (3) `via: 1.1
google` appears only on production responses, consistent with
Google-fronted infrastructure Emergent's platform may run on; (4)
`GET /api/health` on production is byte-identical to this repo's own
handler and to preview's response — confirming production runs this same
codebase, not a different Emergent-original app. Also confirmed: DNS
authoritative nameservers are Spaceship (`launch1/2.spaceship.net`), not a
Cloudflare-owned zone as earlier rounds assumed — a correction that
narrows where the eventual DNS change needs to happen. TLS certificate
inspection was attempted but is unreliable from this sandbox (its own
outbound traffic is intercepted by Anthropic's egress gateway,
re-signing TLS) — reported honestly as unobservable rather than presented
as a false finding. **Bonus finding**: production's Clerk instance
(`living-wahoo-6.clerk.accounts.dev`, `pk_test_...`) is itself a
development-mode Clerk instance, not a live production Clerk application
— discovered by reading the public, non-secret publishable key embedded
client-side, confirmed distinct from preview's own separate dev instance
(no shared accounts between the two).

### Phase 2 — `PRODUCTION_VS_PREVIEW_COMPARISON.md`

Full dimension-by-dimension GREEN/AMBER/RED comparison. Two genuinely new
findings worth the user's attention independent of the Emergent exit:
production's CORS policy is currently wide open (`CORS_ORIGINS=*`,
confirmed via header observation + code reading of `next.config.js`'s
default), more permissive than preview's safer default; and the Clerk
dev-mode finding above, which changes "retrieve production's Clerk keys"
from a simple lookup into a real decision the user needs to make (reuse
the existing dev instance, or stand up a genuine production Clerk app).

### Phase 3 — `PRODUCTION_ENVIRONMENT_INVENTORY.md`

Full variable inventory in the requested column format. Five previously-
unknown rows moved to confirmed/partially-confirmed status purely through
public, credential-free observation this round (`NEXT_PUBLIC_BASE_URL`,
`CORS_ORIGINS`, `ALLOW_IFRAME_EMBED`, the Clerk publishable key/instance,
`DEFAULT_AI_PROVIDER`). Every remaining `RED` row is a true secret,
never observable externally by design, or configuration this agent has no
access to — no further external probing can close those.

### Phase 4 — `PRODUCTION_DATA_MIGRATION_PLAN.md` extended

Added a collection-by-collection migration map (source/destination/
ownership field/method/validation/rollback/risk, uniform across every
collection given the auto-discovery design). Confirmed by reading
`mongo.client.js`'s actual index-bootstrap code: exactly one unique
constraint exists in the whole schema (`payment_events.eventId`), zero TTL
indexes exist anywhere, and no cross-collection foreign keys are enforced
at the database level (expected for MongoDB, noted for completeness).
`verify-migration.mjs` remains read-only, unchanged in mechanism.

### Phase 5 — `PRODUCTION_RENDER_SETUP.md` + `render-production.yaml`

Designed a third, fully independent Render service
(`notcookedjobs-prod-validation`) with its own temporary Render-issued
hostname — no domain switch, no effect on the existing preview service or
production. **Critical finding baked into the design**: confirmed via
`git merge-base --is-ancestor` (run against the relay repo's fetched
`origin/main` and `origin/milestone-1.1-preview-infra`) that `main` and
the preview branch have genuinely diverged (110 commits difference, `main`
is NOT an ancestor of the preview branch) — every security fix this
engagement has built lives only on `milestone-1.1-preview-infra`.
`render-production.yaml` is deliberately configured to deploy from that
branch, not `main`, with a prominent comment explaining why, specifically
to prevent a future round from accidentally deploying pre-security-fix
code as "production." No Render API access exists in this session
(confirmed empty again) — the blueprint is fully designed and committed,
not applied; applying it requires the user's own Render dashboard login.

### Phase 6 — Data strategy (folded into `PRODUCTION_CUTOVER_PLAN.md`)

Formal migrate-vs-fresh evaluation across every listed data type (users,
resumes, ATS history, applications, interviews, Nova data, subscriptions,
saved searches/favorites, job history, audit records). **Recommendation
unchanged from the standing default: migrate.** Nothing found this round
constitutes evidence that migration is infeasible — only that it's
currently blocked on access, a different and temporary condition.

### Phase 7 — Gate sequence added to `EMERGENT_EXIT_MASTER_PLAN.md`

Nine explicit gates (Production discovered → ... → Emergent shutdown
approved), each scored honestly: **GATE 1 GREEN** (production discovered),
**GATES 2-3 AMBER** (infrastructure and migration tooling designed/built,
not yet executable without user access), **GATES 4-9 RED**, each correctly
blocked behind the one before it — no gate skipped or marked ahead of its
prerequisite.

### Phase 8 — user actions

See this round's chat report's USER ACTION REQUIRED section — kept to
genuinely-required dashboard/access items only, no request to paste any
secret into chat.

### Phase 9 — no product development started

Confirmed: no ingestion, location UI, resume/JD engine, ATS optimization,
geography features, interview intelligence, microphone, or video work was
started or touched this round.

### Git — this round

New files: `PRODUCTION_DISCOVERY_REPORT.md`,
`PRODUCTION_VS_PREVIEW_COMPARISON.md`, `PRODUCTION_ENVIRONMENT_INVENTORY.md`,
`PRODUCTION_RENDER_SETUP.md`, `render-production.yaml`. Extended:
`PRODUCTION_DATA_MIGRATION_PLAN.md` (collection-by-collection map),
`PRODUCTION_CUTOVER_PLAN.md` (data-strategy evaluation),
`EMERGENT_EXIT_MASTER_PLAN.md` (nine-gate sequence). Modified: this file.
Commit SHA and push verification recorded immediately below.

---

## ROUND 16 — 2026-09-01: Independent production architecture built (design + tooling), CI gap closed, security/Emergent gates re-verified

No production, main, DNS, Emergent, or www.notcookedjobs.com action taken.
No Render service was created (no Render API access this session,
confirmed empty again) — every deliverable below is either a committed
design/config artifact ready for the user to apply, or a check/tool that
runs safely today.

### Phase 1/2 — `render-production.yaml` audited against the real repo

Verified against the actual Dockerfile (EXPOSE 3000, CMD node server.js,
canvas/PDF system libraries), package.json scripts, and `/api/health`
route — every value already matched (branch, Dockerfile path, health
check). **Real finding, not a false alarm**: this repository has **zero
GitHub Actions CI workflows** beyond the cron-trigger
`hourly-cache-warmup.yml` — meaning the live preview service's manually-set
"Auto-Deploy: After CI checks pass" (Round 13) has no check that could
ever satisfy it. Documented in `render-production.yaml`'s header comment;
the new service deliberately uses plain commit-triggered auto-deploy
instead, and a real CI workflow (`production-readiness.yml`, see Phase 11
below) was added specifically to give that setting something legitimate
to gate on going forward, for both services.

### Phase 3 — `PRODUCTION_ENV_CONTRACT.md`

Full variable table in the exact requested column format
(Required/Secret/Source/Production Status/Preview Status/Action), plus
explicit Emergent-only/preview-only/production-only/public/secret
classification buckets. No secret values recorded.

### Phase 4 — `CLERK_PRODUCTION_MIGRATION_PLAN.md`

Two honestly-laid-out paths: keep production's existing dev-instance Clerk
app (zero user migration, this agent's default recommendation) vs. stand
up a real production Clerk application (requires Clerk's own user-import
mechanism or forcing every existing user to re-register — a real cost,
not glossed over). Confirmed by fresh grep: no Clerk webhook route or
signature-verification code exists anywhere in this codebase — nothing to
reconfigure on that front either way. No change made to production's
actual Clerk instance.

### Phase 5 — Migration tooling hardened

`scripts/migration/verify-migration.mjs` gained an explicit `DRY_RUN=true`
mode (always wins over any destination configuration) and a printed
source/destination database-name confirmation banner at start, on top of
its existing read-only design and `--i-understand-this-reads-production-
data` acknowledgment flag. `node --check` re-verified; confirmed it still
fails closed with no `SOURCE_MONGO_URL` regardless of `DRY_RUN`. Not run
against any real database — none reachable from this sandbox.

### Phase 6 — `PRODUCTION_SCHEDULER_DESIGN.md`

Documents what already exists (hourly cache-warmup → live
`ProviderRegistry` aggregation across 9 job-board APIs, per-provider
health tracking) and designs the two genuinely missing pieces
(stale-job cleanup, cross-run provider-failure backoff) as small additions
to existing classes — not new infrastructure. Neither was built this
round.

### Phase 7 — `JOB_INGESTION_ARCHITECTURE.md`

Full design for future direct Greenhouse/Lever/Ashby ATS ingestion:
company registry (`ingestion_sources`), adapter interface matching the
existing provider-registry pattern, normalization schema (every field
Round 16 listed), dedup strategy, freshness/staleness lifecycle, and an
explicit 5-step implementation sequence for a future round. Deliberately
does not hardcode current ATS API URL formats as fact — flags verifying
those live as the first task of whichever round actually builds this.
Nothing ingested or built this round.

### Phase 8 — `PRODUCTION_OBSERVABILITY_PLAN.md`

Documents real existing observability (`/api/health`,
`/admin/system/health`'s live DB ping + AI/Clerk/Adzuna config checks,
`/admin/providers`, `/admin/performance`, `/admin/errors/*`,
`/admin/security-audit`, `/admin/beta-readiness`) and designs the specific
gaps (a public `/api/ready` endpoint, scheduler-health surfacing,
ingestion-health once ingestion exists, backup verification once migration
happens). None of the new pieces were built this round.

### Phase 9 — Security gate re-verified

`npm run test:security-static` → PASS (unchanged). `npm run
test:security-tenant-isolation` → re-confirmed, via the same esbuild-bundle
technique as every prior round, that the sole blocker remains
`MONGO_URL_MISSING` — an honest environment limitation, not a regression.
No live production security testing claimed.

### Phase 10 — Fresh Emergent dependency sweep

Full repo-wide re-grep this round (not reused from a prior pass). Every
match classified D (documentation/comments) or E (env-var
documentation/workspace metadata) except `.emergent/cron/*.sh`, unchanged
at A-on-real-Emergent-host/C-dead-code-on-Render. **Confirmed: A = 0,
B = 0, C = 0 for the independent Render production runtime**, exactly as
requested. Nothing deleted.

### Phase 11 — Deterministic production-readiness check built and wired in

`scripts/pre-deploy/12-production-independence.sh` (new): checks zero
Emergent runtime env-var references, `render-production.yaml` has no
premature domain/custom-domain wiring, the scheduler workflow still
targets only the preview host, the migration script still has its
required safety flag and no write/delete calls, `/api/health` exists,
Dockerfile/both render blueprints agree on the health-check path, and
every required planning document exists. Fails clearly and specifically
on every check (verified: caught two real issues during development — a
comment-text false positive, since fixed, and the two docs that didn't
exist yet until this round created them). Wired into
`scripts/pre-deploy/run-all.sh` as check 12. Also added
`.github/workflows/production-readiness.yml` — a new, always-available,
zero-setup CI status check (security-static + this new guard, lint
reported but non-blocking given 67 pre-existing, out-of-scope lint
errors) that closes the "Auto-Deploy: After CI checks pass" gap identified
in Phase 1/2.

### Phase 12 — Git

New files: `.github/workflows/production-readiness.yml`,
`CLERK_PRODUCTION_MIGRATION_PLAN.md`, `JOB_INGESTION_ARCHITECTURE.md`,
`PRODUCTION_ENV_CONTRACT.md`, `PRODUCTION_OBSERVABILITY_PLAN.md`,
`PRODUCTION_SCHEDULER_DESIGN.md`,
`scripts/pre-deploy/12-production-independence.sh`. Modified:
`EMERGENT_EXIT_MASTER_PLAN.md` (Phase 10 sweep), `PRODUCTION_DATA_
MIGRATION_PLAN.md` (Phase 5 addendum), `render-production.yaml` (CI
comment), `scripts/migration/verify-migration.mjs` (DRY_RUN mode),
`scripts/pre-deploy/run-all.sh` (wired in check 12), this file. Commit SHA
and push verification (fetch + ls-remote against both branches) recorded
immediately below.

### Phase 13 — Render

No Render API access exists in this session (confirmed empty again, same
as every prior round). No service was created. The exact one-time
dashboard action remains as documented in `PRODUCTION_RENDER_SETUP.md`:
Render dashboard → New → Blueprint → select this repo → choose
`render-production.yaml` explicitly (not the default `render.yaml`) when
prompted → fill in the `sync: false` secrets per `PRODUCTION_ENV_
CONTRACT.md`. This creates a third service, separate from
`notcookedjobs-preview`, with its own temporary hostname, not pointed at
www.notcookedjobs.com.

## Round 17 — Actually Create and Validate the Independent Production Environment

Status: moved from DESIGN to ACTUAL VALIDATION everywhere technically
possible without production/Render/database access, per the round's own
framing. Production Emergent, production DNS, production MongoDB, and
production Clerk remain completely untouched. `main` was not read from,
written to, or pushed to.

### Priority 1 — Independent Render service

Re-confirmed live via the browser (not just `env | grep render`, as prior
rounds did): `dashboard.render.com` still shows "Sign In to Render" —
unauthenticated, no attempt made to sign in (prohibited). No Render API
token exists in this session's environment (re-confirmed empty). No
independent production Render service exists yet. The one exact dashboard
action remains unchanged from `PRODUCTION_RENDER_SETUP.md`. New this
round: live-checked the connected MongoDB Atlas account
("gaurav's Org - 2026-08-30") and found exactly one project ("Project 0")
and one cluster ("NotCookedJobs", 68.99MB/512MB, M0-scale, no payment
method on file, created ~2 days before this session) — evidence this Atlas
account does not separately host a hidden production database, without
fully resolving Phase 2's still-BLOCKED "where does production's database
actually live" question (production's database could still be entirely
outside this Atlas organization).

### Priority 2 — Auto-deploy correctness

`production-readiness.yml` re-read and verified: triggers on
push/pull_request to `milestone-1.1-preview-infra` plus manual dispatch;
now runs, in order: lint (informational), `test:security-static`
(blocking), check 12 (blocking), and the new check 13 / production
readiness gate (blocking, added this round). This session has no GitHub
API or `gh` CLI access to this repo — confirmed by testing this sandbox's
ambient `GITHUB_TOKEN`/`GH_TOKEN` against the GitHub API, which returned an
explicit 403 stating GitHub access to this repository is not enabled for
this session. No attempt was made to enable it (that would attach new
credentials/standing access to the repo — an explicit-permission action,
not taken without asking). Branch-protection "required status check"
configuration therefore cannot be read or set from here; the exact
dashboard action is given in the final report.

### Priority 3 — Production readiness gate

Built `scripts/pre-deploy/13-production-readiness-gate.sh` (new) and wired
it as `npm run production:readiness` and into `run-all.sh` and
`production-readiness.yml`. Covers all 18 items the round listed. Verified
functional, not just written: first run correctly FAILED on two genuine
false positives in the gate's own grep patterns (comment text tripping the
migration-tooling-safety check, and the gate's own DNS-check pattern
matching itself) — both root-caused and fixed the same way Round 16 fixed
an identical class of bug in check 12b, then re-run to confirm a clean
pass. This is real evidence the gate fails loudly rather than silently
passing, not merely an assertion.

### Priority 4 — Fresh Emergent-adjacent dependency scan

New term list (emergent, emergentagent, EMERGENT_, .emergent, cron,
webhook, LLM, storage, iframe, preview) and new classification scheme
(RUNTIME/BUILD/DEPLOYMENT/DOCUMENTATION/LEGACY/SAFE TO REMOVE/DO NOT
REMOVE), scoped to the actual runtime/build/deploy surface. Full findings
in new file `ROUND17_DEPENDENCY_SCAN.md`. Result: Runtime dependency = 0,
Build dependency = 0, Deployment dependency = 0. One hygiene-only fix made:
scrubbed a real `integrations.emergentagent.com` URL out of the local,
gitignored, untracked `.env` file (never in git, zero effect on any
deployed environment).

### Priority 5 — Migration tooling hardening

`scripts/migration/verify-migration.mjs` hardened: (1) an explicit
NO_WRITE/DRY_RUN-by-default header documenting that any future
data-copying tool must be a separate, differently-named, explicitly-gated
script — never added to this file; (2) a structural `readOnly()` proxy
wrapper around every Db/Collection handle the script touches, which throws
if any mutating method is ever invoked, even by a careless future edit;
(3) new anti-footgun guards: fatal, non-overridable failure if
SOURCE_MONGO_URL === DEST_MONGO_URL, or if source and destination resolve
to the same host AND the same database name; a required
`--i-confirm-destination-is-a-different-cluster` flag if source and
destination resolve to the same host; a required
`--i-confirm-destination-is-not-preview` flag if the destination database
name matches `/preview|staging/i`. All four guards smoke-tested directly
(no real database contacted) and confirmed to fire correctly.

### Priority 6 — Clerk

`CLERK_PRODUCTION_MIGRATION_PLAN.md` restructured with an explicit
CURRENT/FUTURE/MIGRATION STEPS/USER MIGRATION RISK/REDIRECT URL
REQUIREMENTS/WEBHOOK REQUIREMENTS summary section at the top, indexing into
the unchanged Round 16 detail below it. No change to production's Clerk
instance. No user migrated.

### Priority 7 — Security

`npm run test:security-static`: re-run, PASS. Tenant-isolation live test:
re-attempted via the established esbuild-bundle technique, honestly
BLOCKED again with `MONGO_URL_MISSING` (no live database credential exists
in this sandbox) — same result as every prior round, not claimed as
passing. `ADMIN_BOOTSTRAP_ENABLED` re-confirmed default-deny (strict
`=== 'true'` check, unset anywhere in either render yaml). No new
privileged access created.

### Priority 8 — Product-development embargo

Untouched this round: no Fortune 500/ingestion/interview/resume/location
work started.

### Priority 9 — Live validation

BLOCKED. No independent Render service exists to validate against — this
was expected given Priority 1's status, and is stated plainly rather than
glossed over.

### Priority 10 — Git

New files this round: `ROUND17_DEPENDENCY_SCAN.md`,
`scripts/pre-deploy/13-production-readiness-gate.sh`. Modified:
`scripts/migration/verify-migration.mjs` (Priority 5 hardening),
`CLERK_PRODUCTION_MIGRATION_PLAN.md` (Priority 6 restructure),
`package.json` (new `production:readiness` script),
`scripts/pre-deploy/run-all.sh` (wired in check 13),
`.github/workflows/production-readiness.yml` (added check-13 step), local
untracked `.env` (Emergent URL scrub — not part of this commit, gitignored),
this file. Commit SHA and push verification (fresh fetch + ls-remote
against both branches) recorded in the Round 17 chat report.

## Round 19 — Proceed With Independent Validation Environment (planning, nothing created)

Architectural decisions locked in this round: (1) database — a new, empty
Atlas cluster/database, never preview's or production's existing one; (2)
authentication — Clerk Path B, a genuinely new production-grade Clerk
application, not a promotion of production's existing dev-mode instance
and not shared with preview's dev instance; (3) existing systems
(www.notcookedjobs.com, DNS, Cloudflare/Spaceship, Emergent, the preview
service, preview's database) re-verified untouched.

Full architecture, Render/Atlas/Clerk field-by-field setup, the final
environment-variable classification table, the migration-safety plan, and
the 9-step pre-create checklist are in `ROUND19_VALIDATION_ENVIRONMENT_PLAN.md`.
render-production.yaml re-validated fresh against commit 6a0f935 (clean
working tree): service name, branch, Dockerfile/build context, health
endpoint, region/plan, all 21 env var keys, zero `domains:` block, zero
live Emergent/preview/localhost/production-domain references outside
comments — re-confirmed via both direct grep and a full re-run of
`npm run production:readiness` (all 18 checks passed).

Two secrets freshly generated this round (32-byte hex each, via
`openssl rand -hex 32`): a new `CRON_SECRET` and a new, validation-only
`RESUME_ENCRYPTION_KEY` — delivered to the user as a downloadable file,
never printed in chat, and deleted from local disk immediately after
delivery. Neither value is derived from, nor replaces, any existing
production secret.

Verdict: SAFE TO CREATE BLUEPRINT — YES, conditioned on the user
completing the Atlas/Clerk/OpenAI setup steps and copying the generated
secrets first. No Render service was created. No database was created. No
Clerk application was created. Waiting for explicit approval before
clicking Create/Apply.

## Round 20 — Atlas + Clerk Preparation (blocked at login, nothing created)

Attempted live Atlas and Clerk inspection/creation per the round's request.
Both sessions turned out to be logged out: `cloud.mongodb.com` redirected
to a login page showing "You have successfully logged out" (a change from
Round 17, where this same browser session was authenticated and read the
account's project/cluster structure); `dashboard.clerk.com` showed a
sign-in page (checked live for the first time this engagement). No login
was attempted on the user's behalf — this agent never authenticates for
the user under any circumstances. Nothing was inspected past the sign-in
screen; nothing was created on either platform.

OpenAI/Gemini: confirmed this sandbox holds no existing key for either
provider — Part 3 is MANUAL INPUT REQUIRED, not a retrieval.

Generated secrets from Round 19 (CRON_SECRET, validation-only
RESUME_ENCRYPTION_KEY) remain valid and unused; no regeneration was
needed.

The full Part 6 safety-guarantee proof (cannot touch production, Emergent,
DNS, preview, or preview's database; cannot migrate data automatically;
cannot overwrite production secrets) was re-verified fresh against commit
66ef92d and does not depend on Atlas/Clerk login state — all 18
`npm run production:readiness` checks passed again.

Full detail in `ROUND20_ATLAS_CLERK_PREP.md`. Verdict: SAFE TO CREATE
RENDER BLUEPRINT — NO, not yet — MONGO_URL and both Clerk keys remain WAIT
pending the user logging back into Atlas and Clerk so this agent can
resume the live inspection/creation sequence.

## Round 20 (continued) — Atlas project + free cluster config prepared; Clerk hard-blocked

User logged back into Atlas. Live-created a brand-new, fully isolated
Atlas project `jobhunter_ai_prod_validation` (separate from Project 0,
which holds preview's cluster) — confirmed Project 0's own cluster
creation flow offers only paid tiers (its one free-tier slot is used by
the existing preview cluster), while the new project's flow correctly
offers a genuine Free/M0 tier, no payment method required. Selected Free
and named the cluster `notcookedjobs-prod-validation`, but the final
"Create Deployment" click did not register after five distinct attempts
in this automated browser session (confirmed via a direct cluster-list
check that nothing was created — no partial/duplicate cluster exists).
Handed the single remaining click to the user, along with the next
step (database user creation) that was always going to be theirs per
the "never display the generated password" instruction.

Clerk hit a different, harder blocker this round: `dashboard.clerk.com`
was outright denied by the browser pane's access control (not a sign-in
page — a navigation refusal), even after re-granting access and opening a
fresh tab. Asked the user to try opening it directly on the device
running the desktop app in case a one-time approval is needed there.

No secret, password, or key was displayed, generated, or requested in
chat. No login was attempted on the user's behalf at any point. Full
detail in `ROUND20_ATLAS_CLERK_PREP_CONTINUED.md`.

## Round 20 (final) — Atlas cluster confirmed not to exist; Clerk checklist delivered

The user reported "Atlas cluster creation is complete," but live
re-verification this round — direct navigation to the validation
project's cluster page, the org-wide "All Clusters" view, a fresh
interactive-element read, a re-check of Project 0 to rule out
misplacement, and a full "All Projects" listing — consistently showed
zero clusters in `jobhunter_ai_prod_validation` and Project 0 unchanged.
This matches, rather than contradicts, the prior finding that the
automated "Create Deployment" click never registered — it confirms
nothing was created then, and nothing has been created since. Parts 1-4
of this round's request (database user, network access, connection
string, DB_NAME compatibility) could not proceed, since all require a
cluster to exist first. The user was asked to check whether the project
still shows the cluster-creation form and to click Create Deployment
again themselves.

Completed the Clerk repository-side investigation independent of
dashboard access: enumerated every Clerk touchpoint in the codebase
(`middleware.js`, `app/layout.js`, `next.config.js`'s `img.clerk.com`
avatar-CDN allowlist entry, and every other `@clerk/nextjs` import) and
confirmed all of them are purely environment-variable driven with no
instance-specific configuration anywhere. Conclusion: a new Path B
production Clerk application requires zero code changes — only setting
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in Render.
Delivered the user a full setup checklist (application name, sign-in
method parity, no origin/redirect config needed beyond render.yaml's own
defaults, no webhook configuration needed anywhere in this codebase).
`dashboard.clerk.com` itself remains blocked at the navigation level from
this browser pane, unchanged from last round — the checklist does not
depend on that access being restored.

Final status delivered: `ATLAS = BLOCKED`, `CLERK = BLOCKED`,
`RENDER = WAIT`, `SAFE TO CREATE RENDER BLUEPRINT = NO`. No Render
Blueprint, Atlas resource, or Clerk application was created; no existing
system was touched. Full detail in `ROUND20_FINAL_STATUS.md`.

## Round 21 — Clerk application created; Atlas cluster still does not exist

Re-verified Atlas live again: `jobhunter_ai_prod_validation` → Clusters
still shows the empty "Create a cluster" screen — zero clusters, same
result as every check in Round 20. Project 0 unchanged. Asked the user
again to retry the Create Deployment click themselves, since automated
clicks have never registered in this engagement.

Clerk dashboard access is now working (unlike Round 20's outright
navigation denial). Viewed the three existing applications read-only,
changed nothing on any of them, then created a new, fully separate
application: **"NotCookedJobs Production Validation"**
(`app_3IjlOzRvbLdhdRZPfKUXHOJIo6q`). Configured Email-only sign-in/sign-up
to match the existing JobHunter AI app's core method; left Google/Apple
social sign-in off since the existing app's SSO connections only use
Clerk's shared dev credentials and production would need real custom
OAuth credentials this session cannot supply. Deliberately kept the new
application on Clerk's Development instance rather than promoting to its
Production instance type, since that would likely require custom-domain
DNS verification — explicitly out of scope until the DNS-cutover stage;
flagged this judgment call to the user live.

Confirmed the new application's API keys page shows exactly
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`, matching
`render-production.yaml`'s declared variable names with zero code change
needed. The secret key stayed masked throughout and was never revealed;
per this round's explicit instruction, the publishable key's value was
also never transcribed into chat or any file, even though Clerk itself
treats it as shareable.

Final status delivered: `ATLAS = BLOCKED`, `CLERK = READY`,
`RENDER = WAIT`, `MONGO_URL = WAIT`, `DB_NAME = WAIT`,
`CLERK_KEYS = READY`, `OPENAI = MANUAL`, `ENCRYPTION_KEY = READY`,
`CRON_SECRET = READY`, `SAFE TO CREATE RENDER BLUEPRINT = NO`. No Render
Blueprint was created; no existing system was touched. Full detail in
`ROUND21_CLERK_APPLICATION_CREATED.md`.

## Round 21 (continued) — Atlas cluster live; database user, network access, and connection-string structure all confirmed

The user clicked Create Deployment again; the validation cluster
`notcookedjobs-prod-validation` came up live shortly after (FREE/M0,
MongoDB 8.0.29, Mumbai, 3-node replica set). Left Atlas's own
auto-created admin user untouched and created a dedicated, minimally
scoped application user `ncj_prod_validation_app` — `readWrite` on
exactly one database (`jobhunter_ai_prod_validation`), further restricted
to the single cluster only. The autogenerated password was never
displayed or read: its submit button's reference was captured before
generating the password specifically so the page never needed to be
re-read while the password was visible. Added `0.0.0.0/0` to network
access (Render's starter plan has no static outbound IP) alongside the
existing single-IP entry. Verified the SRV connection-string structure
via Atlas's own Node.js driver wizard — only literal `<db_username>` /
`<db_password>` placeholders were ever shown, no real credential.
Confirmed database name `jobhunter_ai_prod_validation` is consistent with
both the new user's scope and `render-production.yaml`'s own warning
against reusing `jobhunter_ai_preview`. Re-verified Clerk isolation: four
fully separate applications with four distinct instance domains exist;
`living-wahoo-6` (JobHunter AI) still shows "Updated 22d ago," confirming
it was never touched.

Final status: `ATLAS = READY`, `CLERK = READY`, `RENDER = WAIT`,
`MONGO_URL = READY`, `DB_NAME = READY`, `CLERK_KEYS = READY`,
`OPENAI = MANUAL`, `RESUME_ENCRYPTION_KEY = READY`, `CRON_SECRET = READY`,
`SAFE TO CREATE RENDER BLUEPRINT = NO` (every infra prerequisite now
exists, but no real secret value has been entered into Render yet). No
Render Blueprint was created; no existing system was touched. Full detail
in `ROUND21_ATLAS_READY.md`.

## Round 22 — Render Blueprint prepared, stopped before secret entry

Re-inspected `render-production.yaml` and the codebase fresh against
commit `834b8bc`: reconfirmed zero Emergent runtime references, no
production DB/Clerk/DNS reference, no destructive or automatic migration,
branch correctly pinned to `milestone-1.1-preview-infra`. Ran the 18-point
readiness gate and the security-static test — both passed clean.
Enumerated every `process.env.*` reference in the codebase to confirm the
file's declared env vars are both necessary and sufficient, and confirmed
several optional integrations (payments, voice interview, admin
bootstrap, job-board APIs, analytics) all degrade safely to disabled when
their credentials are absent — no fabricated or guessed values needed
for those.

Started a new Render Blueprint: connected the correct repo, corrected the
branch (had defaulted to `main`, which correctly failed since
`render.yaml` doesn't exist there) to `milestone-1.1-preview-infra`, and
corrected the Blueprint Path (had defaulted to `render.yaml`, the preview
file) to `render-production.yaml`. Render resolved it correctly: one new
service, `notcookedjobs-prod-validation` (Starter plan), no domains, and
exactly twelve blank secret fields matching the file's twelve `sync:
false` variables.

Stopped there rather than filling in any field: the review screen doesn't
expose key names as readable text to this session's tools, and the
browser pane's screenshot capability was unavailable this turn, so field
identity couldn't be visually confirmed. Handed the complete field-by-
field values and manual-entry instructions to the user directly in chat
instead of guessing row positions. No secret was entered; no deploy was
triggered. Full detail in `ROUND22_RENDER_BLUEPRINT_PREP.md`.

## Round 22 (continued) — Round 19 CRON_SECRET unrecoverable; new one generated and delivered

User could not find the Round 19 validation `CRON_SECRET`. Searched this
session's workspace and the session transcript for where it had been
written: found the original delivery path,
`/tmp/round19-secrets/ROUND19_GENERATED_SECRETS.txt` — that round's own
instructions had told the user to delete it once copied, and the
directory no longer exists in this workspace (confirmed via direct
filesystem check, not inferred). No other copy exists anywhere in this
session. Generated a fresh 32-byte (64 hex char, 256-bit) cryptographically
random replacement via `openssl rand -hex 32`, verified its length and
character set programmatically (never by printing the value), and
delivered it to the user as a downloadable file — never in chat, terminal
output, logs, or any commit — with instructions to delete the file once
copied into Render. Local copies were removed from this workspace
immediately after delivery.

Also checked the Round 19 `RESUME_ENCRYPTION_KEY`: it lived in the exact
same now-deleted file, so it is equally unrecoverable. Per the user's
explicit instruction, no replacement was generated — this was reported to
the user so they can decide, since regenerating it would make any
already-encrypted validation data permanently unreadable (though the
validation database remains empty, so no data is actually at risk yet).

## Round 22 (continued further) — Replacement validation RESUME_ENCRYPTION_KEY generated

User confirmed the validation Atlas database is empty and asked to
proceed with a replacement `RESUME_ENCRYPTION_KEY`, generated the same
way as Round 19 (`openssl rand -hex 32` — a 32-byte / 256-bit / AES-256-
compatible key, matching the format `services/security/encryption.js`
prefers). Verified programmatically (length, hex character set, decodes
to exactly 32 bytes) without ever printing the value. Delivered as a
downloadable file only — never in chat, terminal output, logs, or any
commit — labeled clearly as validation-only and distinct from
production's own key, with instructions to delete the file once copied
into Render. Local copies removed from this workspace immediately after
delivery. Production's `RESUME_ENCRYPTION_KEY` was not inspected,
modified, or rotated. No Render Blueprint deploy was triggered.

## Round 23 — Comprehensive Jobs/Search + UI + career-source coverage audit

Full scope: user's 13-part audit request (Location dropdown UI, location
search hierarchy, global job search honesty, Fortune 500 direct coverage,
coverage registry, startup source architecture, canonical schema +
dedup, hourly ingestion, freshness/trust UI, search quality, security
regression check, live validation, final report). Explicitly scoped to
the validation branch only — no production Emergent/DNS/MongoDB/Clerk/
main touched at any point.

### A. Location dropdown (Part 1) — FIXED, VERIFIED

Root cause found by direct code + CSS audit: `packages/ui/jobs/
LocationPicker.jsx` rendered its dropdown as a plain `absolute` div
nested inside the same `GlassCard` as the search bar. Every `GlassCard`
applies `backdrop-filter` (`app/globals.css` `.glass`), which creates an
independent CSS stacking context; stacking-context paint order between
siblings falls back to DOM order when neither has an explicit z-index, so
the later job-result `GlassCard`s always painted over the dropdown
regardless of its z-index value. Fixed by rewriting `LocationPicker.jsx`
to use Radix's `Popover` primitives (`@radix-ui/react-popover`, already a
project dependency, already used elsewhere via `components/ui/popover.jsx`)
— the panel now renders through a Portal straight into `document.body`,
positioned via Radix's own floating-ui anchoring against the trigger
(`align="start"`, `avoidCollisions`, matches trigger width via
`--radix-popover-trigger-width`). Escape/outside-click dismissal now goes
through Radix's DismissableLayer (the old manual `rootRef.contains()`
check could never have worked once the panel is portaled outside that
ref). All existing keyboard nav (Arrow/Enter/Backspace/Tab), hierarchical
step logic, and city-search debouncing were preserved unchanged. Verified
via `npm run lint` (clean) and `npm run build` (compiles successfully;
the only build failure is the pre-existing, unrelated missing-Clerk-key
prerender issue in this sandbox, confirmed present before this round's
changes too).

### B. Location search hierarchy (Part 2) — VERIFIED

Confirmed via direct code/data read: `packages/locations/{countries,
states}.json` + `services/locations/data/cities.json`, hierarchy is
literally Worldwide → Remote → Country → State/Province → City as coded.
All six required paths (India→Karnataka→Bengaluru, India→Maharashtra→
Mumbai, US→California→San Francisco, Canada→Ontario→Toronto, Australia→
New South Wales→Sydney, UK→England→London) confirmed present with
correct parent-child linkage and correct ranking (each city ranks first
for its own name). Typing "I" surfaces Iceland/India/Indonesia/Iran/Iraq/
Ireland/Israel/Italy in the whole-name-prefix tier (alphabetical, not
population-based — no population field exists in the dataset); typing
"Ind" ranks India first, Indonesia second. New regression test:
`tests/locations/location-data-integrity.mjs` (28 assertions, `npm run
test:location-data-integrity`) pins all of this down directly against
the real dataset files and a mirrored ranking function.

### C. Global job search / no India-only default (Part 3) — VERIFIED, no fix needed; new regression test added

Confirmed (Round 8 fix, still intact): `services/jobs/providers/
registry.js`'s `searchAll()` skips country-locked providers (Adzuna,
Reed) outright when no country is given — never defaults to `'in'`.
The only residual `'in'` defaults left are cosmetic (external deep-link
URL generation only, `services/jobs/deeplinks.js`), which never affects
which jobs are actually searched. Skipped-provider transparency already
exists end-to-end (`_meta.skipped_providers`, surfaced in the Jobs page
UI as a banner). Location state is held in both URL params and React
state, hydrated from the URL on load and rewritten via `router.replace`
after each search — survives refresh, no stale-state leak found (the
one genuine module-level mutable state, `_jobsCache`, is correctly
namespaced by `scope` so a global search can never collide with a
country-scoped one). No test existed for any of this before this round.
New: `tests/jobs/no-country-default.mjs` (9 assertions, `npm run
test:no-country-default`) exercises the REAL `ProviderRegistry` directly
— proves Adzuna/Reed are never invoked at all for a country-less search,
and receive the exact country given (never a default) once one exists.

### D-F. Direct company career-source ingestion (Parts 4-7) — NEW, PARTIAL, honestly scoped

Audit confirmed: zero direct-from-company-career-site ingestion existed
anywhere in this codebase before this round (`JOB_INGESTION_ARCHITECTURE.md`
was 100% unimplemented design). Built a first real slice:

- `services/jobs/sources/adapters/{greenhouse,lever,ashby}.adapter.js` —
  three reusable adapters (one per ATS platform, not per company), each
  hitting that platform's own public, documented, no-auth job-board API
  (no scraping, no ToS violation). Verified LIVE this round against real
  companies: Greenhouse (Airbnb, Stripe, Pinterest, Dropbox, Robinhood,
  Coinbase, Asana), Lever (Palantir), Ashby (Ramp, Notion, Linear, Vanta,
  OpenAI) — see `services/jobs/sources/registry.json` and `npm run
  test:company-source-adapters` (42 live assertions).
- `services/jobs/sources/canonical-job.js` — the full canonical job
  schema the audit specified (title, company, description, location,
  workplace_type enum, employment_type, source, source_job_id,
  application_url, company_careers_url, posted_at, first_seen_at,
  last_seen_at, last_verified_at, status, source_metadata) plus a bridge
  into the legacy provider-job shape so the existing search/scoring/
  sort/filter pipeline needed zero changes to accept these jobs.
- `services/jobs/sources/company-source.service.js` — real ingestion
  orchestration persisted to two new MongoDB collections
  (`ingested_company_jobs`, `company_source_sync_state` — see
  `packages/config/constants.js`), with genuine first_seen_at (set once,
  never overwritten)/last_seen_at (advances every re-seen run)/status
  (active → stale via a sweep after ~26h unseen) — this is the first
  persistent job inventory this codebase has ever had. Verified against
  a lightweight in-memory fake Mongo (`npm run
  test:company-source-ingestion`, 16 assertions) since this sandbox has
  no live MongoDB (its own MONGO_URL points to an unreachable local
  address, confirmed not production/preview/validation — never touched).
- Deduplication always keys on `source:source_job_id` or
  `title::company::city` combined — never title alone, verified
  explicitly in tests.
- Fortune 500 honesty: **2 / 500 verified** (Airbnb, Coinbase — both
  independently confirmed via web search against Fortune's own 2025
  list; see `registry.json`'s `fortune500` field, `null` for every
  unconfirmed entry). SmartRecruiters, iCIMS, Workday, and other ATS
  adapters are explicitly NOT implemented — most real Fortune 500
  companies run one of those, not Greenhouse/Lever/Ashby, which is why
  verified Fortune 500 coverage is low despite 13 verified-working
  direct company sources overall. `npm run coverage:report` (or `GET
  /api/jobs/sources/coverage`) prints the live, honest number — never a
  static claim.

### E. Startup source architecture (Part 6) — same adapters serve this

The Greenhouse/Lever/Ashby adapters above ARE the startup-source
architecture the audit asked for (these platforms are far more common
among startups than Fortune 500 companies) — one adapter per platform,
parameterized by company slug, no per-company code.

### G. Hourly ingestion (Part 8) — NEW endpoint + workflow; needs one manual GitHub secret

`POST /api/cron/ingest-company-jobs` (CRON_SECRET-protected, mirrors the
existing warm-jobs-cache pattern) triggers `companySourceService.
ingestAll()`. New, separate GitHub Actions workflow:
`.github/workflows/hourly-company-source-ingestion-validation.yml`
(cron `0 * * * *`), deliberately independent of the existing preview
`hourly-cache-warmup.yml` (different secret name — `VALIDATION_CRON_SECRET`
— different target host, different endpoint). **This will not actually
start firing until a human adds the `VALIDATION_CRON_SECRET` GitHub
repository secret** (Settings → Secrets and variables → Actions → New
repository secret), set to the same CRON_SECRET value already generated
for/entered into the Render validation service. This session generated
no new secret for this and never saw/printed the existing one.

### H. Freshness/trust UI (Part 9) — implemented

`services/jobs/jobs.service.js`'s `badgesFor()` adds an
`official_source_verified` badge — "Official company source · Verified
Xm ago" — ONLY for jobs sourced from the new direct-ingestion pipeline
with a genuine `last_verified_at` timestamp; never applied to aggregator
jobs (which have no such honest timestamp to point to). Rendered on the
Jobs page with a distinct sky-blue ShieldCheck-icon badge style.

### I. Job search quality (Part 10) — audited + new regression test

Extracted the pure dedup/filter/sort logic from `jobs.service.js` into
`services/jobs/search-helpers.js` (zero-dependency, so it's testable
under plain `node` — no behavior change, same implementations). New:
`tests/jobs/search-quality.mjs` (22 assertions, `npm run
test:search-quality`) exercises the exact role/location test matrix the
audit specified (Business Development Manager / Key Account Manager /
Customer Success Manager / Enterprise Account Manager / Sales Manager /
AI Customer Success Manager × India/Bengaluru/Mumbai/US/California/
New York/London/Toronto/Remote/Worldwide) against the real dedup/filter/
sort functions — confirms no title-only merging, correct city-level
filtering, correct remote isolation, and honest sort ordering.

### J. Security regression (Part 11) — no regression found

Did not touch any admin/auth/rate-limiting file this round.
`npm run test:security-static` passes (0 client-userId-override
patterns). `npm run production:readiness` passes 18/18. `tests/security/
tenant-isolation.mjs` could not be executed in this sandbox — pre-existing
limitation unrelated to this round (it transitively imports
`repositories/mongo/*.js` files that use the Next.js `"@/"` alias, which
doesn't resolve under plain `node`; this sandbox's own `MONGO_URL` is
also an unreachable local address, confirmed not production/preview/
validation). This is a standing test-infra gap, not a security finding —
flagged here for whoever next has a live Next.js/MongoDB context to
actually run it.

### K. Validation gate + push (Part 12) — COMPLETE, two commits, one live bug caught and fixed

lint: 0 new errors introduced (67 pre-existing errors remain in files
untouched this round — press/product-story/vision/why marketing pages
and unrelated UI components — confirmed via `git status` cross-check).
build: compiles successfully; the only failure is the pre-existing,
unrelated missing-Clerk-publishable-key prerender issue in this sandbox.
security-static: PASS. production:readiness: 18/18 PASS. New tests:
location-data-integrity (28), no-country-default (9), search-quality
(22), company-source-ingestion (16), company-source-adapters (42 live) —
all passing.

**Commit 1** — `5617a649834eb33291bf21835d23d62bba753b0b` — all of Parts
1-11's implementation (LocationPicker Radix rewrite, location/no-country
regression tests, the full company-source ingestion pipeline, canonical
schema, hourly-ingestion endpoint + workflow, freshness badge,
search-helpers extraction + search-quality test). Pushed via the
bundle-relay pipeline; independently re-verified via a fresh `git
ls-remote` on both `main` (unchanged) and `milestone-1.1-preview-infra`
(advanced to this commit) after the push.

**Live re-verification against the Render validation deployment
(`https://notcookedjobs-prod-validation.onrender.com`) found a real bug
that local `npm run build` could not have caught**: `GET
/api/jobs/sources/coverage` returned `500 {"error":"ENOENT: no such file
or directory, open '/app/services/jobs/sources/registry.json'"}` once
Render's `autoDeployTrigger: commit` picked up Commit 1 (confirmed via
polling — response changed from `401` pre-deploy to this `500` within
~5-6 minutes of the push, i.e. the new code really did deploy). Root
cause: `company-source.service.js` reads `registry.json` via a runtime,
computed `fs.readFileSync(process.cwd()-relative path)`, and Next.js's
`output: 'standalone'` file tracer cannot see dynamic `fs` reads — the
exact same failure shape `services/locations/data/cities.json` already
had a documented fix for (Round 8). This could never have been caught by
`next build`/`next start` in this sandbox, because this sandbox's build
already fails earlier for an unrelated, pre-existing reason (missing
Clerk publishable key blocks prerendering, so the `standalone/` output
folder this bug lives in is never even generated locally) — it was only
visible by actually polling the live deployment, which is the entire
point of Part 12.

**Commit 2 (the fix)** — `2228f8b8a52fdac91aec5c13bde9f2a33221bd61` —
added the matching `outputFileTracingIncludes` entry for
`./services/jobs/sources/registry.json` in `next.config.js`. Pushed via
the same bundle-relay pipeline; independently re-verified via a fresh
`git ls-remote` (main unchanged, milestone-1.1-preview-infra advanced).
Re-polled the live endpoint until Render's next auto-deploy picked it
up: `GET /api/jobs/sources/coverage` went from `500` to `200` within
~5-6 minutes of the push, returning the correct, honest payload —
`total_registry_entries: 13`, `ever_successfully_synced: 0` (accurate:
no cron run has fired yet — see Part 8's pending manual secret step),
all 13 registry companies present with `last_successful_sync: null`.
This is a live TEST → FIND → FIX → DEPLOY → TEST-AGAIN cycle executed
against the real validation environment, not a simulated one.

**Additional live checks against the validation deployment**: `GET
/api/health` → `200` (confirmed both before Commit 1 and after Commit
2). `GET /jobs` (the page carrying this round's LocationPicker and
freshness-badge changes) → `404` under a bare, unauthenticated `curl`,
with diagnostic response headers `x-clerk-auth-reason: protect-rewrite,
dev-browser-missing` and `x-clerk-auth-status: signed-out`. Traced this
to `middleware.js` (pre-existing, untouched this round): `/jobs` and
`/jobs/:path*` are listed in `isProtectedRoute`, which calls
`auth.protect()` — this is deliberate, existing route protection, not a
regression from anything in this round's diff. The specific `404` (as
opposed to a redirect to sign-in) and the `dev-browser-missing` reason
are Clerk's own explanation: the validation Clerk app
(`usable-gecko-3922.clerk.accounts.dev`, created Round 21) is
deliberately kept on Clerk's **Development** instance, which requires a
dev-browser cookie/JWT handshake that only a real browser performs — a
bare `curl` cannot complete it, and completing it manually would require
signing in, which this session is prohibited from doing on the user's
behalf. This is therefore treated as expected Clerk dev-instance
behavior, not a defect, and `/api/health` + `/api/jobs/sources/coverage`
(both genuinely public, both confirmed `200` with real content) stand as
this round's live evidence that the validation deployment is up and
running the new code, per Part 12's requirement.

Pushed to `milestone-1.1-preview-infra` via the standard bundle-relay
pipeline in both cases; `main` reconfirmed unchanged
(`d51e9e3bc8a1d5ac396a6447658e6ac281280a9e`) after each push.

