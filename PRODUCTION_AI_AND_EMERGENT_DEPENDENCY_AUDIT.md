# Production AI & Emergent Dependency Audit

Read-only audit, 2026-09-02. Performed via the user's own authenticated GitHub session (read-only file/commit browsing — no push, no edits) and the user's own authenticated Emergent session (Manage Publishing → Secrets — presence/absence only, no values revealed, nothing saved or re-published). No production, DNS, `main`, or validation-environment change was made anywhere in this audit.

## Production Runtime Commit

`main`'s current tip is `d51e9e3bc8a1d5ac396a6447658e6ac281280a9e` ("Backend regression = clean. Preview has all Phase 1 fixes deployed...", authored by `gauravgemini1992`) — confirmed directly on GitHub this round, matching the standing constraint's known value exactly. `main` has not moved.

**Important honesty caveat, newly discovered this round**: this is *GitHub's* record of `main`, not necessarily proof of the exact byte-for-byte code Emergent is serving right now. Emergent's own "Manage Publishing" history shows publish entries with their own internal identifiers (e.g. "Publish 34," hash-like string `446ee72`) — checked directly, and **`446ee72` does not correspond to any commit in this GitHub repository** ("Page not found"). Emergent's chat/publish history also shows activity (a "Voice Interview real-device acceptance test" back-and-forth) continuing from Aug 25 through Aug 31 — over a week *after* `main`'s Aug 16 commit date. This means GitHub's `main` branch is most plausibly a periodic export/snapshot of Emergent's own internal project state, not a live mirror — Emergent may have continued iterating internally without every change being pushed back to this GitHub repo. **The exact live production commit cannot be confirmed with certainty from the repository alone.** What *can* be said with confidence: the AI-provider architecture described below is very unlikely to have changed in that window (nothing in the visible chat history references AI-provider work, only Voice Interview testing), and it is independently corroborated by live evidence (Emergent's own Secrets page, and this codebase's own documented fallback design) — so the conclusions below are trustworthy even though the exact commit pin is not.

## Current Production AI Architecture

Read directly from `main` (not inferred, not copied from the milestone branch):

- **`services/ai/providers/index.js`** — the provider registry used for chat/coach/resume-analysis/all synchronous text-generation AI calls. `buildProvider()` implements a strict two-tier fallback: (1) if the provider's own direct key (`OPENAI_API_KEY` for the `openai` provider, `GEMINI_API_KEY` for `gemini`) is set, use it directly against the real API; (2) **else, if `EMERGENT_LLM_KEY` is set, construct the exact same `OpenAI` SDK client but pointed at `baseURL: process.env.EMERGENT_LLM_BASE_URL || 'https://integrations.emergentagent.com/llm'`, using `EMERGENT_LLM_KEY` as the API key** — this is Emergent's "Universal LLM key" proxy, confirmed by the README's own Phase-1 description: *"AI provider pattern (OpenAI, Gemini via Emergent Universal Key)."* (3) If neither exists, the provider is constructed with `apiKey: '__missing__'` and fails lazily on first real call, not at boot.
- **`services/ai/embeddings.service.js`** — a second, independent implementation of the identical fallback pattern (`OPENAI_API_KEY` → `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` → `'__missing__'`), used for semantic search/matching embeddings. Confirms this is a repo-wide pattern on `main`, not a one-off in a single file.
- **`services/voice/provider/openai.provider.js`** (Voice Interview / Nova realtime) — a **separate, third code path with no Emergent fallback at all**. `isAvailable()` is literally `!!process.env.OPENAI_API_KEY`; `createEphemeralSession()` calls `https://api.openai.com/v1/realtime/client_secrets` directly with `Authorization: Bearer ${process.env.OPENAI_API_KEY}`. There is no `EMERGENT_LLM_KEY` branch anywhere in this file.

**Provider selection**: `getProvider(name)` resolves `name || process.env.DEFAULT_AI_PROVIDER || 'openai'` — matches the live `/api/health` response (`default_ai_provider: "openai"`), confirming the `openai` registry entry is what's actually active in production today.

**Fallback logic, exactly**: direct key wins if present; otherwise Emergent's key/base-URL is used as a drop-in replacement (same SDK, same call shape, different `baseURL`); otherwise the provider silently degrades to a lazy-failing stub so the UI still renders and only the specific AI-dependent action errors out.

## Production Environment Variables Actually Required

For the text-AI path (`services/ai/providers/index.js` + `embeddings.service.js`): `OPENAI_API_KEY` (optional — direct path), `OPENAI_BASE_URL` (optional override), `OPENAI_MODEL` (optional, default `gpt-4o-mini`), `GEMINI_API_KEY` (optional — direct path), `GEMINI_BASE_URL`/`GEMINI_MODEL` (optional), `EMERGENT_LLM_KEY` (required *only if* no direct key is set — currently the active path in production), `EMERGENT_LLM_BASE_URL` (optional, has a hardcoded default), `DEFAULT_AI_PROVIDER` (optional, defaults `openai`), `EMBEDDING_MODEL` (optional, defaults `text-embedding-3-small`).

For the Voice Interview / realtime path: `OPENAI_API_KEY` (**hard-required, no substitute**), `OPENAI_REALTIME_MODEL`, `OPENAI_REALTIME_VOICE`, `OPENAI_SAFETY_SALT` (all optional with defaults), `VOICE_INTERVIEW_ENABLED` (must be `'true'`), `VOICE_INTERVIEW_MAX_PER_DAY`, `VOICE_INTERVIEW_MAX_SESSION_SECONDS`.

`INTEGRATION_PROXY_URL` is present in Emergent's Secrets but **was not found referenced in any AI code path read this round** (`services/ai/providers/index.js`, `embeddings.service.js`, and the voice provider all use `EMERGENT_LLM_BASE_URL`, never `INTEGRATION_PROXY_URL`). GitHub's code-search index was not ready for this repository at the time of this audit ("being indexed right now"), so a full repository-wide grep could not be completed live; based on the local `milestone-1.1-preview-infra` checkout's own full grep (performed in the prior audit round), this variable has zero application-code references there either. Likely Emergent platform-level plumbing rather than an app dependency — flagged as unconfirmed rather than asserted.

## Emergent LLM Dependency

**Confirmed, not inferred**: Emergent's own Secrets page shows `OPENAI_API_KEY` **absent** and `GEMINI_API_KEY` **absent** (not present in the Custom Keys list at all), while `EMERGENT_LLM_KEY` and `EMERGENT_LLM_BASE_URL` are both **present** (non-empty, masked). Given `main`'s own `buildProvider()` logic — direct key checked first, found absent, Emergent key checked second, found present — **production's text-AI features (chat, coach, resume analysis, job matching, embeddings) are, right now, actually running through Emergent's LLM proxy**, not a directly-held OpenAI/Gemini credential. This is a live, active, production-critical dependency on Emergent's platform today — not legacy, not dead code.

Separately: **Voice Interview is very likely non-functional in production right now**, independent of Emergent — its provider requires `OPENAI_API_KEY` directly with zero fallback, and that key is confirmed absent. This is consistent with (though not proven by) the Emergent chat history showing over a week of unanswered "please run the Voice Interview acceptance test" prompts from Aug 25–31.

## Main vs Milestone Branch

`services/ai/providers/index.js` was rewritten on `milestone-1.1-preview-infra`:

| | `main` (production) | `milestone-1.1-preview-infra` |
|---|---|---|
| Direct credentials | Checked first | Checked first (unchanged) |
| Emergent fallback | **Present** — `emergentKey`/`emergentBase` constants, full second branch in `buildProvider()` | **Removed entirely.** Comment now reads: "NotCookedJobs is independent of Emergent... There is no Emergent LLM proxy fallback." |
| No credentials at all | Lazy-fail stub | Lazy-fail stub (unchanged) |
| Added | — | `AI_REQUEST_TIMEOUT_MS` / `AI_MAX_RETRIES`, passed into the SDK client (`timeout`, `maxRetries`) — native retry/timeout handling that didn't exist on `main` |

`services/ai/embeddings.service.js` was not re-checked line-for-line against the milestone branch this round, but the milestone branch's own full `process.env.*` grep (done in the prior audit round) shows no `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` reference anywhere in the current tree — meaning the fallback was almost certainly removed there too, consistent with the provider registry change.

**Net effect of the diff**: the milestone branch made a deliberate, clean architectural decision to delete the Emergent proxy fallback entirely, trusting direct provider credentials only. That decision is exactly why this audit is needed now — it's correct and independent-of-Emergent *by design*, but it silently assumes `OPENAI_API_KEY`/`GEMINI_API_KEY` will actually be present wherever it runs. On the validation environment, they are (already configured in Round 19-22). **On production's current secret set, they are not.**

## Emergent Runtime Dependency Inventory

(Additive to the prior round's inventory — this row is new; the rest is unchanged and not re-litigated here.)

| Item | Classification |
|---|---|
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` as production's actual live AI credential path | **REPLACE BEFORE CUTOVER** — this is the one item this round's audit reclassifies. The prior round's finding ("zero runtime references, confirmed unused") was accurate for the milestone branch's code but did not account for production still running older code that actively uses it. On `main`, this is a real, load-bearing, production-critical dependency, not harmless legacy. |
| `ALLOW_IFRAME_EMBED` | Unchanged from prior round — MUST REMOVE/leave-unset BEFORE CUTOVER |
| `.emergent/cron/*`, `.emergent/emergent.yml`, `.emergent/markers/*` | Unchanged from prior round — POST-CUTOVER CLEANUP (confirmed inert on Render, may still be load-bearing for Emergent's own control plane around production today) |
| `INTEGRATION_PROXY_URL` | **HARMLESS LEGACY (tentative)** — present in Emergent's secrets, no confirmed application-code reference found this round; flagged for a full repo-wide grep once GitHub's code-search index is ready, rather than asserted as fact |
| Legacy Emergent CORS hostnames in `next.config.js` | Unchanged — already removed (Round 9) |

## MongoDB Database-Name Behavior

Read directly from `main`'s `repositories/mongo/mongo.client.js`, function `getDb()`:

```js
cache.client = new MongoClient(process.env.MONGO_URL)
await cache.client.connect()
cache.db = cache.client.db(process.env.DB_NAME)
```

- `MONGO_URL` alone is **not** sufficient to pick a database — the driver's `.db()` call is what actually selects it, and it's given `process.env.DB_NAME` verbatim.
- The Emergent dashboard confirmed no `DB_NAME` custom key exists, and the `MONGO_URL` connection string itself has no explicit database path segment (`.../customer-apps.ud5ot6.mongodb.net/?retryWrites=...` — nothing between the host and the `?`).
- **Passing `undefined` to the MongoDB Node driver's `client.db()`** falls back to whatever database name is embedded in the connection string's path; when the connection string *also* has no path segment, the driver's own documented behavior is to fall back to a database literally named **`test`**.
- **Conclusion, appropriately hedged**: production's database name is very likely the driver's default `test` database, unless Emergent injects a `DB_NAME` value at a platform level this audit did not check (the "System Keys" section, described as "Managed by Emergent," was intentionally not opened this round to avoid unnecessary exposure risk near other page controls — see the prior report). This should be confirmed with one targeted look at System Keys, or empirically once a read-only `mongodump`/inspection against the real `MONGO_URL` is authorized, rather than assumed further.

## Migration Impact

Task 3's question — which is true:

**D — a combination, but a specific one, each half independently evidenced:**

- **C is true and is the current, active state**: production's text-AI features depend on Emergent's LLM proxy today, evidenced directly by `main`'s `buildProvider()` logic combined with Emergent's own Secrets page showing `OPENAI_API_KEY`/`GEMINI_API_KEY` absent and `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` present.
- **B is true and is the required remedy**: because the milestone branch (the code migration is moving *to*) deliberately removed the Emergent fallback entirely, direct `OPENAI_API_KEY` (and optionally `GEMINI_API_KEY`) **must** be obtained and configured before or during migration — not as a nice-to-have, but because without it every AI-dependent feature (chat, coach, resume analysis, job matching, embeddings) will hit the milestone code's lazy-fail stub and break outright.
- **A is false**: production cannot migrate to the current milestone branch as-is without an AI compatibility problem — the Emergent-fallback code path production currently relies on has been deleted there.

**Separately and additionally**: Voice Interview requires a direct `OPENAI_API_KEY` with Realtime API access regardless of the Emergent question — it has no fallback on either branch — and is very likely non-functional in production today because that key doesn't exist yet in either form.

## Exact Remaining Requirements

Before independent production can safely replace what's running today, in priority order: (1) obtain a real `OPENAI_API_KEY` (with Realtime API access enabled if Voice Interview is to work) — this is now the single highest-priority secret in the entire migration, upgraded by this audit from "RED, needs retrieval" to "RED, and migration cannot proceed to the target codebase without it, full stop"; (2) decide whether `GEMINI_API_KEY` is wanted (optional secondary provider, `DEFAULT_AI_PROVIDER` is already `openai`); (3) confirm the actual production database name — either by a careful, minimal look at Emergent's System Keys section, or by a one-time read-only inspection once `MONGO_URL` access is authorized; (4) treat `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` as a currently-live production dependency, not dead legacy, when reasoning about cutover risk — production's AI features will stop working the moment Emergent's proxy is unreachable, independent of any Render/DNS work.

## Recommended Next Step

Obtain a real, direct `OPENAI_API_KEY` for the new production environment — this is now the critical path item, ahead of the database and DNS work, because without it the target codebase (`milestone-1.1-preview-infra`) cannot serve any AI feature at all, regardless of hosting. This is a **B**-classified item (must be supplied by the user) — not something this agent can retrieve, generate, or substitute.

---

**Session note**: this document was written and committed locally to this checkout (currently tracking `milestone-1.1-preview-infra`'s content, on a local branch named `master`) because this cloud sandbox's GitHub push access is not currently authorized (`git proxy: repository is not in this session's authorized repository set`), consistent with the prior audit round's disclosed limitation. Per this round's explicit instruction, nothing was pushed. The exact local commit hash is reported in the chat response accompanying this file.
