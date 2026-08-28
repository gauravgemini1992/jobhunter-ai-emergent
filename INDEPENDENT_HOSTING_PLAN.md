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

---

## REVISED — Hetzner-primary recommendation (this pass)

Status: **still research only. No Hetzner account, no Render account, no
payment method, no server, no DNS change, no production deployment.** This
section supersedes the non-committal "VPS or Render, either works" framing
above with a specific, priced, region-aware recommendation, per the new
hosting priority order (lowest reliable cost → no Emergent → Docker →
enough RAM/CPU → long-running Node → no serverless timeouts → HTTPS/custom
domain → restart/recovery → scale path → minimal recurring cost → no
unnecessary managed services).

### 0. Emergent dependency check (re-confirmed this pass)

`EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` have **zero references** in
`services/` or `app/` — grepped fresh this pass, not just re-read from the
prior report. `.env.example` carries its own comment marking both as
"DEPRECATED, no longer used by the app." The app calls OpenAI and Gemini
directly via `OPENAI_API_KEY` / `GEMINI_API_KEY`. **AI-provider independence
from Emergent is real, current code behavior, not aspirational
documentation.** This is a precondition for the whole plan and it holds.

### 1. Hetzner sizing — reconciled recommendation

Hetzner's real current lineup does not offer an exact "2 vCPU / 8 GB" SKU —
the line jumps from 2 vCPU/4 GB to 4 vCPU/8 GB. Mapped against the three
tiers you asked me to compare, using Hetzner's **current, post-price-change
catalog** (Hetzner raised CX/CAX prices ~30-38% and CPX/CCX prices
~145-250% on **15 June 2026** — this is recent and materially changes the
CX-vs-CPX tradeoff from what it was a few months ago):

| Tier requested | Nearest real Hetzner SKU | vCPU | RAM | Storage | Price (EU, FSN1/NBG1/HEL1) | Price (Singapore, SIN1) |
|---|---|---|---|---|---|---|
| 1 vCPU / 2 GB | CX13 (cost-optimized line) | 1 | 2 GB | 20 GB NVMe | ~€3.79/mo | not offered in SIN1 |
| 2 vCPU / 4 GB | **CX23** (cost-optimized) or **CPX22** (performance) | 2 | 4 GB | 40 GB (CX23) / 80 GB (CPX22) NVMe | CX23 **€5.49/mo** | CPX22 **€19.49/mo** |
| 2 vCPU / 8 GB (no exact match — nearest is 4 vCPU/8 GB) | **CX33** (cost-optimized) or **CPX32** (performance) | 4 | 8 GB | 80 GB (CX33) / 160 GB (CPX32) NVMe | CX33 **€8.49/mo** | CPX32 **€35.49/mo** |

Prices are Hetzner's own published post-15-June-2026 figures (excl. VAT,
excl. optional IPv4 address fee); source: Hetzner's official price-adjustment
notice plus a third-party breakdown that reproduced the same numbers (see
Sources). EUR→USD is roughly 1:1.08 as a rough planning number only — check
the live rate/Hetzner's own USD pricing at signup, do not treat this as
exact.

**The single most important new fact this pass surfaced**: before 15 June
2026, CPX (the only cost-optimized-adjacent line with a Singapore option)
was only slightly pricier than CX. After the adjustment, **CPX now costs
roughly 3.5-4x the equivalent CX tier** (CPX22 €19.49 vs CX23 €5.49; CPX32
€35.49 vs CX33 €8.49). That materially changes the cost-vs-India-latency
tradeoff below — it's no longer a "pay $2-3 more for lower latency" choice,
it's a "pay ~€14-27/mo more" choice.

**Recommendation: CX33 (4 vCPU / 8 GB / 80 GB NVMe, €8.49/mo, Falkenstein or
Nuremberg, Germany)** as the primary starting server. Reasoning against your
cost philosophy ("cheapest server that's genuinely reliable," not cheapest
absolute):
- The app's own code sets AI-call timeouts up to 45s
  (`services/studio/studio.service.js` adaptive interview generation,
  `services/resume/gap-intelligence.service.js` at 22s,
  `services/resume/rewrite.service.js` full-resume rewrite) and loads the
  `canvas` native module for PDF parsing (`unpdf` → `canvas`) plus
  `@react-pdf/renderer` for PDF generation. These are real memory/CPU
  spikes, not requests that finish in milliseconds.
- CX23 (2 vCPU/4 GB) is the cheaper option (€5.49 vs €8.49 — a €3/mo, ~35%
  difference) but 4 GB is tight once you account for: the Node process
  itself (~150-300 MB base for a Next.js standalone server), OS overhead,
  a `canvas`-based PDF parse in flight, an AI rewrite response being
  buffered, and more than one concurrent user — a plausible way to hit swap
  or OOM under real traffic, which is exactly the "cheap-but-crashy is not
  actually cheaper" failure mode you called out explicitly.
- CX33's extra €3/mo (~$3.25) buys 2x the RAM and 2x the vCPU — cheap
  insurance against the one failure mode (OOM under concurrent AI/PDF load)
  most likely to actually happen to this specific app, and it's still far
  below any managed PaaS price point.
- This is genuinely "smallest configuration with reasonable headroom," not
  overprovisioning: it's Hetzner's second-cheapest SKU, not a jump to a
  16 GB or dedicated-vCPU tier.

**Scaling path**: if traffic or concurrent AI/PDF load grows past what
CX33 comfortably handles, Hetzner allows a live resize to CX43 (8 vCPU/16GB,
one tier up) with a short reboot, no re-platforming — this is a config
change, not an architecture change.

### 2. India latency — real, sourced, honestly incomplete

Per your instruction, I did not invent a latency number. What I have:

- **Real, cited, third-party network-latency data** (Zenlayer's published
  global latency table): Mumbai↔Singapore ≈ 55ms; Mumbai↔Frankfurt ≈ 154ms.
  These are backbone/network latencies, not a measurement of this specific
  app.
- **What I could NOT do**: measure actual latency to either Hetzner region
  from this sandboxed session. This environment's own network path doesn't
  originate in India, and its outbound traffic is routed through Anthropic's
  own proxy infrastructure — a ping or curl timing from here would measure
  the sandbox's network path, not a real user in India's, and reporting it
  as "India latency" would itself be inventing a number. I'm flagging this
  honestly rather than presenting a number I can't stand behind.
- **The real tradeoff, now sharpened by the price-adjustment finding
  above**: choosing Singapore (CPX22, €19.49/mo) over Frankfurt (CX23,
  €5.49/mo) buys roughly 100ms less network latency for Indian users (per
  the cited Zenlayer figures) at roughly **4x the monthly server cost**
  (and CPX32 vs CX33 is the same ~4x multiple at the 8 GB tier). A ~100ms
  network RTT difference is very noticeable for a real-time or
  latency-critical product; for a job-search SaaS whose slowest operations
  are already multi-second AI calls (up to 45s) and PDF generation, an
  extra ~100ms of network round-trip on top of that is a small fraction of
  total perceived load time, not a make-or-break UX factor. **Given your
  explicit priority order (cost is priority #1, India latency isn't in the
  top-11 list at all), I recommend accepting the Frankfurt/CX33 latency in
  exchange for the ~4x cost saving — but this is a judgment call on a
  product-market question I can't fully make for you, so I'm surfacing it
  explicitly rather than deciding it silently.**
- If you'd rather prioritize India latency over this cost delta, **CPX22
  (Singapore, 2 vCPU/4 GB, €19.49/mo)** or **CPX32 (Singapore, 4 vCPU/8 GB,
  €35.49/mo)** are the direct swap-in equivalents — same OS, same Docker
  image, same everything else in this plan, just a different `hcloud
  server create --location sin1` at checkout.

### 3. Single-VPS architecture (matches your requested flow)

```
Internet → notcookedjobs.com → DNS (A/AAAA record)
        → Hetzner VPS (CX33, Falkenstein)
        → Caddy (reverse proxy, automatic HTTPS via Let's Encrypt)
        → Docker (the already-proven Dockerfile, unchanged)
        → Next.js standalone Node server (node server.js, port 3000 internal)
        → External MongoDB (see §4 — location TBD, pending your confirmation)
        → OpenAI / Gemini / Clerk / Resend / Razorpay (outbound HTTPS, no
          platform-specific requirement)
```

Confirmed from the actual service code (not assumption, re-verified this
pass): no cron/background-worker process exists beyond synchronous
Next.js API-route handlers; no queue; no session-sticky requirement beyond
what Clerk's own SDK handles; the `canvas` system libraries are already
correctly specified in the Dockerfile (proven building in the prior pass).
**Nothing in this codebase justifies Kubernetes, Redis, a load balancer, a
second VPS, object storage, or a managed database at this stage** — a
single VPS running the existing Docker Compose file is sufficient and is
exactly what's recommended.

### 4. MongoDB — provenance NOT resolved, STOP before any migration

This is the most important open item in this report, and I'm not going to
guess at it. What I can confirm from the codebase:

- The dev `.env` and `docker-compose.yml` in this checkout point at a
  **local, co-located `mongo:7` container** (`MONGO_URL=mongodb://mongo:27017`
  in compose; `mongodb://localhost:27017` in `.env.example`). This is
  consistent with a development checkout and tells us nothing about where
  the actual **production** database lives.
- `ops/runbook.md` references MongoDB Atlas, Vercel, Cloudflare, PostHog,
  and Plausible as if they're the production architecture — but that same
  document also lists `EMERGENT_LLM_KEY` as a required production env var,
  which is now independently confirmed (via grep + `.env.example`'s own
  comment) to be **deprecated and unused**. Because `ops/runbook.md` is
  demonstrably wrong about at least one load-bearing fact, I cannot treat
  its Atlas claim as reliable evidence either — it reads as an aspirational
  or stale document, not a verified description of current production.
- `.emergent/emergent.yml` contains only a build image name and job ID — no
  database connection info at all.
- **I cannot determine, from this codebase and environment alone, whether
  the current production MongoDB is (a) inside Emergent's own
  infrastructure, (b) an independent MongoDB Atlas cluster, or (c) some
  other independent host.** This is exactly the ambiguity your instruction
  anticipated ("DO NOT MOVE MONGODB BLINDLY... first determine where the
  CURRENT production MongoDB actually lives").

**What I need from you before any MongoDB-related step**: the production
`MONGO_URL` (or just its host — I don't need the credentials), or access to
wherever it's documented (Emergent's dashboard, an Atlas console, a
password manager entry). Concretely:
- If production Mongo is **already independent of Emergent** (e.g. Atlas,
  or a Mongo instance you provisioned yourself): **keep it exactly as is,
  do not migrate it** — the new Hetzner VPS just needs its connection
  string in an env var, with an IP-allowlist or VPC-peering rule added for
  the new VPS's IP. This is a config change, not a data migration.
- If production Mongo is **hosted inside Emergent's own infrastructure**:
  this needs a real migration plan (export → verify → import → point the
  new app at it → verify row counts/spot-check documents → keep the old one
  live and untouched until the new one is proven) before Emergent can be
  removed. I have **not** written that migration plan yet because writing
  one against the wrong assumption would be worse than not writing one —
  it comes as soon as you confirm which case applies.
- Either way: **no production data will be deleted, modified, or moved
  by me** until you've confirmed which of these two cases is real.

### 5. Security posture for the Hetzner VPS (design, not yet applied)

- SSH: key-only auth, password auth disabled in `sshd_config`
  (`PasswordAuthentication no`), root login disabled after a non-root sudo
  admin user is created (`PermitRootLogin no`).
- Firewall: Hetzner Cloud Firewall (free, applied at the network edge
  before traffic reaches the VM) allowing only 22 (SSH, ideally restricted
  to your own IP/IP range), 80 and 443 (Caddy) — MongoDB's port is never
  opened externally if Mongo stays remote/managed, and if a local Mongo is
  ever used it binds to `127.0.0.1`/the Docker-internal network only, never
  a public interface.
- Docker isolation: the app and (if used) Mongo run in Docker's own bridge
  network, not on host networking; the Docker daemon's socket is never
  exposed over the network (only local Unix-socket access, the default).
- Unattended security updates: Debian/Ubuntu's `unattended-upgrades`
  package for OS-level patches, independent of application deploys.
- TLS: automatic via Caddy (see §6) — no manual certificate handling.
- `fail2ban` on the SSH port is a genuinely low-cost, low-complexity add-on
  worth including (a few minutes of setup, meaningfully cuts brute-force
  noise) — not overkill for a single public-facing VPS.
- Secrets: `.env` stays out of git (already the case — confirmed
  `.gitignore` pattern), lives only on the server's filesystem with
  restrictive permissions (`chmod 600`), never baked into the Docker image
  layer (already true — the Dockerfile takes secrets as runtime env vars,
  not build args, except the two build-time-required public Clerk/base-URL
  values already documented in the prior pass).
- Backups: see §10.

### 6. HTTPS via Caddy

Caddy is the right call here specifically because it collapses "get a
cert, renew a cert, redirect HTTP→HTTPS, reverse-proxy to the container"
into a ~5-line `Caddyfile`:

```
notcookedjobs.com {
    reverse_proxy localhost:3000
}
```

Caddy obtains and auto-renews a Let's Encrypt certificate on first request
with zero extra config, and redirects HTTP to HTTPS by default. This is
less config surface than an nginx + certbot setup for the same outcome,
which is why it's the better fit here (nginx remains a fine fallback if you
already have nginx expertise you'd rather use).

### 7. Docker re-verification — status this pass

Per item 7 ("verify again"), I attempted a fresh build against a real local
`mongo:7` test container this pass. The `docker build` step failed on
`yarn install --frozen-lockfile` with a connection error reaching
`registry.yarnpkg.com` through this sandbox's outbound proxy
(`ECONNREFUSED` on the proxy port) — confirmed via direct `curl` tests, both
proxied and direct, that `registry.npmjs.org` works fine but
`registry.yarnpkg.com` specifically didn't resolve through the proxy this
pass, on the host and inside a throwaway container, on a retry. Nothing in
`Dockerfile`, `next.config.js`, `package.json`, or `yarn.lock` changed since
the **immediately preceding pass's fully successful build** (`docker build`
end-to-end, container boot, homepage 200, zero `pdfkit` errors over an idle
period) — this reads as transient sandbox network flakiness, not a
regression, and I stopped after one retry rather than rabbit-holing on a
sandbox-only networking issue per the guidance to not keep retrying a
failing operation. **The PDF-font fix (`outputFileTracingIncludes` in
`next.config.js`, commit `c206def`) is untouched and still in the codebase**
— re-confirmed by re-reading the file this pass. Net effect: the prior
pass's build/run/pdfkit results still stand as the current evidence; a full
build→run→homepage→PDF-generation→PDF-parsing→AI-endpoint pass against a
real local Mongo has not yet been completed and should be retried on the
actual Hetzner VPS during deployment (where this sandbox's proxy quirk
won't exist).

### 8. Process recovery, health check, backups, deployment, rollback

- **Process recovery**: `docker-compose.yml` already sets
  `restart: unless-stopped` per the Phase 4 file (keep this) — Docker
  itself restarts the container on crash; enabling the `docker` systemd
  service on boot (`systemctl enable docker`, the default on most cloud
  images) makes the whole stack come back after a host reboot with zero
  manual steps. This is `restart: unless-stopped` + systemd, not a custom
  supervisor — matches "do not add unnecessary orchestration."
- **Health check**: `GET /api/health` already exists
  (`app/api/[[...path]]/route.js`, in the file's own "Public" section,
  first branch of the handler) and returns a static JSON payload — no
  MongoDB call, no OpenAI/Gemini call, nothing but a literal object. I
  re-verified this pass, at the code level, that it's actually reachable
  without Clerk auth: `middleware.js` only calls `auth.protect()` for the
  page routes listed in `isProtectedRoute` — it does **not** gate any
  `/api/*` route (the `isPublicApi`/`isProtectedApi` matchers in that file
  are currently unused dead code; every API route's auth, if any, is
  enforced inside the route handler itself, and `/health`/`/root` are in
  the handler's unauthenticated "Public" section, before any auth check
  runs). This satisfies your requirement exactly as-is — no new code
  needed. Wire it into `docker-compose.yml`'s `healthcheck:` block and/or
  an external uptime monitor (see Monitoring below) once deployed.
- **Backups — application**: git repo + `ncj-repo.bundle`, already
  established, refreshed after every phase (see §12 below for this pass's
  refresh).
- **Backups — database**: **cannot be specified until §4 (MongoDB
  provenance) is resolved.** If Atlas: Atlas's own continuous/point-in-time
  backup, already handled, nothing new to build. If self-hosted on the new
  VPS (only if you decide to move Mongo there, which nothing here currently
  recommends): a daily `mongodump` cron job to a separate small object-
  storage bucket or a second small volume, retained ~7-14 days — this is
  the one piece of this plan that's genuinely undetermined pending your
  answer.
- **Backups — server**: the Dockerfile, `docker-compose.yml`, this
  document, and a to-be-written env-var inventory (names only, no values)
  make the whole server reproducible from git alone — "don't rely on a
  server only one person understands" is satisfied by treating the VPS as
  disposable/rebuildable, not as a snowflake to be backed up image-wise.
- **Deployment script (sketch, not yet written/run)**:
  `git pull` on the server (or `scp`/`rsync` a build artifact) → `docker
  compose build` → run the existing smoke-test scripts
  (`yarn test:*`, already in `package.json`) → `docker compose up -d
  --no-deps app` → poll `/api/health` until it returns 200 → run a couple
  of real smoke checks (homepage, one authenticated route, one PDF export)
  → only then consider the deploy successful. If the health check or smoke
  checks fail, the script does not touch the currently-running container —
  "a failed deployment must not silently replace the working version."
- **Rollback**: because the previous container image stays tagged and
  present on the VPS until a new one is confirmed healthy, rollback is
  `docker compose up -d` against the previous image tag — no rebuild
  required, minutes not hours.
- **Monitoring**: `/api/health` polled by a free-tier external uptime
  checker (e.g. UptimeRobot's free plan, or Hetzner's own basic metrics)
  is sufficient at this stage — no new paid infrastructure required.

### 9. Render comparison (only against the actual Hetzner numbers above — not decided on price alone)

| Dimension | Hetzner (CX33, Frankfurt) | Render (paid Web Service) |
|---|---|---|
| Monthly cost | €8.49 (~$9) | Starter $7/mo, Standard $25/mo (per Render's public pricing; not independently re-confirmed this pass — two fetch attempts to render.com were blocked by this session's URL-approval mechanism, see note below) |
| CPU | 4 shared vCPU | Starter/Standard: fractional/1 vCPU class (exact figure not re-confirmed this pass) |
| RAM | 8 GB | Free tier confirmed 512 MB (disqualifying — sleeps after 15 min idle); paid-tier RAM not re-confirmed this pass |
| Docker support | Full control, any image | Yes, deploys the same Dockerfile directly |
| Long requests (45s AI calls) | No platform-imposed limit — it's your own Node process | Supported on paid tiers (no free-tier sleep issue) — exact request-timeout ceiling not independently re-confirmed this pass |
| HTTPS | Caddy, automatic, free | Built-in, automatic, free |
| Custom domain | Yes, manual DNS record | Yes, built-in domain UI |
| Deployment | Your own script (§8) | Render's built-in git-push deploy |
| Rollback | `docker compose up` on previous tag (manual, minutes) | Built-in one-click rollback to a previous deploy |
| Monitoring | Self-set-up (health check + free uptime checker) | Built-in metrics/logs dashboard |
| Backups | Your responsibility (server is disposable/reproducible; DB backup per §4/§8) | Same DB-backup caveat applies — Render doesn't back up an external Mongo either |
| Maintenance | You patch the OS, manage Docker, watch disk space | Render manages the underlying host entirely |
| Preview environments | Manual (second port/subdomain on the same box, or a second small VPS later) — see §11 | Built-in PR-preview environments once GitHub sync exists |
| Scaling | Manual resize to a bigger Hetzner tier (§1) | Click a bigger plan in the dashboard |
| India latency | Frankfurt: ~154ms (cited, §2) | Region availability + latency not independently re-confirmed this pass (weak, dated evidence of an APAC region from a 2022 press release; not treated as current fact) |
| Operational complexity | Higher — you own the OS/Docker/TLS/monitoring stack | Lower — Render owns the infrastructure layer |

**Why Hetzner is still the recommendation despite Render's lower
operational burden**: Render's cheapest *reliable, non-sleeping* tier
($7/mo, ~$8-9 at current EUR/USD) is priced close to CX33's €8.49/mo, but
Hetzner gives materially more RAM/CPU per dollar at that price point (this
matches the pattern already documented in the original hosting-options
table above), Docker is first-class either way, and none of this app's
requirements (long AI calls, `canvas`, PDF work) benefit from anything
Render adds at that price. Render remains the sensible **secondary
fallback**: if Hetzner's self-managed OS/Docker/security burden turns out
to be more than you want to carry, Render is a same-Dockerfile, no-
re-architecture fallback, not a rebuild.

**Honesty note on this table**: two of Render's own pricing-page fetches
were blocked by this session's URL-approval mechanism this pass (an
environment limitation, not a finding about Render), so the Render column
above mixes what I confirmed in the prior pass (free-tier specs, Docker
support, PR previews, no re-architecture needed) with figures I could not
independently re-verify this pass (exact paid-tier RAM/CPU, exact request
timeout, current region list) — those are marked accordingly rather than
stated as fact.

### 10. Fly.io / DigitalOcean

Kept strictly as backup references, per your instruction not to spend
extensive time here. Both support deploying this exact Dockerfile with no
re-architecture (Fly via `fly deploy`/`fly.toml`, DigitalOcean via a
Droplet running the same `docker compose up -d` as Hetzner, or their App
Platform pointed at the Dockerfile). Neither was priced or region-compared
in depth this pass — if Hetzner or Render both become unworkable for a
reason not yet known, these are the next things to look at, not before.

### 11. Preview — revised toward production isolation first

**This section supersedes the prior version of this recommendation.** On
reflection, and per your instruction to prefer production isolation
initially and not let experimental builds consume production resources
unless there's no practical alternative, the priority order is inverted
from what was proposed in the prior pass:

1. **Render's free tier, used only for preview** (not production) is now
   the first choice, not the last resort. It costs nothing, runs on
   entirely separate infrastructure from the CX33 production box (so a
   runaway preview build — a memory leak, an infinite loop, heavy retry
   traffic from a bad AI prompt — cannot touch production's CPU/RAM at
   all, which a same-box container fundamentally cannot guarantee), and it
   deploys straight from the same Dockerfile with no re-architecture. The
   free tier's known limitation (spins down after 15 minutes idle) is a
   non-issue for preview use — a preview asleep between review sessions
   costs nothing and wakes on the next request.
2. **A separate small, temporary Hetzner instance** (e.g. CX13, ~€3.79/mo,
   destroyed when not actively needed) is the second choice if Render's
   free tier proves too limiting for a specific review session (e.g. it
   needs to stay warm for a live walkthrough). Still fully isolated from
   production — a different server entirely — at a trivial, non-recurring
   cost if only spun up for the duration of a review.
3. **GitHub/host-native preview-per-PR** — not available yet. GitHub
   connectivity has actually changed since the last check: `api.github.com`
   is now reachable at the network level (previously fully blocked), but
   this session's actual repository access is still not enabled (see
   `EMERGENT_DEPENDENCY_AUDIT.md`'s GitHub note) — worth revisiting if that
   changes.
4. **Same-VPS second container** (the prior pass's proposal — a second
   container on the same CX33 box, a different internal port, its own
   Caddy subdomain block) is now the last resort, not the default — kept
   only if 1-3 are ever genuinely impractical (e.g. a feature that only
   behaves correctly behind the eventual production domain's exact DNS/TLS
   setup). It's still a fully separate Docker container/image tag from
   production, but it shares the box's CPU/RAM with production rather than
   being isolated from it — exactly the risk this revision avoids by
   putting it last.

Options 1-3 make "production must never be overwritten by experimental
code" a hardware-level guarantee (a different machine entirely), which is
stronger than the same-box container isolation the prior version relied on.

### 12. This pass's other changes

- Confirmed (via fresh grep, not reused from the prior pass) that
  `EMERGENT_LLM_KEY` has zero references in `services/`/`app/` — §0 above.
- Confirmed, at the code level, that `/api/health` is reachable without
  Clerk auth — §8 above. No code changes were needed or made.
- No application code was changed this pass. This was a research/decision
  pass only, per your message's own framing ("revise the independent-
  hosting decision," not "build the migration").

### Sources consulted this pass (WebSearch/WebFetch, no invented figures)

- Hetzner's official price-adjustment notice (docs.hetzner.com) — the
  15 June 2026 CX/CAX/CPX/CCX price changes.
- Hetzner's own product pages (hetzner.com/cloud, hetzner.com/cloud/regular-
  performance) — region availability (CX = EU only; CPX22/CPX32 = EU +
  Singapore/SIN1).
- Third-party reproductions of the same post-adjustment pricing table
  (Northflank's and vpsfor.dev's write-ups) — cross-checked against the
  official notice, not used as the sole source.
- Zenlayer's public network-latency reference table — Mumbai↔Singapore
  (~55ms) and Mumbai↔Frankfurt (~154ms), carried over from the prior pass,
  re-cited rather than re-invented.
- Render's public pricing page — attempted twice this pass, both blocked by
  this session's URL-approval mechanism; the Render figures used here are
  the prior pass's confirmed findings (free tier specs, Docker + PR-preview
  support) plus explicitly-flagged unconfirmed items (exact paid RAM/CPU,
  timeout, region list).
