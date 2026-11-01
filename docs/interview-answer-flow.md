# Answering a question and moving on (live interview)

After the first question a candidate could not get to the next one: voice mode had no Submit button at all, and text mode had only a small link. This page explains what the candidate sees now, what was wrong, and how it is tested. Video mode is different from the other two (it is a conversation with nothing to press) and has its own section further down: [Video mode is a conversation](#video-mode-is-a-conversation). When the interviewer has a live picture the interview is shown as a full-screen call, described in [The call screen](#the-call-screen-live-interviewer).

## What the candidate sees

**Text mode.** A four-line answer box with a large **Submit answer** button directly under it. Enter submits, Shift+Enter starts a new line, Ctrl/Cmd+Enter also submits.

**Voice mode.** The words appear on screen as they are spoken. Two buttons sit right under them: **Stop mic** (or *Answer by voice* / *Add more by voice* when the mic is off) and **Done — submit answer**. When the candidate stops talking, a countdown appears ("Submitting in 3s. Keep talking to add more."). If they speak again the full pause starts over, so nobody is cut off while thinking. The pause is four seconds.

**Video mode.** No Record button, no Submit button, no countdown. The interviewer asks, the microphone opens by itself, the words appear as live captions, and the interviewer replies when the candidate pauses. See below.

**Text and voice mode.** The candidate can switch between voice and typing at any time without losing what they said. The answer box, Submit and the mic button are all on screen without scrolling, down to a 1280 x 650 window. While the report is being built the last question stays on screen instead of going blank.

## What was wrong

1. Voice mode had no Submit button. It relied on "pause for 2.5 seconds", and that timer lived inside a React effect that also depended on the page's submit function. The live microphone meter re-renders the page about ten times a second, so the effect was torn down and re-armed again and again and the timer practically never fired.
2. Text mode showed a one-line input and a tiny link, hidden whenever the mic was on.
3. The control bar sat below the fold (the page container hides overflow), so on a laptop it was not visible.
4. Submitting used only the finalised words, so the last sentence the recogniser was still working on was dropped.
5. A late result from a mic that had just been stopped could refill the next question's box.
6. A server reply without a next question was read as "the interview is over", and the page went blank while the report was generated.

## How it works now

All the rules live in `lib/interview/answer-flow.js` as plain functions with no React in them, so they can be tested in plain node:

- `createSilenceSubmitter` is a small timer that lives outside React's render cycle. Touching it again with the same text (which is what a re-render looks like) changes nothing, so renders can no longer cancel or postpone the deadline. New speech pushes the deadline back by a full pause. It fires at most once per question.
- `composeDraft` joins the finalised and in-progress words, so nothing is dropped on submit.
- `answerControls` decides the Submit label, whether Submit is allowed and the helper hint in one place, so the box, the mic and the button can never disagree.
- `interpretTurn` decides what to do with the server's reply: show the next question, finish the interview, or re-read the session from the server and carry on. One bad reply no longer ends an interview.
- A "Question not found" reply means the page's copy is stale: the page refreshes the question, keeps the candidate's draft, and one more Submit works.

## Video mode is a conversation

The complaint: *"Isn't the video avatar incorporated? Why is there a Record and a Submit-answer button in Video? Video is a complete interactive session with the interviewer."* It was a fair one. Video mode used to show the voice-mode controls (Answer by voice, Stop mic, a big round mic button, Submit answer, a "Submitting in 4s" countdown and the line "Recording. Press Submit when you are done") with a camera tile next to them: a recorder with a camera bolted on. Now there is nothing to record and nothing to submit.

### What the candidate sees

1. The interviewer asks the question aloud. The status line under their face says "Amara O. is asking…" (or the default interviewer's name). The microphone stays closed, so it never transcribes the interviewer.
2. About half a second after the interviewer finishes, the microphone opens by itself and the status says "Your turn — I'm listening".
3. As the candidate talks, live captions appear under the question and the status says "Hearing you…". After six quiet seconds it says "Take your time…", after thirty "Still with me?".
4. When the candidate has been quiet long enough for the answer to sound finished (next table), the page sends it by itself and the status says "Thinking…".
5. The interviewer speaks the next question or follow-up, and it repeats until the last answer, "Wrapping up…" and the report.

Still on screen: the question, the status line, the captions, a round status mark in the bottom bar (it shows whose turn it is and is not a button), a small red REC dot (recording is on), the camera tile and camera/microphone toggles, **Pause / Resume**, **End interview**, a small **Repeat the question** link under the captions, and a small keyboard icon (**Type instead**). Gone: Answer by voice, Add more by voice, Stop mic, the big mic button, Submit answer, "Submitting in Ns" and every "press Submit" sentence.

### When does an answer count as finished?

`lib/interview/conversation-turns.js` (`endOfTurnPlan`) decides, from the words themselves, how long a pause has to be. Cutting someone off mid-thought is far worse than answering a moment late, so the wait adapts:

| What was said last | Wait before sending |
|---|---|
| A finished sentence | 2.3 s |
| A sentence that sounds unfinished: ends on "and", "the", "because", "um", a comma or "…", or a very short lead-in such as "I think" | 4.0 s |
| "Let me think…", "give me a second", "good question" at the end of an otherwise real answer | 6.0 s |
| A long answer (40+ words) that ended with a full stop | 1.8 s |
| Only "um" / "uh" / "the" / "and so", or only "let me think" | not sent: there is no answer yet |

The wait is never below 1.8 s or above 6 s. (With a live interviewer the whole table is shortened, see [The call screen](#the-call-screen-live-interviewer): a person on a video call answers sooner than a voice assistant does.) "No." and "Yes." are real answers (two characters are enough here; voice mode keeps its eight). New words push the deadline back by a full pause. The transcript is sent as spoken, fillers included, because the report's filler count reads it. Ctrl/Cmd+Enter sends straight away for someone who does not want to wait; nothing on screen asks for it.

### The microphone opens and comes back by itself

`nextMicAction` decides, the page only carries it out:

- It opens 0.5 s after the interviewer stops talking (3.5 s after the question appears if the interviewer was never heard speaking, for example when muted).
- It never opens while the interviewer talks, while an answer is being sent or waiting to be sent again, while paused, or while a Simli avatar is still connecting. If the interviewer starts talking while it is open (Repeat the question), it closes first.
- When the browser stops the recogniser, the page brings it back 0.6 s later **and carries the words so far over** (a new recogniser starts with an empty buffer, so without this the next sentence would replace the earlier ones). Up to six times per question; planned stops (Pause, Repeat, typing, sending) do not count.
- After the sixth the status says "I cannot hear you right now" and one button appears, **Try the microphone again**; typing is always available too.
- The pause timer does not depend on the recogniser: if the microphone drops out while an answer is waiting, the answer is still sent.
- If the browser never says the interviewer has finished speaking (a known speech-synthesis quirk), the page stops waiting after 15 s (longer for a long question, at most 90 s) so the microphone can still open. A microphone that never reports back is retried after 6 s.

### When something goes wrong

| What happens | What the candidate sees | What the page does |
|---|---|---|
| A send fails (network, server) | "Trying again…" | Sends again by itself after 2.5 s, then 5 s. After the third failure: "I could not send that" and one button, **Try sending again**. The words stay on screen and the microphone does not reopen over them. |
| The server says the question is no longer current | "I picked the interview back up at the current question." | Re-reads the session, drops the old words (nobody is there to press Submit), the interviewer asks the current question again, the microphone reopens. |
| The browser cannot listen at all, or the microphone is blocked | "Type your answer. Voice is not available here…" | A typing box **with a Submit button** (typing has no natural end), plus the usual microphone help. "Back to voice" stays off until voice works. |
| The candidate chooses **Type instead** | "Typing instead of speaking" | Closes the microphone and shows the typing box with Submit. **Back to voice** reopens the microphone by itself. |

Voice mode and text mode are untouched by any of this: the video rules apply only when the interview is in video mode and the candidate is not typing. Their buttons, countdown and four-second pause are exactly as described above.

### The call screen (live interviewer)

When the interviewer has a live picture (`avatar.available`, a connected `simli` session) the page does not use the layout above at all: `packages/ui/interview/AvatarCall.jsx` takes over the whole window. Everything about what is written on it is decided by two plain functions in `lib/interview/conversation-turns.js`, so it is tested in plain node (`tests/interview/conversation-turns.mjs`) and again in a real browser (`tests/e2e/interview-live-call.spec.js`).

- **The picture fills the window.** The interviewer's video is a 16:9 picture shown with `object-fit: cover`; the candidate's own camera is a small tile in the top right corner (smaller again on a phone held sideways). The page behind is locked, keyboard focus stays inside the call and goes back to where it was afterwards.
- **The question is asked, not shown.** `questionTextVisible()` is true only with captions on (a button, remembered in this browser), with the interviewer muted, or when the question could not be spoken. In every other case no question text is on the screen.
- **What is written, and when.** `callStatus()` returns a label for every state but marks it visible only when the candidate needs to know something: "Wrapping up…", "Paused", "I could not send that", "I cannot hear you right now", "Type your answer", "Trying again…", "Take your time…" after six quiet seconds, "Still with me?" after thirty, and "One moment…" only while a typed answer is going out. The others ("Amara O. is speaking", "Listening", "Your turn") are announced to screen readers only. The words "thinking", "avatar" and "AI" are never produced; a test walks more than twenty thousand state combinations to make sure.
- **Turn order and timing.** The microphone is closed while the interviewer talks and opens 0.5 s after they finish. The pause that ends an answer uses the **quick** profile: finished sentence 1.7 s, unfinished 3.2 s, long answer 1.3 s, never below 1.3 s, and "let me think" still waits the full 6 s (the plain profile above is 2.3, 4.0, 1.8, 1.8 and 6.0). "Nothing to send" still never sends. As soon as the answer is sent the interviewer says a short "mm-hm, thank you"; if the next question is not ready 3.5 s later they say "give me a moment" (once per question, never twice in a row, never over the question). The next question follows the "mm-hm" at least 0.3 s later, so the two never overlap. Pressing Repeat, muting, pausing or answering by typing cuts whatever is playing at once.
- **If the picture or the sound fails.** A picture that cannot connect hands the interview back to the normal layout and voice (one plain notice, no mention of what failed). A browser that refuses the sound shows one button, "Tap to hear your interviewer", and meanwhile writes the question on the screen so it can be read; tapping the button starts the sound and says the question again out loud. A question that could not be turned into speech is written on the screen.
- **A question that was not heard is asked again.** Pause or mute in the middle of a question cuts the sound off at once; Resume or unmute says the question again from the start (a question heard to the end is left alone, and a question that arrived while muted or paused is simply said when the candidate is back, once). Repeat is switched off while the interviewer is muted or the call is paused, because a muted voice cannot be asked to speak. The long timers that guard against a voice that never finishes are sized for a long greeting and first question (two minutes), so a normal welcome is never cut off.
- **Controls** (all round, 44 px): repeat the question, captions, mute the interviewer, type instead (a box with a Submit button appears above the controls; Enter, Ctrl+Enter and Cmd+Enter each send the typed answer exactly once), pause (a pause screen with Resume and End), and end. Ending with nothing answered and no words in progress just leaves: the microphone and camera are released and the set-up screen is back, because there is no report to build from nothing. Ending with words half-said, half-typed or on their way, or after answers, asks once, "End the interview now?", and goes away by itself after eight seconds; confirming with nothing answered still just leaves, and a reply to an answer that was still being checked changes nothing afterwards. There is no microphone switch on the call: Pause is what turns the microphone off, since a switch that silenced only the recording but not the listening would be worse than none.

### Limits worth knowing

- **Half-duplex.** The microphone is closed while the interviewer talks, so the candidate cannot interrupt them mid-question. That is deliberate: with the microphone open the recogniser would transcribe the interviewer through the speakers.
- **A real microphone and recogniser are not covered by the browser tests** (they use a fake one). How well Chrome, Safari or a phone hear a real voice, and how the in-house or Simli face looks while speaking, has to be tried by a person on a real device once.
- If a recogniser's final text differs from its last interim words (different case or punctuation), the same words can show twice in the captions. Voice mode has the same quirk; it is unchanged.
- In voice mode, **Add more by voice** replaces the earlier words instead of appending to them. Also unchanged. Video mode does not have the problem because it carries the earlier words over.

## Tests

| Command | What it checks |
|---|---|
| `npm run test:answer-flow` | 89 checks of the rules above in plain node, using a fake clock. One of them is the exact bug: repeated re-renders must not cancel or postpone the auto-submit. The newest ones cover a pause that is a function of the words (video mode) instead of a fixed number: a function that throws or returns nonsense can delay an answer but never swallow it. |
| `npm run test:conversation-turns` | 513 checks of the video-conversation and call-screen rules in plain node: the adaptive pause (finished sentence, unfinished sentence, "let me think", long answer, "um", "No."), which controls exist in text, voice and video mode, every status line (and a guard that none of them ever tells the candidate to press a button), when the microphone opens or comes back, the wait between retries after a failed send, and the real pause timer driven by these rules on a fake clock. |
| `npm run test:e2e:interview-answer-submit` | 9 checks in a real Chromium browser against the real interview page, with every API call mocked and a fake speech recogniser: text mode through every question, voice auto-submit with the countdown on every question, Submit while still listening, speaking again during the countdown, switching to typing while the mic is on, a reply with no next question, a stale question id, the report-building screen, and a double submit during a slow evaluation. |
| `npm run test:e2e:interview-live-call` | 29 checks in a real Chromium browser of the full-screen call, with the picture service replaced by a stand-in (`scripts/e2e/stubs/simli-client.js`, `E2E_FAKE_SIMLI=1`) that shows a still portrait photo taken from this repository's own reference pictures and records every piece of sound the page sends it. The photo is only there so a screenshot shows a real face framed on the screen; it is **not** what the live interviewer looks like. What is checked: the picture fills laptop, big-screen, tablet and phone windows, nothing in the call is wider than the window, no question text or "thinking" wording anywhere (text, labels, tooltips), the honest line on the welcome screen only, the order and pacing of "mm-hm", "give me a moment" and the question, the quick pause, interrupting, captions, mute, tap-to-hear, typing, pause and end, a whole short interview with the goodbye, and the fall-back to the normal voice. The newest ones cover a question that was cut off by pause or mute (asked again once, never twice), a very long greeting that must not be cut at the two-minute guard, no microphone switch on the call, Enter / Ctrl+Enter / Cmd+Enter each sending a typed answer once, and leaving the call with words half-said or while an answer is still being checked. Set `E2E_SCREENSHOT_DIR` to also save pictures of each state. |
| `npm run test:e2e:interview-video-conversation` | 17 checks in a real Chromium browser against the real interview page in **video mode**, with every API call mocked and a fake speech recogniser and synthesiser that the test controls: no Record, Submit or countdown anywhere; the status line through asking, your turn, hearing you, thinking and wrapping up; the microphone closed while the interviewer talks and open by itself afterwards; live captions; a whole four-question interview and its report without one click; the adaptive pause ("um" and "let me think" never sent, an unfinished sentence waits longer, "No." is sent, Ctrl+Enter sends at once); the recogniser dropping out (restarted silently, or by the page with the earlier words kept, or while an answer is waiting); a microphone that will not come back (button, then works); a failed send (retries by itself, then one button); a stale question id; Repeat the question; Pause and Resume; Type instead and Back to voice; a browser that cannot listen and a blocked microphone (typing box with Submit, on screen); speech that never finishes; and the in-house face. |

The browser tests need a page that renders without signing in. `scripts/e2e/stubbed-auth-harness.sh` gets one safely: it copies the app to a temporary folder, swaps Clerk for the stubs in `scripts/e2e/stubs/` **inside that copy only**, starts a dev server on 127.0.0.1, runs the spec, then stops the server and deletes the copy. There is deliberately no "skip login" switch in the real `next.config.js` or middleware, and the script refuses to run when `RENDER` or `NODE_ENV=production` is set.

## What these tests cannot prove

The browser tests use a fake speech recogniser, so they prove the page logic and the layout, not how well a real microphone and the browser's recogniser understand a real voice. That needs a person trying it once on the live site. For video mode the one-time hand check is: start a video interview in Chrome on a laptop, answer two questions only by talking (watch that the microphone opens by itself, the captions follow, and the interviewer replies after a pause), say "um, let me think" once and confirm nothing is sent, then press Repeat the question and Pause/Resume. The same on a phone if candidates will use one. See "Limits worth knowing" above for what is deliberately not covered (interrupting the interviewer, the Simli face).

One test-harness detail worth knowing: `window.speechSynthesis` is a read-only property in Chromium, so a fake assigned to it with `=` is silently ignored and the page keeps talking to the browser's real, voiceless synthesiser. The video spec installs its fake with `Object.defineProperty`, so its interviewer really takes time to speak. The older `interview-answer-submit.spec.js` still assigns it directly, so there each attempt to speak a question fails quietly instead; its checks do not depend on the speech, and it is left as it was.
