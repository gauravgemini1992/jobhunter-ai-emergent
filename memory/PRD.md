# NotCookedJobs — Product Requirements
_Last updated: Career Health + Spotlight + Trust Center foundation_

## Status Timeline
- Homepage v3.2.4 · APPROVED (Design Bible LOCKED)
- Wave 1 · DONE
- Wave 2 · DONE (Founding Member Beta + Production Hardening)
- Demo Mode · DONE
- **Career Health System · DONE**
- **Spotlight Search · DONE**
- **Trust Center foundation · DONE**
- Next: AI Daily Brief executive upgrade · AI Memory · Guided Tour · Wave 3 completion · Wave 4/5

## This session — DELIVERED

### 1. Career Health System (central heartbeat)
- `packages/ui/os/CareerHealth.jsx`
  - `<CareerHealthProvider>` — session-cached fetch from `/api/hero-brief`
  - `<CareerHealthOrb>` — hero-scale animated ring + breakdown across Resume/Interview/Recruiter/Offer
  - `<CareerHealthChip>` — compact pill for Topbar/Sidebar/RoomHeader
  - `<CareerHealthStrip>` — inline strip variant
- Mounted in **Shell** as provider · **Topbar** as chip · **Sidebar** as centered chip
- Existing backend consumed (`momentum.career_health`, `readiness.*`); zero new APIs

### 2. Spotlight Search (Cmd/Ctrl + K)
- `packages/ui/copilot/Spotlight.jsx`
  - Global command palette with fuzzy scoring across 20 routes
  - Grouped by My Career · Discover · Insights · Account · Marketing · Trust
  - Keyboard-first: `↑↓` navigate · `↵` open · `esc` close
  - `<SpotlightTrigger>` mounted in Topbar with keyboard hint pill
- Mounted globally in Shell → available on every dashboard route

### 3. Trust Center foundation
- `/trust` — cinematic hub with 6 tiles (AI Transparency, Responsible AI, Security, Privacy, How AI Works, FAQ) + footer links to Terms/Privacy/Refund/Cookies/Data Retention/Status/Changelog/Contact
- `/trust/ai-transparency` — plain-English AI capability + non-capability breakdown
- `/trust/responsible-ai` — Fairness, Transparency, Human agency, Safety, Data minimalism, Accountability
- `/trust/security` — encryption, auth, access controls, incident response, vulnerability reporting
- `/trust/how-ai-works` — every engine mapped
- `/trust/data-retention` — what we keep, how long, how to delete
- Shared `TrustPageShell` component with cinematic header + typography styling (no plugin dependency)

## Guardrails held
- Zero backend changes
- No new engines · No duplicate logic
- Design tokens untouched
- Provider-agnostic — Trust content is written to be model-vendor neutral

## Queued (user-approved order)
1. Executive AI Daily Brief (upgrade current dashboard hero to feel like Mission Control)
2. Wave 3 completion — Legal boilerplate pages (Terms/Privacy/Refund/Cookies), Account flows (verify/reset/delete/export), Feedback widget/NPS/Bug report
3. AI Memory (companion references history)
4. Guided Product Tour (first-login walkthrough)
5. Public Roadmap page
6. Wave 4 — Provider-agnostic adapters (email/analytics/error-log/notifications/voice) — stubs
7. Wave 5 — SEO/Blog/Waitlist/Product Hunt/Lighthouse 95+
