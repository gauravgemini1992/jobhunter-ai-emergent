# NotCookedJobs — Product Requirements
_Last updated: Wave 3 unified bundle_

## Status Timeline
- Homepage v3.2.4 · Design Bible LOCKED
- Wave 1 · DONE (workspace coverage)
- Wave 2 · DONE (Founding Member Beta + Production Hardening)
- Demo Mode · DONE
- Career Health System · Spotlight Search · Trust Center foundation · DONE
- **Wave 3 unified bundle · DONE**
- Next: AI Memory · Guided Product Tour · Beta Ops Dashboard · Wave 4 provider adapters · Wave 5 SEO/marketing

## Wave 3 delivered

### Cinematic marketing chrome (single point of change → all public pages inherit)
- `packages/seo/MarketingLayout.jsx` — glass Topbar with gold mandala + Founding CTA + 5-column footer with Trust/Product/Learn/Company links
- `packages/seo/MarketingPageShell.jsx` — shared cinematic article wrapper with atmospheric backdrop and typography styling (no plugin dependency)

### New trust/legal/marketing pages (10)
- `/about` — Careers deserve an operating system
- `/careers` — Founding Engineer + Product Designer roles
- `/cookies` — Cookie Policy
- `/support` — 4-channel support hub
- `/faq` — 10 honestly-answered questions, accordion UX
- `/status` — 9-service status page with pulsing operational indicators
- `/updates` — Monthly build log timeline
- `/releases` — 301 to `/changelog`
- `/media-kit` — Boilerplate, fast facts, downloadable assets, press contact
- Existing `/trust`, `/trust/ai-transparency`, `/trust/responsible-ai`, `/trust/security`, `/trust/how-ai-works`, `/trust/data-retention` continue

### Executive AI Daily Brief (Dashboard)
- New `<ExecutiveBrief>` panel above the Career Health hero on `/dashboard`
- Proactively presents: greeting · Career Health · Today's mission · Opportunities · Follow-ups due · Interview reminders · Streak & momentum
- Consumes existing `/api/hero-brief` — zero new backend

### Unified Feedback Platform
- `packages/ui/feedback/FeedbackWidget.jsx` — floating bottom-left action + slide-in drawer
- 4 modes: Bug · Feature idea · General · NPS 0–10
- Posts to `/api/feedback` (falls back gracefully if endpoint absent — Wave 4 will wire adapter)
- Mounted globally in Shell → available in every room

### Voice AI adapter architecture (stubs only)
- `packages/voice/adapters.js` — VOICE_PROVIDERS registry + `createVoiceAdapter()` factory
- Providers ready: openai · elevenlabs · google · azure · deepgram · assemblyai
- Capabilities matrix declared per provider (tts/stt/streaming/voices)
- `NotConfiguredError` thrown until credentials arrive (Wave 4)

## Guardrails held
- Zero backend changes · No new engines · No credentials requested
- Design language identical across every new surface
- Cookies + Data Retention + Privacy explicitly cross-linked

## Queued
- AI Memory (companion references history)
- Guided Product Tour (first-login walkthrough)
- Beta Operations Dashboard (admin metrics)
- Wave 4 provider-agnostic adapters (email/analytics/error-log/notifications) — architecture only
- Wave 5 — SEO/Blog/Waitlist/Product Hunt kit/Lighthouse 95+
