# NotCookedJobs — Final Production Independence + Emergent Exit
### Status report — 2026-09-12, continuing from the 2026-09-11 audit (`EMERGENT_EXIT_STATUS_2026-09-11.md`)

EMERGENT EXIT STATUS:
**NOT READY**

CURRENT STAGE:
Stages 1–6 worked in parallel this session (they're gated independently, not strictly sequential). Autonomous work is complete on everything that didn't require access I don't have. Stopped at Stage 6 (DNS) per your explicit instruction.

COMPLETED:
- Stage 3 — production job-ingestion cron created (Render cron `notcookedjobs-production-company-ingestion`, `crn-daimkc9594qs739codl0`, hourly, mirrors the validation cron's existing architecture and auth mechanism exactly).
- Stage 5 — Emergent dependency re-swept for everything added/changed since yesterday: zero new references beyond explanatory comments naming this audit by name (same harmless category as everything else already classified). Yesterday's 164-file classification (0 required-by-production, 8 flagged for post-closure removal) stands unchanged.
- Stage 4 (partial, safe subset) — re-verified live: `/api/health`, `/robots.txt`, `/sitemap.xml`, `/pricing`, `/search` all return 200 on `notcookedjobs-production.onrender.com`; HTTPS is a valid, browser-trusted secure context (no cert error). One minor, non-blocking finding: `/favicon.ico` returns 404 at that literal path — likely served through Next.js's app-icon convention instead, not investigated further since it's cosmetic.
- Stage 6 (research portion) — determined current and target DNS state (below).
- Two new regression-tested commits on top of yesterday's two (`1e51365`, `94ca55f`): `a385245` (the new cron script + 15-assertion test suite). Full existing security/regression suite re-run clean after each.

REMAINING:
- Stage 1 — deploy: still blocked on the same GitHub push the sandbox cannot make (see below).
- Stage 2 — health-check path: still blocked on Render dashboard access (see below).
- Stage 3 — the cron job exists but cannot succeed yet: it needs (a) this session's commits on GitHub (same push as Stage 1) and (b) a `CRON_SECRET` value set on its own environment, which I cannot set myself — see below.
- Stage 4 — the authenticated user-journey portion (signup → interview → logout) is still the same open decision flagged in yesterday's report: no safe, already-approved mechanism has ever been used against any deployed environment, let alone production. Today's instructions ("safe test mechanisms," "don't modify real user data unnecessarily") don't resolve that ambiguity in either direction, so I'm not creating a real account in production Clerk/Mongo without you saying so explicitly.
- Stage 6 — DNS cutover itself: I have no registrar or DNS-provider access of any kind. This is the one item today's instructions told me to stop at rather than guess past.
- Stages 7–11 — cannot meaningfully start until 1, 2, 3, and 6 clear.

BLOCKERS:
1. Sandbox has zero GitHub push credentials (confirmed again — this is unchanged from every prior attempt this engagement). Everything from `1e51365` through `a385245` is committed locally and patched below, waiting on your Mac.
2. No Render API tool exists (in the set available to me) for changing a live service's settings — health-check path specifically. Needs one dashboard click.
3. `CRON_SECRET` is a real secret value I must never see or handle — I can create the cron job's *shape*, but not its credential.
4. DNS/registrar access — see Stage 6 below.
5. Cloudflare account access for R2 (unchanged from yesterday, still needed for durable recording storage — not re-litigated in depth today since nothing changed on it).
6. Stage 4's authenticated-journey question is a decision I don't think is mine to make unilaterally, not a technical blocker.

RENDER STATUS:
Live, correct, unchanged since yesterday. `notcookedjobs-production` still serving commit `1e65d60`; today's 3 new commits are not yet deployed (nothing to deploy from — GitHub doesn't have them yet).

ATLAS STATUS:
Unchanged since yesterday — migration complete per prior verification, no live re-query performed (no DB tool available/permitted).

DOMAIN/DNS STATUS:
**Not cut over — this is the headline blocker.** See the dedicated section below for current/target records and the exact action needed.

JOB INGESTION STATUS:
Pipeline itself: PASS, unchanged from yesterday's full validation (13 companies, dedup, stale-job handling, all live-tested). Scheduling: the production cron now *exists* but cannot run successfully until the two items in Blocker 1/3 above are resolved.

CRON STATUS:
Created (`crn-daimkc9594qs739codl0`, hourly `0 * * * *`, Node runtime — see the note in Stage 3's commit message on why Node instead of the validation cron's Docker image: my tool can't create Docker/container-registry cron jobs). Will show failed runs until the code is pushed and `CRON_SECRET` is set on it — expected, not a new problem.

SECURITY STATUS:
Both P0/P1 fixes from yesterday (CORS default, encryption fail-closed) remain committed and tested, still not deployed (same push dependency). No new security findings today.

PRODUCTION SMOKE TEST:
Unauthenticated/public paths: PASS (see COMPLETED above). Authenticated paths: BLOCKED on the same decision as yesterday.

EMERGENT DEPENDENCY STATUS:
Zero required-production dependencies (Category A: 0), unchanged and reconfirmed for everything added today.

---

## Stage 6 — DNS / Domain Cutover (stopping here, as instructed)

**CURRENT DNS:**

| Record | Value | Purpose |
|---|---|---|
| `notcookedjobs.com` (resolved, live lookup performed this session) | `172.66.2.113`, `162.159.142.117` | These are Cloudflare anycast IPs, not Render's. This confirms the domain is currently proxied through Cloudflare, consistent with yesterday's header evidence (`via: 1.1 google`, `x-frame-options: ALLOWALL` — Emergent's signature) — but I cannot see the *underlying* zone record (whether it's a proxied A record, a proxied/flattened CNAME, etc.) from outside the DNS provider's own dashboard. `dig`/`host`/`nslookup` are not installed in this sandbox and a DNS-over-HTTPS lookup via WebFetch was blocked by that tool's own provenance rule. I'm reporting exactly what I could verify (the resolved IPs) and being explicit about what I could not (the literal record type sitting in the zone) rather than guessing the latter. |

**TARGET DNS** (per Render's own current documentation, fetched this session — [Custom Domains](https://render.com/docs/custom-domains), [Configuring Cloudflare DNS](https://render.com/docs/configure-cloudflare-dns)):

| Record | Value | Purpose |
|---|---|---|
| Type: `CNAME` · Name: `@` (apex/root) | `notcookedjobs-production.onrender.com` | Points the root domain at the new Render service. |
| Cloudflare proxy status | **"DNS only" (grey cloud) initially** | Render's own guide: this "ensures that requests go to Render instead of Cloudflare, so that we can verify the domain and issue a certificate." Only switch back to Proxied (orange cloud) after Render confirms the cert is issued. |

I'm inferring Cloudflare is the relevant DNS provider from the resolved IPs and the existing Emergent setup's own Cloudflare fronting — if `notcookedjobs.com`'s DNS is actually managed somewhere else (a registrar's own DNS, with Cloudflare only as a CDN in front), the record shape is the same (apex CNAME, or your provider's CNAME-flattening/ALIAS/ANAME equivalent if apex CNAMEs aren't supported there) but you'd make the change in that provider's dashboard instead.

**EXACT ACTION REQUIRED FROM YOU:**
1. In Render's dashboard, open `notcookedjobs-production` → Settings → Custom Domains, and add `notcookedjobs.com` (and `www.notcookedjobs.com` if you want both). Render will show you the exact current target value to confirm against what's above.
2. In whichever DNS provider actually holds the zone for `notcookedjobs.com` (Cloudflare, most likely, per the evidence above), set the apex record to CNAME `@` → `notcookedjobs-production.onrender.com`, proxy OFF ("DNS only") until Render confirms certificate issuance.
3. Wait for Render to show the domain as verified with a valid certificate, then optionally re-enable the Cloudflare proxy.

I'll verify externally, the moment you've done this, that `https://notcookedjobs.com` is served by Render and not Emergent, using the same header comparison from yesterday's audit — no further action needed from you for that verification step.

---

## Three other exact actions needed from you (none of these are "routine work" — each needs either a secret only you should handle, or dashboard access I don't have)

1. **Apply and push today's patch** (delivered below) so GitHub — and therefore Render's auto-deploy and the new cron job — actually has these commits. `git am` the three patch files in order, then push.
2. **Render dashboard → `notcookedjobs-production` → Settings → Health & Alerts → Health Check Path → set to `/api/health`.** (`render-production.yaml` already declares this correctly; the live service's setting drifted from it — most likely because this service was originally created through the Render API rather than a true Blueprint sync, so the file's value was never actually applied.)
3. **Render dashboard → the new cron job `notcookedjobs-production-company-ingestion` → Environment → add `CRON_SECRET`, same value as the one already set on `notcookedjobs-production`.** I created the cron job's schedule/target/auth *mechanism*; I never see or set the secret value itself.

---

CURRENT ESTIMATED REMAINING TIME:
~2–4 hours of your hands-on time (patch push + two dashboard settings + the DNS change itself + verifying Clerk's allowed origins for the new domain), plus normal DNS propagation.

EARLIEST REALISTIC EMERGENT CLOSURE:
If you do all of the above today, the *cutover* itself could be live today. Per Stage 8/9's own required sequence (burn-in before stopping Emergent, stop-and-retest before deleting), earliest responsible **permanent** closure is **~1–2 days after cutover begins**, not the same hour.

EXPECTED EMERGENT CLOSURE:
**2–5 days**, allowing for normal scheduling around the DNS change specifically (registrar access, a moment to verify Clerk doesn't break on the new domain, and the observation window before deletion).

CONFIDENCE:
**Medium** — high confidence in every technical finding above (all live-verified this session or yesterday); medium on timing specifically, since it depends entirely on when you're able to do the DNS change.

EMERGENT EXIT IN PROGRESS — NOTCOOKEDJOBS IS NOT YET FULLY INDEPENDENT.
