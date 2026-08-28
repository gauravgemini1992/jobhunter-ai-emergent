# JobHunter AI

> Your AI Career Operating System

Production-grade Next.js 15 application implementing service-oriented architecture, repository pattern, and AI provider pattern from day one.

## Phase 1 — Foundation (Current)

- ✅ Monorepo-equivalent folder structure (`services/`, `repositories/`, `packages/{ui,types,config,utils}`)
- ✅ Clerk authentication with Google + Email
- ✅ Reusable design system (dark + light theme, glassmorphism, purple accent)
- ✅ Dashboard page matching approved design
- ✅ AI provider pattern (OpenAI, Gemini via Emergent Universal Key)
- ✅ Repository pattern (Mongo now, Postgres-ready)
- ✅ Middleware-protected routes

## Getting Started

```bash
yarn install
yarn dev
```

Open http://localhost:3000

## Documentation

- `docs/PRODUCT_VISION.md` — product philosophy, modules, subscription tiers
- `docs/ARCHITECTURE.md` — folder layout, patterns, tech stack
- `docs/ROADMAP.md` — phased delivery plan and git workflow

## Git Branches

- `main` — stable releases only
- `develop` — integration branch
- `feature/{module}` — per-module work (e.g. `feature/resume`)

## License

MIT — see `LICENSE`
