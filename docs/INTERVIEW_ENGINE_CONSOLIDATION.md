# Interview Engine Consolidation — Round 25

**Status: consolidation pass 1 complete (routing-layer only). No destructive changes made. No production, DNS, Emergent, or data-migration action taken — this document and the changes it describes touch only `milestone-1.1-preview-infra` application code.**

## Why this document exists

An earlier audit assumed three interview systems existed with meaningfully overlapping live-UX surfaces and two separate Mongo collections needing reconciliation. Closer inspection during implementation corrected two load-bearing assumptions from that earlier pass — both are recorded here so the correction isn't lost:

1. **Systems 1 and 2 already share one Mongo collection**, not two. `services/interview/interview.service.js` (System 1) and `services/interview/intelligence.service.js` (System 2) both persist to `interview_sessions` — confirmed by `intelligence.service.js`'s own header comment ("All persistence hits the `interview_sessions` collection") and its `_col()` helper. System 2 tags its own documents `kind: 'mock'`; System 1 never sets that field. Only **System 3** (`services/voice/realtime.service.js`) uses a separate collection, `mock_interview_sessions` (via `MockInterviewMongoRepository`).
2. **System 2's "prep/dashboard" surface has zero client consumers today.** A repo-wide search of `app/`, `components/`, `packages/`, and `hooks/` for every one of `/interview/prepare`, `/interview/dashboard`, `/interview/company-research`, `/interview/application-progress`, `/interview/improvement-plan`, `/interview/question-bank(+catalog)`, `/interview/session-history`, `/interview/analytics`, `/interview/config`, and `/interview/readiness` returns **no hits outside `app/api/[[...path]]/route.js` itself**. This is fully-built, documented (`docs/v3.1.6-interview-platform.md`) backend API surface with no page or component that ever calls it. It is not "valuable existing UX" in active use — it's inert. The only part of System 2 actually reachable by a user is its live Q&A loop (`/interview/mock/{start,save-answer,next-question,skip,pause,resume,finish}` + `/mock/:id/review`), driven by `app/(dashboard)/mock-interview/browser/page.jsx`.

This matters because it changes the risk profile of the consolidation: there was no live "prep/dashboard" UX to preserve or re-point, and the two systems that do share user-visible surface (System 1 and System 2's live loop) already coexist safely in the same collection via the `kind` discriminator — this consolidation's job was to stop *promoting* System 2's loop as a second live engine, not to migrate data between two schemas.

## What changed

| File | Change | Why |
|---|---|---|
| `next.config.js` | Added a `redirects()` entry: `/mock-interview/browser` → `/interview` (307, temporary) | The entire routing-layer consolidation. Makes the old live loop unreachable via normal navigation without deleting any code, API route, or data. Temporary (not 308/301) so it's trivially reversible and never gets permanently cached by a browser/CDN. |
| `app/(dashboard)/mock-interview/page.jsx` | The "Try browser voice (free)" link now points directly at `/interview` instead of `/mock-interview/browser` | Avoids a pointless extra redirect hop and copy that no longer matches what's behind the link. The System 3 setup wizard itself (resume/company/type pickers, the `/api/voice/interview/start` call, the `VOICE_INTERVIEW_ENABLED` feature-flag banner) is untouched. |
| `app/(dashboard)/mock-interview/browser/page.jsx` | Added a header comment explaining the redirect and its KEEP FOR COMPATIBILITY status | No functional change. Documents *why* a page with no inbound navigation still exists, for the next engineer who finds it. |
| `services/interview/interview.service.js` | `listSessions()` now filters `kind: { $ne: 'mock' }` | A latent, pre-existing data-hygiene gap this consolidation made newly relevant: `/interview/history` (`GET /api/interview/sessions`) had no filter excluding System 2's `kind:'mock'` documents from the shared collection, so any session ever created through the old live loop would have rendered as a broken row (different field shape) in the canonical history list. Read-side filter only — no data touched, no migration, safe for users who never touched System 2 (no-op) and a real fix for anyone who did. |
| `tests/e2e/voice-route-cleanup.spec.js` | Retargeted the mic-lifecycle regression test from `/mock-interview/browser` to `/interview`; added a new test asserting the redirect | The original test's exact scenario (a page that no longer exists at that URL) can't be preserved verbatim, so per the "fix or update, don't delete" rule, it was rewritten against the canonical page it now needs to protect, and a new assertion covers the intentional routing change itself. |
| `docs/INTERVIEW_ENGINE_CONSOLIDATION.md` (this file) | New | Records the audit, the corrected assumptions, and the KEEP/REMOVE/REFACTOR classification below. |

Nothing else changed. `services/interview/intelligence.service.js`, `repositories/mongo/mock-interview.mongo.repo.js`, `services/voice/*`, and every `/api/interview/mock/*` and `/api/voice/interview/*` route are byte-for-byte untouched.

## SAFE TO REMOVE / KEEP FOR COMPATIBILITY / REFACTOR LATER

| Component | Classification | Reasoning |
|---|---|---|
| `app/(dashboard)/mock-interview/browser/page.jsx` | **KEEP FOR COMPATIBILITY** | Zero-cost free fallback; only unreachable via a routing-layer redirect that's a one-line revert. Not safe to delete until `/interview` has server-verifiable transcription (this page's whole reason to exist was a free, if unverifiable, alternative) and a fullscreen media/proctoring pipeline of its own. |
| `services/interview/intelligence.service.js` — the `/mock/*` live-loop methods | **KEEP FOR COMPATIBILITY** | Backs the page above; same reasoning. |
| `services/interview/intelligence.service.js` — the prep/dashboard/question-bank/analytics/company-research/config/readiness/improvement-plan methods | **REFACTOR LATER (or remove, pending a product decision)** | No client consumer exists. Not marked SAFE TO REMOVE outright in this pass because (a) removing dead-but-harmless backend code isn't necessary for the consolidation itself and (b) a product decision on whether this prep/dashboard experience should ever ship a UI is outside this task's scope — flagging it here so the decision gets made deliberately rather than by accident. |
| `repositories/mongo/mock-interview.mongo.repo.js` / `mock_interview_sessions` collection | **KEEP** | Owned exclusively by System 3 (confirmed via `services/voice/realtime.service.js`'s use of `MockInterviewMongoRepository`) — System 2 persists to `interview_sessions`, not this collection, despite the similar name. Untouched either way. |
| System 3 (`services/voice/*`, `/api/voice/interview/*`) in its entirety | **KEEP, PRESERVED, MAPPED FOR FUTURE REUSE** | Real, working, compiled server-side capability (ephemeral OpenAI Realtime session minting, `gpt-4o-transcribe` server-side transcription of actual audio, 17 company-specific interview personas, rate limiting, PDF reporting) with no client. This is the fastest realistic path to the "server-verifiable transcript" requirement of the upcoming media-pipeline P0 — see the reuse map below. Not integrated in this pass, per explicit instruction not to integrate System 3 blindly and not to build the media pipeline yet. |

## System 3 reuse map (for the next P0, not built now)

| System 3 capability | Where it lives | How it could plug into the canonical `/interview` engine later |
|---|---|---|
| Ephemeral OpenAI Realtime session minting | `services/voice/provider/openai.provider.js` (via the compiled `voice.service.js`) | Direct browser↔OpenAI WebRTC negotiation, avoiding any SFU/media-relay cost (matches the prior anti-cheat audit's recommendation against defaulting to LiveKit) |
| Server-side audio transcription (`gpt-4o-transcribe`) | `services/voice/provider/openai.provider.js`'s realtime session config (`audio.input.transcription.model`) | The concrete mechanism for the "server-verifiable transcript" P0 item — audio actually reaches OpenAI's transcription, not just the browser's local Web Speech API |
| Company-specific interview personas (17 companies) | `services/interview-ai/company.service.js` / the compiled `company.service.js` chunk | Can be layered into System 1's existing `services/interview-ai/company.service.js`-driven question generation as an additional persona/tone input, without replacing JD/resume-specific question logic (per the explicit instruction that persona must enhance, not replace, JD/resume intelligence) |
| Session lifecycle + rate limiting (3/day, 20-min max) | `services/voice/realtime.service.js` | A reusable pattern for rate-limiting any future realtime-voice mode on `/interview`, whether or not the exact code is reused verbatim |
| PDF report generation | `services/reports/interview-report.service.js` | Already shared/shareable — not System-3-exclusive; System 1 can call this today if a PDF export is wanted |

Feature flag `VOICE_INTERVIEW_ENABLED` was reviewed, not touched: it currently gates the entire System 3 backend from doing anything (`services/voice/voice.service.js`'s `isEnabled()`), defaults to `false`, and stays exactly as-is. No hidden activation of unfinished functionality occurred or is proposed here.

## Security

Verified, not changed: every interview route (`/interview/*`, `/interview/mock/*`, `/voice/interview/*`) derives `userId` from `const { userId } = await auth()` (Clerk, server-side) at the top of the shared catch-all handler (`app/api/[[...path]]/route.js:297`), and every downstream call passes that single trusted binding — never a client-body value — as `userId`. `BaseMongoRepository.findByUser`/`findById`/`update` all scope every query to the trusted `userId` (with `userId` spread last specifically so a stray `filter.userId` can never override it, per its own Round 11 hardening comment). No consolidation change altered any of this. No new endpoint was added that accepts a client-supplied identity field.

## Tests

- `tests/e2e/voice-route-cleanup.spec.js` — retargeted regression test (mic auto-start doesn't self-stop, now against `/interview`) plus a new redirect-assertion test. See the main report for pass/fail status actually observed.
- No other automated test in this repo (`backend_test_v316.py`, `phase8_batch81_comprehensive_test.py`) exercises the client page routes changed here — both hit `/api/interview/mock/*` directly against a live deployed URL, which this change does not touch (those API routes are untouched).
