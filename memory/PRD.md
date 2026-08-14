# NotCookedJobs — Product Requirements
_Last updated: Boot Sequence + Wave 4 architecture + Demo Conversion_

## Status Timeline
- Homepage v3.2.4 · Design Bible LOCKED
- Wave 1 · DONE  ·  Wave 2 · DONE  ·  Wave 3 · DONE
- Demo Mode · DONE  ·  Career Health · Spotlight · Trust Center · DONE
- **Career OS Boot Sequence · Wave 4 architecture · Demo Conversion · DONE (this sprint)**
- Next: Beta Operations Dashboard · AI Copilot proactivity · AI Memory · Wave 5 SEO+marketing

## This sprint delivered

### Career OS Boot Sequence — Cinematic first-login onboarding
`packages/ui/onboarding/BootSequence.jsx`
- Auto-mounts on first `/dashboard` visit via `localStorage: ncj_boot_completed_v1`
- 9-step cinematic sequence: Welcome → Career Health → Resume Intelligence → ATS → Career Roadmap → Interview Studio → Applications → Offers → Career OS Complete
- Each step: chapter marker, atmospheric backdrop matching step tone (gold/purple/cyan), AI narrator caption, module-specific animated visual, ↑↓ progress rail
- Skippable via top-right control, `back/continue` navigation, final CTA "Enter the OS"
- Zero backend calls · Pure client experience · Never re-shows once completed
- Mounted globally in Shell

### Wave 4 Provider Architecture (adapter stubs only, no credentials)
`packages/adapters/index.js`
- **Email**: resend · sendgrid · ses · postmark · mailgun
- **Analytics**: none · ga4 · plausible · posthog · mixpanel · clarity
- **Error Logging**: console · sentry · betterstack · opentelemetry
- **Notifications**: in-app · email · push channels
- **Video**: mux · daily · livekit · twilio · agora
- **Voice**: (previously shipped in `packages/voice/adapters.js`)
- Every adapter follows uniform interface · `NotConfiguredError` thrown until credentials provided via env
- Analytics adapter has safe no-op `track/identify/page` so pages can already emit events

### Demo-to-Signup Conversion (marketing lift)
- Rewrote demo end-CTA: *"What you just saw is yours."*
- Added Founding Member Beta chip + 3 value cards (30-second signup · Permanent recognition · Instant onboarding via Boot Sequence)
- Trust line: "No credit card · No spam · Delete your account anytime"
- Persistent Founding Access CTA + secondary pricing link

## Guardrails held
- Zero backend changes · Backend frozen
- No new intelligence engines · No credentials requested
- Cinematic design language identical across every surface
- All Wave 4 adapters ready for Wave 5 to wire real drivers

## Queued
- **Beta Operations Dashboard** (`/admin/beta`) — admin Mission Control with metrics (users, sessions, ATS/interview/apps/offers volumes, feedback, NPS, waitlist, conversion funnel)
- **Proactive AI Copilot** — inject nudges based on existing signals (stale resume, ATS→interview ready, apps needing follow-up, career milestone hit)
- **AI Memory** — deferred per user
- **Wave 5** — SEO / Blog / Waitlist / Product Hunt / Lighthouse 95+
