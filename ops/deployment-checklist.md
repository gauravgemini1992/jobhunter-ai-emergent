# Production Deployment Checklist — Not Cooked Jobs

_Sign off every item in order. Do not skip. Do not deploy without both founders present in the launch war-room._

---

## Pre-flight (T-24 hours)

### Domains & SSL
- [ ] `notcookedjobs.com` DNS points at the production host (A / AAAA / CNAME correct)
- [ ] `www.notcookedjobs.com` redirects to root (or vice versa) with a 301
- [ ] TLS certificate active, expiry ≥ 60 days out
- [ ] HTTPS strict (`Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`)
- [ ] Preview and staging domains isolated behind auth (not indexable)

### Sending domain (email)
- [ ] SPF record includes the email provider (Resend/Postmark/SES) once selected
- [ ] DKIM keys published in DNS
- [ ] DMARC policy set to `p=quarantine` at minimum (upgrade to `reject` post-first send)
- [ ] `abuse@`, `postmaster@`, and `security@` inboxes forward to `hello@notcookedjobs.com`

### Environment variables (see `/app/ops/runbook.md §3`)
- [ ] `MONGO_URL` — production cluster, least-privilege user
- [ ] `NEXT_PUBLIC_BASE_URL` — `https://notcookedjobs.com`
- [ ] `CLERK_SECRET_KEY` — `sk_live_…` (not `sk_test_`)
- [ ] `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` — `pk_live_…`
- [ ] `EMERGENT_LLM_KEY` — production key, scoped
- [ ] `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` (recommended for launch)
- [ ] `NEXT_PUBLIC_POSTHOG_KEY` (recommended for launch)
- [ ] `NEXT_PUBLIC_GA_ID` (optional)
- [ ] `GOOGLE_SITE_VERIFICATION` — for Search Console
- [ ] `NEXT_ALLOWED_ORIGINS` includes `https://notcookedjobs.com`

### Clerk (production)
- [ ] Production instance created, dev instance archived (not deleted)
- [ ] OAuth providers configured (Google minimum, LinkedIn optional)
- [ ] Redirect URLs whitelisted for `notcookedjobs.com`
- [ ] Session lifetime + refresh strategy confirmed
- [ ] Both founders hold admin owner role on the Clerk workspace
- [ ] Backup admin owner is a non-primary email

### MongoDB (production)
- [ ] Atlas cluster in the target region
- [ ] IP allowlist configured (`0.0.0.0/0` only if the host uses egress NAT with static IPs; otherwise VPC peering)
- [ ] Backup: continuous PITR ON, daily snapshots ON, retention ≥ 14 days
- [ ] Indexes verified for every collection (see runbook §5)
- [ ] Read/Write concern `majority` for `applications`, `offers`, `career_profiles`
- [ ] TTL indexes verified on `waitlist_analytics`, `client_error_logs`, `event_logs`

### Analytics
- [ ] Plausible domain added, snippet or env var configured
- [ ] PostHog project created, key added, autocapture reviewed
- [ ] Google Analytics 4 property + measurement ID (if enabled)
- [ ] Google Search Console verification submitted
- [ ] Meta Pixel + LinkedIn Insight tag added if paid social is planned for launch week

### Error logging
- [ ] `/api/log/client-error` endpoint receives events
- [ ] `/api/log/event` endpoint receives events
- [ ] Log retention set (14 days Beta, 30 days GA)
- [ ] Alert set at error rate > 3% for 5 minutes (see runbook §6)

### Email provider
- [ ] Provider chosen (Resend / Postmark / SES) and account provisioned
- [ ] API key stored in secret manager (not committed)
- [ ] Templates rehearsed end-to-end using the 13 templates in `/app/marketing/emails.md`
- [ ] Test email lands in Gmail + Outlook without spam-folder routing
- [ ] Reply-to set to a real, monitored inbox
- [ ] Unsubscribe endpoint returns 200 and updates state

### Caching + CDN
- [ ] Static asset cache headers: `Cache-Control: public, s-maxage=31536000, immutable`
- [ ] HTML cache headers: `Cache-Control: public, s-maxage=60, stale-while-revalidate=86400`
- [ ] Sitemap + RSS cache headers: `s-maxage=3600, stale-while-revalidate=86400` (already in code)
- [ ] Dynamic OG image edge-cached
- [ ] Purge policy documented (on release, purge HTML but not immutable assets)

### SEO surfaces
- [ ] `/sitemap.xml` returns 200, ≥ 1,400 URLs
- [ ] `/feed.xml` returns valid RSS 2.0
- [ ] `/robots.txt` allows public routes, disallows dashboard + `/api/`, declares the sitemap
- [ ] Search Console: sitemap submitted, coverage report accepted
- [ ] Bing Webmaster Tools: sitemap submitted (nice-to-have)

### Social previews
- [ ] Homepage OG image renders (share to LinkedIn, X, WhatsApp preview)
- [ ] `/pricing`, `/demo`, `/blog`, `/how-it-works` OG images render
- [ ] Every blog article renders a dynamic OG image (spot-check three)
- [ ] Twitter Card validator passes for homepage + one article
- [ ] LinkedIn Post Inspector passes for homepage + one article

---

## Deploy (T-2 hours)
1. Merge `main` → production branch.
2. Trigger production build. Wait for `✓ Ready` in build logs.
3. Smoke-test the 12 golden routes (see runbook §1).
4. Verify Clerk sign-up + sign-in with a burner email.
5. Verify `/api/beta/waitlist` accepts an email.
6. Confirm analytics events appear in the provider dashboards.

## Post-deploy (T-0 to T+1h)
- [ ] Error rate < 0.5%
- [ ] p95 latency < 800ms on marketing routes
- [ ] MongoDB connection pool < 60% saturation
- [ ] Clerk dashboard shows sign-ups incrementing
- [ ] Waitlist counter incrementing
- [ ] Admin `/admin/launch-dashboard` overall ≥ 95%
- [ ] No SEV-1/2 alerts in the last 60 minutes

## Rollback trigger (see runbook §2)
- Error rate > 3% for 5 minutes
- Any golden route returning 5xx
- Clerk sign-in success rate < 95%
- MongoDB pool > 90% saturation

---

_Checklist file: `/app/ops/deployment-checklist.md`._
