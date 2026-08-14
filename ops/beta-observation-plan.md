# 30-Day Beta Observation Plan — Not Cooked Jobs

_First-30-days monitoring plan for the Founding Member Beta. Every metric here maps to an existing API endpoint (see `/app/ops/product-metrics.md`). No new backend required._

---

## Cadence

| Cadence | What we look at | Who runs it |
|---|---|---|
| **Every 15 min (auto)** | Uptime, error rate, p95 latency, Clerk auth errors, MongoDB pool | Monitoring provider (alerts) |
| **Daily (10 min)** | Overall Launch Dashboard, top 3 support tickets, new bugs, new feature requests | On-call founder |
| **Weekly (Sun, 60 min)** | Full metric review + voice-of-user + priority triage | Both founders |
| **Monthly (last Fri, 120 min)** | Cohort retention curve + roadmap re-prioritisation | Both founders + advisor |

---

## Metrics tracked (14 blocks)

Each block below shows: **what**, **why**, **target**, **source**.

### 1 · User activation
- **What:** % of new signups who upload/create a resume **AND** run either an ATS scoring OR one interview rehearsal within 7 days.
- **Why:** Activation is the leading indicator for retention.
- **30-day target:** ≥ 45% D7 activation.
- **Source:** `resumes`, `ats_runs`, `interview_sessions` — aggregated on `/api/admin/analytics`.

### 2 · Retention
- **What:** W2 and W4 retention by weekly cohort.
- **Why:** The truth of Beta value.
- **30-day target:** W2 ≥ 40%, W4 ≥ 25%.
- **Source:** `event_logs`.

### 3 · Session duration
- **What:** Median session length across active users.
- **Why:** A quality-of-engagement signal.
- **30-day target:** ≥ 6 min median session.
- **Source:** `event_logs` (session bracket by 30-min inactivity).

### 4 · Resume uploads
- **What:** New resumes created / uploaded per day.
- **Why:** Entry-point to the OS.
- **30-day target:** ≥ 60% of signups.
- **Source:** `resumes`.

### 5 · ATS usage
- **What:** ATS runs per active user + median score + score-lift delta.
- **Why:** The most-hit engine.
- **30-day target:** median score-lift ≥ +12 pts by second run.
- **Source:** `ats_runs`.

### 6 · Interview usage
- **What:** Interview sessions per active user + median readiness score.
- **Why:** Highest-signal engine for career outcomes.
- **30-day target:** ≥ 25% of active users log ≥ 1 rehearsal.
- **Source:** `interview_sessions`, `interview_answers`.

### 7 · Application tracking
- **What:** Applications logged per active user + median stall time per stage.
- **Why:** Pipeline health.
- **30-day target:** ≥ 30% of active users log ≥ 3 applications.
- **Source:** `applications`, `application_timeline`.

### 8 · Offer usage
- **What:** Offers logged + comparison count + negotiation-move count.
- **Why:** End-of-funnel value proof.
- **30-day target:** ≥ 5 documented negotiations, ≥ 1 published case-study candidate.
- **Source:** `offers`.

### 9 · Career Health
- **What:** Median score + distribution across bands.
- **Why:** Compounding leading indicator.
- **30-day target:** median ≥ 65 (“healthy” band).
- **Source:** `career_profiles.health_score`.

### 10 · NPS
- **What:** Rolling 30-day NPS + response rate + verbatim sample.
- **Why:** Ground truth for love.
- **30-day target:** NPS ≥ 40.
- **Source:** `/api/feedback/nps`.

### 11 · Feedback
- **What:** Support ticket count by category + weekly top-5 themes.
- **Why:** The roadmap listens here.
- **30-day target:** ≤ 25 tickets / 100 active users / week.
- **Source:** Support inbox + weekly digest.

### 12 · Bug reports
- **What:** P0/P1 bug count + median time-to-close.
- **Why:** Trust indicator.
- **30-day target:** 0 open P0 > 24h; median P1 close ≤ 48h.
- **Source:** Support inbox tagged `bug`.

### 13 · Feature requests
- **What:** Volume + roadmap-vote ratio + top-5 requested themes.
- **Why:** The wedge into what to build next.
- **30-day target:** ≥ 20 substantive requests → top-2 shipped by day 30.
- **Source:** Support inbox tagged `feature` + `/product-roadmap` votes.

### 14 · Referral + Newsletter + Waitlist growth
- **What:** Referral link clicks, referral signups, newsletter subscribers, waitlist size.
- **Why:** Growth loops.
- **30-day target:** ≥ 15% signups via referral, newsletter +40% by day 30.
- **Source:** `waitlist_analytics` (source-tagged) + `/refer` UI events + `/api/admin/beta/waitlist/summary`.

---

## Founder Dashboard — specification (single admin surface)

_Every panel below uses only existing APIs. No new endpoints. All data aggregates — no PII in panels._

### Layout
1. **Overall Launch Readiness gauge** (existing at `/admin/launch-dashboard`).
2. **Users · Activation · Retention** row — counters (Signups, Founding Members, Activated D7) + cohort retention chart.
3. **Engine Health** row — ATS median score + Interview readiness distribution + Career Health distribution.
4. **Pipeline** row — Applications logged + Offers logged + median negotiation moves used.
5. **Growth loops** — Referral funnel + Newsletter growth + Waitlist growth.
6. **Support & Feedback** — open tickets by category + weekly top-5 themes + NPS panel + verbatim sample.
7. **Risk indicators** — error rate, Clerk auth error rate, MongoDB pool saturation, p95 latency.

### Refresh policy
- Auto-refresh every 60s.
- Historical windows: 24h / 7d / 30d toggle.
- Every panel exportable as CSV.

### Access
- Behind admin route. Two-founder minimum. Additional viewers granted post-launch by explicit invite.

---

## Weekly review protocol

**Sunday, 60 minutes, both founders present.**

1. Pull the 14 metric blocks above. Note any that dropped >10% week-over-week.
2. Read every ticket labelled `bug`, `security`, or `feature` this week.
3. Choose the week’s **one experiment** (only one).
4. Choose the week’s **one publishing focus** (blog / newsletter / social).
5. Update the public roadmap based on Founding Member votes.
6. Ship one Founding Member spotlight to LinkedIn.

---

## Escalation (from monitoring → to founders)

| Signal | Threshold | Escalate to |
|---|---|---|
| Uptime | < 99.0% for 15m | Both founders (SEV-1) |
| Error rate | > 3% for 5m | Both founders |
| Clerk auth | < 95% success for 10m | On-call founder |
| MongoDB pool | > 80% for 15m | On-call founder |
| Support ticket volume | > 2× normal for 4h | On-call founder |
| Any user report of data loss | Any | Both founders (SEV-1) |

---

_Plan file: `/app/ops/beta-observation-plan.md`._
