# Product Metrics Specification — Not Cooked Jobs

_Which metrics we track, where they come from, and how each dashboard is composed. Uses only existing APIs — no new backend endpoints._

---

## Guiding principles
- **Leading before lagging.** Career Health > NPS. Rehearsal count > interview outcomes.
- **Deterministic before AI-derived.** ATS points and metric density beat sentiment scores.
- **Weekly cadence.** Daily is noise for a Beta of this size.
- **Never leak PII.** All admin dashboards return aggregates, never individual identifiers.

---

## 1 · Users
**Sources:** Clerk (auth), `waitlist_analytics`, `beta_signups`, `admin/users` (existing).

| KPI | Definition | Where |
|---|---|---|
| Total signups | Distinct Clerk users | `/admin/users` list count |
| Founding Members | Signups with `founding=true` flag | `/admin/users?filter=founding` |
| Waitlist size | Waitlist rows not yet invited | `/api/admin/beta/waitlist/summary` |
| Invite-to-signup conversion | Signups / invites in a rolling 30d window | Same summary endpoint |

**Dashboard block:** counters + 30-day sparkline.

---

## 2 · Activation
**Definition:** “A new user is Activated once they have (a) uploaded or created a resume AND (b) completed one ATS scoring run OR one interview rehearsal within 7 days of signup.”

**Sources:** `resumes`, `resume_events`, `interview_sessions` collections.

| KPI | Definition |
|---|---|
| D7 Activation Rate | Activated users / Signups (7-day cohort) |
| Time-to-Activation | Median hours from signup to first Activation event |
| Activation by source | Grouped by signup `source` (waitlist / newsletter / referral / demo) |

---

## 3 · Retention
**Sources:** `user_events` aggregate (existing analytics endpoint).

| KPI | Definition |
|---|---|
| W2 Retention | Users active in week 2 / activated users |
| W4 Retention | Same, week 4 |
| Rolling 30d retention | % of active users active in the last 30 days |

Retention curve rendered as cohort chart (weekly cohorts, first 8 weeks visible).

---

## 4 · Career Health
**Source:** aggregated `career_profiles.health_score` (already exposed via `/api/admin/analytics`).

| KPI | Definition |
|---|---|
| Median Career Health | Median score across all active users |
| Distribution | Buckets: 0–44 stalled, 45–64 at-risk, 65–81 healthy, 82+ compounding |
| Delta MoM | Change vs 30 days ago |

---

## 5 · ATS
**Source:** `ats_runs` collection.

| KPI | Definition |
|---|---|
| ATS runs / active user | Rolling 30d |
| Median score | Across last 30d runs |
| Median score lift | Delta between first and best score for the same JD |
| Score band distribution | 0–44 / 45–64 / 65–81 / 82+ |

---

## 6 · Resume Rewrites
**Source:** `resume_versions`.

| KPI | Definition |
|---|---|
| Rewrites / active user | Rolling 30d |
| Time-to-first-rewrite | Median hours from resume upload to first accepted AI suggestion |
| Suggestion acceptance rate | Accepted / (Accepted + Rejected) |

---

## 7 · Interview Usage
**Source:** `interview_sessions`, `interview_answers`.

| KPI | Definition |
|---|---|
| Sessions / active user | Rolling 30d |
| Rehearsal-to-outcome ratio | Sessions preceding a self-reported win |
| Interview readiness distribution | 0–44 / 45–64 / 65–81 / 82+ |

---

## 8 · Applications
**Source:** `applications`, `application_timeline`, `application_reminders`.

| KPI | Definition |
|---|---|
| Applications tracked / active user | Median count |
| Median stall time per stage | Days a stage sits before next event |
| Reminder engagement | Reminders acknowledged / due |

---

## 9 · Offers
**Source:** `offers`.

| KPI | Definition |
|---|---|
| Offers logged / active user | Median count |
| Comparison-to-decision time | Median hours from first comparison to decision recorded |
| Negotiation move counts | Distribution of moves used from the playbook |

---

## 10 · Daily / Weekly / Monthly Active Users
**Source:** `event_logs` (existing).

| KPI | Definition |
|---|---|
| DAU | Distinct users with any event in 24h |
| WAU | Distinct users in 7 days |
| MAU | Distinct users in 30 days |
| DAU/MAU | Stickiness ratio |

---

## 11 · NPS
**Source:** NPS survey responses (via existing `/api/feedback/nps`).

| KPI | Definition |
|---|---|
| Rolling 30d NPS | Promoters% – Detractors% |
| Response rate | Responses / prompts |
| Verbatim sample | 5 most recent verbatims (moderated) |

---

## 12 · Referral Performance
**Source:** `/refer` UI events + waitlist source tagging.

| KPI | Definition |
|---|---|
| Referral clicks | Rolling 30d |
| Referral signups | Signups where `source=referral` |
| Referral conversion | Signups / clicks |
| Referrers unlocking each tier | Count at 3 / 5 / 10 |

_(Backend counts are stubbed until the referral engine ships post-Beta; UI counters shown in the Referral Client are illustrative.)_

---

## 13 · Newsletter Growth
**Source:** `waitlist_analytics` where `source=newsletter`.

| KPI | Definition |
|---|---|
| Total subscribers | Distinct emails |
| Weekly delta | Subscribers this week – last week |
| Open + click | (When email provider is wired; provider-agnostic placeholder in adapter) |

---

## 14 · Waitlist Growth
**Source:** `/api/admin/beta/waitlist/summary`.

| KPI | Definition |
|---|---|
| Total waitlist | Current rows |
| Weekly delta | Rows this week – last week |
| Cohort composition | Distribution by role + geography |

---

## Dashboard layout (single admin surface, no new backend)
1. **Overall Launch Readiness gauge** (existing at `/admin/launch-dashboard`).
2. **Users · Activation · Retention** row — counters + retention curve.
3. **Career OS Health** row — Career Health distribution + ATS/Interview readiness bands.
4. **Engagement funnel** — Signup → Activation → W2 Retained → NPS ≥ 9.
5. **Growth loops** — Referral + Newsletter + Waitlist.
6. **Voice of user** — top 5 support themes + verbatim sample.

Every block uses **existing** APIs (`/api/admin/analytics`, `/api/admin/users`, `/api/admin/beta/waitlist/summary`, `/api/feedback/nps`, etc.). No new endpoints required.
