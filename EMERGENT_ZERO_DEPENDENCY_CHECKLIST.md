# Emergent Zero-Dependency Acceptance Checklist

Round 14, 2026-09-01. Every item below must be checked, with live evidence
cited (not "should work"), before Emergent is shut down. Checked here means
demonstrated against the LIVE PRODUCTION deployment, not the preview — the
preview passing does not check a box below on its own, though in most
cases it's the proof-of-concept that the production item will behave the
same way once cut over.

**Current status: 0 of 19 checked for production.** Items are marked
`[x] PREVIEW-PROVEN` where the identical mechanism is already live-verified
against the Render preview (Round 13) and only needs to be re-run against
production once cutover happens — this is meaningfully further along than
"not started," but it is not the same as checked, and this document does
not blur that distinction.

- [ ] **Application runs without Emergent** — `[x] PREVIEW-PROVEN`:
  Render preview has been running this exact codebase, live, since Round
  13, with zero Emergent runtime involvement. Not yet true for production
  — production's actual current host is unconfirmed (`EMERGENT_EXIT_MASTER_PLAN.md`
  §1, "Hosting / compute" row, RED).

- [ ] **Database runs independently** — not proven for production.
  Preview's Atlas cluster is independent and proven; production's database
  location is the single largest unresolved item in this whole engagement
  (Phase 2, BLOCKED — production database credentials/access required).

- [ ] **Authentication runs independently** — `[x] PREVIEW-PROVEN`
  (mechanism only): Clerk is called directly with no Emergent involvement
  in the auth flow itself, on both preview and (inferred, not directly
  tested) production. Not fully checked because production's actual Clerk
  key values are still retrieved through Emergent's env-injection
  mechanism today — the *mechanism* is independent, the *current key
  delivery path* is not, until cutover.

- [ ] **AI runs independently** — `[x] PREVIEW-PROVEN` and also true for
  production by code inspection: `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL`
  are confirmed (three separate grep passes across this engagement) to have
  zero code references anywhere; every AI call goes directly to
  OpenAI/Gemini. This one is effectively already true regardless of
  hosting, since it's a property of the code, not the deployment — but
  left unchecked here until confirmed against production's actual live
  behavior, per the standing "don't call something GREEN from code alone"
  rule.

- [ ] **Resumes work independently** — depends on the database item above;
  cannot be true until production's MongoDB dependency is resolved.

- [ ] **ATS works independently** — same dependency as resumes.

- [ ] **Interviews work independently** — same dependency as resumes.

- [ ] **Nova works independently** — same dependency as resumes.

- [ ] **Job search works independently** — `[x] PREVIEW-PROVEN` for the
  external job-board API calls themselves (Adzuna/Reed/Jooble/The
  Muse/USAJobs, all direct, no Emergent proxy); not fully checked for
  production because saved/favorited job data lives in the same
  unresolved production database.

- [ ] **Scheduled jobs work independently** — `[x] PREVIEW-PROVEN`:
  `.github/workflows/hourly-cache-warmup.yml` is live and proven against
  preview. Not yet pointed at production, and it's still unconfirmed
  whether Emergent's own scheduler is what currently triggers production's
  cache warmup — see Phase 1's "Scheduled jobs" row (RED).

- [ ] **Uploads / storage work independently** — architecturally already
  true everywhere: there is no separate file-storage system in this
  codebase to depend on Emergent for (resumes are stored as encrypted text
  inside MongoDB documents, confirmed by grep this round — zero S3/
  Cloudinary/multer/blob-storage references anywhere). Left unchecked
  because it's tied to the same unresolved MongoDB question as every other
  data item above.

- [ ] **Emails / callbacks work independently** — `RESEND_API_KEY` is
  referenced in exactly one place in the codebase as a health-check flag;
  no actual send path exists (confirmed by grep, no `resend` package
  installed). This is a product gap, not an Emergent dependency — email
  sending doesn't depend on Emergent, because it doesn't functionally
  exist yet either way. Left unchecked to avoid implying working email
  functionality that isn't there.

- [ ] **Monitoring works independently** — Render's own dashboard already
  provides logs/metrics for preview with no Emergent involvement. Whether
  production currently has any monitoring at all (Emergent-provided or
  otherwise) is unconfirmed.

- [ ] **Deployment works independently** — `[x] PREVIEW-PROVEN`: the
  Render+GitHub git-push deploy pipeline is live, confirmed working
  end-to-end as of Round 13, with zero Emergent involvement. Production
  deployment pipeline does not exist yet on this architecture (Phase 4 of
  the cutover plan).

- [ ] **Custom domain can operate independently** — architecturally yes
  (Render supports custom domains with automatic HTTPS, already documented
  and understood); not yet exercised against `notcookedjobs.com` itself —
  see `PRODUCTION_CUTOVER_PLAN.md`'s DNS section.

- [ ] **No Emergent runtime URL** — confirmed true in the codebase (no
  hardcoded Emergent hostname in `next.config.js`/`middleware.js`, Round 9
  fix re-confirmed Round 13); unconfirmed whether Cloudflare's origin
  configuration for `notcookedjobs.com` currently points at an Emergent
  URL — that lives outside this repository, in Cloudflare's zone
  configuration, which this agent cannot access.

- [ ] **No Emergent runtime secret** — true for every secret this agent
  can observe the *code's* handling of (nothing in application code reads
  an Emergent-issued secret at runtime beyond the confirmed-unused
  `EMERGENT_LLM_KEY`); cannot be fully checked until production's actual
  current secret values and their delivery mechanism are confirmed
  independent of Emergent's dashboard injection.

- [ ] **No Emergent cron** — confirmed `.emergent/cron/*` is 100% inert on
  the Render preview (excluded via `.dockerignore`); unconfirmed whether
  it's still active and load-bearing on whatever currently serves
  production — this is precisely why it has not been deleted from the
  repository (see the cleanup classification in
  `EMERGENT_EXIT_MASTER_PLAN.md` §4).

- [ ] **No Emergent API dependency** — confirmed true by code (no calls to
  any `*.emergentagent.com` endpoint from application code, only from the
  inert `.emergent/cron/*` plumbing); this item is effectively already
  satisfied by the application code, contingent on the same production
  hosting confirmation as the rest of this list.

- [ ] **No hidden Emergent fallback** — confirmed true by code inspection
  across every AI provider, auth, and database code path this engagement
  has audited (three independent grep passes, most recently this round,
  found no conditional "if Emergent, do X" logic anywhere in
  `services/`/`app/`/`repositories/`/`lib/`). This is the one item on this
  list this agent is most confident calling GREEN by code alone — but it's
  left as an unchecked box, consistent with every other item, rather than
  singled out for a different standard.

## Reading this checklist honestly

Zero of nineteen items are fully checked for production today. Several are
**PREVIEW-PROVEN** — meaning the exact replacement mechanism is already
live and working, just not yet pointed at production — which is real
progress and meaningfully de-risks the remaining work, but it is not the
same as done. The remaining, larger group depends on a single root
blocker: **production's actual current MongoDB location and credentials**
(Phase 2). Resolving that one item unblocks the data-dependent rows
directly and is the fastest path to moving this checklist forward.

**This checklist will not be marked "Emergent removed" or "ready to shut
down" by narrative claim.** It is updated only when a specific item above
is re-checked with live evidence against production, the same standard
this entire engagement has held every other GREEN/AMBER/RED claim to.
