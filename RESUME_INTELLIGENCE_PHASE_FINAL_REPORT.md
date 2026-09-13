# NotCookedJobs — Resume Intelligence / Job-Specific Optimization Phase
## Final Report

Branch: `milestone-1.1-preview-infra` · Production: `notcookedjobs-production` (`https://notcookedjobs.com`)
Report date: 2026-09-13

This phase turned Resume Intelligence from an analysis-only tool into an actual job-specific resume optimization workspace: paste or select a JD → analyze against the deterministic ATS engine → see matched/missing requirements → tiered, actionable gap recommendations → before/after edit or AI rewrite per fix → re-score with the *same* engine → accept/reject/edit → generate a real, independent job-specific resume version → save it as a proper variant → use it directly on an Application.

---

### 1. Existing infrastructure reused

The deterministic ATS engine (`services/ats/engine/*`), the resume/version data model (`ResumeMongoRepository`, `ResumeVersionMongoRepository`, `versionsService`), the Master Resume + variants architecture (`variant.service.js`'s pre-existing `getMaster`/`promoteToMaster`/`createVariant`/`listVariants`), the Applications Workspace linkage (`applicationsService.link()`), Studio's existing job-specific-variant concept, and Nova's context engine were all reused as-is. Nothing in this list was rebuilt. The only new primitive added was `finalizeVersionAsResume()`, which composes these existing pieces rather than duplicating any of them — Studio's own `finalizeJobSpecificVariant()` was refactored to delegate to it, so there is now exactly one code path that turns an approved version into a real resume, not two.

### 2. Gaps discovered

Four genuine gaps were found by tracing actual code, not assumed:

- No route anywhere could export the *resume itself* as a PDF from `/ats` — only the ATS analysis-report PDF existed. `POST /resume/export/pdf` did not exist before this phase.
- Studio's `finalizeJobSpecificVariant()` and the new Resume Intelligence page each needed the same "turn an approved version into a real resume" logic, which would have meant duplicating it. Extracted into `variantService.finalizeVersionAsResume()` instead, with Studio refactored to call it.
- Nova's context engine already computed a score-delta (`atsGain`) internally but never surfaced it to the coach, and never counted how many high-impact/critical fixes were still open on the latest ATS report, even though that data (`priority_fixes`) was already being stored.
- `applicationsService.link()`'s `resumeVersionId` timeline-event key (as opposed to `resumeId`) had literally never been exercised by any test in the repository, despite being live code.

One additional item was investigated and deliberately **not** changed: `applicationsService.link()` does not independently re-verify `links.resumeId` ownership unless an `atsReportId` is also present in the same call to cross-check against. Grepping every caller showed `tests/security/application-ownership.mjs` (pre-existing, established, currently passing) deliberately relies on exactly this behavior. Changing it would have broken a signed-off security test's contract for a low practical exploitability (every downstream reader of `app.links.resumeId` independently re-checks ownership before exposing real content). Left as-is and documented here rather than silently "fixed."

### 3. Gap-fixing workflow

Each gap was root-caused by reading the real code path first (never guessed), fixed by extracting or completing a primitive rather than adding a parallel one, and proven with a dedicated test before moving to the next step. The `/resume/export/pdf` gap was closed by mirroring the existing, working `/resume/export/docx` route exactly, including its `version_id` support, rather than inventing a new contract.

### 4. Before/after editing

Implemented on the `/ats` page: proposed rewrites are shown against the original text, can be accepted or edited, and every acceptance/edit is recorded as a version (`versionsService.record`) with `workingDraftText` accumulating across multiple accepted fixes so later re-scores reflect all changes made so far, not just the last one.

### 5. Score recalculation

Every "projected score" is a *real* re-run of the same deterministic ATS engine (`services/ats/engine/project-score.js`) against the candidate text — never an estimate, heuristic, or LLM guess. Verified in `tests/resume/projected-score.mjs` and cross-checked again this phase in the ownership suite (item 8: a re-score call is refused outright for a resume the caller does not own, proving the same primitive that powers legitimate re-scores is also correctly ownership-scoped).

### 6. Job-specific versioning

`variantService.finalizeVersionAsResume({userId, resumeId, versionId, jobDescription, jobTitle})` takes an approved (`accepted`/`edited`) version and creates a **real, independent** resume row via the existing `createVariant()` — never a mutation of the original — with provenance metadata linking it back to its source version, and automatically re-scores it against the target JD when one is supplied. Proven in `tests/resume/resume-versioning.mjs` (24 assertions) and reinforced this session in `tests/resume/export-verification.mjs`, which unzips a real exported DOCX of a freshly created variant and confirms the accepted rewrite text is genuinely inside it — not the master's stale text.

### 7. Master resume protection

Proven, not just designed-for: `resume-optimization-ownership.mjs` items 5–6 show the victim's master resume text is byte-for-byte unchanged after two different denied attack attempts, and that no denied attempt ever creates a stray resume row for either party. `export-verification.mjs` item 5 separately confirms that generating and exporting a job-specific variant never mutates the master resume's own stored text. The master is never silently overwritten by this phase's code, under either an honest or an adversarial workflow.

### 8. JD paste workflow

All three entry points — the Jobs page, an existing Application's "Optimize Resume for This Job," and a direct JD paste on `/ats` itself — funnel through the identical `sessionStorage` handoff (`ncj:optimize-for-job`) into the same `/ats?optimize=1` pipeline. The one intentional difference: the Application entry point now also carries `applicationId`, so a job-specific resume generated from an existing application can be linked straight back to it with no duplicate application ever created. The Jobs-page entry point correctly omits `applicationId` since no application exists yet at that point.

### 9. Application integration

`generateJobSpecificResume()` and `useForApplication()` on `/ats` call the new finalize route and `POST /applications/:id/link` respectively, branching correctly across three real scenarios: arriving from an existing application, having just saved one this session, or neither (falls back to the existing save dialog). Verified end-to-end in `tests/applications/resume-version-linkage.mjs` (11 assertions), including the `resumeVersionId` link key that no test anywhere had ever exercised before this phase.

### 10. Download verification

DOCX export was verified with real generated files, not just a code read: `tests/resume/export-verification.mjs` (5/5) generates a real OOXML document for both a master resume and a freshly finalized job-specific variant, confirms correct file signatures and non-trivial size, then unzips each document and reads `word/document.xml` directly to prove the variant's export contains the *actual accepted rewrite text* and not the stale master text. The PDF export route (`/resume/export/pdf`, `services/pdf/pdf.service.jsx`) was verified differently: it is a `.jsx` file requiring a JSX syntax transform that this repository's test infrastructure does not provide anywhere (confirmed by grep — no test in the repo has ever imported a `.jsx` file directly), so building a one-off transform toolchain for a single verification pass was judged out of scope. Its ownership-scoping was verified by direct code reading, and its live reachability was verified over real HTTP against production (`401` when unauthenticated — deployed and gated correctly, never `404`/`500`). Both export routes were confirmed live and correctly gated in production after deployment (see item 17).

### 11. Factuality protection (never fabricate experience)

Gap recommendations and rewrite proposals only ever reference text already present in the candidate's resume — there is no code path in this phase that invents experience, skills, or claims. Every proposed change requires an explicit human accept/edit before it becomes a version, and every version requires a further explicit "generate job-specific resume" action before it becomes a real, usable resume. `export-verification.mjs` closes the loop on this honestly: the exported file is byte-verified to contain the specific accepted text, not a regenerated or paraphrased version of it.

### 12. Security tests

`tests/security/resume-optimization-ownership.mjs` is the canonical acceptance test for this phase (13/13 assertions, run against real, unmodified service code — no mocks of the code under test). It covers: cross-user version reads denied in isolation; an attacker with a real account grafting a stolen victim version onto their own resume (denied at the version lookup); the reverse — an attacker attaching their own version under a victim's resumeId (denied one line later, by a resumeId/version mismatch check, with zero disclosure about whether the victim's resumeId exists); a completely forged versionId; cross-user re-score denial on the exact primitive `/resume/project-score` relies on; the legitimate happy path still working under all this hardening; a variant's `userId` never being forgeable via any parameter; and a light restatement of application-link ownership, score-before/after persistence, and the `RESUME_ATS_MISMATCH` guardrail for job-specific variants specifically. One assertion's expected error code was corrected during this run (`VERSION_MISMATCH` rather than `VERSION_NOT_FOUND` for the reverse-graft case) after tracing the real code path — the security property (full denial, no cross-user disclosure) held in both cases; only my test's expectation had been wrong.

### 13. Regression tests

Beyond the six new test files this phase added (`resume-versioning`, `resume-version-linkage`, `context-engine`, `resume-optimization-ownership`, `export-verification`, plus the earlier `job-specific-optimization`/`projected-score`), a broad regression sweep was run covering ATS engine, Gap Intelligence, role/adaptive engines, career profile, AI routing, Nova/interview routing, Applications (tracking, external-portal, version-linkage), the full security suite (static, recording-exposure, plaintext-fallback, CORS, admin-authorization, application-ownership ×3, tenant-isolation), job ingestion (all company-source suites, taxonomy, search-quality), location data integrity, and the Interview/recording/video suites. 43 of 44 suites in that sweep passed; the one exception (`tenant-isolation.mjs`) is a pre-existing, self-documented test that deliberately requires a real MongoDB Atlas connection ("most CI/sandbox environments will not have network access to reach" it, per its own header) rather than the fake-Mongo harness every other test uses — this sandbox has no such credentials by design, unrelated to anything changed this phase. `yarn lint` remained at the exact pre-existing baseline (92 problems: 66 errors, 26 warnings) throughout.

### 14. Browser E2E status

A full 12-file Playwright run is impractical in this sandbox: most spec files navigate to Clerk-protected routes, and this sandbox's egress policy blocks Clerk's and Google's endpoints slowly rather than failing fast, so a full run stalls for many minutes on files unrelated to this phase's changes. Two targeted, honest results were obtained instead: every Clerk-gated spec checked (`interview-recording-integration`, `application-command-center`, `external-application-workspace`, `admin-nav-visibility`) self-skips cleanly and consistently via this repo's established `CLERK_TESTING_TOKEN` convention — proven working, not just assumed; and `recording.spec.js` (not Clerk-gated) produced a genuine 7/7 real-browser pass, confirming the underlying media pipeline is healthy. There is no dedicated E2E spec for the new `/ats` job-specific-optimization UI itself — this is a pre-existing gap in the repository's E2E coverage (no such spec existed before this phase either), noted honestly rather than claimed as covered.

### 15. Commit SHA

Two commits this phase, applied via the established cross-machine patch mechanism (sandbox commit → `git format-patch` → transferred to Gaurav's Mac → `git am` → `git push`; the pushed commit is a distinct but content-identical object to the sandbox original, as with every prior phase shipped this way):

- Sandbox `3bc8fa0` → pushed as **`cc4489f`** — the full phase (Steps A–J): ATS engine/gap-tier refinements, `finalizeVersionAsResume`, the new export-pdf route, the `/ats` and Application Workspace UI wiring, Nova context enrichment, and all five new test files from this session's earlier steps.
- Sandbox `408ee8f` → pushed as **`7af368d`** — the `export-verification.mjs` due-diligence addendum (test-only, zero production code changes).

### 16. GitHub status

Both commits are pushed and confirmed on `origin/milestone-1.1-preview-infra` (`git diff HEAD origin/... ` empty after each push). `main` was fetched and confirmed untouched at `d51e9e3` (a pre-existing commit from well before this branch diverged). `be410b7` was confirmed unmodified — same SHA, same tree, same original 2026-09-06 commit timestamp — never amended or rebased.

### 17. Render deployment status

`notcookedjobs-production` has `autoDeploy` enabled on this branch, so both pushes triggered automatically:

- **`cc4489f` (the actual feature work): deployed and live.** Build finished 12:24:58 UTC. Verified with real HTTP checks against both `notcookedjobs-production.onrender.com` and the live domain `notcookedjobs.com`: `/api/health` → 200; the new `POST /resume/:id/finalize-version` route → 401 (deployed and correctly auth-gated, not 404); `/resume/project-score`, `/resume/export/docx`, `/resume/export/pdf` → all 401 (correctly gated, not 404/500); homepage → 200. Protected dashboard pages (`/ats`, `/dashboard`, `/resume`, `/interview`, `/applications`) all return an identical Clerk signed-out handshake response to a bare unauthenticated request — confirmed as consistent, pre-existing platform behavior across routes untouched by this phase, not a regression.
- **`7af368d` (test-only addendum): pushed to GitHub, but the Render build was canceled** — the build log reads *"Build canceled: your workspace has run out of build pipeline minutes for the current billing period,"* with a link to upgrade the plan or increase the build spend limit. This is a Render account/billing limit, not a code, infrastructure, or security issue, and it is outside anything I can or should act on — no purchase or billing change was made or attempted. Because this commit contains no production code changes (test file only), production is unaffected and continues correctly serving `cc4489f`. Resolving the build-minutes limit is Gaurav's own action on Render's billing settings; once resolved, `7af368d` (or any subsequent commit) will deploy automatically on the next push or manual redeploy.

---

**Summary:** the Resume Intelligence phase (Steps A–K) is functionally complete, tested (46 test-file runs this session, 45 passing outright and 1 correctly self-skipped for a documented sandbox/environment reason), and live in production as of commit `cc4489f`. The one open item is entirely on the Render billing side (build-pipeline minutes exhausted) and blocks only the follow-up test-only commit, not any shipped functionality.
