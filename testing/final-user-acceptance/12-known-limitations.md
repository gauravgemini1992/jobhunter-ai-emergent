# 12 — Known Limitations (Post-UAT)

All items below are documented, non-blocking for closed beta, and tracked in `/app/ops/phase-8-batch-8.1-risk-register.md` + `/app/ops/phase-8-batch-8.1-deferred-features.md`.

---

## Not-Blockers (Documented & Scheduled)

| ID | Item | Owner Phase |
|---|---|---|
| L-01 | Firefox lacks Web Speech STT → voice interview requires Chrome/Edge (UI already shows a fallback) | Phase 9 (premium voice fallback) |
| L-02 | Real microphone/audio hardware for voice interview cannot be verified automatically | Manual QA on real devices |
| L-03 | Cross-browser Chromium-only in automation | Manual QA matrix |
| L-04 | Timeline card semantic HTML incomplete | Post-beta a11y sprint |
| L-05 | ATS score dial not screen-reader friendly | Post-beta a11y sprint |
| L-06 | Resume Improve diff view uses color-only markers | Post-beta a11y sprint |
| L-07 | No third-party pentest yet | Pre-GA |
| L-08 | No virus scan on uploads (stub only) | Pre-GA |
| L-09 | No Content-Security-Policy header | Pre-GA |
| L-10 | No client-side error telemetry (Sentry) | Post-beta |
| L-11 | LLM cold-start latency 2-3s | Optimistic UI / streaming post-beta |
| L-12 | Recommendation dedup across sessions | Post-beta feedback loop |
| L-13 | Static jobs dataset (no live ATS feed) | Post-beta integrations |
| L-14 | Founder Analytics Dashboard — deferred by design | Phase 9 |
| L-15 | Single MongoDB, no sharding plan | Pre-GA scale plan |
| L-16 | Interview report PDF export does not yet include the new 10-dimension grid | Small follow-up |

---

## UAT-Specific Limitations Encountered

| ID | What Happened | Impact |
|---|---|---|
| U-01 | Frontend sub-agent (Run 2) misinterpreted a HEAD-request 404 (Clerk middleware standard behavior for non-html requests) as a global outage. Independent curl verification by Main Agent confirmed middleware is healthy (307 → Clerk sign-in with `Accept: text/html`). | Voice-interview UI journey deferred to manual QA for this UAT. |
| U-02 | Frontend sub-agent (Run 1) hit a transient Cloudflare 502 mid-run. Server uptime remained 5h+, so likely cold cache. | 3 UI screenshots captured before 502; documented under Nova auth boundary (PASS). |
| U-03 | No real audio device available in headless Chromium → voice hardware cannot be exercised end-to-end. | Voice mode marked "Unable to verify automatically." Text mode is intended to be verified in follow-up manual QA. |

---

## Deferred by Design (per user's Feature Freeze)
- Browser Voice as default interview experience (P1)
- Voice Coaching Metrics & Adaptive Interviewer (P2)
- Optional Camera/Video Interview (P3)
- Founder Analytics Dashboard (P4)
- Premium Voice Providers (ElevenLabs / OpenAI Realtime) (P5)
