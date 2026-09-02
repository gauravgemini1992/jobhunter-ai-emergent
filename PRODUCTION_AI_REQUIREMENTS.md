# Production AI Requirements

Read-only, 2026-09-02. Supersedes the AI-specific sections of `PRODUCTION_AI_AND_EMERGENT_DEPENDENCY_AUDIT.md` for anything that changed after live-checking the validation Render service's actual environment variables this round; that document's `main`-vs-`milestone` code comparison is unchanged and still authoritative.

## Correction to the prior briefing

The task briefing stated `GEMINI_API_KEY` was "previously added to validation Render." **Live inspection of `notcookedjobs-prod-validation`'s Environment tab this round (full list, confirmed complete — the "Show more" expander was clicked and disappeared, leaving exactly 19 variables) shows this is not the case**: `GEMINI_MODEL` is present (a model-name string, not a credential), but `GEMINI_API_KEY` itself is absent. `OPENAI_API_KEY` **is** confirmed present. This doesn't change the bottom-line recommendation (see Existing Render AI Credentials below), because no feature in this codebase requires Gemini specifically — but it should be corrected in your own records rather than carried forward.

## Existing Render AI Credentials (validation service, live-checked)

| Variable | Status |
|---|---|
| `OPENAI_API_KEY` | **PRESENT** |
| `GEMINI_API_KEY` | **ABSENT** (only `GEMINI_MODEL`, a config value, is set) |
| `DEFAULT_AI_PROVIDER` | present (value not read; `render-production.yaml`'s own default is `openai`, matching every other environment) |

No values were read, displayed, or copied — presence was confirmed via each field's `name` attribute (`envVars.N.envVarKey`), never its masked value.

## Provider Selection — exactly how it works (`services/ai/task-routing.js` + `services/ai/providers/index.js`)

1. `getProvider(name)` resolves to `name || DEFAULT_AI_PROVIDER || 'openai'`. No feature in the codebase overrides this to `'gemini'` by default — every service (see inventory below) goes through `aiService.provider()` / `providerFor(operation)`, which lands on `openai` unless an operator explicitly sets a per-operation `AI_PROVIDER_<OPERATION>` env override. **None of those overrides are set anywhere in this repo's config or in the validation Render environment.**
2. Gemini is a **coexisting alternative, not an automatic fallback**. There is no try/catch or retry-with-different-provider logic anywhere in `ai.service.js` or `task-routing.js` — if the active provider's call fails, it fails; nothing silently reroutes to the other provider.
3. **Both can coexist** structurally (the registry builds both provider clients independently), but only one is used per call, selected by the resolution order above.
4. `AI_HEAVY_MODEL_OPENAI` / `AI_HEAVY_MODEL_GEMINI` let four specific operations (`ats_reasoning`, `interview_evaluation`, `career_intelligence`, `resume_tailoring`) request a stronger model from whichever provider is already selected — this is a model-strength escalation, not a provider-selection mechanism.

**Conclusion**: today, with `OPENAI_API_KEY` present and `GEMINI_API_KEY` absent on validation, every single AI feature in this codebase already runs on OpenAI exclusively, and nothing is broken or degraded by Gemini's absence.

## AI Feature Inventory

Every service found to call into the AI provider layer (`grep` of `services/` for `getProvider`/`aiService`/`AIService` usage), each routed through the same `services/ai/providers/index.js` registry unless noted:

| Feature | File | Provider | Model | Env var | Fallback | Failure behavior |
|---|---|---|---|---|---|---|
| Resume analysis (ATS scoring input) | `services/intelligence/resume-review.service.js`, `ai.service.js::analyzeResume` | Default (openai) | Task-routed, `ats_reasoning`-class = heavy | `OPENAI_API_KEY` | None | Throws; caller surfaces an error, no silent fake result |
| Career coaching chat | `services/coach/coach.service.js`, `ai.service.js::coachChat` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Resume rewriting | `services/resume/rewrite.service.js` | Default | Standard/heavy (`resume_tailoring`) | `OPENAI_API_KEY` | None | Throws |
| Resume gap intelligence | `services/resume/gap-intelligence.service.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| ATS engine narration | `services/ats/engine/narrator.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Cover letters | `services/intelligence/cover-letter.service.js` | Default | Standard (`cover_letter` op) | `OPENAI_API_KEY` | None | Throws |
| Interview blueprint/adaptive question/evaluation | `services/interview/intelligence.service.js`, `interview.service.js`, `scoring.service.js` | Default | `interview_evaluation` is heavy | `OPENAI_API_KEY` | None | Throws |
| Application intelligence | (career/company services below feed this) | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Offer decision/negotiation intelligence | `services/offers/decision.service.js`, `negotiation.service.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Career roadmap / career intelligence | `services/intelligence/career-intelligence.service.js`, `career-roadmap.service.js`, `services/career/career.service.js` | Default | `career_intelligence` is heavy | `OPENAI_API_KEY` | None | Throws |
| Company matching / company intelligence | `services/company/company-match.service.js`, `services/companies/companies.service.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Success probability / opportunity scoring | `services/intelligence/success-probability.service.js`, `opportunity.service.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Nova (assistant chat + daily briefing) | `services/nova/coach.service.js`, `daily-briefing.engine.js` | Default (`nova_chat` op) | Standard | `OPENAI_API_KEY` | None | Throws |
| LinkedIn service (profile-adjacent AI) | `services/career/linkedin.service.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| SEO content generation | `services/seo/generator.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws (non-user-facing, background job) |
| Studio (practice sessions) | `services/studio/studio.service.js` | Default | Standard | `OPENAI_API_KEY` | None | Throws |
| Embeddings / semantic search / recommendations | `services/ai/embeddings.service.js` | Its own independent client, `OPENAI_API_KEY`-only on the milestone branch (confirmed by direct grep this round: zero `EMERGENT` references in this file on `milestone-1.1-preview-infra`, unlike `main`'s version, which still has the Emergent fallback — see `PRODUCTION_AI_AND_EMERGENT_DEPENDENCY_AUDIT.md`) | `text-embedding-3-small` (env `EMBEDDING_MODEL`) | `OPENAI_API_KEY` | None on the milestone branch | Cached in Mongo (`embeddings_cache`); a failed embed call throws, doesn't silently return a zero-vector |
| Voice Interview / realtime audio / transcription / TTS | `services/voice/provider/openai.provider.js`, `realtime.service.js`, `voice.service.js` | **OpenAI Realtime API directly — no provider-registry involvement, no Gemini option, no Emergent fallback** | `gpt-4o-realtime-preview` (env `OPENAI_REALTIME_MODEL`), voice `marin` (env `OPENAI_REALTIME_VOICE`) | `OPENAI_API_KEY` **only**, hard-required | None on any branch | `isAvailable()` returns `false` and `createEphemeralSession` throws `PROVIDER_UNAVAILABLE` before any network call |
| Vision / image input | Not found anywhere in `services/` | N/A | N/A | N/A | N/A | Feature does not exist in this codebase |

**Minimum AI configuration needed for production**: a single `OPENAI_API_KEY` with standard chat-completions access covers every text-based feature in the table above. The same key additionally needs **Realtime API access** (`gpt-4o-realtime-preview` model enablement) specifically for Voice Interview — this is an OpenAI-account-level capability, not a separate credential. `GEMINI_API_KEY` is not required for any current feature to function; it exists purely as an optional, manually-selectable alternative provider.

## Voice Interview — Full Implementation Audit

- **Microphone capture / browser permission flow**: handled entirely client-side (confirmed by `realtime.service.js`'s own header comment: "The browser owns the WebRTC transport"). The `/mic-test` page referenced in `main`'s own commit history is the manual acceptance-test surface for this.
- **Transport**: WebRTC, negotiated directly between the browser and OpenAI's Realtime endpoint — the backend never proxies audio.
- **Backend responsibility**: session lifecycle only (`realtime.service.js`) — creates the `mock_interview_sessions` row, enforces `VOICE_INTERVIEW_MAX_PER_DAY` (default 3) and one-active-session-at-a-time, builds the dynamic system prompt from resume/JD context + an interview plan, and mints an ephemeral OpenAI client secret server-side (`voice/provider/openai.provider.js`) so the raw `OPENAI_API_KEY` never reaches the browser.
- **Authentication to OpenAI**: `Authorization: Bearer ${OPENAI_API_KEY}` on the server-side mint call only (`POST https://api.openai.com/v1/realtime/client_secrets`); the browser receives only a short-lived ephemeral value.
- **Session creation**: server-side, one call, returns `{ value, expires_at, model, provider, callUrl }` — the raw OpenAI response is explicitly never passed through (`raw: undefined`).
- **Model / audio format**: `gpt-4o-realtime-preview`, server-side voice-activity-detection (`turn_detection: server_vad`), input transcription via `gpt-4o-transcribe`, output voice `marin` (configurable).
- **Interruption handling**: `interrupt_response: true` is set in the session's VAD config — OpenAI's own realtime session handles barge-in.
- **Reconnect / cleanup / recording**: owned by `realtime.service.js`'s session lifecycle methods (start/finalize) and the `mock_interview_sessions` collection's status field — not re-audited line-by-line this round beyond confirming the pattern exists; no separate recording/storage of raw audio was found (only the derived transcript/session record persists).
- **Error handling**: a missing key throws a typed `PROVIDER_UNAVAILABLE` error before any network call is attempted; a non-2xx OpenAI response throws `REALTIME_MINT_FAILED` with the upstream status code attached.

**Is the existing validation `OPENAI_API_KEY` sufficient?** Structurally, yes — any valid OpenAI key satisfies `isAvailable()` (`!!process.env.OPENAI_API_KEY`), so Voice Interview will attempt to run rather than immediately refuse. **Whether that specific key's OpenAI account has Realtime API access enabled cannot be confirmed without either (a) an actual mint call — a real, if cheap, API request this audit deliberately did not make, per the instruction not to run expensive realtime tests unless necessary — or (b) you checking the OpenAI platform dashboard's own model-access page for that key's project, which costs nothing and requires no code or test run.** Recommend (b) before assuming Voice Interview will work in production, rather than discovering it live.

## Do We Need a New OpenAI Key?

**No, not based on any evidence gathered this round.** The existing validation `OPENAI_API_KEY` is a real, working, already-billed credential (proven by the 13/13 live company-ingestion run in the prior session, which is a different feature but confirms the Render service's general credential-handling works, and by this round's direct confirmation that the key is present in that environment). Per the operating rule not to treat a new key as needed until existing credentials are proven insufficient: they have not been proven insufficient — the only open question is Realtime-scope enablement, which is a dashboard check, not a reason to provision a second key.
