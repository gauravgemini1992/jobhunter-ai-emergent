# NotCookedJobs — Product Requirements
_Last updated: Wave 1 delivery (Public Beta prep)_

## Product
The world's first AI Career Operating System. Not a job board, not an ATS tool — a cinematic Career OS where every capability orbits the user.

## Positioning (locked)
- Dark luxury: midnight-navy · gold · electric purple
- Design Bible = 10-scene cinematic homepage (LOCKED, approved by user)
- Backend is frozen. UI must expose every capability without hidden features.

## Current State
- Backend v3.1.x: 100% complete (ATS, Career, Interview, Application, Offer engines)
- Homepage v3.2.4: 10 cinematic scenes with distinct atmospheres — APPROVED
- Wave 1 (Cinematic UI Coverage): IN REVIEW
- Waves 2–5 pending user go-ahead

## Wave 1 — Cinematic UI Coverage — DELIVERED
Shared OS chrome + workspace atmospheres + auth portals.

### New shared primitives (`/packages/ui/os/`)
- `Room.jsx` — atmospheric backdrop per workspace (13 tones), `RoomHeader`, `Chapter`, `Narrator`, `Panel`, `ScoreRing`
- `BetaChip.jsx` — global "Beta · Free" chip

### Chrome rewrites (`/packages/ui/layout/`)
- `Shell.jsx` — midnight ambient aurora backdrop behind every page
- `Sidebar.jsx` — gold mandala mark, luxury typography, gradient active bar, beta chip
- `Topbar.jsx` — glass rounded search, `Beta · Free` CTA (replaces Upgrade)

### Workspaces redesigned (headers swapped to `RoomHeader`, body logic preserved)
- `/dashboard` — full Career Command Center rewrite (`DashboardHero.jsx`) with health orb, KPI rings, 15-panel brief, "Ask Copilot" chips
- `/resume` — Resume Intelligence room (gold tone)
- `/ats` — ATS Intelligence room (gold tone, actions surfaced)
- `/coach` — Career Copilot room (purple tone)
- `/roadmap` — Career Roadmap room (purple tone)
- `/interview` — Interview Studio room (purple tone)
- `/applications` — Command Center pipeline room (cyan tone, 4 KPIs in hero)
- `/settings` — Settings room (gold tone)

### Auth portals
- `/sign-in` — cinematic split: poetic pane left, Clerk form right (gold-purple gradient Continue)
- `/sign-up` — poetic pane with 5-promise list, cinematic form styling

## Wave 1 — Deferred to Wave 2/3
- Jobs / Companies / Analytics / Reports / Timeline / Achievements — will inherit new Shell visually but keep their bodies until Wave 2 pass
- Admin (~15 pages) — Wave 3 (Employer + Admin cluster)
- Full mobile responsive polish — Wave 3 hardening

## Non-negotiables
- Zero backend changes. Consume existing `/api/*` only.
- Design system tokens (globals.css + tailwind.config) unchanged.
- No `layoutId` in Framer Motion (avoided consistently).
- 3D orbits are CSS/SVG (no three/R3F due to React 19).
- Beta mode: pricing visible, payment blocked. Razorpay code path kept, NOT activated.

## Waves 2–5 (queued, awaiting Wave 1 sign-off)
- W2: Beta Mode (waitlist, feature-voting, banner) + Production Hardening (404, 500, offline, skeletons, empty states, autosave, session-expiry, route guards)
- W3: Account/Security (verify, reset, delete, export) + 15 legal/marketing pages + feedback widget/NPS
- W4: Provider-agnostic adapters (email, analytics, error-logging, notifications) — stubs only, no credentials
- W5: SEO (metadata, OG, sitemap, schema), Blog, Waitlist, Product Hunt kit, Lighthouse 95+, A11y AA
