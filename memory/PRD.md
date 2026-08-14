# NotCookedJobs — Product Requirements
_Last updated: Wave 2 delivery (Founding Member Beta + Production Hardening)_

## Product
The world's first AI Career Operating System. Cinematic, dark-luxury, backend-frozen.

## Wave Status
- **Homepage v3.2.4** — 10 cinematic scenes · APPROVED (Design Bible LOCKED)
- **Wave 1 (Cinematic UI Coverage)** — DONE
- **Wave 2 (Founding Member Beta + Prod Hardening)** — DONE
- Wave 3–5 queued

## Wave 1 (final coverage)
Every dashboard workspace now wraps in `<Room tone="…">` with `RoomHeader`:
Dashboard · Resume · ATS · Coach · Roadmap · Interview · Applications · Settings · Jobs · Companies · Analytics · Reports · Timeline · Achievements
Plus cinematic Sign-in / Sign-up portals.

## Wave 2 delivered
### Founding Member Beta positioning
- `packages/ui/os/BetaChip.jsx` — Crown-glyphed "Founding Member · Beta" chip + optional persistent `BetaBanner`
- `packages/ui/layout/Topbar.jsx` — Topbar CTA renamed to "Founding Member"
- `packages/ui/layout/Sidebar.jsx` — Sidebar chip = "Founding Member · Beta"
- `app/pricing/page.jsx` — Server wrapper (metadata + `await searchParams`)
- `app/pricing/BetaPricing.jsx` — Cinematic client component with "Free during Beta · Exclusive by design", 4 benefit cards, 4 plan teasers (Coming Soon), Waitlist/Feature-voting CTA
- Existing Razorpay `PricingClient` preserved as `/pricing?preview=1` for internal preview. **No payment ever requested during Beta.**

### Production Hardening
- `app/not-found.jsx` — Cinematic 404 "Lost in space" (`use client`, gold-purple mandala, Return home + Open the OS CTAs)
- `app/global-error.jsx` — Cinematic 500 "Something broke" with retry + ref digest; auto-forwards to `/api/log/client-error`
- `app/(dashboard)/error.jsx` — Room-scoped error boundary "This room hit turbulence"
- `app/loading.jsx` — Cinematic global loading state (mandala pulse + shimmer bar)
- `app/(dashboard)/loading.jsx` — Room-shaped dashboard skeleton (chapter, KPIs, panels)

## Guardrails held
- Zero backend changes
- No new engines, no duplicate logic
- Razorpay code path untouched — beta gate is purely UI-level
- Provider-agnostic error logging via existing `/api/log/client-error` endpoint

## Waves queued
- **Wave 3** — Account/Security + 15 legal/marketing pages + Feedback widget/NPS
- **Wave 4** — Provider-agnostic adapters (email, analytics, error, notifications, voice) — stubs only
- **Wave 5** — SEO, Blog, Waitlist, Product Hunt kit, Lighthouse 95+
