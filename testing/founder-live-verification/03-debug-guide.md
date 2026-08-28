# 03 · Debug Guide — What To Do When A Step Fails

For each step in `01-founder-checklist.md`, this document gives the exact instructions to isolate the failure. Copy the requested evidence into a bug report or paste into the chat and we'll fix.

---

## Step 1 · Setup page didn't render

**Debug:**
1. Open DevTools Console — copy any red errors
2. DevTools Network → filter "Doc" → find `/interview` request → is it 200 or 3xx or 5xx?
3. Verify you're actually signed in — check `notcookedjobs.com/dashboard` in a new tab
4. Hard refresh with `Cmd+Shift+R` (Mac) / `Ctrl+F5` (Windows)

**Component responsible:** `/app/app/(dashboard)/interview/page.jsx` — `SetupPhase` component
**Backend endpoint:** N/A on load
**State to inspect (React DevTools):** `InterviewPage` → `phase === 'setup'`

---

## Step 2 · Start button doesn't move to Welcome

**Debug:**
1. Network tab → look for `POST /api/interview/start` — status code, response body, latency
2. If 401 → session expired, sign in again
3. If 4xx → response body contains the reason (bad input, feature flag, quota)
4. If 5xx → screenshot the response body + timestamp
5. If the request never fires → button onClick is broken; capture console errors

**Component:** `InterviewPage.start()`
**Backend:** `POST /api/interview/start` → `interviewIntelligenceService.startSession()`
**State expected:** `session != null`, `phase === 'welcome'`

---

## Step 3 · Nova doesn't speak the welcome

**Debug:**
1. Check if Chrome tab is muted (speaker icon in the tab title bar)
2. Verify system volume
3. Console → search for `SpeechSynthesis` or `TTS` errors
4. React DevTools → `useNovaVoice` hook → check `canSpeak` (should be true), `isMuted` (should be false)
5. Check the yellow "Voice unsupported" badge — Firefox lacks TTS in some builds

**Component:** `WelcomePhase` `useEffect` that calls `voice.speak(brief)`
**Under the hood:** `browser-provider.js` → `speak()` → `window.speechSynthesis.speak()`
**State expected:** `voice.isSpeaking === true` briefly, then false

---

## Step 4 · Live phase doesn't render

**Debug:**
1. Console errors on `I'm ready` click
2. React DevTools → `phase` should transition `welcome` → `live`
3. Verify `session.questions` array exists and has ≥ 1 item

**Component:** `beginQuestioning()` → sets `phase = 'live'`

---

## Step 5 · Nova doesn't speak Q1

Same debug as Step 3, but the `useEffect` responsible is the one gated on `phase === 'live'` and `activeQid` change.

**Component:** `LivePhase` — `useEffect` around line 155 in the page file (`if (voice.canSpeak && !voice.isMuted) voice.speak(activeQuestionText)`)
**State expected:** `novaSpokenForQid === activeQid`

---

## Step 6 · No permission dialog appears

**This is the most important debug section. Try in this exact order:**

1. **Check address bar mic icon.** After clicking mic, look at the right side of the address bar. If a mic icon appears crossed out → click it → "Always allow" → refresh → tap mic again.
2. **Chrome site settings:** Go to `chrome://settings/content/microphone`. Find `notcookedjobs.com` in the block list. If it's there, remove it. Reload page.
3. **Console error:** Look for `NotAllowedError` or `mic-permission-denied`. If present, RC-1 fix triggered correctly but user has denied — see step 1 above.
4. **DevTools Application → Storage → Cookies:** Look for `__clerk_*` cookies. If missing, sign in again.
5. **Try in a fresh incognito window** — that guarantees no previously-denied permission.

**Component:** `useNovaVoice.startListen()` → calls `navigator.mediaDevices.getUserMedia({ audio: true })` FIRST
**Expected console (if trace log enabled):** `nova_voice_permission_denied` event fires only if user actively blocks.
**State:** `voice.isListening` should flip to `true` right after grant.

---

## Step 7 · Transcript doesn't build OR duplicates OR wipes on pause

**Debug:**
1. React DevTools → `LivePhase` → inspect the `transcript` state and `voice.partial`
2. Speak clearly and slowly. Count words. Watch which state variable updates.
3. Common symptom → transcript duplicates (RC-2 regressed): recorded text triples
4. Common symptom → transcript wipes on pause (RC-3 regressed): earlier sentences vanish
5. Console — look for `SpeechRecognitionError` events
6. If transcript never populates → mic permission may be granted but SR not receiving audio. Check system-level mic (open a voice memo app to verify the mic itself works).

**Component:** `startMic()` → `voice.startListen({ onPartial, onFinal })`
**Correct behaviour:**
- `onPartial` = **no-op** (`_p) => {}`)
- `onFinal(f)` = `setTranscript(f || '')` — overwrite, not append
- Interim text renders from `voice.partial` in italic

---

## Step 8 · Mic doesn't auto-stop on silence

**Debug:**
1. React DevTools → verify `silenceTimerRef` is being set — you may not see it (refs aren't visible), but inspect the effect
2. Speak → stop → wait exactly 3 seconds
3. If it never auto-stops → the silence detection effect isn't reading `voice.partial` changes
4. Workaround while debugging: tap the red mic button manually to stop

**Component:** `LivePhase` — `useEffect` watching `voice.partial + transcript` marker
**Timer:** 2500ms after last partial change
**Guard:** answer must be ≥ 8 chars

---

## Step 9 · Evaluate call fails

**Debug:**
1. Network tab → filter `evaluate` → click the row
2. Headers → verify `POST` method, `Content-Type: application/json`
3. Payload → `{ questionId, answer }` — verify `answer` string is your actual transcript, not empty
4. Response → look for 4xx (bad input), 5xx (server error), or timeout
5. If 4xx with `"error":"..."` — read the message; it's usually feature-flag or quota
6. If 5xx — Emergent LLM may be having issues; retry in 30s

**Backend:** `POST /api/interview/:id/evaluate` → `interviewIntelligenceService.evaluateAnswer()`

---

## Step 10 · Follow-up doesn't fire (or fires when it shouldn't)

**Debug:**
1. Evaluate response payload → check `verdict` field
2. If `verdict === "weak"` or `"needs_improvement"` → follow-up SHOULD fire; check `follow_up_question` is non-empty
3. If verdict is `strong/excellent` but follow-up still fires → likely leftover state (`askedFollowUpFor` is desynced)
4. React DevTools → `askedFollowUpFor` map, `followUp` string state

**Client logic:** `submitAnswer()` 
```
const weak = d.verdict === 'weak' || d.verdict === 'needs_improvement'
const hasFollowUp = !!(d.follow_up_question && d.follow_up_question.trim())
const alreadyAsked = !!askedFollowUpFor[currentPrimary.id]
if (!followUp && weak && hasFollowUp && !alreadyAsked) → set follow-up
```

---

## Step 11 · No auto-advance to Q2

**Debug:**
1. React DevTools → `currentIdx` should increment
2. If evaluate 200 but no advance → the `submitAnswer` after-hook isn't running; check for a JS exception in console
3. Verify `session.questions.length` matches expected count

---

## Step 12 · Interview never completes

**Debug:**
1. Network → `POST /api/interview/<id>/complete` — status + latency
2. If 500 → screenshot response + timestamp
3. If 200 but UI doesn't advance → `finalReport` state never set; console for exceptions

**Component:** `complete()`

---

## Step 13 · Report is missing sections

**Debug:**
1. Network → `/complete` response — open the Response tab, expand the JSON
2. Cross-reference against `02-expected-results.md § Step 13` — list which fields are missing
3. If `dimensions.<field>` is missing → the LLM didn't fill it; retry the interview (LLM variance) OR raise as a prompt bug
4. If entire `dimensions` block missing → schema regression; the `05-interview-sanity.sh` pre-deploy gate should have caught this

---

## Step 14 · Download button missing

**Not a bug.** The Interview PDF export with the new 10-dimension grid is deferred to Phase 9 (see `phase-8-batch-8.1-deferred-features.md` and known-limitations L-16). Mark step 14 N/A.

---

## Step 15 · Dashboard doesn't reflect the session

**Debug:**
1. Network → `GET /api/nova/briefing` may hit cache; force refresh via the Nova refresh button
2. `/api/nova/recommendations` — verify a new reco appears citing your session
3. Wait up to 60s — some engines run asynchronously

**Component:** `TodayWithNova` on `/dashboard` + recommendation engine cache invalidation
