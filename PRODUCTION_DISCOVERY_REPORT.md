# Production Discovery Report (Round 15, Phase 1)

Method: safe, read-only inspection only — public HTTP(S) requests
(`curl`), public DNS-over-HTTPS lookups (Google's public resolver, the
same data `dig` would return), and reading this repository's own code to
interpret what was observed. **No authentication was attempted, no
credentials were used or requested, no destructive or state-changing
request was sent**, and the two POST requests made (to the cron endpoint
and the Razorpay webhook, both existing, both simply confirmed to require
authorization and returned `401` with no observable side effect) were made
specifically to confirm route existence and auth posture, not to trigger
any real action.

## Headline finding: production is very likely still served through Emergent's platform, running this repository's own code

Four independent, code-corroborated pieces of evidence, each explained
below, point the same direction:

1. **`__emg_vid` / `__emg_sid` cookies are set on every production
   response**, `HttpOnly`, `Secure`, `SameSite=Lax`, one long-lived
   (1 year) and one session-scoped (30 minutes) — classic
   visitor-ID/session-ID analytics cookie naming. **Confirmed by grep that
   no code anywhere in this repository sets a cookie with this name** —
   these are being injected by something in front of or wrapping the
   application, not by the app itself. `__emg_` reads as an Emergent
   abbreviation, though this agent cannot verify Emergent's internal
   naming conventions directly — flagged as strong circumstantial
   evidence, not proof by naming alone.
2. **`ALLOW_IFRAME_EMBED` appears to be set to `true` in production
   today.** `next.config.js` line 102's own comment labels this env var
   "opt-in for Emergent preview" — when true, it sets
   `X-Frame-Options: ALLOWALL` and `Content-Security-Policy:
   frame-ancestors *;`. **Production's live response headers show exactly
   that**: `x-frame-options: ALLOWALL`, `content-security-policy:
   frame-ancestors *;`. The Render preview, by contrast, correctly shows
   `x-frame-options: SAMEORIGIN` / `frame-ancestors 'self';` — matching
   the code's default (unset) branch. This is the single most concrete
   piece of evidence in this report: an env var whose own source comment
   says it exists specifically for Emergent's preview/embedding mechanism
   is live and active on production today.
3. **`via: 1.1 google` appears on production responses, never on
   preview's.** This header is characteristically added by Google's own
   front-end infrastructure (Cloud Run, App Engine, GCLB, Firebase
   Hosting, and similar) as a request passes through it. Consistent with
   Emergent's own hosting platform running on Google Cloud infrastructure,
   with Cloudflare sitting in front of that as a separate CDN/WAF layer.
   Preview (Render) shows no such header — consistent with Render serving
   directly.
4. **`GET /api/health` on production returns a byte-for-byte match** for
   the literal object this repository's own route handler constructs
   (`app/api/[[...path]]/route.js` line 73: `{ service: 'Not Cooked Jobs',
   engine: 'JobHunter AI', product: 'Career OS', version: '2.3.0-brand',
   status: 'online', default_ai_provider: 'openai' }`) — identical to
   preview's response for the same endpoint. **This means production is
   running this same application codebase** (or a very close ancestor of
   it), not a separate/older Emergent-original app — a materially
   reassuring finding for the whole exit plan, since it means the
   "replacement" architecture doesn't need to reproduce different
   application behavior, only different hosting.

**Taken together**: production is this codebase, still running somewhere
that Emergent's own platform wraps or hosts directly — most consistent
with "Emergent is still the actual hosting/deployment target for
production," which is what every prior round's honest "likely still
Emergent, unconfirmed" statement has said, now with concrete, observable,
code-corroborated evidence behind it rather than absence-of-information.

## 1. Current hosting/provider

**Not directly nameable** (this agent cannot log into any dashboard), but
the evidence above is specific: Google-fronted infrastructure, wrapped by
Emergent's own platform layer (cookies, iframe-embed flag), sitting behind
Cloudflare. No `x-render-origin-server` header (present on preview,
absent on production) — production is confirmed **not** currently on
Render.

## 2. CDN / proxy

**Cloudflare**, confirmed by `server: cloudflare` and `cf-ray`/
`cf-cache-status` headers on every production response, and by the A
records themselves (`162.159.142.117`, `172.66.2.113` — both inside
Cloudflare's published anycast ranges).

## 3. DNS provider

**Correction to prior rounds' assumption.** Earlier audits assumed the
DNS zone itself might be inside a Cloudflare account requiring separate
access. A public NS lookup this round shows the actual authoritative
nameservers for `notcookedjobs.com` are **`launch1.spaceship.net` /
`launch2.spaceship.net`** — Spaceship (a domain registrar/DNS provider).
Cloudflare is still clearly terminating the actual HTTP(S) traffic (see
§2), which is achievable either via Cloudflare's "CNAME/partial setup"
(pointing individual A/CNAME records at Cloudflare's edge from any DNS
provider, without full NS delegation) or via some other Spaceship-side
integration this agent cannot see from outside. **What this means
practically**: the DNS records that need to change at cutover are most
likely edited inside whichever account manages Spaceship's DNS panel for
this domain — separately, whether a distinct Cloudflare account also needs
touching (e.g. to add the new origin) depends on how the current proxy
setup was configured, which only the user's own account access can
confirm. This is listed under USER ACTION REQUIRED below rather than
assumed.

## 4. TLS/SSL provider

**Could not be reliably determined from this sandbox.** A direct
`openssl s_client` connection from this cloud environment terminates at
an intercepting proxy (`issuer: O=Anthropic, CN=Egress Gateway SDS Issuing
CA (production)`) — this sandbox's own outbound network path re-signs TLS
connections for content inspection, which is a property of this execution
environment, not a fact about `notcookedjobs.com`. Reported honestly as
**not observable from here**, rather than presented as a false finding.
Cloudflare almost certainly terminates the visitor-facing TLS connection
(consistent with the CDN finding above and standard Cloudflare-proxied
behavior), but confirming the exact certificate issuer needs either a
browser's own certificate viewer on a real client (unaffected by this
sandbox's proxy) or the Cloudflare/Spaceship dashboard's own SSL/TLS
settings page.

## 5. HTTP response headers — full comparison

See Phase 2 below for the complete production-vs-preview table. Headline
production-only headers: `set-cookie: __emg_vid=...` / `__emg_sid=...`,
`via: 1.1 google`, `x-frame-options: ALLOWALL` /
`content-security-policy: frame-ancestors *;`, `access-control-allow-origin: *`.
Headline preview-only headers: `x-render-origin-server: Render`,
`rndr-id: ...`, `alt-svc: h3=":443"`.

## 6. Server/runtime fingerprints

`x-powered-by: Next.js` on both production and production; `x-nextjs-cache`,
`x-nextjs-prerender`, `x-nextjs-stale-time`, `x-middleware-rewrite` present
on both — consistent Next.js App Router runtime fingerprint on both
environments. `x-clerk-auth-reason` / `x-clerk-auth-status` present on
both — Clerk middleware active on both.

## 7. Redirect behavior, apex ↔ www

- `http://notcookedjobs.com` → `301` → `https://notcookedjobs.com`
- `http://www.notcookedjobs.com` → `301` → `https://www.notcookedjobs.com`
- `https://www.notcookedjobs.com` → `308` → `https://notcookedjobs.com`
  (Cloudflare-level redirect — no `cf-cache-status`/Next.js headers on
  this response, confirming it's handled at the edge, not by the origin
  app)
- `https://notcookedjobs.com` → `200` (canonical, final destination)

Canonical host is the apex (`notcookedjobs.com`), `www` redirects to it.
Matches `NEXT_PUBLIC_BASE_URL` conventions already assumed in
`PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`.

## 8. robots.txt

Standard, matches this repository's own generated robots.txt content
exactly (public SEO pages allowed, authenticated dashboard routes
disallowed, sitemap linked). No Emergent references. No anomalies.

## 9. sitemap.xml

Present, well-formed, URLs correctly use `https://notcookedjobs.com/...`.
Every entry shares the identical `lastmod` timestamp
(`2026-08-31T17:53:34.950Z`) — this reproduces the pre-existing
`lastmod` bug already flagged in `PRODUCTION_LIVE_SITE_AUDIT.md` from an
earlier round (unrelated to hosting, a real but separate product bug, not
re-fixed this round per the standing instruction not to start product
work).

## 10. Public API endpoints

`GET /api/health` → 200, real JSON, byte-identical to preview (see
headline finding). `POST /api/cron/warm-jobs-cache` → 401 (route exists,
requires the bearer secret, exactly as designed — not triggered).
`GET /api/webhooks/razorpay` → 401 (route exists, requires signature
verification — not triggered, no payload sent).

## 11. Whether public assets point to Emergent

**No.** Zero matches for the literal string "emergent" (case-insensitive)
in the raw HTML of the homepage, `/pricing`, `/beta`, or
`/product-roadmap`, or in the `/sign-in` page's HTML. No script tag,
stylesheet, or asset URL references any Emergent domain.

## 12. Whether frontend/API requests expose Emergent hostnames

**No visible Emergent hostname anywhere in client-facing content.** The
only Emergent signal found is the non-visible, `HttpOnly` `__emg_*`
cookies (§ headline finding #1) and the `ALLOW_IFRAME_EMBED`-driven
headers (§ headline finding #2) — both invisible to a normal visitor,
observable only by inspecting raw HTTP headers as this report did.

## 13. Whether authentication redirects point to Emergent

**No.** `/sign-in` redirects to Clerk's own `*.clerk.accounts.dev` domain
(see §14), never to any Emergent URL.

## 14. Whether webhooks/callbacks expose Emergent

**No.** The Razorpay webhook route is this application's own
`/api/webhooks/razorpay`, not an Emergent-proxied URL.

## 15. Whether public pages contain Emergent-specific URLs

**No**, confirmed across every page checked (§11).

## Bonus finding, not in the original checklist but directly relevant: production Clerk is running in development mode

Clerk's publishable key is embedded client-side by design (it's meant to
be public — this is not a secret and reading it is not a credentials
violation). Production's key decodes to the Clerk instance domain
**`living-wahoo-6.clerk.accounts.dev`** — a `pk_test_`-format key on a
`*.clerk.accounts.dev` domain, which is Clerk's **development/keyless
instance** naming pattern, not a `pk_live_` production instance with a
custom domain. The Render preview uses a **different** dev instance
(`complete-grackle-1515.clerk.accounts.dev`) — confirming preview and
production have fully separate Clerk instances (no shared user accounts
between them), but also confirming **production itself is not currently
running a live/production-grade Clerk application** — it's on the same
class of dev instance Clerk normally reserves for testing. This is a real,
concrete, previously-unconfirmed fact worth the user's attention
independent of the Emergent exit (see the Phase 3 environment inventory
and the final report's Production Authentication row).

## What this agent attempted and could not complete

A passive certificate-transparency lookup (`crt.sh`, a public, read-only
OSINT source sometimes useful for revealing other hostnames a
certificate's SAN has covered historically) returned a `502 Bad Gateway`
from crt.sh's own server — a genuine upstream failure, not a
sandbox restriction — and was not retried repeatedly, per the standing
guidance not to loop on a failing operation. If this data is wanted later,
it can be retried, or checked directly at `crt.sh/?q=notcookedjobs.com` by
the user in their own browser.
