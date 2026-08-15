# Closed Beta — Success Metrics (Recommended)
## NotCookedJobs — Phase 8, Batch 8.1
**Note:** This document *recommends* metrics for monitoring during Closed Beta.  
**Analytics implementation is explicitly NOT part of this batch.**

---

## 1. Activation Rate
- **Definition:** % of new signups who complete at least one meaningful action (resume upload OR interview session) within 24 hours.
- **Why it matters:** Activation is the truest leading indicator of long-term retention. If beta users sign up but don't act, the value prop isn't landing.
- **Target:** ≥ 45% (aspirational: 60%).

## 2. Resume Completion Rate
- **Definition:** % of users who upload a resume AND view its parse/health output.
- **Why it matters:** Resume is the anchor artifact of the OS. Incomplete resumes gate every downstream feature.
- **Target:** ≥ 70% of signed-up users.

## 3. ATS Completion Rate
- **Definition:** % of users with a resume who also run at least one ATS analysis.
- **Why it matters:** ATS is the strongest differentiator; low usage means users don't discover it.
- **Target:** ≥ 50% of resume-uploaders.

## 4. Interview Completion Rate
- **Definition:** % of users who complete a full mock interview (≥5 Q/A exchanges).
- **Why it matters:** Interview is the deepest engagement surface; completion signals confidence in Nova's quality.
- **Target:** ≥ 25% of activated users.

## 5. Career Readiness Progress
- **Definition:** Delta in Resume Health + ATS score between session 1 and session N (per user).
- **Why it matters:** The product's core promise is measurable improvement. If scores don't rise, the product isn't working.
- **Target:** Median +12 points ATS improvement per active user over 2 weeks.

## 6. Nova Engagement
- **Definition:** % of sessions in which Nova is invoked (chat, briefing view, or reco click).
- **Why it matters:** Nova is positioned as the OS layer. If users ignore it, positioning is wrong.
- **Target:** ≥ 70% of authenticated sessions.

## 7. Voice Usage
- **Definition:** % of active users who try browser voice at least once.
- **Why it matters:** Validates whether zero-cost voice satisfies the interview experience or a premium provider is warranted.
- **Target:** ≥ 30% (validates need); < 15% (voice not compelling; deprioritize premium).

## 8. Feature Adoption
- **Definition:** Per-feature reach among active users (Roadmap, Companies, Applications, Reports).
- **Why it matters:** Shows which surfaces earn attention; informs future investment.
- **Target:** No feature < 10% adoption after 2 weeks (else consider consolidation).

## 9. User Drop-Off Points
- **Definition:** Funnel abandonment at signup → onboarding → first upload → first ATS → first interview.
- **Why it matters:** Reveals where friction crushes conversion.
- **Target:** No single step > 40% drop; investigate any step > 30%.

## 10. Time-to-First-Value (TTFV)
- **Definition:** Time from signup to seeing first ATS score or first Nova recommendation.
- **Why it matters:** Correlates strongly with retention. Faster = better.
- **Target:** Median ≤ 5 minutes; p90 ≤ 15 minutes.

## 11. Weekly Active Users (WAU)
- **Definition:** Distinct users authenticated in the past 7 days.
- **Why it matters:** Health signal for closed beta cohort.
- **Target:** Steady or growing week-over-week.

## 12. Returning Users
- **Definition:** % of activated users returning ≥ 3 days per week.
- **Why it matters:** Real habit formation is the goal of the OS positioning.
- **Target:** ≥ 25% for closed beta; ≥ 40% pre-GA.

## 13. User Feedback Themes
- **Definition:** Qualitative buckets from beta survey + Nova chat transcripts (with consent).
- **Why it matters:** Numbers show *what*; feedback shows *why*.
- **Target:** ≥ 20 substantive responses per week; top 3 themes tracked over time.

---

## Instrumentation Notes (Non-Binding, for Future Batches)
- Use the existing `/api/nova/events` endpoint as the single ingest path.
- All metrics should be derivable from `nova_state` + auth timestamps + a small "activation" event table.
- Founder Analytics Dashboard is deferred (see Deferred Features Register).

---

## Summary

| Metric | Why It Matters | Target |
|---|---|---|
| Activation Rate | Retention leading indicator | ≥ 45% |
| Resume Completion | Anchor artifact adoption | ≥ 70% |
| ATS Completion | Differentiator discovery | ≥ 50% |
| Interview Completion | Deep-engagement signal | ≥ 25% |
| Career Readiness Δ | Core promise validation | +12 ATS pts |
| Nova Engagement | OS positioning validation | ≥ 70% |
| Voice Usage | Premium-voice decision | ≥ 30% or < 15% |
| Feature Adoption | Investment priority signal | ≥ 10% per feature |
| Drop-Off Points | Funnel friction discovery | < 30% any step |
| TTFV | Onboarding quality | ≤ 5 min median |
| WAU | Cohort health | Steady/growing |
| Returning Users | Habit formation | ≥ 25% |
| Feedback Themes | Qualitative signal | ≥ 20/week |
