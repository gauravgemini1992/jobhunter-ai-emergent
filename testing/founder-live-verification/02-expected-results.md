# 02 · Expected Results — What Success Looks Like

This document mirrors `01-founder-checklist.md` step-by-step, with **the exact UI/UX and network activity** you should observe when everything is working.

---

## Step 1 · Setup Phase Rendered

**Visual expectations:**
- 4 interview-type chips (Behavioral is pre-selected, purple border)
- 2 text inputs (Role, Company)
- 2 selects (Difficulty = Medium default, Questions = 5 default)
- 1 large purple button: **Start voice interview**
- 1 small text link: **Use text instead**
- Top-right: **Voice ready** badge (green) OR **Voice unsupported** (yellow, only in Firefox)

**Network:** No API calls yet on page load beyond auth cookies + static asset fetches.

**Console:** Should be clean. A single React DevTools message or hydration warning is fine — no red errors.

---

## Step 2 · Session Creation

**Network expectation:**

```
POST /api/interview/start   → 200 (5–15s)
Request body: { type, targetRole, targetCompany, difficulty, questionCount }
Response body shape:
{
  id: "<uuid>",
  type: "behavioral",
  target_role: "Customer Success Manager",
  target_company: "Slack",
  difficulty: "medium",
  questions: [ { id, question, category, difficulty }, ... ]  // length = 3
}
```

**Visual:** Setup phase fades out → Welcome phase fades in.

---

## Step 3 · Nova Speaks Welcome

**Audio:** Female-ish TTS voice (varies by OS). Duration ~10–15 seconds for the welcome brief.

**Visual:** Nova avatar (~96px) has a pulsing purple ring animation while speaking. Micro-label under the avatar reads `Nova · Interview brief`.

**Under the hood:** `window.speechSynthesis.speak(utterance)` fires. `voice.isSpeaking` = true in React DevTools while speaking.

---

## Step 4 · Enter Live Phase

**Visual:**
- Slim progress bar at the top: `Q 1 / 3` badge on the left, filled gradient bar, mute button on the right
- Centered: Nova avatar (large)
- Below avatar: subtle micro-label (`Nova asks` or `Nova is asking…`)
- Below that: question text as ~20px flowing text, max-width 2xl (roughly two lines)
- Below the question: a **min-height region** for the transcript — starts empty
- Bottom sticky bar: large mic button (16×16) + status text + 3 icon buttons (Replay · Type instead · End interview)

**Explicitly NOT present:** No bordered "YOUR ANSWER" card. No large textarea. No Submit button in voice mode.

---

## Step 5 · Nova Asks Q1

**Audio + Visual:**
- Nova speaks the question. Text visible on screen matches audio.
- Waveform ring animates around the avatar.
- Progress bar reflects `Q 1 / 3`.

---

## Step 6 · Microphone Permission

**Browser behaviour (Chrome/Edge):**
1. `useNovaVoice.startListen()` calls `navigator.mediaDevices.getUserMedia({ audio: true })`
2. Chrome displays the permission dialog at the top of the tab
3. On Allow, Chrome stores the grant per-origin

**Address bar:** After granting, a mic icon appears in the address bar (right of URL). Clicking it shows current permission status.

**If already granted from a previous session:** The dialog will NOT appear — recording begins immediately. That's expected.

---

## Step 7 · Live Transcript

**Visual pattern while listening:**
```
<Nova avatar with red-pulsing ring>

Micro-label: Listening…

Question: Can you describe a time when you...

Transcript: In my last role I saved a Fortune 500 client from churning
            <italic gray> by rebuilding their onboarding with</italic>

<waveform bars, 8 of them, oscillating>

Mic button: RED with Stop icon
Status text: Recording — pause when done, I'll take it from there.
```

**Key correctness signals:**
- Text does NOT duplicate when you finish a sentence (RC-2 fix)
- Text does NOT wipe when you pause mid-sentence (RC-3 fix)
- Interim (italic gray) text morphs into locked-in text smoothly

---

## Step 8 · Auto-Submit on Silence

**Sequence over ~3 seconds of silence:**
1. Last spoken word finalized
2. 2.5s timer starts
3. Timer fires → `stopMic()` called → red button turns purple
4. `setTimeout(() => submitAnswer(), 250)` 
5. Fetch `POST /api/interview/{id}/evaluate` begins
6. Status text switches to `Nova is evaluating…`
7. Micro-label under avatar: `Thinking…`

**Console:** In dev mode you may see events fired: `nova_voice_started`, `nova_voice_completed`.

---

## Step 9 · Evaluate Call

**Network expectation:**
```
POST /api/interview/<sessionId>/evaluate   → 200 (5–15s)
Request body: { questionId, answer }
Response body shape:
{
  overall_score: 0–100,
  verdict: "weak"|"needs_improvement"|"strong"|"excellent",
  star_breakdown: { situation, task, action, result },
  strengths: [strings],
  improvements: [strings],
  follow_up_question: string,
  improved_answer_outline: string,
  dimensions: { ... }
}
```

---

## Step 10 · Follow-Up Behaviour

**When verdict is `weak` or `needs_improvement` AND `follow_up_question` is non-empty AND we haven't already asked a follow-up for this primary question:**
- Progress bar updates to `Q 1 / 3 · follow-up`
- Nova speaks the follow-up question aloud
- After Nova stops → mic auto-starts again (permission already granted so no dialog)

**When verdict is strong/excellent or follow-up already asked:**
- Direct advance to next primary question
- Progress bar updates to `Q 2 / 3`

**Guard:** Only ONE follow-up per primary question (state key `askedFollowUpFor[qid] = true`).

---

## Step 11 · Auto-Advance

**No user action required.** `currentIdx` state increments, `activeQuestionText` updates, `useEffect` speaks the new question, mic auto-starts again after Nova finishes.

---

## Step 12 · All Questions Complete

**After the last submit:**
- `submitAnswer` sees `currentIdx + 1 >= session.questions.length` and no follow-up pending
- Calls `complete()` → `POST /api/interview/{id}/complete`
- Nova speaks the closing line: `"That is a wrap. Your interview readiness is [X] percent. Let us review together."`
- UI transitions from Live phase to Report phase

---

## Step 13 · Final Report Card

**Network expectation:**
```
POST /api/interview/<sessionId>/complete   → 200 (10–30s)
Response body shape:
{
  session_id,
  readiness_score: 0–100,
  readiness_tier: "excellent"|"strong"|"good"|"needs_practice"|"weak",
  verdict: "...",
  dimensions: {
    communication: { score, comment },
    vocabulary: { score, comment },
    response_structure: { score, comment },
    star: { score, comment },
    leadership: { score, comment },
    business_impact: { score, comment },
    confidence: { score, comment }
  },
  estimated_practice_minutes: integer,
  top_strengths: [strings],
  top_gaps: [strings],
  coaching_plan: [ { area, why, action, resource_hint } ],
  next_session_recommendation: { type, focus_areas, difficulty },
  confidence_booster: "..."
}
```

**Visual:** Full report card with readiness dial, 10-tile dimension grid, strengths/gaps split, coaching plan, next session, italic confidence booster, action buttons at the bottom.

---

## Step 14 · Download (currently N/A)

Interview PDF export with the new 10-dimension grid is scheduled for Phase 9. No Download button visible on the report page is expected.

---

## Step 15 · Dashboard Reflects New Session

**Network on `/dashboard`:**
```
GET /api/nova/briefing         → 200 (may hit cache)
GET /api/nova/recommendations  → 200
GET /api/nova/timeline         → 200
```

**Visual:** Today with Nova hero either shows an updated Interview Readiness metric OR surfaces a recommendation that references your completed session ("Great practice run — let's polish that leadership answer").
