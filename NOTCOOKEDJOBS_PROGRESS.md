# NotCookedJobs — Progress Tracker

Maintained continuously per phase. Most recent phase first.

---

## CURRENT PHASE: Phase 5 — ATS Precision (starting)

Phases 3 and 4 are complete (below). Phase 5 is in progress — see its own
section once started; this line is updated as work proceeds.

### REMAINING (roadmap)
Phase 5 (ATS precision) → Phase 6 (resume intelligence + job-specific builder) → Phase 7 (universal role intelligence + interview blueprint) → Phase 8 (audio interview reliability) → Phase 9 (video interview) → Phase 10 (adaptive interviewing + evaluation) → Phase 11 (career intelligence integration / Nova) → Phase 12 (application intelligence) → Phase 13 (performance/security/a11y/SEO) → Phase 14 (full regression/E2E) → Phase 15 (independent production deployment + domain cutover).

### GITHUB
Still not connected — status unchanged from Phase 2 (see that section's BLOCKED note; re-verified, not re-checked again this round since nothing about the network/connector situation would have changed on its own). The git bundle (`ncj-repo.bundle`) now contains all commits through Phase 4 (`ec92690`), refreshed and delivered with this report. Apply instructions unchanged (see Phase 2 section's GITHUB note).

### NEXT
Phase 5 — audit the existing ATS engine (`services/ats/engine/*`, `services/ats/semantic.service.js`) in full before changing anything, per the explicit instruction to enhance rather than replace it.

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
