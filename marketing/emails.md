# Email Templates — Not Cooked Jobs

_All templates are provider-agnostic. Ship as HTML with variable placeholders `{{like_this}}`. Wire your email provider (Resend / Postmark / SES) once credentials exist._

---

## 1 · Welcome (immediately after signup)
**Subject:** Welcome to the Career OS, {{firstName}}.
**Preheader:** Here’s where to start.

Hi {{firstName}},

Welcome to Not Cooked Jobs — you’re now a Founding Member of the AI Career Operating System.

Here’s where to start:
1. Upload your resume → {{app_url}}/resume
2. Score it against a target JD → {{app_url}}/ats
3. Open the Copilot and ask it what to work on this week → {{app_url}}/coach

Every Founding Member gets uncapped access + 3× voting weight on the roadmap. Vote and comment here: {{app_url}}/product-roadmap

Questions? Just reply.

— The Not Cooked Jobs team

---

## 2 · Email Verification
**Subject:** Confirm your email for Not Cooked Jobs

Hi {{firstName}}, please confirm your email so we can secure your Career OS account: {{verify_url}}

This link expires in 24 hours.

---

## 3 · Newsletter — The Career Signal (weekly)
**Subject:** {{signal_subject}}
**Preheader:** {{signal_preheader}}

Hi {{firstName}},

One signal this week: {{one_signal}}

Three things that caught our eye:
- {{item_1}}
- {{item_2}}
- {{item_3}}

One tactic you can use before Monday:
{{tactic}}

— The Career Signal

_Unsubscribe: {{unsub_url}}_

---

## 4 · Waitlist Confirmation
**Subject:** You’re on the Founding Member waitlist.

Hi {{firstName}},

You’re on the list. We’re rolling out invites in cohorts — you’ll get yours within {{days}} days.

Want to skip the queue? Refer 3 friends: {{referral_url}}

— The Not Cooked Jobs team

---

## 5 · Beta Invite
**Subject:** Your Founding Member invite is here.

Hi {{firstName}},

Your Founding Member invite is live. Uncapped access to every engine. 3× voting weight on the roadmap.

Claim now → {{claim_url}}

This invite expires in 7 days.

— The Not Cooked Jobs team

---

## 6 · Founding Member — Welcome to the Cohort
**Subject:** Welcome, Founding Member.

{{firstName}},

You’re in. Your Founding Member profile is permanent. Your votes count 3×. Your feedback goes straight to us.

Start here → {{app_url}}
Community → {{community_url}}

Build with us.

— The founders

---

## 7 · Product Update (broadcast)
**Subject:** {{feature_name}} is live.

{{firstName}},

{{feature_name}} shipped this week. Here’s what changes:
{{whats_new}}

See the full update → {{updates_url}}

— The Not Cooked Jobs team

---

## 8 · Interview Reminder
**Subject:** {{company}} interview — rehearsal ready?

Hi {{firstName}},

Your {{company}} interview is on {{when}}.

We’ve preloaded a rehearsal pack:
- 5 behavioral questions tuned for {{role}}
- 3 technical prompts
- Your last 3 story bank entries

Warm up → {{studio_url}}

— Interview Studio

---

## 9 · Career Reminder
**Subject:** Your Career Health slipped this week.

Hi {{firstName}},

Quick nudge: your Career Health dropped {{delta}} points this week — mostly from stalled market awareness.

One 15-min move that fixes most of it:
👉 {{recommended_url}}

— Career OS

---

## 10 · Feedback Request
**Subject:** 90 seconds of your time?

Hi {{firstName}},

You’ve been using Not Cooked Jobs for {{days}} days. If you can spare 90 seconds, would you tell us what’s working and what isn’t? {{feedback_url}}

Founding Members shape the roadmap. This is one of the ways.

— The founders

---

## 11 · NPS
**Subject:** How likely are you to recommend Not Cooked Jobs?

{{firstName}}, on a scale of 0–10, how likely are you to recommend Not Cooked Jobs to a friend or colleague?

👉 {{nps_url}}

— The founders

---

## 12 · Premium Coming Soon
**Subject:** Premium tiers open on {{date}} — you’re locked in.

{{firstName}},

Our premium tiers open on {{date}}. As a Founding Member, you’re already price-locked — forever.

Details → {{pricing_url}}

— The founders

---

## 13 · Ambassadors — You’ve been selected
**Subject:** Welcome to the Founding Ten.

{{firstName}},

You’ve been selected as one of the ten Ambassadors for this quarter. Direct Slack channel is open, early access is unlocked, and your votes now carry 5× weight.

Join the channel → {{slack_url}}
Quarterly founder call → {{cal_url}}

— The founders
