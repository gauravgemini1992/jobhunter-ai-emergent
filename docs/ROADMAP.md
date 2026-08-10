# JobHunter AI — Roadmap

## Delivery Phases (per approved plan)

### ✅ Phase 1 — Foundation + Auth + Design System + Dashboard  *(this build)*
- Monorepo-equivalent folder structure
- Clerk authentication (Google + Email)
- Design system components in `packages/ui/`
- Dashboard pixel-matched to approved design
- AI Provider Pattern (OpenAI + Gemini via Emergent)
- Repository Pattern (Mongo now, Postgres-ready)
- Dark + Light theme toggle

### 🚧 Phase 2 — Resume Intelligence
Upload, parse, AI analysis, builder, templates, versions, rewrite, PDF export

### 🚧 Phase 3 — ATS Intelligence
Score, keyword match, missing keywords, formatting, sections, optimization suggestions, exportable reports

### 🚧 Phase 4 — Smart Job Match
AI search, semantic ranking, saved jobs, alerts, match %, salary insights, one-click apply

### 🚧 Phase 5 — Applications
Kanban pipeline, status tracking, interview scheduling, follow-up reminders, offer & rejection tracking

### 🚧 Phase 6 — AI Career Coach
Context-aware chat, career roadmap, resume/interview/salary/learning coaches, goal tracking

### 🚧 Phase 7 — Company Intelligence
Company profiles, hiring trends, salary benchmarks, interview experiences, culture, tech stack, AI summaries

### 🚧 Phase 8 — Reports + Analytics
PDF export, downloadable reports, career growth metrics, application success rate, interview rate

### 🚧 Phase 9 — Settings + Billing
Profile, security, notifications, integrations, Stripe billing, API keys, subscription tiers

## Git Workflow
- `main` — stable releases only
- `develop` — integration branch for all completed features
- `feature/{module}` — e.g. `feature/dashboard`, `feature/resume`, `feature/ats`
- Every completed module merges into `develop` with meaningful commit message
- Merges to `main` only for stable releases (v1.0, v1.1, …)

## Subscription Tiers
- **Free** — 1 resume, basic ATS, limited AI
- **Pro** — unlimited resumes, advanced ATS, AI rewrite, Job Match, Company Intel, PDF reports
- **Premium** — unlimited AI, career roadmap, salary insights, learning plans, analytics, recruiter insights
- **Enterprise** — team management, recruiter dashboard, SSO, audit logs, dedicated support
