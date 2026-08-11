# Launch Checklist — Not Cooked Jobs Public Beta

Use this as the single source of truth before flipping the switch. Every item = PASS / WARNING / FAIL.

## Blocker items (must be PASS)
- [ ] `/admin/launch-audit` → zero critical fails
- [ ] `/admin/security-audit` → zero FAIL
- [ ] `/admin/beta-readiness` → overall ≥ 95
- [ ] `sitemap.xml` returns 200 with ≥ 1200 URLs
- [ ] `robots.txt` returns 200
- [ ] Home page (`/`) renders under 3s on 3G
- [ ] Sign-in works via Clerk
- [ ] Resume upload accepts PDF and DOCX up to 5MB
- [ ] ATS report generates within 20s
- [ ] Job search returns ≥ 5 results across providers
- [ ] Company match cache hits are < 500ms

## API keys required for production
- [ ] `CLERK_SECRET_KEY` + `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
- [ ] `MONGO_URL` (Atlas SRV recommended)
- [ ] `OPENAI_API_KEY` or `GEMINI_API_KEY` (Emergent LLM key works)
- [ ] `ADZUNA_APP_ID` + `ADZUNA_APP_KEY`
- [ ] `RESUME_ENCRYPTION_KEY` (64-char hex)
- [ ] `CRON_SECRET` (strong random)
- [ ] `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` + `RAZORPAY_WEBHOOK_SECRET`
- [ ] `RESEND_API_KEY` + `RESEND_FROM_EMAIL`
- [ ] `NEXT_PUBLIC_GA_ID`
- [ ] `NEXT_PUBLIC_CLARITY_ID`
- [ ] `NEXT_PUBLIC_SENTRY_DSN`
- [ ] `NEXT_PUBLIC_TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`
- [ ] `NEXT_PUBLIC_GSC_VERIFICATION`

## DNS
- [ ] `notcookedjobs.com` → A record to Emergent load balancer
- [ ] `www.notcookedjobs.com` → CNAME
- [ ] Force HTTPS (Emergent handles SSL)
- [ ] Force www → non-www redirect (or vice versa)

## SEO submission
- [ ] Submit sitemap in Google Search Console
- [ ] Submit sitemap in Bing Webmaster Tools
- [ ] Verify Open Graph render at https://opengraph.dev
- [ ] Test structured data at https://validator.schema.org

## Marketing
- [ ] Brand assets in `/public/brand/` (logo-mark.svg, logo-wordmark.svg, og-image.svg)
- [ ] LinkedIn posts ready (`/docs/launch/linkedin-posts.md`)
- [ ] Product Hunt kit ready (`/docs/launch/product-hunt-kit.md`)
- [ ] Resume transformation stories (`/docs/launch/resume-transformations.md`)
- [ ] Interview tips (`/docs/launch/interview-tips.md`)
- [ ] ATS tips (`/docs/launch/ats-tips.md`)

## Beta cohort
- [ ] 100 students identified
- [ ] 100 experienced professionals identified
- [ ] 50 recruiters identified
- [ ] 20 HR managers identified
- [ ] 20 hiring managers identified
- [ ] Feedback form URL created (Typeform / Google Form)

## Post-launch monitoring
- [ ] `/admin/business` reviewed daily
- [ ] `/admin/errors` reviewed daily
- [ ] `/admin/ai-feedback` reviewed weekly
- [ ] `/admin/performance` reviewed weekly

## Kill switches
- [ ] Feature flag env vars documented
- [ ] Rate limits tuned in `services/security/rate-limit.js`
- [ ] AI provider fallback tested (`AI_PROVIDER=gemini` ↔ `openai`)
- [ ] Rollback procedure documented
