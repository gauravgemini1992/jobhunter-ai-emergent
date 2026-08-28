# Independent Deployment Architecture (Phase 4)

This is the recommended architecture for hosting NotCookedJobs independently of
Emergent. It does not prescribe a specific vendor account or incur any cost —
it's the technical shape of the deployment, plus a short list of platforms
that fit it. No DNS or account changes happen from this document; the actual
cutover is Phase 15 and needs explicit approval per the standing instruction.

## The core decision: a long-running Node container, not serverless functions

Next.js's default deployment target (Vercel, or "serverless" generally) works
well for a lot of apps, but it isn't the right fit here. Evaluated against
this product's actual runtime requirements, not against Next.js in the
abstract:

| Requirement | Why it matters here | Serverless functions | Long-running container |
|---|---|---|---|
| AI request duration | Interview evaluation and career-intelligence calls already take 5-11s observed in production logs, and Phase 3 set a 60s client timeout with retries — a request can legitimately run close to a minute. | Most serverless tiers cap function duration well below that by default (common defaults are 10-60s; higher tiers exist but cost more and add config surface). | No platform-imposed request ceiling — the process just runs. |
| PDF/DOCX generation, `canvas` native module | `unpdf` pulls in `canvas`, a native (compiled) module needing system cairo/pango libraries — confirmed in Phase 1 to fail without them. | Native modules on serverless platforms are workable but fragile: you're constrained to whatever Amazon-Linux-compatible build the platform supports, and a missing system library shows up as a silent PDF-feature failure in production, not a build error. | A container is just Debian + the exact system packages `canvas` needs (see `Dockerfile`) — no guessing about the runtime's base image. |
| Audio/video interview uploads | Phase 8/9 need reliable large-file upload handling (audio now, video next) with retry and persistence. | Serverless functions typically have tighter request-body limits and no local disk to buffer to; usually pushes you toward direct-to-object-storage uploads anyway, which is fine, but the processing/transcription step still needs somewhere to run without a tight timeout. | A container can buffer to local disk if needed and isn't fighting a function timeout mid-transcription. |
| Persistent MongoDB connections | The existing `repositories/mongo/mongo.client.js` uses a module-level cached client (correct pattern for a long-lived process). | Serverless functions cold-start a lot, which either reopens connections constantly (slow, can exhaust Atlas connection limits under load) or requires extra connection-pooling infrastructure (e.g. a proxy) to do well. | One process, one pool, no extra infrastructure needed. |
| Cost / simplicity (explicit product-owner priority) | Part of the reason for leaving Emergent is avoiding unnecessary recurring platform cost — the instruction was explicit not to introduce an expensive stack without genuine reason. | Usage-based serverless pricing can be cheaper at very low, spiky traffic, but the workarounds above (connection pooling proxy, object storage plumbing, function-timeout tier upgrades) add both cost and complexity for *this* app's actual shape. | A single small container instance is predictable, cheap, and there's exactly one thing to monitor. |

**Conclusion: one long-running Node container**, using the build Next.js
already produces via `output: 'standalone'` (already set in `next.config.js`
— this wasn't a new decision, just confirming the existing setting is the
right one to build on). This is not a microservices/Kubernetes recommendation
— that would be the "expensive infrastructure stack" the instruction says to
avoid. One container, one process, is the right amount of infrastructure for
the current and near-term planned feature set.

## What ships

- **`Dockerfile`** (repo root) — multi-stage build producing the runtime
  image. Not build-tested against a live Docker daemon in the session that
  wrote it (none was available in that sandbox) — the standard Next.js
  standalone-output pattern is well-established, but **validate with a real
  `docker build .` before relying on it**, and treat that as an open item,
  not a verified one.
- **`.dockerignore`** — keeps the build context to just what's needed.
  Verified by grep (not assumed) which top-level directories are actually
  imported by application code before excluding anything — `content/` looked
  like documentation but is real data imported by the blog/academy/tools/vs
  pages, so it's intentionally *not* excluded; `docs/`, `ops/`, `testing/`,
  `tests/`, `marketing/`, `memory/` are confirmed unused by app code and are
  excluded.
- **`docker-compose.yml`** — local dev / CI convenience (app + a bare Mongo
  container). Explicitly not a production recommendation — production should
  point at managed MongoDB (Atlas, already the documented recommendation in
  `docs/DEPLOYMENT.md`), which has backups; a bare `mongo` container does not.

## Where to run the container

Any of these fit the "long-running container, reasonable cost, minimal
operational surface" shape. None of these has been provisioned or paid for —
this is a shortlist to choose from, not an action taken:

- **Railway** or **Render** — simplest operationally: point at the
  Dockerfile, set env vars, get a public URL with TLS, HTTPS, and basic
  autoscaling/restart handled for you. Best fit for "reasonable cost and
  simplicity" if the team doesn't want to manage a VM.
- **Fly.io** — similar simplicity, slightly more control over region/scaling,
  still Dockerfile-based.
- **A small VPS (DigitalOcean/Hetzner/Linode) running the container directly**
  behind a reverse proxy (Caddy handles TLS automatically with less config
  than Nginx) — cheapest at small scale, more of the operational burden
  (updates, monitoring, restarts) falls on whoever runs it. `docs/DEPLOYMENT.md`
  already documents this exact "Manual (self-host)" pattern; the Dockerfile
  formalizes it rather than replacing it.

Any of these can run the cron endpoint call (`docs/DOMAIN_MIGRATION.md`
already documents `cron-job.org` or GitHub Actions for this — that doesn't
change with the hosting choice) and receive Razorpay webhooks (a public
HTTPS endpoint is all that's needed; no special infrastructure either way).

## What this document deliberately does not do

- Does not pick a single platform for you or create an account anywhere.
- Does not touch DNS, `notcookedjobs.com`, or the live Emergent deployment —
  those stay exactly as they are until Phase 15, and only with explicit
  approval at that point.
- Does not require or reference any real production secret. The Dockerfile's
  build args are named after the existing `.env.example` variables; real
  values are supplied by whoever actually deploys, the same as today.
