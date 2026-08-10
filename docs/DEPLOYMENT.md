# Deployment Guide — JobHunter AI

**JobHunter AI is platform-independent.** The codebase deploys unchanged to Vercel, any Docker host, Emergent, or self-hosted Next.js. All environment-specific behavior is controlled via env vars.

## Supported hosts
- Vercel (recommended for production)
- Emergent (development / preview)
- Docker (via `output: 'standalone'` in `next.config.js`)
- Any Node.js host running `next start`

## Required environment variables

### Core (all environments)
| Var | Purpose | Example |
|---|---|---|
| `MONGO_URL` | MongoDB connection string | `mongodb+srv://user:pass@cluster.mongodb.net` |
| `DB_NAME` | Mongo database name | `jobhunter_ai` |
| `NEXT_PUBLIC_BASE_URL` | Public URL of the app | `https://jobhunter.ai` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk key (pk_test_ dev / pk_live_ prod) | `pk_live_…` |
| `CLERK_SECRET_KEY` | Clerk secret (sk_test_ dev / sk_live_ prod) | `sk_live_…` |
| `DEFAULT_AI_PROVIDER` | `openai` \| `gemini` | `openai` |

### AI provider credentials (pick ONE strategy)

**Strategy A — Direct provider keys (recommended for production)**
| Var | Purpose |
|---|---|
| `OPENAI_API_KEY` | Your own OpenAI key from platform.openai.com |
| `OPENAI_MODEL` | Optional, defaults to `gpt-4o-mini` |
| `GEMINI_API_KEY` | Your own Gemini key from aistudio.google.com |
| `GEMINI_MODEL` | Optional, defaults to `gemini-2.0-flash` |

**Strategy B — Emergent Universal LLM key (dev / preview only)**
| Var | Purpose |
|---|---|
| `EMERGENT_LLM_KEY` | Single key routed through Emergent proxy for all providers |
| `EMERGENT_LLM_BASE_URL` | `https://integrations.emergentagent.com/llm` (default) |

Providers **prefer direct keys** and **fall back to Emergent** if direct keys are missing. To fully remove the Emergent dependency in production, leave `EMERGENT_LLM_KEY` unset.

### Optional
| Var | Purpose | Default |
|---|---|---|
| `CORS_ORIGINS` | Allowed CORS origins | `*` |
| `ALLOW_IFRAME_EMBED` | Set `true` only on Emergent preview | `false` (secure) |

## Deploy to Vercel
1. Push this repo to GitHub
2. Import into Vercel → auto-detects Next.js
3. Add all env vars from the table above under **Settings → Environment Variables**
4. Deploy

No code changes required. Clerk `pk_live_/sk_live_` keys make prod auth work; direct OpenAI/Gemini keys remove the Emergent proxy dependency.

## Deploy to Docker
```bash
docker build -t jobhunter-ai .
docker run -p 3000:3000 --env-file .env jobhunter-ai
```

## Deploy to Emergent (current preview)
Env vars are pre-configured. `ALLOW_IFRAME_EMBED=true` should be set for the preview iframe to work; leave it `false` on any other host.

## Verifying platform-independence
Run these greps — all should return **only env-driven references or comments**:
```
grep -rn "emergentagent" --include="*.js" --include="*.jsx" --exclude-dir=node_modules .
grep -rn "localhost:3000" --include="*.js" --include="*.jsx" --exclude-dir=node_modules .
```
No runtime code should hardcode any hostname — all URLs must come from `process.env`.
