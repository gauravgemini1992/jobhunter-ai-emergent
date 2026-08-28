# Founder Operations Manual — Not Cooked Jobs

_How the founders run the AI Career OS day-to-day. Keep this open in a pinned tab._

---

## Daily Checklist (15 min max)

### Morning (kickoff)
- [ ] Launch Dashboard: Overall score, KPI counters, any dimensions dropped overnight
- [ ] `/status` page + monitoring alerts: any 5xx, any Clerk warnings
- [ ] Support inbox: triage new tickets (target inbox zero for `security` + `bug`)
- [ ] Founding Member waitlist: are we within 24h of the last invite batch? If yes, prep next batch
- [ ] Twitter/LinkedIn DMs: reply to Founding Cohort mentions within 4 hours

### Ship
- [ ] Post one thing publicly (essay, thread, product update, or Founder Log). No shipping = no signal.
- [ ] Run the day’s one experiment (see Weekly). Note what shipped and what didn’t.

### Evening (close)
- [ ] Record top-3 insights from the day in the Founder Log (raw notes; edit later).
- [ ] Note any Founding Member story worth turning into a case study (with consent).
- [ ] Confirm tomorrow’s public post is drafted.

---

## Weekly Checklist (Sunday, 60 min)

- [ ] Publish Newsletter (“The Career Signal”) using template in `/app/marketing/emails.md` §3
- [ ] Publish the week’s cornerstone article on the Blog
- [ ] Cross-post derivations (LinkedIn Monday, X Tuesday, IG Wednesday, Threads Thursday, YT Friday) per `/app/marketing/social-and-calendar.md` cross-channel rule
- [ ] Metrics review — pull the seven metrics from Product Metrics Spec §1–7
- [ ] Voice-of-user — top 5 support themes, then decide: fix now, roadmap, or archive
- [ ] Bug prioritisation — apply the Bug Priority Matrix (see below)
- [ ] Feature prioritisation — apply the Feature Priority Matrix (see below)
- [ ] Founding Member spotlight: identify 1 for LinkedIn next week
- [ ] Ambassador watch — anyone shipping outsized value this week? Note for the next quarterly cohort

---

## Monthly Checklist (last Friday of the month, 120 min)

- [ ] Full-funnel metrics review: signups → activation → W2 retention → NPS
- [ ] Waitlist growth vs invite pace; adjust invite cadence
- [ ] Ambassador cohort review (retention, activity, feedback quality)
- [ ] Roadmap re-prioritisation with community votes taken into account (Founding ×3, Ambassador ×5)
- [ ] Content calendar re-plan for the next 30 days
- [ ] Runbook sanity check: any part outdated? Fix.
- [ ] Photography refresh?
- [ ] Newsletter growth vs baseline (target: +15% MoM through Beta)
- [ ] Support ticket volume vs headcount (are we still responding within SLA?)
- [ ] Founder Log — write one long-form retrospective essay

---

## User Onboarding Process

1. Signup lands in Clerk + Waitlist service.
2. Automated Welcome email fires (`emails.md` §1).
3. First-run Boot Sequence in-app (already shipped) walks the user through the six engines.
4. Day-2 nudge: “Career Health slipped” template if resume/market/growth/network signals are low (`emails.md` §9).
5. Day-7 Feedback request (`emails.md` §10) — keeps the loop tight.
6. Day-30 NPS (`emails.md` §11) — escalate 0–6 to founder DM within 24 hours.

---

## Customer Support Process

### Triage rules
- Every ticket labelled within 1 business hour.
- `security` = 4-hour response. `bug` = 24h. `billing` = 8h. `access` = 8h. `feedback` = weekly digest. 
- Founder replies personally to any Founding Member ticket during Beta.
- Templates in `emails.md` cover common flows.

### Escalation ladder
1. Support handler resolves within SLA.
2. If blocked, escalate to founder DM with the ticket ID.
3. If founder can’t resolve within 4h and it’s SEV-1/2, follow Incident Response in runbook.

---

## Feedback Review Process

- Weekly: cluster raw feedback into 3–5 themes.
- Monthly: score themes against **Impact × Reach × Confidence** (ICE).
- Only the top-2 themes per month get feature work. Everything else gets an honest “not now” note and lands on the public Roadmap.

---

## Bug Prioritisation — Priority Matrix

| | Blocks a career decision | Degrades quality of a decision | Cosmetic |
|---|---|---|---|
| **Affects Founding Members** | P0 | P1 | P3 |
| **Affects public visitors** | P1 | P2 | P4 |
| **Affects admin only** | P2 | P3 | P4 |

- P0 = fix same-day, rollback if needed.
- P1 = fix within 48h.
- P2 = fix within a week.
- P3 = batch monthly.
- P4 = only if we’re between initiatives.

---

## Feature Prioritisation — ICE + Strategic Fit

Each candidate scored on:
- **Impact** (0–10) — how many career decisions does it change?
- **Confidence** (0–10) — how sure are we?
- **Ease** (0–10) — how cheap is it?
- **Fit** (0–10) — how well does it reinforce the six-engine, one-memory thesis?

Sort by `(Impact + Confidence + Ease + Fit) / 4`. Ship the top 1–2 per month. Everything else lands on the public Roadmap or is politely declined.

---

## Release Process

1. Branch off `main`.
2. Small PRs, self-reviewed by co-founder within 24h.
3. Merge → Preview deploy → co-founder smoke test.
4. Post to `#ship-log` Slack: 1-sentence what shipped + link.
5. Roll to production only if `#status` is green.
6. Update `/updates` and `/changelog` for anything user-visible.
7. Never ship user-visible changes on Friday after 3pm local.

---

## Success Metrics (headline)

| Metric | 30-day target | 90-day target |
|---|---|---|
| Founding Members activated | 500 | 2,500 |
| Weekly active users | 350 | 1,700 |
| Median ATS-score lift | +12 pts | +18 pts |
| Median interview readiness lift | +15 pts | +25 pts |
| NPS | 40 | 55 |
| Referral share rate | 15% | 25% |
| Newsletter subscribers | 1,000 | 4,000 |
| Ambassador retention (Q→Q) | — | ≥ 80% |
