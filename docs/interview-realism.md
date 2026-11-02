# Video interview realism: findings and changes

Scope: tasks #71 (voice clarity, tighter lip-sync), #72 (quicker thinking phase), #73 (human presence, professional feel).
Written during the work; sections 1 to 6 are the audit, 7 onwards is what changed. Sandbox only.

## 1. What production actually does (measured)

Source: Render request and application logs for the live service, read-only, one real session on 2026-11-01 between
17:40 and 17:44 UTC (6 turns, Chrome on macOS). The tester mostly declined or answered off topic, so answers were short
and the interview took the `next_question` path every time; real answers will be longer. No answer text, user ids or
addresses are copied here.

| Turn | `eval_ms` (scoring LLM) | `turn_ms` (analysis + next question) | `/evaluate` response time |
|---|---|---|---|
| 1 (follow-up) | 4.9 s | 1.9 s | about 4.9 s |
| 2 | 5.1 s | 7.4 s | 7.8 s |
| 3 | 4.9 s | 8.5 s | 8.9 s |
| 4 | 3.8 s | 7.0 s | 7.4 s |
| 5 | 5.1 s | 7.6 s | 8.1 s |
| 6 (interview complete) | 4.1 s | 1.7 s | 4.5 s |

Findings from those lines:

1. **The slow part is `turn_ms`, not scoring.** Every `next_question` turn made three serial model calls: the answer
   analysis (about 1.5 to 2.4 s), then the question writer (2.3 to 3.9 s) which was **rejected by the deterministic checker
   on the first attempt in 4 of 4 turns** (`question rejected by the checker (attempt 1): category_drift:block`), then the
   writer again (2.6 to 2.7 s). The scoring call (`interview_evaluation`, 3.8 to 5.1 s) runs in parallel and was never the
   longest leg on those turns.
2. **From the candidate's point of view** (turn 2, reconstructed from request times): answer submitted at t = 0, the
   `/evaluate` response arrives at 7.8 s, the first part of the next question's audio is ready 1.4 s later (9.3 s). Add the
   end-of-turn wait (1.7 s for a finished-sounding answer, 3.2 s otherwise) and the candidate hears the first word of the next
   question about **11 s after they stop talking**.
3. **What fills that gap today:** an acknowledgement that is 2.05 to 2.45 s of audio ("Mm-hm, thank you." style) at t = 0,
   then a spoken "bridge" at t = 3.5 s (1.25 to 1.75 s of audio) whose wording asks the candidate to wait, then silence. The
   bridge lines, the closing lines ("give me a moment") and a few labels in the call UI are where the "please wait" feeling
   comes from (section 2).
4. **Avatar session:** `connect_ms` 5.3 s, `first_speech_ms` 9.4 s. (An earlier version of this note called that the greeting. It
   was not: it was the quick "mm-hm" after the candidate's first answer. The greeting and the first question were never asked
   for in that session, see section 14.) Video 1366x768, 1 audio and 1 video track, no blocked or muted audio,
   `speaking_events` and `silent_events` paired. The WebRTC side is healthy.
5. **Speech preparation:** question parts take 1.27 to 1.42 s to synthesise when they were not yet warm (first part), the
   acknowledgement is 1 ms when cached and 2.3 s the first time. Question audio is long: first part 3.5 to 5.5 s, second part
   11 to 16 s.
6. Unrelated production error seen in the same minutes: `POST /api/interview/recordings/upload` returned HTTP 500 twice
   ("Request body exceeded 10MB ... Only the first 10MB will be available", Next.js middleware body limit). The interview
   recording is larger than 10 MB. Needs `experimental.middlewareClientMaxBodySize` in `next.config.js` or a chunked upload (not
   part of this change; see section 13).

## 2. Where the "wait" wording lives (before this change)

* Spoken: `BRIDGE_LINES` in `services/interview/opening.js` (four lines that ask the candidate to hold on), spoken by
  `speakBridge` when the answer is still being processed after `BRIDGE_AFTER_MS = 3500`; the closing lines
  `CLOSING_NAMED` / `CLOSING_ANON` ("give me a moment ...").
* Visible: `callStatus()` returned "One moment..." while a typed answer is sent; the call card showed the same text; the
  page-level busy messages ("Reading your answer and preparing the next question...", "Thinking...", "<name> is reading your
  answer...").

## 3. Audio path audit (#71)

Path today: question text -> `speech-style.js` instructions -> OpenAI `gpt-4o-mini-tts` (PCM 24 kHz, 16 bit, mono) ->
`resamplePCM16Mono` to 16 kHz -> base64 JSON -> browser -> `createPacer` -> `client.sendAudioData` -> Simli -> WebRTC
audio+video track. The page plays Simli's own track (video element muted, `<audio>` attached to the same stream), so
double playback is not the cause of any echo.

Divergences found and what Simli documents (https://docs.simli.com/api-reference/audio-info,
https://docs.simli.com/api-reference/javascript, https://docs.simli.com/api-reference/simli-webrtc):

* Simli wants PCM16 little-endian, 16 kHz, mono. Chunks of roughly 6000 bytes work well, always an even number of bytes. Before
  this change our pacer sent 640-byte (20 ms) chunks at exactly real time with only 120 ms of lead. Any scheduler hiccup in the
  browser (timers throttle, main thread busy) can starve Simli's buffer so that the lips stall or lag, which is a plausible cause of
  "lip sync not perfect". What could **not** be seen offline is how much sound Simli accepts ahead of its speaking clock, or how
  quickly `ClearBuffer()` silences what it holds, so the lead is kept short on purpose (250 ms) and is a setting to prove on a live
  call (section 11, checks 3 and 4), not a fact.
* The 24 kHz to 16 kHz step used plain linear interpolation with **no low-pass filter**, so everything between 8 and 12 kHz
  folds back into the 0 to 8 kHz band as aliasing. That is the harsh, slightly "digital" edge on s, t and f sounds.
* `handleSilence: true` is documented as the way to fill gaps; keep it on.
* No gaze, expression, emotion or idle-motion control is documented for the faces we use. Trinity-2 documents camera and
  background settings (`setCamera`, `orbit_x_off`, `orbit_y_off`, `zoom`) and says animations are "coming soon". The
  installed `simli-client` 3.0.1 type definitions have `ClearBuffer`, `sendAudioData`, `sendAudioDataImmediate` and
  `handleSilence` but no `setCamera`, and 3.0.2 is broken on case-sensitive file systems, so camera moves are not available
  without a version change that cannot be tested here.
* Speech style instructions asked for "natural, unhurried" delivery but did not ask for crisp consonants; the acknowledgement
  and closing lines were long.

## 4. OpenAI retirements that touch this feature (checked 2026-11-01)

Source: https://developers.openai.com/api/docs/deprecations and https://developers.openai.com/api/docs/guides/text-to-speech

| Model | Shutdown | OpenAI's recommended replacement |
|---|---|---|
| `tts-1`, `tts-1-hd`, `gpt-4o-mini-tts` (2025-03-20 and 2025-12-15 snapshots) | **2027-01-06** | `gpt-realtime-2.1-mini` |
| `gpt-4o-2024-08-06`, `gpt-4o-2024-11-20`, `gpt-4o-mini-2024-07-18` | 2027-01-14 | `gpt-6-luna` |
| `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` (2025-12-15) | 2027-02-26 | `gpt-live-transcribe` or `gpt-transcribe` |

The TTS successor is delivered through the Realtime API and is **not supported on `/v1/audio/speech`**, so it is a different
integration (a Realtime session that returns audio), not a model-name swap. It cannot be tested offline, so the production
default stays `gpt-4o-mini-tts`; model, voice and instructions are now environment-configurable (section 8) so a voice or
delivery change needs no code change, and a Realtime-based synthesiser can be added behind the same switches later. OpenAI says
`marin` and `cedar` are the best quality voices today; both are accepted by `INTERVIEW_TTS_VOICE_MAP` and `INTERVIEW_TTS_VOICE`.
The two other retirements (the `gpt-4o` text models on 2027-01-14 and the transcription models on 2027-02-26) are outside this
change; whether the scoring, question-writing or transcription code elsewhere in the app names those models has not been checked
(section 13).

## 5. What Simli really exposes (#73)

* Per face: a fixed idle loop (blinks, small head motion) that continues while silent, filled by `handleSilence`.
* Trinity-2 faces: camera (`setCamera`, lerp), background and foreground. Animations: "coming soon" in the docs.
* Nothing for: gaze direction, nods, emotion, expression. `capabilities()` in `simli-provider.js` already says so
  (`explicitEmotionControl: false`, `explicitGazeControl: false`, `automaticIdleMotion: true`).

Consequence: the presence layer cannot make the avatar look down at notes. What it can do honestly is (a) shape **when the
interviewer speaks and stays quiet** (short natural acknowledgements, no talking over the candidate, no dead-air filler),
(b) drive the **call chrome** (a small, plain "noting your answer" state instead of a spinner, the interviewer's name and role
label), and (c) keep the picture steady. Everything is deterministic and unit tested; what the face does on screen can only be
judged live.

## 6. Cost and quota guards kept

Simli is on the free tier with a budget guard (45 minutes per month); sessions are not kept open longer and audio is not
streamed while silent. This change adds no Simli minutes. Model calls: the writer retry is removed on the common path (one
call fewer per `next_question` turn); no call is added.

## 7. What changed, per goal

### #72 A quicker turn, and nothing that asks the candidate to wait

* **No waiting wording, spoken or written.** The "give me a moment" line and its code are deleted (`BRIDGE_LINES`,
  `composeBridge` in `services/interview/opening.js`, `speakBridge` in `hooks/useInterviewAvatar.js`, the bridge delivery tone in
  `speech-style.js`). The speech route refuses `kind: 'bridge'` with `avatar-no-kind`, so a stale browser tab cannot make one.
  The closing lines no longer ask for time. On screen, an answer being noted now reads **"Noting your answer"** with a still
  pen (call: `callStatus()`; page: `conversationStatus()`, `StatusMark`, `ConversationOrb`; Submit box: `answerControls()`).
  No spinner, dots or "thinking" are shown for it; "Trying again…" appears only after a failed send. `tests/interview/
  no-waiting-words.mjs` scans every file the candidate's words come from and renders every status state.
* **One model call fewer on most turns.** In production the question writer's first draft was rejected by the checker 4 times
  out of 4 (`category_drift:block`), which cost a second writer call (about 2.6 s). The v2 prompt now names the stock
  phrasings that belong to the other interview types (`avoidPhrasingNote` in `question-generation.service.js`, fed by
  `foreignTypePhrases` in `competency-matrix.js`), so the first draft normally passes. The classic prompt is unchanged byte for
  byte and the retry stays as a safety net. **This is the biggest single saving and it is the one thing that cannot be measured
  offline:** watch `attempts` in `[turn-latency] server` (section 11).
* **A short acknowledgement that is ready before it is needed.** Three banks of fixed lines (`ACK_LINES`): plain, a longer
  thanks for a long answer, a kinder line for "I'm not sure". The bank is chosen by the **shape** of the answer only
  (`lib/interview/ack-kind.js`: 45 words or more; or a short answer, 22 words or fewer, that *is* "I'm not sure": the hedge opens
  the answer, is most of it (at most six other words, fillers such as "um" not counted) and is not followed by "but" and a real
  attempt, so "I can't recall the exact figure, but we cut latency by forty percent" gets the plain line; otherwise plain), never by
  whether the answer was good, because the answer is still being scored and the interviewer gives no verdict. The page asks
  for the bank that fits as soon as the candidate starts speaking (`prefetchAck`), so it is sitting in the browser when the
  answer goes out; the server keeps acknowledgement audio for six hours because it is the same for everyone. It is said once per
  question, never while muted, never over the candidate (the microphone is picking up sound **and** the recogniser holds
  unfinished words: `candidateStillSpeaking`) and never while the interviewer is in the middle of a line of its own
  (`mayAcknowledge`), and is dropped silently if it
  would arrive more than 1.5 s late rather than played over the question. A beat of 250 to 400 ms follows (`ackBeatMs`, a little
  different for each question, the same for the same question).
* **A quicker, still careful end of turn.** With a live interviewer the quiet before an answer is sent is 1.7 s (was the same),
  **1.5 s for a clearly finished answer of 12 words or more**, **1.3 s for a long answer that ended with a full stop**, 3.2 s when it
  sounds unfinished (an answer that ends on "and", "so" or a lead-in word, and now also on a filler such as "um" or "hmm"), 6 s
  after "let me think", and never below 1.3 s (`endOfTurnPlan`). Nothing here sends sooner than a natural pause.
* **The turn is timed, without keeping anything the candidate said.** The server logs `[turn-latency] server` (`eval_ms`,
  `turn_ms`, `store_ms`, `total_ms`, `slower`, `attempts`) after every answer. The page measures from the send to the first
  sound of the acknowledgement, the arrival of the reply and the first sound of the next question
  (`lib/interview/turn-report.js`), and reports numbers only through the existing `avatar/report` route, which logs
  `[turn-latency] page` (`eot_ms`, `ack_ms`, `fetch_ms`, `question_ms`, `total_ms`, `answer_words`, `ack`, `end`). The route keeps a
  fixed list of numeric and short-label fields, so no text can ride along (`avatarTurnFields`).

### #71 Voice clarity and tighter lip-sync

* **A real low-pass before the 24 kHz to 16 kHz step** (`pcm-resample.js`: Kaiser-windowed sinc, about 80 dB of rejection above
  8.4 kHz). Before, plain linear interpolation folded 8 to 12 kHz back into the voice as the harsh edge on s, t and f.
* **The voice is tidied before it is cached** (`pcm-polish.js`): leading silence cut to 30 ms and trailing to 100 ms (so the two
  or three parts of a question no longer sound like thinking between sentences, and the first word arrives sooner), the parts of
  one question brought to one speaking level by at most 6 dB, peaks kept under -1 dBFS, 4 ms fades at the edges. Pauses inside a
  line are never touched. `INTERVIEW_AUDIO_POLISH=off` bypasses it.
* **Sound reaches Simli the way Simli documents** (`lib/interview/speech-pacer.js`): pieces of 6000 bytes (3000 samples, always an
  even number of bytes) instead of fifty 640-byte messages a second, handed over a quarter of a second (`LEAD_MS`, 250) ahead of
  the clock, so that a late browser timer does not leave Simli with nothing to lip-sync to (it only runs dry when a timer is later
  than the lead); each piece has a due time computed from where the speech started, so timers that fire late do not slow the
  voice; a frozen page does not send a flood afterwards; lines that follow each other share one clock. An interruption or a mute
  calls `ClearBuffer()`, which is meant to drop everything Simli was given and has not played; the lead is short so that, at most,
  the lead plus one piece (437 ms) is what has to be dropped. How fast it really goes quiet is one of the things only a live call
  can show (section 11, check 4).
* **Delivery instructions ask for clarity** (`speech-style.js`, `CLARITY_LINE`): crisp consonants, full word endings, even
  volume, 150 to 160 words a minute, neither rushed nor dragging. `gpt-4o-mini-tts` has no speed setting we control from here, so
  the instructions are how pace is asked for.
* **Voice, delivery and model are environment-configurable** with today's values as the defaults (section 8).
* Not changed, on purpose: `handleSilence: true` (Simli's own idle motion fills the gaps), the rule that the picture plays
  Simli's own audio track with the video element muted (no double playback), and the production TTS model.

### #73 A human, professional presence (as far as it can honestly go)

* **What the call shows:** the interviewer's name and the plain role **"Interviewer"** (`lib/interview/presence.js`,
  `interviewerIdentity`). No human job title is invented, and the honest "AI-led interview: your interviewer is an AI" line stays
  exactly where it was, on the welcome screen before the call starts. The role chip says "Interviewer" and not "AI interviewer"
  on purpose: the call must not carry AI wording (an earlier, explicit complaint, and `tests/e2e/interview-live-call.spec.js` fails
  on it), and the disclosure belongs before the call, not in a chip. If you want the chip to say more, it is one constant
  (`ROLE_LABEL`) plus the forbidden-words list in that spec.
* **How the turn feels:** acknowledgement within a breath of the answer, a short beat, the question, and quiet in between; the
  interviewer never talks over the candidate and never fills silence with filler. A still pen and "Noting your answer" is the
  visual counterpart of a person writing a note.
* **What was deliberately not built:** anything that pretends to control the face. Simli exposes no gaze, nod, expression or
  idle-action control for our faces (section 5), so there is no "looks down at notes", no scripted nods and no fake typing
  sounds. `tests/interview/presence.mjs` fails if the module ever grows gaze, nod, blink or filler functions. Looking elsewhere,
  as a real interviewer does, is therefore **not delivered**; the only honest route to it is the camera idea in section 12.

## 8. Switches

Everything is optional. Unset means exactly what the defaults say; a typo in a value is ignored rather than breaking speech.

| Name | Default | What it does |
|---|---|---|
| `INTERVIEW_TTS_MODEL` | `gpt-4o-mini-tts` | The speech model (read by `services/ai/providers/openai.provider.js`). Delivery instructions are sent only to `gpt-4o*` models. Retires 2027-01-06 (section 4). |
| `INTERVIEW_TTS_VOICE` | `alloy` | The voice for an interviewer who has none of their own in the roster (the nine rostered interviewers keep theirs). |
| `INTERVIEW_TTS_VOICE_MAP` | unset | JSON such as `{"1":"marin","3":"cedar"}`: another OpenAI voice for individual interviewers (ids 1 to 9). Bad entries are dropped one at a time. A well-formed name OpenAI does not know makes that line fail, and the question is then shown as text. |
| `INTERVIEW_TTS_INSTRUCTIONS` | unset | Extra delivery guidance for every line, one line, at most 300 characters ("Speak a little slower."). Added before the closing "say exactly the words given" rule, which always stays last. |
| `INTERVIEW_AUDIO_POLISH` | on | `off`, `0`, `false` or `no` sends the voice exactly as the model made it: no trimming of silence, levelling or fades. For comparing by ear. |

The speech memory (`speech-cache.js`) lives in the server's memory and its key is only the words, the voice and the delivery
instructions: it does **not** include the speech model or the polish switch. So after changing `INTERVIEW_TTS_MODEL` or
`INTERVIEW_AUDIO_POLISH` the service has to restart before the new sound is heard (changing an environment variable on Render
restarts it, which empties the memory); changing the voice or the instructions makes new lines straight away, and lines made
under the old ones just expire. A line that comes back with no usable sound is an error and is never kept. Not environment
switches, but the two numbers to revert if the new hand-over ever looks worse than the old one on a real
session: `CHUNK_BYTES` (6000) and `LEAD_MS` (250) in `lib/interview/speech-pacer.js` (640 and 120 were the old values). The lead is
the one to tune on a live call: raise it (400 is a fair next try) if the lips stall or trail, lower it if the interviewer keeps
talking for a moment after a mute or an interruption.

## 9. Before and after

Three kinds of number, labelled so they are not mixed up: **production** (read-only Render logs, section 1), **fake pipeline**
(measured in this sandbox with the stand-in for the picture service, the real page and the real pacer, three runs, an answer of
nine words, a mocked reply that takes 1.5 s), and **estimated** (arithmetic on the production figures; not measured).

| What the candidate experiences | Before | After | Basis |
|---|---|---|---|
| Quiet before the answer is sent | 1.7 s, or 3.2 s if it sounds unfinished | 1.7 s; **1.5 s** clearly finished (12+ words); **1.3 s** long answer ending with a full stop; 3.2 s unfinished; 6 s "let me think" | constants, unit tested; fake pipeline: 1.7 s for the nine-word answer |
| First sound from the interviewer, counted from the end of that quiet | the plain acknowledgement was already fetched ahead, but it could still be missing for a short answer (2.3 s to make when not cached) and was 2 to 2.5 s of audio | **2 to 7 ms** when ready (the right bank is fetched while the candidate talks); about a second of audio for a plain answer; if it is late it is dropped, never played over the question | fake pipeline (3 runs: 2, 2 and 7 ms); production figures for "before" |
| So: first sound after the candidate's last word | about 1.7 s, up to 4 s when the acknowledgement was missing | about **1.3 to 1.7 s**, plus the picture service's own latency (unmeasured). A small gain in time, a bigger one in naturalness | the two rows above |
| "Give me a moment" at 3.5 s | spoken whenever the reply took longer than 3.5 s (every turn in the sample) | never | removed; tested |
| Serial model calls to write a new-topic question | analysis, writer, writer again (4 of 4 turns) | analysis, writer (the second writer call only if the checker still rejects) | production logs; **after is expected, not yet seen live** |
| `/evaluate` response | 7.4 to 8.9 s on next-question turns | about **4.8 to 6.2 s, mean 5.5 s** | estimated: `turn_ms` minus the 2.6 s retry (4.4 to 5.8 s) against scoring (3.8 to 5.1 s), whichever is longer, plus 0.4 s to store |
| Page time between the reply arriving and the first sound of the next question | n/a | **124, 264 and 185 ms** (includes the mock's 60 ms speech delay) | fake pipeline |
| Speech preparation for the next question's first part | 1.3 to 1.4 s when not warm | unchanged: 1.3 to 1.4 s | production; same code path |
| First word of the next question after the last word | about **11 s** | about **8.5 s** (1.5 s quiet + 5.5 s reply + 1.4 s speech) | estimated |
| First sound to first word, with nothing in between | 3.5 s of silence and then a spoken request to wait | about 7 s of quiet with a still "Noting your answer" | estimated; the wording is the point |

**Targets from the brief, answered honestly.** First sound at about 1 s after the candidate stops: **not reached**. The
interviewer cannot answer before it knows the answer has ended, and the shortest quiet that does not cut people off is 1.3 to
1.7 s; going lower would mean talking over candidates who simply paused. First word of the next question at about 2.5 s median:
**not reached**, and not reachable without changing the architecture: the next question does not exist until the answer has been
analysed and the question written (4.4 to 5.8 s) and the scoring call runs beside it (3.8 to 5.1 s). The change gets it from about
11 s to an estimated 8.5 s. Section 12 lists what would get it lower and what each costs.

**Cost.** Model calls per next-question turn fall from four (analysis, writer, writer again, scoring) to three on the common
path; none is added anywhere. Text-to-speech: the plain acknowledgement is about a second of audio instead of two seconds plus a
spoken request to wait, and the two extra banks are made only when an answer goes that way and then kept six hours for everyone
with that interviewer's voice and delivery. Simli: no extra minutes (sessions are not kept longer, no audio is sent while
silent). Net, the per-interview cost goes down, so the 5% ceiling is not approached.

## 10. Tests

All run on the sandbox working copy; none touches production, a real model or the real picture service.

| Command | Result |
|---|---|
| `npm run test:photoreal-avatar` (13 suites: simli-photoreal, avatar-problem, speech-parts, speech-cache, speech-pacer, pcm-audio, ack-kind, presence, turn-report, speech-style, no-waiting-words, conversation-turns, simli-photoreal-client) | 2857 passed, 0 failed (after section 14's fix; was 2806) |
| `npm run test:internal-avatar` | 1237 passed, 0 failed |
| `npm run test:interview-engine` (includes interviewer-opening 1107, question-generation-v2 210, interview-service-v2 244, the orchestrator, service and full-simulation smoke tests) | 7951 passed, 0 failed, exit 0. On some runs 7950: `interview-service-v2` asserts once per spoken part, and the random greeting is sometimes said in two parts and sometimes in three (it was like this before this change) |
| `npm run test:answer-flow` | 89 passed, 0 failed |
| `E2E_FAKE_SIMLI=1 ... interview-live-call.spec.js` (real browser, stand-in picture service; 32 tests, one of them new: the picture service speaks up before its first picture) | 31 passed in the full run on the final code. The 32nd ("a quick answer", which checks the next question starts within 600 ms of the reply) failed once at 763 ms while the 2-core machine was busy with other work, and passed 4 of 4 repeats on a quiet machine. The two "mid-question" tests that used to fail about 1 run in 6, on the code before this change as well, were lengthened and passed 10 of 10 |
| `... interview-video-conversation.spec.js` | 17 passed |
| `... interview-avatar-fallback.spec.js` | 2 passed |
| `... interview-answer-submit.spec.js` (the plain voice and text interview, unchanged except its busy hint) | 9 passed |
| `eslint` on every changed file | 0 errors; the 5 `react-hooks/exhaustive-deps` warnings in `app/(dashboard)/interview/page.jsx` were already there |
| `next build` | compiled successfully and prerendered all pages (`/interview` 205 kB; first load 420 kB with this change alone, 423 kB once the billing notice of the next commit is added). In this sandbox it only gets past `/_not-found` with a Clerk publishable key in the environment (there is none here); a placeholder value was set for that one command, nothing was written to disk |

New or rewritten in this pass: `pcm-audio` (the low-pass, trimming, levelling, fades), `ack-kind`, `presence`, `turn-report`,
`speech-style` (voice map, instructions, clarity line, no bridge moment), `no-waiting-words` (every word the candidate reads or
hears; every status state), the hook suite (late acknowledgement dropped, per-bank prefetch, the beat, 6000-byte pieces,
flush on interruption), `conversation-turns` (end-of-turn classes, "Noting your answer"), `avatar-problem` (turn report fields),
and in the browser: 6000-byte pieces with the pacer's lead, a slow reply with nothing said and a still note on screen, the three
acknowledgement banks, name and role, the turn report. The browser tests also look at what the page sends, so a stray
"give me a moment" request fails them.

## 11. What only a live session can show, and a six-step check

Cannot be verified offline, and is therefore **not** claimed: how the real picture service renders lips against the new 6000-byte,
quarter-of-a-second-ahead hand-over; how much sound it accepts ahead of its speaking clock; how quickly `ClearBuffer()` silences it
when the candidate presses mute or talks over the interviewer, and whether the interviewer's own voice leaking back into an open
microphone is picked up as the candidate speaking; how the new delivery instructions and the low-pass sound on a real voice;
whether the writer's first draft now passes the checker; the real latency figures; whether anything about the picture service's own
delay changes the first-sound figure. The stand-in proves the page does everything right around the service, not what the service
does with it.

1. **Start a video interview with a live interviewer** (Simli) and answer the first question for about fifteen seconds, ending
   on a full stop. Listen: about 1.5 s after you stop you should hear a short "Mm-hm, thank you"-style line, then quiet, then the
   next question. You should never hear "give me a moment" or anything like it, however long the quiet is, and the screen should
   show a small pen and "Noting your answer", never a spinner. The top-left chips read the interviewer's name and "Interviewer".
2. **Try the three kinds of answer.** Say "I'm not sure, I haven't dealt with that" once (a kind line: "That's okay, thanks for
   being upfront" or similar) and give one answer of 30 seconds or more (a longer thanks: "Okay, thanks for walking me through
   that"). An ordinary answer gets the plain line. None of them should sound like praise or a verdict.
3. **Watch the lips while the question is asked.** They should land on the words, with no trailing after the voice stops and no
   late start. If the lips stall or trail the voice, raise `LEAD_MS` in `lib/interview/speech-pacer.js` (250 now; 400 is the next
   thing to try). If they look worse than before overall, put `CHUNK_BYTES` and `LEAD_MS` back to 640 and 120 (section 8) and report it.
4. **Pause, mute, interrupt and echo.** Three things the page does around the picture service that only the live service can
   confirm. (a) Press Pause, or mute the interviewer, in the middle of a question: the voice and the lips should stop within a
   fraction of a second (that is `ClearBuffer()`), and nothing more should be said until you resume or unmute, when the question is
   said again if it was not heard to the end. (b) Tap the microphone while the interviewer is still talking: the interviewer should
   stop at once. (c) With laptop speakers and the microphone open, say nothing after the question ends: the tail of the
   interviewer's voice must not be taken for your answer (the call should not move from "Your turn" to sent by itself). The
   microphone is kept closed while the interviewer talks; this checks the moment it opens. If (a) or (b) is slow, lower `LEAD_MS`
   (there is less sound to drop); if (c) happens, use headphones and report it, because the echo handling then needs work.
5. **Read the log.** In the Render log for the service, search `[turn-latency]`. Each answer gives two lines:
   `[turn-latency] server` with `eval_ms`, `turn_ms`, `total_ms`, `slower` and `attempts`, and `[turn-latency] page` with `eot_ms`,
   `ack_ms`, `fetch_ms`, `question_ms` and `total_ms`. What to expect: `attempts` 1 on most turns (if it is 2 on most, the writer is
   still being rejected: send me one `question rejected by the checker` line from the same minute), server `total_ms` about 5000 to
   6000, page `total_ms` about 8000 to 9000. Also look for the `[avatar] health` line after the first spoken line
   (`speaking_events` and `silent_events` paired, `first_speech_ms`).
6. **Only if the voice still sounds unclear:** set `INTERVIEW_TTS_VOICE_MAP={"1":"marin"}` (or `cedar`) and restart; or
   `INTERVIEW_TTS_INSTRUCTIONS=Speak a little slower.`; or `INTERVIEW_AUDIO_POLISH=off` to hear the unprocessed voice and compare.
   Each is one environment variable and a restart, and removing it returns today's behaviour.

## 12. Options not built, and why

* **Prepare the next question while the candidate is still answering.** The only way to get the first word of the next question
  under about 3 s. It adds a model call per turn (about +25%, more when the candidate keeps talking and the draft is thrown away),
  and the question would be written before the answer is finished, so follow-ups could miss what was said last. A product and
  cost decision, not a tuning knob.
* **Return the question before the scoring finishes.** The two legs are now close (4.4 to 5.8 s against 3.8 to 5.1 s), so moving
  scoring off the critical path saves under a second on most turns; the page would also have to cope with a score arriving later.
  Worth doing only after the live `[turn-latency] server` lines show `slower: scoring` on most turns.
* **Stream the question writer and speak the first sentence while the rest is written.** Could save one to two seconds, but
  nothing may be spoken before the checker has passed it, and the checker needs the text; validating the first sentence alone
  would be a new, riskier rule.
* **A faster model for the answer analysis** (1.5 to 2.4 s). A quality decision.
* **A Realtime-based speech synthesiser** to replace `gpt-4o-mini-tts` before 2027-01-06 (section 4). Different integration; needs
  a key and a live session to build and judge.
* **Looking elsewhere, like a real interviewer: Simli's camera orbit (not implemented, an idea only).** Trinity-2 faces document
  `setCamera` with `orbit_x_off` and `orbit_y_off`, which move the virtual camera a few degrees around the face. A slow, small orbit
  while the candidate is talking would read as a head turn or glance, the one honest way to give the interviewer something to do
  other than stare. It is not gaze (the eyes would not move independently) and a clumsy version would look like a camera operator,
  so it would have to be subtle and rare. **Blockers:** `simli-client` 3.0.1 (pinned exactly, because 3.0.2 is broken on
  case-sensitive file systems) has no `setCamera`, so it needs a newer client; our faces must be Trinity-2 on our plan (not
  confirmed; the free tier is what the budget guard assumes); and it needs a live test of how it looks at several head sizes.
  None of that can be done or judged offline.

## 13. Open items found along the way

* **Recording uploads fail above 10 MB.** `POST /api/interview/recordings/upload` returned HTTP 500 twice in the same production
  minutes ("Request body exceeded 10MB"; the Next.js middleware body limit). Needs `experimental.middlewareClientMaxBodySize` in
  `next.config.js` or a chunked upload. Not changed here. (Recordings are also held in memory, not in durable storage, so the
  storage decision comes with it.)
* **OpenAI retirements** (section 4): the speech models on 2027-01-06 (successor `gpt-realtime-2.1-mini`, Realtime only), the
  `gpt-4o` text models on 2027-01-14 (successor `gpt-6-luna`), the transcription models on 2027-02-26 (`gpt-live-transcribe` or
  `gpt-transcribe`). Whether code outside the interview feature names those models has not been checked.
* **The role chip says "Interviewer"**, not "AI interviewer" (section 7). The honest "AI-led interview" line is on the screen
  before the call starts; add it to the call as well if wanted.
* **Looking elsewhere is not delivered.** The picture service exposes no gaze or head control for the faces in use, so nothing here
  pretends to glance away (section 5 and the camera-orbit idea in section 12).

## 14. The interviewer who never greeted (found and fixed 2 Nov 2026)

**Report.** "The interviewer never asks the first question at all. They don't introduce themselves, they just sit and watch us."

**Evidence.** In both production sessions read from the Render log, no request for the greeting and the first question was made
before the candidate's own first answer. The first `[avatar] speech` line of each interview was the quick "mm-hm" (kind `ack`),
and the microphone opened by itself 3.5 seconds after the picture came up, which is the fallback for an interviewer that never
speaks. The `first_speech_ms` of 9.4 s in section 1 is that acknowledgement.

**Cause.** The picture service's client (simli-client 3.0.1) emits `start` when the first picture has been drawn
(`requestVideoFrameCallback`), but its control channel (`BaseTransport.handleMessage`) emits `silent` and `speaking` as soon as the
service sends them, which can be before that first picture. `hooks/useInterviewAvatar.js` turned an early `silent` into the status
`ready`. The interview page asks for the greeting and the first question exactly once, the moment the status is `ready`; the hook
only sends sound after `start`, so it declined the request, and it did so without saying anything; and the page had already marked
that question as asked. Nothing ever asked again for the first question. The answer to the first reply, and every later question,
worked, which is why only the opening was missing. The fakes in our tests never emitted anything before `start`, which is why 2,800
assertions passed on a page that lost the opening.

**What changed.**

* The status is true. `ready` and `speaking` now mean the first picture is on the screen. A `silent` or `speaking` from the service
  before that is counted (`early_events`) and does nothing else. Events from a connection the hook has let go of are ignored too: its
  late first picture used to make the next connection look ready, because the flag is shared by the two.
* A question asked before the picture is up is no longer dropped quietly. The call reports `speechProblem` (so the page writes the
  question on the screen, as it does for any question that could not be spoken) and a `[avatar] reported by the page` line with the
  code `not-ready` reaches the server's log. The page does not do this any more, because it waits for the picture; it is the alarm
  for the next bug of this kind.
* The greeting follows the picture by 700 ms (`OPENING_SETTLE_MS` in `lib/interview/presence.js`, first question only): the
  interviewer is on the screen for a beat before the hello, the way a person who has just joined a call looks up first. Every
  later question follows at once.
* The health report says what was said first (`first_kind`: `question`, `ack` or `closing`) and how often the service spoke up
  early (`early_events`). A call whose `first_kind` is `ack` or missing is a call that was not greeted.

**Tests.** `tests/interview/simli-photoreal-client.mjs` section 2b (the early `silent`/`speaking`, an older connection's late
first picture, the dropped-question alarm, the two new report fields); `tests/interview/avatar-problem.mjs` (the server keeps
exactly those two fields and nothing else); `tests/interview/presence.mjs` (the beat); and in a real browser
`interview-live-call.spec.js` "the picture service speaks up before its first picture": the stand-in picture service now has a
switch (`announceBeforeStart`) that makes it speak up early the way the real one does. That test failed on the old code (the stage
sat at `data-status="ready" data-speaking="false"` for the full 15 seconds) and passes now.

**What to look for on the next live call.** In the Render log, the `[avatar] health` line after the first spoken line should read
`first_kind=question`. `early_events` of 1 or more confirms in production that the service does speak up before its picture.
`first_speech_ms` should be about 700 ms plus the time to fetch the speech (the greeting is made ahead of time when the interview
starts, so that is normally a fraction of a second). A `[avatar] reported by the page` line with code `not-ready` means the bug has
come back in another shape.
