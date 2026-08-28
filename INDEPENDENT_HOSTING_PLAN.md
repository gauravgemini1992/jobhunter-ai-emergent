# NotCookedJobs — Independent Hosting Plan (leaving Emergent)

Status: **research + Dockerfile validation complete. No account created, no
money spent, no DNS touched.** Per the cost-approval gate (STOP/EXPLAIN/ASK
before any recurring paid infrastructure) and the DNS/Emergent-removal stop
conditions, this document ends in a recommendation and a question — not a
deployment.

## What changed this pass: the Phase 4 Dockerfile is now proven, not theoretical

Every progress report since Phase 4 has carried the same caveat: the
independent `Dockerfile`/`docker-compose.yml` were "written but never build-
or run-tested against a live Docker daemon." This session had a live Docker
daemon available for the first time. Results:

1. **`docker build` succeeds end-to-end** (deps → builder → runner, all three
   stages) with a syntactically valid but non-functional placeholder Clerk
   key. The cairo/pango system-library list Phase 4 wrote for the `canvas`
   native module (a transitive dependency of `unpdf`, used for resume PDF
   parsing) is correct and sufficient — confirmed by installing it in a real
   Debian container, not just reading the package list.
2. **A real, previously-undocumented build requirement was found**: `next
   build` hard-fails during static prerendering if
   `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is not a *syntactically valid* Clerk
   publishable key (Clerk validates and decodes it at build time, even
   though it's a test-mode key with no real backing account). Any CI/CD
   pipeline building this image needs a real (test-mode is fine) Clerk
   publishable key available as a build arg — a placeholder string will not
   work. Worth writing into whatever CI config gets built next.
3. **A real, previously-undocumented runtime bug was found and fixed**:
   `output: 'standalone'`'s file tracer silently drops `pdfkit`'s
   standard-fonts asset files (needed by `@react-pdf/renderer`'s font-metrics
   subsystem, which every PDF export in `services/pdf/pdf.service.jsx` uses)
   because they're loaded via a computed path the tracer can't statically
   see. The container booted and served normal pages fine, but continuously
   emitted `MODULE_NOT_FOUND` unhandled rejections in the background and
   would have failed silently on the first real PDF export in production.
   **Fixed** in `next.config.js` via `outputFileTracingIncludes` (commit
   `c206def`) and **re-verified**: rebuilt, ran the container, zero errors
   over an idle period, homepage and a static page both return HTTP 200.
4. Runtime env-var requirements confirmed by direct observation (not
   documentation): `CLERK_SECRET_KEY` is required at request time by Clerk's
   middleware, or every page — including fully static marketing pages — 500s.
   This was never explicitly called out before; it now is.

This is a materially de-risked starting point for "leave Emergent": the
actual artifact that would run in production has now been built and booted,
not just written.

## What the running application actually needs (from the real service code, not assumption)

- **Compute**: one long-running Node process (`node server.js`, the Next.js
  standalone server) — not a pure request/response serverless function.
  Several AI calls in this codebase run with explicit timeouts up to
  ~45 seconds (`services/resume/rewrite.service.js`'s full-resume rewrite,
  `services/resume/gap-intelligence.service.js`'s fabrication-risk
  classification at 22s, `services/studio/studio.service.js`'s adaptive
  interview generation at 45s) — a hosting platform with a hard request
  timeout under ~60s would truncate these.
- **MongoDB**: already schemaless/additive per every phase's audit; needs a
  reachable connection string, not a managed-Mongo-specific feature.
- **Clerk, OpenAI, Gemini, Resend, Razorpay**: all reached via outbound
  HTTPS with API keys in env vars — no platform-specific requirement beyond
  "can make outbound HTTPS calls," which every option below supports.
- **The `canvas` native module**: requires the cairo/pango system libraries
  at both build and run time (already in the Dockerfile) — this rules out
  any host that can't run a custom Docker image or install system packages
  (e.g. it rules out a bare static-site host, but not Vercel/Render/Fly/a
  VPS, all of which support custom images or buildpacks with apt access).
- **File uploads / resume processing**: in-request, no evidence of a
  background job queue existing today — no new infrastructure needed to
  match current behavior.
- **No cron / background worker was found** in this audit beyond what
  Next.js API routes already do synchronously — nothing here requires a
  separate worker process to preserve current behavior, though `services/`
  do reference "future" async work in a few comments (not yet built).

## Options considered (none purchased, none provisioned)

| Option | Fit | Rough cost | Notes |
|---|---|---|---|
| **A VPS you control** (e.g. Hetzner, DigitalOcean) running the now-verified `Dockerfile` + `docker-compose.yml` via `docker compose up -d`, fronted by Caddy or nginx for TLS | Best technical fit — long-running process, no request-timeout ceiling, full control, cheapest at steady scale | ~$5-12/mo for a small instance | Most "leave Emergent, own everything" of the options; the operational cost is your own ops time (updates, monitoring, restarts), which the other options offload for a bit more money |
| **Render** (Web Service from a Dockerfile) | Very close to zero migration friction — points at the same Dockerfile, has a free tier for evaluation and a documented, GitHub-native preview-per-PR flow once GitHub sync exists | Free tier exists; a persistent (non-sleeping) service is ~$7/mo+ | An MCP connector for Render was not found in this account's registry (Vercel and Netlify were); would be configured through Render's own dashboard, not from this session |
| **Fly.io** (deploys a Dockerfile directly, `fly.toml`) | Good fit for a single long-running container, generous free allowance, global anycast if ever needed | Free allowance covers small apps; paid tiers scale with usage | No MCP connector found in this account's registry either |
| **Vercel** | Has an MCP connector already in this account's registry (`not_installed`) | Free tier / usage-based | **Not recommended as primary**: Vercel's serverless functions have a hard execution-time ceiling (typically far under the ~45s AI calls this app already makes on its default plan) and its build model does not match this app's `output: 'standalone'` Docker path — would require re-architecting the longer AI calls into a queue/background-job pattern, which is new infrastructure this document is explicitly not proposing without approval |

**Recommendation, pending your approval**: a small VPS or Render, both of
which run the *exact* Dockerfile just validated with no re-architecture,
support request durations well past 45s, and cost a few dollars a month —
in the same range Emergent hosting almost certainly already costs, i.e.
likely not a *new* cost so much as a *replacement* one. Vercel is not
recommended as-is without accepting either a request-timeout risk on the
longest AI calls or new work to restructure them.

**This is a recommendation, not a decision.** Per the cost-approval gate:
picking any option above means creating an account and (for anything past a
free tier) attaching a payment method — please confirm which direction to
go (or say "hold off") before any account is created or config written
against a specific provider's dashboard/CLI.

## What is NOT decided or done here

- No account created on any platform.
- No DNS change of any kind.
- No environment variables configured on a live host.
- No decision to keep or replace MongoDB/Clerk/OpenAI/Gemini/Resend/Razorpay
  — the plan above assumes all six stay exactly as they are, per the target
  architecture in your message.
- No preview-deployment automation built yet — see the Preview/Staging note
  below, which depends on this choice.

## Preview/staging, once a host is chosen

Render and Fly.io both support automatic preview environments once GitHub
sync exists (Render via PR previews, Fly via `fly deploy` per branch/CI job
you'd write). A bare VPS has no automatic equivalent — the practical
low-cost alternative there is a second, smaller instance (or the same
instance on a different port/subdomain) running whatever branch is being
evaluated, deployed manually or via a simple script, exactly as the mandate
asks ("use the simplest reliable preview mechanism available... do not
spend weeks on staging infrastructure").
