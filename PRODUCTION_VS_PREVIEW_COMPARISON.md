# Production vs. Render Preview — Comparison (Round 15, Phase 2)

Classification key: **GREEN** = already equivalent. **AMBER** = a
replacement exists and is proven on preview, just not cut over to
production. **RED** = unknown, needs the user's access to confirm. Every
row cites its actual evidence (live HTTP observation this round, code
reading, or a prior round's finding) — nothing here is assumed.

| Dimension | Production (`notcookedjobs.com`) | Render Preview | Classification | Evidence |
|---|---|---|---|---|
| Application version | `version: '2.3.0-brand'` via `/api/health`, byte-identical to preview's response | Same, `2.3.0-brand` | **GREEN** | Live `curl` this round — both endpoints return an identical JSON object, and that object is a literal in this repo's own route handler |
| Hosting | Google-fronted infra (`via: 1.1 google`), wrapped by what strong evidence indicates is Emergent's own platform (see Discovery Report) | Render, confirmed (`x-render-origin-server: Render`) | **RED** for production's exact host; the replacement itself is proven | `PRODUCTION_DISCOVERY_REPORT.md` §1 |
| Domain | `notcookedjobs.com` / `www.notcookedjobs.com`, DNS at Spaceship, Cloudflare-proxied | `notcookedjobs-preview.onrender.com` | **AMBER** — custom-domain attachment on Render is a documented, standard action, not yet done | `PRODUCTION_CUTOVER_PLAN.md` §DNS |
| Database | Unknown location/provider — still the Phase 2 blocker from Round 14, unchanged | MongoDB Atlas M0, `jobhunter_ai_preview`, confirmed independent | **RED**, unchanged | `EMERGENT_EXIT_MASTER_PLAN.md` §2 |
| Authentication | Clerk, **development-mode instance** (`living-wahoo-6.clerk.accounts.dev`, `pk_test_...`) — confirmed this round by reading the public, non-secret publishable key embedded in the page | Clerk, development-mode instance (`complete-grackle-1515.clerk.accounts.dev`, `pk_test_...`) | **GREEN** in the sense that both are the same *class* of Clerk setup (dev instance) — but this is a genuinely new finding: **production itself is not on a live/production Clerk application today**, which changes what "carry forward the production Clerk keys" actually means (see Phase 3) | Live `curl` + public-key decode this round |
| AI / LLM providers | Cannot observe directly (server-side only); `default_ai_provider: "openai"` matches this repo's default, visible via `/api/health` | `openai`, direct `OPENAI_API_KEY`/`GEMINI_API_KEY`, confirmed zero Emergent LLM proxy dependency | **GREEN** for the mechanism (same code, same default); **RED** for whether production's actual API keys are Emergent-proxied or direct — cannot be observed externally | `/api/health` response; `EMERGENT_EXIT_MASTER_PLAN.md` §1 AI row |
| Storage (resumes/uploads) | Cannot observe externally; architecturally, per code, there is no separate blob-storage system to depend on either way | Same code, same architecture — resumes as encrypted text in MongoDB | **GREEN** (architectural — no divergence is possible given the shared codebase) | Code grep, both rounds |
| Scheduler / cron | Unknown what currently triggers `/api/cron/warm-jobs-cache` in production — the endpoint exists and requires its bearer secret, confirmed live this round (401, not triggered) | `.github/workflows/hourly-cache-warmup.yml`, live and proven | **RED** for production's current trigger source; **AMBER** for the replacement (built, proven on preview, not yet pointed at production) | Live `curl` this round; `EMERGENT_EXIT_MASTER_PLAN.md` §1 |
| Webhooks (Razorpay) | Route confirmed live (`401` on an unsigned request, exactly the expected behavior — not triggered) | Same route, same code | **GREEN** — host-independent by design, confirmed working on both | Live `curl` this round |
| Environment variables | Cannot enumerate values externally; `ALLOW_IFRAME_EMBED=true` and `CORS_ORIGINS=*` are now confirmed **indirectly** via response headers (see below) | Fully known (this engagement configured it) | **AMBER/RED mixed** — see Phase 3's full inventory | Live header observation this round |
| External job-board APIs | Cannot observe directly (server-side calls); no reason to expect divergence, same code | Adzuna/Reed/Jooble/The Muse/USAJobs, direct | **GREEN** (architectural) | Code, both rounds |
| CORS | `access-control-allow-origin: *` (wide open) — inferred from `next.config.js`'s own code that this means `CORS_ORIGINS` is explicitly set to `*` in production (the code's un-set default is `same-origin`, which is what preview actually shows) | `access-control-allow-origin: same-origin` (the code default, `CORS_ORIGINS` most likely unset) | **RED as a difference worth flagging**, not just AMBER — production's CORS is currently more permissive than preview's, a real security-relevant divergence, not merely an unmigrated setting | Live `curl` this round + `next.config.js` line 103-105 reading |
| OAuth (via Clerk) | Managed entirely inside whichever Clerk instance is production's — the dev-instance finding above means any OAuth config lives on that dev instance, not a production Clerk app | Managed inside preview's own dev Clerk instance | **AMBER** — mechanism is fine (Clerk-managed either way), but tied to the same "production Clerk is dev-mode" finding | Same as Authentication row |
| Email | `RESEND_API_KEY` referenced in exactly one place in the codebase (a health-check flag); no send path exists in code — true regardless of environment | Same — no send path exists | **GREEN** (there's nothing to diverge — this is a product gap, not an environment difference) | Code grep, prior round |
| Monitoring | Unknown what, if anything, is observing production today | Render's own dashboard | **RED** | Cannot observe externally |
| Backups | Unknown — tied to the unresolved database question | Atlas's own continuous backup, once migrated | **RED**, unchanged from Round 14 | `EMERGENT_EXIT_MASTER_PLAN.md` §1 |
| Deployment | Unknown pipeline; `ALLOW_IFRAME_EMBED`/Google-fronted evidence suggests still Emergent's own deploy mechanism | Render + GitHub git-push, proven live since Round 13 | **RED** for production's current pipeline; the replacement is proven | Discovery Report §1 |
| Secrets delivery | Per `docs/ENV_VARIABLES.md`'s own current-state statement, still Emergent's auto-injection mechanism | Render's environment variable UI | **RED**, unchanged from Round 14 | `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md` |

## The two genuinely new, concrete findings this round changes going forward

1. **Production's CORS policy is currently wide open (`*`)**, more
   permissive than preview's safer default. This is worth the user's
   attention as a standalone security observation, independent of the
   Emergent exit — not something this round is fixing (per the standing
   instruction not to touch production), but worth flagging plainly.
2. **Production's Clerk instance is a development instance, not a live
   production Clerk application.** This changes Phase 3's "retrieve
   production's real Clerk keys" instruction from "get the `pk_live_`/
   `sk_live_` values from wherever they're stored" to a genuinely open
   question the user needs to weigh in on: is `living-wahoo-6.clerk.accounts.dev`
   the actual, intended-to-be-permanent auth backend for this product, or
   is standing up a real production Clerk application (with a custom
   domain, `pk_live_` keys) part of what "independent production" should
   include? This agent is not deciding that — see Phase 3 and the final
   report's USER ACTION REQUIRED section.
