# 01 · Founder Acceptance Checklist — Voice Interview

**Environment:** Production — https://notcookedjobs.com/interview
**Browser:** Chrome Desktop (latest) — this is the reference browser. Repeat on iPhone Safari + Android Chrome after this pass.
**Time needed:** ~10 minutes.
**Prerequisite:** Redeploy preview → production first (fixes RC-1..RC-6 must be live).

> Work top-to-bottom. Mark each step ✅ PASS or ❌ FAIL. If FAIL, jump to `03-debug-guide.md` for the exact debug instructions for that step.

---

## Pre-Flight

- [ ] Open a **fresh incognito window** in Chrome (prevents stale sessions/permissions from interfering)
- [ ] Open DevTools (`Cmd+Opt+I` on Mac, `Ctrl+Shift+I` on Windows) → **Console** tab and **Network** tab both visible
- [ ] In DevTools Network tab: check "Preserve log" so we don't lose requests across navigations
- [ ] Ensure real headphones or speakers are on (you need to HEAR Nova)
- [ ] Ensure the built-in mic is not muted at the OS level

---

## Step 1 · Open the Interview Page

**Do:** Sign in → navigate to https://notcookedjobs.com/interview

**Expect:** The Setup phase renders with 4 interview-type chips (Behavioral, Technical, HR, Scenario), a role + company input, difficulty + questions selects, a big purple **Start voice interview** button, a small **Use text instead** link, and a **Voice ready** (green) or **Voice unsupported** (yellow) badge in the top-right.

**Success:** No console errors. Badge reads "Voice ready". No visible textbox anywhere.

**Evidence if fail:** Console errors + screenshot + Network tab log.

☐ PASS ☐ FAIL

---

## Step 2 · Configure & Start

**Do:** Type role = `Customer Success Manager`, company = `Slack`. Keep type = Behavioral, difficulty = Medium, questions = 3. Click **Start voice interview**.

**Expect:** A loading spinner briefly appears, then the **Welcome phase** renders with a large glowing Nova avatar, an "I'm ready — begin" purple button, and a stats grid showing Interview type · Difficulty · Questions · Duration · your Role & Company.

**Success:** Welcome phase renders in ≤ 15 seconds. Console shows no red errors.

**Evidence if fail:** Network tab → check `POST /api/interview/start` (should be 200). Console → grab any 4xx/5xx traceback.

☐ PASS ☐ FAIL

---

## Step 3 · Nova Welcomes You (spoken)

**Do:** Watch/listen when the Welcome phase appears. Nova should start speaking automatically within ~1 second.

**Expect:** You HEAR a voice speaking a welcome brief like: "Hello, I'm Nova, your interview coach. This is a behavioral interview for a Customer Success Manager role at Slack. Difficulty is medium. We will cover 3 questions and it should take about 9 minutes. When you are ready, tap I'm ready and we will begin."

**Success:** You hear the welcome. The Nova avatar has a pulsing waveform ring while speaking. Words end at approximately the expected duration.

**Evidence if fail:** Console → search for `SpeechSynthesis` errors. Verify Chrome tab is not muted (speaker icon in tab). System volume up.

☐ PASS ☐ FAIL

---

## Step 4 · Click "I'm Ready — Begin"

**Do:** Click the purple **I'm ready — begin** button.

**Expect:** UI transitions to the Live phase. You see the Nova avatar centered, a progress bar reading `Q 1 / 3`, the question text as flowing text (NOT inside a boxed field), and a large purple mic button at the bottom.

**Success:** No textbox, no big textarea, no "YOUR ANSWER" bordered panel. Just avatar + question + mic.

☐ PASS ☐ FAIL

---

## Step 5 · Nova Asks Question 1 (spoken)

**Do:** Wait a moment. Nova should read the first question aloud automatically.

**Expect:** You HEAR Nova asking a behavioral question relevant to Customer Success Manager. Text of the question is visible on screen matching what she says.

**Success:** Text and voice match. Waveform ring visible around avatar while speaking. `Nova is asking…` micro-label under the avatar.

**Evidence if fail:** See `03-debug-guide.md` §Step 5.

☐ PASS ☐ FAIL

---

## Step 6 · Microphone Permission Prompt

**Do:** After Nova finishes speaking (2-3s pause), the mic should auto-start OR you tap the big purple mic button.

**Expect:** **Chrome pops up a permission dialog:** "notcookedjobs.com wants to use your microphone" with **Allow** / **Block** buttons.

**Success:** Dialog appears exactly once per browser origin per profile. Click **Allow**.

**Evidence if fail:** Check the mic icon in the address bar (right side of the URL). If it's crossed out, click it → "Always allow". If no dialog appears at all, see `03-debug-guide.md` §Step 6.

☐ PASS ☐ FAIL

---

## Step 7 · Recording Begins & Live Transcript Builds

**Do:** Start speaking a real answer. Suggested: *"In my last role I saved a Fortune 500 client from churning by rebuilding their onboarding with three solutions engineers. Net Retention Revenue moved from 82 percent to 118 percent over six weeks. I ran weekly executive briefings and coordinated with product, sales, and engineering."*

**Expect:**
1. The mic button turns red with a **Stop** icon and glows
2. Micro-label under Nova reads `Listening…`
3. An 8-bar animated waveform appears below the avatar
4. Your words appear as **flowing text** below the question — no border, no box
5. Current word-being-said appears in italic gray (interim result), then locks in as regular text when finalized

**Success:** Transcript grows in real time. Words appear within ~1s of you saying them. Transcript is NOT wiped when you pause between sentences.

**Evidence if fail:** See `03-debug-guide.md` §Step 7.

☐ PASS ☐ FAIL

---

## Step 8 · Silence Auto-Stops Recording

**Do:** Finish your answer, then STOP TALKING. Do nothing for ~3 seconds.

**Expect:**
1. After 2.5s of silence, the mic automatically stops (red button turns back to purple)
2. Micro-label changes to `Thinking…`
3. `Nova is evaluating…` shows briefly at the bottom

**Success:** No button click needed. Auto-submit fires. Transcript stays visible during evaluation.

**Evidence if fail:** See `03-debug-guide.md` §Step 8.

☐ PASS ☐ FAIL

---

## Step 9 · Nova Evaluates Silently

**Do:** Wait 5-15 seconds while Nova evaluates.

**Expect:** No visible score, no per-question feedback. Loading UI is minimal (`Thinking…` label + `Nova is evaluating…` status). This is by design — evaluation is silent; feedback comes at the end.

**Success:** Backend call in Network tab: `POST /api/interview/{sessionId}/evaluate` returns 200 within ~15s.

**Evidence if fail:** Network tab → find the evaluate call. Check status code, response payload, latency.

☐ PASS ☐ FAIL

---

## Step 10 · Follow-Up Question (Conditional)

**Do:** Nothing — Nova decides.

**Expect (if your answer was weak/thin):** Progress bar changes to `Q 1 / 3 · follow-up`. Nova speaks a follow-up like "Can you explain that in more detail?" or "What was the business impact?". Only ONE follow-up per primary question.

**Expect (if your answer was strong):** No follow-up. Directly advances to Q2.

**To verify follow-up works:** Optionally do Q2 with a deliberately thin answer like "I did some stuff at work" → follow-up SHOULD fire.

**Success:** Follow-up fires when appropriate; no infinite loop; max 1 per primary question.

☐ PASS ☐ FAIL

---

## Step 11 · Auto-Advance to Q2

**Do:** Nothing — Nova auto-advances.

**Expect:** Progress bar updates to `Q 2 / 3`. Nova speaks the second question aloud automatically. Mic auto-starts after she finishes.

**Success:** No manual navigation. No page refresh. Q2 arrives within ~2s of finishing Q1 evaluation.

☐ PASS ☐ FAIL

---

## Step 12 · Complete All 3 Questions

**Do:** Answer Q2 and Q3 with real, substantive replies (30-90 seconds each).

**Expect:** Same flow as Q1 for each. After Q3 auto-submits, Nova says: *"That is a wrap. Your interview readiness is [X] percent. Let us review together."*

**Success:** All 3 answered by voice, no text input used, no manual buttons except optional Replay/Mute/End.

☐ PASS ☐ FAIL

---

## Step 13 · Final Report Renders

**Do:** Wait for the report page after Q3 completes (up to ~30s).

**Expect:** A full report card containing:
- Readiness score dial (a ring chart with your %)
- Verdict paragraph
- Practice time recommendation (e.g., ~90 min)
- WPM + filler count metrics
- **10 coaching dimensions in a grid:** Communication · Vocabulary · Response Structure · STAR · Leadership · Business Impact · Confidence · Speaking Pace · Filler Words · Overall Readiness
- Strengths list (3 items)
- Areas to Improve list (3 items)
- Coaching Plan (3 items with area/why/action)
- Recommended next session (type + difficulty + focus areas)
- Confidence booster italic quote
- **Start another interview** + **Session history** buttons

**Success:** Every one of the 10 dimensions has a numeric score. No missing sections.

**Evidence if fail:** Network tab → find `POST /api/interview/{sessionId}/complete` → inspect the JSON response for missing fields.

☐ PASS ☐ FAIL

---

## Step 14 · Download Report (if button visible)

**Do:** If a Download button is visible on the report, click it.

**Expect:** A PDF or DOCX file downloads.

**Success:** File opens cleanly in Preview/Adobe/Word. Contains all 10 dimensions + strengths/gaps/coaching-plan.

**Note:** Interview PDF export with the new 10-dimension grid is on the deferred list (L-16 in known limitations). If no Download button is present, mark this step **Not Applicable — deferred to Phase 9**.

☐ PASS ☐ N/A ☐ FAIL

---

## Step 15 · Career Readiness Update

**Do:** Navigate to `/dashboard` (or the Today with Nova surface).

**Expect:** Career Readiness / progress metric reflects your new session — either an updated readiness percentage OR a fresh recommendation citing your interview.

**Success:** Dashboard picks up the just-completed interview. New reco card appears.

**Evidence if fail:** Network tab → `GET /api/nova/briefing` and `GET /api/nova/recommendations` should return updated data. Check the `updated_at` timestamps.

☐ PASS ☐ FAIL

---

## Final Tally

- Passed: ___ / 15
- Failed: ___ / 15
- N/A: ___ / 15

---

## Repeat On Real Devices

After Chrome Desktop passes, repeat the essentials (Steps 1, 6, 7, 8, 12, 13) on:
- [ ] iPhone Safari (real device, real mic)
- [ ] Android Chrome (real device, real mic)
- [ ] Edge Desktop (optional — should mirror Chrome)
- [ ] Firefox Desktop → **expected to show a fallback message** because Firefox lacks Web Speech STT (that's OK; text mode should be offered)

---

If all 15 steps PASS on Chrome Desktop AND essentials PASS on iPhone Safari + Android Chrome → **Voice Interview is production-ready**. Sign `06-signoff.md`.
