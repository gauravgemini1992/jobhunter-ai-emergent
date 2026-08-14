# NotCookedJobs — Product Requirements
_Last updated: Demo Mode delivery (marketing-primary route)_

## Status Timeline
- Homepage v3.2.4 — 10 cinematic scenes · APPROVED (Design Bible LOCKED)
- Wave 1 — DONE (all dashboard workspaces + auth wrapped in Room primitives)
- Wave 2 — DONE (Founding Member Beta positioning + Production Hardening: 404/500/loading)
- **Demo Mode** — DONE (this sprint)
- Next: Career Health System · AI Daily Brief · Wave 3 (Trust) · AI Memory · Spotlight Search · Guided Tour · Public Roadmap · Wave 4 · Wave 5

## Demo Mode (delivered)
Route: `/demo` — **fully public, zero authentication, zero database writes, zero real API calls.**
- `app/demo/page.jsx` — server metadata + JSON-LD breadcrumbs
- `app/demo/DemoClient.jsx` — cinematic single-page interactive tour with 7 tabs

Tabs (each has distinct atmosphere, chapter, narrator):
1. **Command Center** — Career Health 84% orb + 4 readiness rings + brief cards
2. **Resume** — AI recommendations rail + ivory document with highlighted lines
3. **ATS** — 92 score dial + 4 sub-metric bars with explanations
4. **Career Path** — 5-year milestone timeline + next-90-day sprint
5. **Interview** — AI coach avatar + live waveform + transcript + 4 rubric rings
6. **Applications** — 5-column pipeline with realistic sample cards
7. **Offers** — Ramp $280k offer with AI market comparison + upcoming rounds

Sample user: Alex Chen · Senior Product Manager · SF.
Every scene has a "Ready to build your own?" CTA that funnels to `/sign-up` with Founding Member framing.

## Guardrails held
- Zero backend changes · No new APIs · No DB writes from /demo
- Design tokens untouched · Cinematic language consistent with homepage & workspaces
- Provider-agnostic error logging (`/api/log/client-error`) untouched

## Queued (in user-approved order)
1. Career Health System (unified 0–100 composite score, consistent across every room)
2. AI Daily Brief (replaces generic dashboard greeting with personalised briefing)
3. Wave 3 — Trust, Account, Security + 15 legal/marketing pages + feedback/NPS/bug-report
4. AI Memory (companion references resume/interview/application history)
5. Spotlight Search (Cmd/Ctrl+K command palette · natural language routing)
6. Guided Product Tour (first-login AI companion walkthrough of every workspace)
7. Public Roadmap (Completed / In Progress / Coming Soon)
8. Wave 4 — Provider-agnostic adapters (email · analytics · error-log · notifications · voice)
9. Wave 5 — SEO · Blog · Waitlist · Product Hunt kit · Lighthouse 95+
