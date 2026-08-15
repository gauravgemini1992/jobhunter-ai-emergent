# Deferred Features Register
## NotCookedJobs — Phase 8, Batch 8.1
**Purpose:** Official post-beta roadmap; single source of truth for features intentionally postponed under the Phase 8 freeze.  
**Status:** All items below are LOCKED OUT until Batches 8.2–8.5 complete and the founder explicitly re-opens feature development.

---

## 1. Browser Voice as Default Interview Mode
- **Reason Deferred:** Interview must remain accessible in Firefox (which lacks Web Speech STT); text-first keeps parity.
- **Business Value:** Deeper immersion; higher completion rates.
- **Technical Dependencies:** Browser-support gating; per-browser fallback UI.
- **Estimated Complexity:** Medium.
- **Recommended Future Phase:** Phase 9 (post-beta).
- **Recommended Priority:** P1.

## 2. Premium Voice Providers (OpenAI Realtime / ElevenLabs)
- **Reason Deferred:** Zero-cost browser voice is sufficient for closed beta; premium adds recurring cost.
- **Business Value:** Studio-quality voice; unlocks Firefox users; enables barge-in.
- **Technical Dependencies:** Provider abstraction (already present in `/packages/voice/`); billing/quota controls.
- **Estimated Complexity:** Medium-High.
- **Recommended Future Phase:** Phase 10.
- **Recommended Priority:** P5.

## 3. Video Interview
- **Reason Deferred:** Out of scope for MVP; heavy on privacy/security review.
- **Business Value:** Full mock-interview realism.
- **Technical Dependencies:** WebRTC, media consent flow, storage/redaction policy.
- **Estimated Complexity:** High.
- **Recommended Future Phase:** Phase 11+.
- **Recommended Priority:** P3.

## 4. Adaptive Interviewer (Difficulty Progression)
- **Reason Deferred:** Requires golden fixtures + feedback signal collection first.
- **Business Value:** Personalized coaching depth.
- **Technical Dependencies:** Coaching engine metric extension; user-signal capture.
- **Estimated Complexity:** Medium.
- **Recommended Future Phase:** Phase 9.
- **Recommended Priority:** P2.

## 5. AI Recruiter Simulation
- **Reason Deferred:** Requires broader company/role data + tone/persona modeling.
- **Business Value:** Prep for real recruiter conversations, not just tech interviews.
- **Technical Dependencies:** Persona engine extension; company data integration.
- **Estimated Complexity:** High.
- **Recommended Future Phase:** Phase 10.
- **Recommended Priority:** P3.

## 6. Founder Analytics Dashboard
- **Reason Deferred:** Not user-facing; analytics events already flow to `/api/nova/events`.
- **Business Value:** Operational visibility for founder & investors.
- **Technical Dependencies:** Read-only dashboard route; role-based auth check.
- **Estimated Complexity:** Medium.
- **Recommended Future Phase:** Phase 9.
- **Recommended Priority:** P4.

## 7. Advanced Career Companion Mode
- **Reason Deferred:** Would expand Nova beyond OS into always-on background companion; needs deep memory + consent flow.
- **Business Value:** Deep retention; unique moat.
- **Technical Dependencies:** Persistent memory viewer; consent/notification framework.
- **Estimated Complexity:** High.
- **Recommended Future Phase:** Phase 11.
- **Recommended Priority:** P2.

## 8. Multilingual Nova
- **Reason Deferred:** English-only during beta to ensure output quality.
- **Business Value:** Global TAM expansion.
- **Technical Dependencies:** i18n layer; multi-locale golden fixtures; localized tone.
- **Estimated Complexity:** High.
- **Recommended Future Phase:** Phase 12.
- **Recommended Priority:** P4.

## 9. Live Coding Interviews
- **Reason Deferred:** Requires code sandbox + evaluation model; large surface.
- **Business Value:** Directly serves SWE users.
- **Technical Dependencies:** In-browser code editor; sandboxed execution; evaluator model.
- **Estimated Complexity:** High.
- **Recommended Future Phase:** Phase 11+.
- **Recommended Priority:** P3.

## 10. Recruiter Portal
- **Reason Deferred:** Two-sided marketplace changes business model; needs its own phase.
- **Business Value:** Monetization; job supply.
- **Technical Dependencies:** Recruiter auth, org accounts, candidate-share flows.
- **Estimated Complexity:** Very High.
- **Recommended Future Phase:** Phase 13+.
- **Recommended Priority:** P4.

## 11. Team / Enterprise Features
- **Reason Deferred:** Requires org-level auth, admin controls, billing.
- **Business Value:** Enterprise revenue.
- **Technical Dependencies:** Multi-tenant model; SSO; audit logs.
- **Estimated Complexity:** Very High.
- **Recommended Future Phase:** Phase 14+.
- **Recommended Priority:** P5.

## 12. Advanced AI Career Intelligence (Predictive)
- **Reason Deferred:** Needs longitudinal data from beta cohort first.
- **Business Value:** Predictive career moves, salary trajectory, timing signals.
- **Technical Dependencies:** Historical dataset; model with grounded evaluation.
- **Estimated Complexity:** High.
- **Recommended Future Phase:** Phase 12+.
- **Recommended Priority:** P2.

## 13. Future Integrations
- **Reason Deferred:** LinkedIn OAuth, Levels.fyi data, live job APIs, Notion export, Google Drive sync, Slack digest — all valuable but non-critical for closed beta.
- **Business Value:** Ecosystem stickiness.
- **Technical Dependencies:** Per-integration OAuth + rate limits.
- **Estimated Complexity:** Medium (per integration).
- **Recommended Future Phase:** Phase 10–12 (staged).
- **Recommended Priority:** P3.

---

## Summary Table

| # | Feature | Phase | Priority | Complexity |
|---|---|---|---|---|
| 1 | Browser Voice as Default Interview | 9 | P1 | Medium |
| 2 | Premium Voice Providers | 10 | P5 | Medium-High |
| 3 | Video Interview | 11+ | P3 | High |
| 4 | Adaptive Interviewer | 9 | P2 | Medium |
| 5 | AI Recruiter Simulation | 10 | P3 | High |
| 6 | Founder Analytics Dashboard | 9 | P4 | Medium |
| 7 | Advanced Career Companion | 11 | P2 | High |
| 8 | Multilingual Nova | 12 | P4 | High |
| 9 | Live Coding Interviews | 11+ | P3 | High |
| 10 | Recruiter Portal | 13+ | P4 | Very High |
| 11 | Team / Enterprise | 14+ | P5 | Very High |
| 12 | Predictive Career Intelligence | 12+ | P2 | High |
| 13 | Future Integrations | 10–12 | P3 | Medium |

---

**Governance:** No item on this list may be started until:
1. All Phase 8 batches (8.1 – 8.5) are closed.
2. The founder explicitly re-opens feature development.
3. The item's phase, priority, and complexity are re-validated against real closed-beta data.
