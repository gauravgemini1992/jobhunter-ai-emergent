# Domain migration — jobhunter-ai.com → notcookedjobs.com

## What was changed in code
- `next.config.js` → both domains added to `serverActions.allowedOrigins` and `allowedDevOrigins`. Both work simultaneously so users on either URL never see a Server Actions 500.
- `.env.example` (or your `.env`) should include the new domain in `NEXT_ALLOWED_ORIGINS` if you use that override.

## What YOU still need to do (platform + third parties)

### 1. Emergent workspace
1. Open Emergent dashboard → your project → **Settings** → **Custom Domain**.
2. Add `notcookedjobs.com` **and** `www.notcookedjobs.com`.
3. Emergent shows you a CNAME/A record. Copy it.

### 2. DNS at your registrar
1. Open your DNS provider (GoDaddy / Namecheap / Cloudflare / etc.).
2. Add the CNAME record Emergent provided for `notcookedjobs.com` and `www`.
3. Wait 5–60 min for propagation (test with `dig notcookedjobs.com`).
4. Return to Emergent → click **Verify**.

### 3. Clerk dashboard (auth)
1. Log in to https://dashboard.clerk.com → your JobHunter AI application.
2. **Domains** → **Add domain** → `notcookedjobs.com`.
3. **Also** add `www.notcookedjobs.com` if you plan to serve www.
4. If you're using production Clerk keys, follow their DNS verification instructions.
5. If you're still on `pk_test_...` dev keys, adding the domain is enough.

### 4. Old domain
- Recommended: 301-redirect `jobhunter-ai.com` → `notcookedjobs.com` at Emergent (Settings → Redirects) so existing users don't 404.
- Alternative: keep both live — the code already accepts both origins.
- Do NOT release `jobhunter-ai.com` until you've verified sign-in works on the new domain.

### 5. SEO housekeeping
- Update the canonical URL in your `<head>` metadata once the new domain is verified.
- Submit the new domain to Google Search Console.
- If you had a `sitemap.xml`, regenerate with the new hostname.

## Cron endpoint (new)
- `POST /api/cron/warm-jobs-cache` — pre-warms popular job queries so first-visit users get fresh data instantly.
- Protect by adding `CRON_SECRET=<random 32-char string>` to `.env` and passing `Authorization: Bearer <CRON_SECRET>` when calling.
- External schedulers that work well: cron-job.org (free), GitHub Actions (free), Emergent scheduled jobs.
- Recommended cadence: every 60 minutes on the hour.
