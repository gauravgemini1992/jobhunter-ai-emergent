# Round 17, Priority 4 — Fresh Emergent-Adjacent Dependency Scan

Status: **verification, not design.** Repeats the Emergent-dependency audit
from scratch with a different, broader term list and a different
classification scheme than Round 16 used, specifically to catch an
*indirect* coupling that a pure "emergent" grep could miss. Nothing in this
document changes behavior; one local, gitignored hygiene edit was made (see
below) and is the only file-content change this scan produced.

**Scope**: `app/`, `services/`, `repositories/`, `lib/`, `packages/`,
`scripts/`, `middleware.js`, `next.config.js`, `package.json`, `Dockerfile`,
`render-production.yaml`, `render.yaml`, `.github/workflows/*.yml`, `tests/`
— the actual runtime/build/deployment surface. Excludes `node_modules/`,
`.next/`, `.git/`, lockfiles. Markdown planning docs (`EMERGENT_EXIT_MASTER_PLAN.md`,
`PRODUCTION_*.md`, `CLERK_*.md`, etc.) are noted as DOCUMENTATION and not
re-enumerated — they are expected to discuss these terms narratively; that
is not a dependency, it's this engagement's own paper trail.

Classification scheme (as specified this round): **RUNTIME** (executes in
the deployed app at request time) / **BUILD** / **DEPLOYMENT** /
**DOCUMENTATION** / **LEGACY** / **SAFE TO REMOVE** / **DO NOT REMOVE**.

## Term-by-term findings

### `emergent` / `emergentagent` / `EMERGENT_` / `.emergent`

36 / 0 / 6 / 1 raw hits respectively, every one of them one of:

- Code comments *documenting the absence* of a dependency
  (`services/ai/providers/index.js`, `services/cron/cache-warmup.service.js`,
  `services/security/audit.js`) — **DOCUMENTATION**, correct as-is.
- `scripts/pre-deploy/12-production-independence.sh` — the guard script
  itself, which greps `app/services/repositories/lib` for
  `EMERGENT_LLM_KEY|EMERGENT_LLM_BASE_URL` and **fails the build** if either
  is referenced by runtime code. Currently zero matches. **DEPLOYMENT
  (guard), DO NOT REMOVE.**
- Header comments in `render-production.yaml`, `render.yaml`, `Dockerfile`,
  `.github/workflows/hourly-cache-warmup.yml` explaining the independence
  decision — **DOCUMENTATION**.
- The checked-in `.emergent/` directory (platform markers, `emergent.yml`,
  legacy cron/webhook config) — inert, never read by any app code path.
  **LEGACY.** Per the standing instruction not to delete files merely for
  containing the word "Emergent," this is left in place; it is metadata
  about how the repo was originally scaffolded, not something the
  independent Render runtime reads.
- **One out-of-scope hygiene finding**: the local, gitignored, untracked
  `.env` file (never committed — confirmed via `git check-ignore -v .env`
  and `git status --short .env`, both showing it is ignored and untracked)
  had a live `EMERGENT_LLM_BASE_URL=https://integrations.emergentagent.com/llm`
  value set. Harmless (the app never reads it when a direct provider key is
  present), but there is no reason to keep a real Emergent infrastructure
  URL sitting in a local file. **Fixed this round**: commented out both
  `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` in the local `.env`, matching
  the pattern the tracked `.env.example` already used. This is a local
  file, not part of git history, and has zero effect on any deployed
  environment.

**Verdict for this term family: Runtime dependency = 0, Build dependency =
0, Deployment dependency = 0**, for the independent Render runtime defined
by `render-production.yaml` on `milestone-1.1-preview-infra`.

### `cron`

Only real scheduled job: `services/cron/cache-warmup.service.js`, invoked
via `POST /api/cron/warm-jobs-cache`, secret-gated by `CRON_SECRET`.
Currently triggered only by `.github/workflows/hourly-cache-warmup.yml`,
which targets the **preview** Render host. **RUNTIME + DEPLOYMENT, DO NOT
REMOVE.** Not Emergent-related. Confirms `PRODUCTION_SCHEDULER_DESIGN.md`'s
own already-documented gap: no production-targeted cron workflow exists
yet (deliberately deferred until a production Render service exists to
target).

### `webhook`

Only implemented webhook route: Razorpay payment webhook
(`/webhooks/razorpay`), signature-verified. **RUNTIME, DO NOT REMOVE.** Not
Emergent-related. One stale-copy note, not Emergent-related either: an
admin UI string in `app/(dashboard)/admin/users/page.jsx` says "Users are
created on first sign-in via Clerk webhook," but no Clerk webhook route
exists in `app/api/[[...path]]/route.js` — most likely describing Clerk's
own on-demand session sync rather than an actual webhook endpoint. Flagged
for a future copy correction; not a dependency or security issue.

### `LLM`

All hits are the direct OpenAI/Gemini provider registry
(`services/ai/providers/`), configured via `OPENAI_API_KEY`/`GEMINI_API_KEY`.
No Emergent LLM proxy code path exists in runtime code (the only remaining
references are the now-commented-out `.env` lines above and the
already-known deprecated `.env.example` entry). **RUNTIME, DO NOT REMOVE**
(the provider registry itself); **Emergent LLM dependency = 0.**

### `storage`

All hits are browser `sessionStorage`/`localStorage` usage (job-search
handoff state, cookie-consent persistence) or the Mongo repository layer's
own generic "storage backend" terminology — no object-storage or
Emergent-storage dependency anywhere in the runtime. **DO NOT REMOVE**
(browser storage is a legitimate, unrelated feature).

### `iframe`

Exactly the expected `ALLOW_IFRAME_EMBED` sites: `next.config.js`,
`render-production.yaml`, `render.yaml`. All default to `"false"`/unset for
the independent Render runtime; `render-production.yaml` carries an
explicit comment noting that production currently runs this flag `true`
for Emergent's own iframe-embedding mechanism and instructing that this
must not be carried forward into the independent deployment. Correct as
designed in Round 15/16; re-confirmed unchanged this round.

### `preview`

The large majority of hits (70+) are the app's own resume/ATS/interview
**preview pane** UI feature — unrelated to hosting or Emergent. The
infra-relevant hits (`render-production.yaml`, `render.yaml`,
`hourly-cache-warmup.yml`, `12-production-independence.sh`) are all
Render's own "preview environment" concept
(`notcookedjobs-preview.onrender.com`), independently re-verified this
round to never target the production Render service or
`www.notcookedjobs.com`. No Emergent-specific preview mechanism exists.

## Overall Priority 4 conclusion

For the independent Render runtime (`render-production.yaml` on
`milestone-1.1-preview-infra`): **Emergent runtime dependency = 0, build
dependency = 0, deployment dependency = 0** — re-confirmed, this round,
with a broader term list than any prior round used, specifically to rule
out an indirect coupling hiding behind an adjacent word (cron/webhook/LLM/
storage/iframe/preview). None of those adjacent terms revealed one. The
only action taken as a result of this scan was a local, untracked,
zero-risk `.env` hygiene edit — no runtime, build, or deployment file was
changed.
