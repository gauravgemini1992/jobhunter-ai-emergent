# JobHunter AI — Architecture

> Production-grade, service-oriented, provider-based. Designed for scale from day one.

## Repository Layout (Emergent-compatible)

```
/app/                              ← Next.js root (Emergent supervisor requires this)
├── app/                           ← Next.js App Router
│   ├── (auth)/                    ← route group: /sign-in, /sign-up (public)
│   ├── (dashboard)/               ← route group: protected shell with sidebar + topbar
│   │   ├── layout.jsx              ← Clerk-protected shell layout
│   │   └── <module>/page.jsx       ← dashboard / resume / ats / jobs / apps / coach / …
│   ├── api/[[...path]]/route.js   ← thin controller (no business logic)
│   ├── layout.js                  ← root layout: ClerkProvider + ThemeProvider
│   └── page.js                    ← public landing page
├── middleware.js                  ← Clerk auth guard for /dashboard/**, /api/**
├── services/                      ← SERVICE LAYER (business logic)
│   ├── ai/
│   │   ├── providers/              ← AI PROVIDER PATTERN
│   │   │   ├── base.provider.js
│   │   │   ├── openai.provider.js  ← gpt-4o-mini via Emergent LLM gateway
│   │   │   ├── gemini.provider.js  ← gemini-2.0-flash via Emergent LLM gateway
│   │   │   └── index.js            ← provider registry + selection
│   │   ├── prompts/                ← prompt library (versioned, testable)
│   │   └── ai.service.js           ← high-level orchestration
│   ├── resume/                     ← resume parsing + rewrite
│   ├── ats/                        ← ATS scoring engine
│   ├── jobs/                       ← job match + provider pattern for boards
│   └── companies/                  ← company research
├── repositories/                  ← DATA ACCESS LAYER (Repository Pattern)
│   ├── base.repository.js          ← interface (create/findById/findByUser/update/delete)
│   ├── mongo/                      ← current MongoDB implementation
│   │   ├── base.mongo.repo.js
│   │   ├── resume.mongo.repo.js
│   │   ├── ats.mongo.repo.js
│   │   └── …
│   └── index.js                    ← DI container. Swap Mongo→Postgres by editing THIS file only
├── packages/                      ← SHARED (equivalent to monorepo /packages/*)
│   ├── ui/                         ← reusable JobHunter design system components
│   │   ├── layout/{Shell,Sidebar,Topbar}
│   │   ├── cards/{GlassCard,StatCard,JobMatchCard,InsightCard}
│   │   ├── data-viz/{ProgressRing,ScoreDonut,SkillGapBar}
│   │   ├── feedback/{EmptyState,LoadingSkeleton}
│   │   ├── copilot/AICopilotBar
│   │   └── ThemeToggle
│   ├── types/                      ← Zod schemas (runtime + design-time)
│   ├── config/                     ← design tokens, navigation, constants
│   └── utils/                      ← cn, formatting, greeting, etc.
├── components/ui/                 ← shadcn/ui primitives (kept separate)
├── docs/                          ← PRODUCT_VISION.md, ARCHITECTURE.md, ROADMAP.md
└── .github/workflows/             ← CI
```

### Migration path to your target monorepo
When this ships to your own hosting (Vercel/self-host), rename `/app/` to `/apps/web/`, add root `pnpm-workspace.yaml` or `turbo.json`, and split `services/*` into deployable FastAPI microservices. **Zero rewrites required** — all business logic already lives in service classes.

## Core Patterns

### 1. AI Provider Pattern
```
BaseAIProvider          <- interface
  ├─ OpenAIProvider     <- gpt-4o-mini via Emergent proxy
  ├─ GeminiProvider     <- gemini-2.0-flash via Emergent proxy
  ├─ AnthropicProvider  <- (Phase 2+) claude via Emergent proxy
  └─ LocalLLMProvider   <- (future) Ollama / vLLM
```
All providers implement the same `.generate({ messages, temperature, responseFormat })` contract. Application code depends on the **interface**, never on a specific model.

### 2. Repository Pattern (Persistence Abstraction)
```
BaseRepository
  └─ BaseMongoRepository (current)
       ├─ ResumeMongoRepository
       ├─ AtsMongoRepository
       ├─ JobMongoRepository
       ├─ ApplicationMongoRepository
       └─ CoachMongoRepository
```
Every document is scoped by `userId` → automatic multi-tenant isolation.

Postgres migration: create `PostgresRepository` classes with same interface, swap `repositories/index.js` — no service code changes.

### 3. Service-Oriented Architecture
API routes are **thin controllers**: parse request → call service → return response. All business logic lives in `services/`. This enables:
- Unit-testing services in isolation
- Extracting services into microservices later
- Reusing services from CLI / worker / mobile backend

### 4. Type-Safe API Contracts
Zod schemas in `/packages/types/` validate every API request at the controller boundary.

## Auth
- **Clerk** (Google + email/password + Apple)
- Middleware guards `/dashboard/**` and `/api/**` (except `/api/root`, `/api/health`)
- Every persisted document carries `userId` from Clerk

## Design System
- Dark mode default, Light mode compatible (theme via `next-themes`)
- Inter font, 24px card radius, purple gradient accent, glassmorphism
- Framer Motion for animations
- shadcn/ui primitives + JobHunter composed components in `packages/ui/`

## Tech Stack (v1.0)
| Layer | Choice | Rationale |
|---|---|---|
| Framework | Next.js 15 (App Router) | RSC + streaming + edge-ready |
| Auth | Clerk | Google + email + apple in minutes |
| DB | MongoDB (Repo abstracted) | Fast MVP shipping; Postgres in Phase B via same interface |
| AI | Emergent Universal LLM Key | Multi-provider via one key (OpenAI, Gemini, Claude) |
| State (client) | TanStack Query + Zustand | server cache + client store |
| UI | Tailwind + shadcn + Framer Motion | approved stack |
