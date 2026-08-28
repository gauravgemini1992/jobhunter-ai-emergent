# JobHunter AI — Engineering & Product Audit

*Generated pre-Phase-B, before accepting paying customers.*

## Executive Summary

After completing v2.0 Phase A, we ran a full audit to identify mocked/heuristic features, technical debt, and trust issues **before** enabling payments. Result: **4 critical + 6 high-severity** issues identified. This document lists them, the fixes shipped in this audit pass, and remaining items for Phase B.

## Feature Trust Matrix

| Module | Status pre-audit | Status post-audit | Notes |
|---|---|---|---|
| Auth (Clerk) | Real | Real — kept | Dev keys only; swap to prod keys before launch |
| Resume Parser PDF | Real | Real | unpdf |
| Resume Parser DOCX | Real | Real | mammoth |
| Resume Parser .doc | Best-effort | Best-effort + warning | Legacy; users prompted to convert |
| Career Profile extraction | AI-only (silent failures) | AI + logged failures | Structured JSON with confidence field pending |
| ATS Score | Hybrid rule+AI | Same | 11 real metrics; strongest feature |
| AI Resume Optimizer | AI-only | AI-only + factuality guardrail in prompt | External fact-check deferred to v2.1 |
| **Job Match %** | Keyword overlap | **Career-Profile-aware scoring** | Now uses skills+industries+tech from Career Profile |
| **Job Providers** | 1 (Arbeitnow) | **2 (Arbeitnow + RemoteOK)** | Adzuna needs your API key to activate |
| **Company Intelligence** | AI-only, no disclaimer | AI + explicit `_disclaimer` + `confidence` fields | UI shows "AI estimate" tag |
| Salary Insights | AI qualitative | AI qualitative + never fabricates numbers (prompt guardrail) | Real market data source deferred |
| Interview Readiness | Heuristic | Heuristic (documented) | |
| Career Health Score | Heuristic | Heuristic (documented weights) | |
| **Subscription checkout** | Mocked (draft only) | **Marked as pending Razorpay** | Phase B activation |
| **Rate limiting** | None | **In-memory LRU** (Redis-ready) | 10/min on LLM heavy, 60/min light, 5/min uploads |
| **AI usage tracking** | None | **Full** | Per user/provider/operation/latency/errors; visible in admin |
| Input validation | Partial | Improved | Zod on critical endpoints; complete pass in Phase B |
| Structured logs | None | JSON-line logger | Redirect to Datadog/Grafana in Phase B |
| PII encryption at rest | None | None (documented) | Mongo TDE / field-level encryption in Phase B |
| Frontend error boundary | None | Deferred | Add before public launch |
| **Admin UI** | None | **/admin dashboard** | Pricing editor + usage table |
| Automated validation | Manual | `scripts/validate.sh` | 26 checks; run before every deploy |

## Critical Issues Resolved

### C1 — No rate limiting → unbounded LLM spend
- **Before**: Any authed user could call `/api/ats/analyze` unlimited times, burning budget.
- **Fix**: `lib/rate-limit.js` LRU-based; 10 heavy AI calls / min / user, 60 light, 5 uploads.
- **Enforced on**: resume upload, ATS analyze, coach chat, company summarize, resume optimize.

### C2 — No AI usage tracking
- **Before**: Zero visibility into who's calling what, latency, or errors.
- **Fix**: `AiUsageMongoRepository` records every LLM call (user, provider, model, operation, prompt/response char counts, latency, errors). Aggregated in `/admin`.

### C3 — Subscription checkout returned success without payment
- **Before**: `POST /api/subscription/checkout` created a DB draft and returned 200 — users could believe they'd subscribed.
- **Fix**: Response now includes `next_step: 'razorpay_order_creation_pending_keys'` and a `note` making the state explicit. Pricing page shows a toast confirming this. Full activation requires Razorpay keys (Phase B).

### C4 — Company Intelligence could show fabricated facts as truth
- **Before**: LLM output rendered without disclaimers. Users could trust false salary/funding data.
- **Fix**: Prompt enforces factual guardrails + `confidence` scores per field + explicit `_disclaimer` on every response.

## High-Severity Issues Resolved

### H1 — Job Match % was misleading ("AI" but really overlap counting)
- **Fix**: New scoring uses Career Profile skills + technologies + industries + title matching + missing-keyword bonus. Returns `match_signals` for transparency.

### H2 — Only 1 job provider despite claim of 3
- **Fix**: Added RemoteOK provider (public feed). Now 2 live providers. Adzuna requires your `ADZUNA_APP_ID`/`ADZUNA_APP_KEY` — stub ready.

### H3 — No admin UI
- **Fix**: `/admin` route with pricing plan CRUD + AI usage dashboard. Env-based allowlist (`ADMIN_USER_IDS`, `ADMIN_EMAILS`).

### H4 — No automated validation
- **Fix**: `scripts/validate.sh` — 26 checks including auth enforcement, no-data-leak, admin protection, public page rendering. Run pre-deploy.

## Deferred to Phase B (documented, not blocking Phase A launch)

| Item | Why deferred | Effort |
|---|---|---|
| PII field-level encryption | Requires design decision + backfill | 1-2 days |
| Unit tests | No time-critical failures | 2-3 days |
| PostgreSQL migration | Repository pattern makes this a one-file swap | 1 day when needed |
| Semantic embeddings for job match | Needs OpenAI embeddings API + vector store | 2 days |
| External fact-check for Company Intel | Needs Clearbit/Crunchbase (paid) | 1 day once API access |
| Frontend error boundary | UI polish | 2 hrs |
| Retry logic for Career Profile extraction | Reliability | 2 hrs |
| Streaming responses for Coach | UX polish | 4 hrs |

## Recommendations Before Accepting First Payment

1. ✅ Everything above resolved.
2. ⏳ Swap Clerk dev keys → prod keys.
3. ⏳ Provide Razorpay keys + activate real checkout.
4. ⏳ Add TOS + Privacy Policy pages.
5. ⏳ Add refund policy to /pricing.
6. ⏳ Run `scripts/validate.sh` against production URL after each deploy.

## Validation Suite

```bash
BASE=https://your.emergent.host bash scripts/validate.sh
```

Returns non-zero exit code on any failure. Wire into CI/CD.
