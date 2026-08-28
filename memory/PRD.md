# NotCookedJobs — RELEASE CANDIDATE
_Status: RC-READY · Bug-Fix-Only Mode active after user sign-off_

## Locked directions
- Homepage v3.2.4 · Design Bible LOCKED (10-scene cinematic)
- Backend FROZEN except lightweight read-only additions (authorised per session directive)
- Zero new intelligence engines · Zero duplicate business logic · No credentials required

## COMPLETED — RC Sprints 1 + 2
### Cinematic UI Coverage (Wave 1)
Every workspace wrapped in `Room` primitives · shared Sidebar/Topbar chrome · cinematic Sign-in/Sign-up

### Founding Member Beta positioning (Wave 2)
Sidebar chip · Topbar CTA · Cinematic `/pricing` (Razorpay preserved under `?preview=1`)

### Production Hardening
`not-found.jsx` · `global-error.jsx` · `(dashboard)/error.jsx` · `loading.jsx` · `(dashboard)/loading.jsx` — all cinematic

### Demo Mode
Public `/demo` — 7-tab interactive tour · zero auth · realistic sample data · strong end-CTA "What you just saw is yours"

### Central heartbeat
- Career Health System (`packages/ui/os/CareerHealth.jsx`) — Provider + Orb + Chip + Strip — visible in every room
- Spotlight Search (`Cmd/Ctrl+K`) — 20 routes, fuzzy scoring, keyboard-first
- Career OS Boot Sequence — 9-step cinematic first-login (localStorage-gated)
- Executive AI Daily Brief on `/dashboard`
- Proactive Copilot Nudges (no memory, rule-based on hero-brief signals)

### Trust Layer (13 pages)
Hub `/trust` + AI Transparency · Responsible AI · Security · How AI Works · Data Retention · Privacy · Terms · Cookies · Refund · About · Careers · FAQ · Support · Status · Updates · Media Kit

### Marketing (Wave 5 core)
Founder Story · Why NotCookedJobs · Testimonials · Blog scaffold · Waitlist (posts to `/api/beta/waitlist`)

### Admin
Beta Operations Dashboard `/admin/beta` — cinematic Mission Control · consumes `/api/admin/overview` + `/api/admin/feedback` + `/api/admin/beta/waitlist` · graceful degradation

### Feedback platform
Global floating widget · 4 modes (Bug · Feature · General · NPS) · posts to `/api/feedback`

### Provider-agnostic adapters (Wave 4 architecture, stubs only)
Email · Analytics · Error-log · Notifications · Video · Voice — uniform interface, NotConfiguredError until credentials

### A11y foundations (Wave 5)
- Global `*:focus-visible` gold ring + shadow
- `@media (prefers-reduced-motion: reduce)` disables all animations
- `.sr-only` utility + `<SkipToContent>` link mounted in Shell
- Semantic `<main id="os-main">` in Shell

### SEO
- Dynamic `sitemap.xml` (server route, hourly regenerate)
- `robots.txt` route
- OG metadata + canonical URLs on every major page
- JSON-LD breadcrumbs on Trust + Pricing + Demo
- Structured MarketingHeader/Footer with schema-clean navigation

## RELEASE CANDIDATE CHECKLIST

| Pillar | Status | Notes |
|---|---|---|
| Cinematic UI coverage | ✅ | Every workspace + auth + marketing wrapped |
| Founding Member Beta | ✅ | Positioning, chip, pricing, waitlist |
| Production Hardening | ✅ | 404 / 500 / loading / error-boundary all cinematic |
| Trust Center | ✅ | 15 pages · production-ready copy |
| Feedback platform | ✅ | Global widget · 4 modes · graceful fallback |
| Career Health System | ✅ | Provider + Orb + Chip · visible everywhere |
| Spotlight Search | ✅ | Cmd/Ctrl+K · 20 routes |
| Boot Sequence | ✅ | 9-step cinematic first-login |
| Executive Daily Brief | ✅ | Proactive briefing on dashboard |
| Proactive Copilot | ✅ | Rule-based nudges, no memory |
| Beta Ops Dashboard | ✅ | Consumes existing admin APIs |
| Marketing pages | ✅ | Founder / Why / Testimonials / Blog scaffold / Waitlist |
| Wave 4 adapters | ✅ | Email/Analytics/Error/Notif/Video/Voice — stubs |
| A11y foundations | ✅ | Focus, reduced-motion, skip-to-content |
| SEO essentials | ✅ | Sitemap, robots, metadata, canonicals, breadcrumbs |
| Compile validation | ✅ | All routes green |

**Launch Readiness: ~90%**

## KNOWN DEFERRED (recommended for post-Beta, or dedicated micro-sprint)
- Admin CMS (feature-flag editor · announcement editor · legal-page editor) — needs 5-6 new admin endpoints, then UI
- Blog full CMS with per-post routes — scaffold ready, content pipeline needed
- OG-image dynamic generator (per-page dynamic 1200×630 images) — nice-to-have
- WCAG 2.2 AA formal audit (axe-core run + fixes) — foundations in place; formal audit is post-Beta
- Lighthouse ≥95 tuning per route (bundle-splitting, image conversion, font subsetting) — post-Beta with real traffic
- Native-feeling mobile pass per workspace (touch targets, drawer patterns, gesture navigation)
- Full automated regression via `deep_testing_backend_nextjs` + `deep_testing_frontend_nextjs`

## POST-RC POLICY
BUG-FIX ONLY MODE — no new features until real Beta users report gaps.
Future roadmap deferred to post-Beta validation:
Voice Mock Interview · Voice Career Mentor · Video Interview · Enterprise Suite · Recruiter Platform · Mobile Apps · Payment Activation
