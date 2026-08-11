# Architecture — Not Cooked Jobs

## High-level

```
┌──────────────────────────┐
│   Browser (React)      │  Marketing pages (SSR) + Dashboard (client)
└─────┬──────────────────┘
      │ HTTPS
┌──────v──────────────────┐
│  Next.js 15 App Router │  Clerk auth middleware → [[...path]] controller
│  (server components)   │  Delegates to services layer
└─────┬──────────────────┘
      │
  ┌───v────────────────┐      ┌─────────────────┐      ┌──────────┐
  │ Services (SOA)  │─────▶│ Repositories   │─────▶│ MongoDB │
  │ (business logic)│      │ (data access)  │      └──────────┘
  └───┬────────────────┘      └─────────────────┘
      │
  ┌───v────────────────────────────────┐
  │  External APIs                              │
  │  ─ OpenAI / Gemini (LLM)                    │
  │  ─ 9 job providers (Adzuna/Remotive/...)     │
  │  ─ Razorpay (payments)                       │
  │  ─ Resend (email)                            │
  │  ─ Clerk (auth)                              │
  └──────────────────────────────────┘
```

## Directory layout
```
/app
├─ app/                Next.js App Router
│   ├─ (auth)/         Clerk sign-in / sign-up
│   ├─ (dashboard)/    Auth-gated app + 15 admin pages
│   ├─ [seo-routes]/   Public SEO pages (5 categories, 1300+ URLs)
│   └─ api/[[...path]] Single API controller
├─ services/           Business logic (SOA)
├─ repositories/       Mongo data access
├─ packages/           Shared UI + utils
│   ├─ ui/             Cards, layout, admin primitives, feedback widget
│   ├─ seo/            Breadcrumbs, JSON-LD, marketing layout
│   └─ utils/          renderText, format, coerce
└─ docs/               Brand, launch, deployment, API docs
```

## Key patterns
- **Service-Oriented Architecture** — every route delegates to a service class.
- **Repository pattern** — all Mongo access via a repo, never inline queries in routes.
- **AI Coercion** — `services/ai/coerce.js` normalises LLM outputs to prevent React child object crashes.
- **Defensive rendering** — `packages/utils/renderText.js` wraps LLM strings before render.
- **Lazy generation + permanent cache** — SEO + company match pages compute on first hit, cache forever, regenerate on demand.
- **Consent-gated analytics** — GA4/Clarity only activate after user opts in.

## Data model highlights
See `/app/docs/API_DOCUMENTATION.md` and the repository files under `/app/repositories/mongo/`. Every collection has appropriate indexes auto-created in `mongo.client.js`.
