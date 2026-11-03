# Interview avatars: what ships, how to switch it, what it costs

The video interview has nine AI interviewers. There are three ways to show them, chosen by one environment variable. **Out of the box nothing changes for candidates**: the page shows the plain Nova voice orb it always had, until someone turns an avatar on.

| `INTERVIEW_AVATAR_PROVIDER` | What the candidate sees | Cost |
|---|---|---|
| unset, empty, `none`, or anything not listed below (a typo included) | The plain Nova voice orb. **This is the default and the kill switch.** | Nothing |
| `simli` | **Realistic human faces**, lip-synced to the interviewer's voice, one face and one voice per interviewer. Needs `SIMLI_API_KEY`; without it the orb is shown. | Simli bills per streamed minute; a monthly cap (below) keeps it at or under what you chose |
| `internal` | The illustrated in-house portraits, drawn in the browser (see [internal-avatar.md](./internal-avatar.md)). Opt-in only: they were judged too stylised for this product, but they are free. | Nothing |

A `SIMLI_API_KEY` that happens to exist never switches the paid provider on by itself. Only the exact word `simli` does.

## Realistic interviewers (`simli`)

### What the candidate gets

- **A video call, not a widget.** The interview opens as a full-screen call (`packages/ui/interview/AvatarCall.jsx`): the interviewer's picture fills the whole window (a 16:9 picture, so on a laptop or a big screen there is no empty space around it; on a phone held upright the middle of it is shown), the candidate's own camera is a small tile in the top corner, and the only things written on top are the interviewer's name, "Question 2 of 5", a timer, a small REC mark and a slim bar of round buttons (repeat the question, captions, mute the interviewer, type instead, pause, end). Nothing is hidden behind the call: it covers the dashboard, locks the page behind it and keeps keyboard focus inside it.
- **The question is asked, not written down.** The interviewer says it. It appears as text only when the candidate turns captions on, mutes the interviewer, or the question could not be spoken (so nobody is ever left without it).
- **The question is never lost.** Pausing the call or muting the interviewer cuts off whatever is being said at once (while muted, the question is written on the screen). Coming back (Resume, unmute, or "Tap to hear your interviewer" after a browser kept the sound off) says the question again from the start if it had not been heard to the end, and only then: a question that was heard in full is not repeated. A long greeting and first question is never cut off by a timer.
- **Hanging up never strands anything.** With nothing answered yet, End simply leaves (the camera and microphone are released and the set-up screen is back; no report is built from nothing). With words half-said, half-typed, or an answer still being checked, it asks once first, because leaving would lose them; an answer that is still being checked when the candidate leaves changes nothing afterwards and nothing is said once they have gone. There is no microphone switch on the call (it only silenced the *recording*, not the listening, which is worse than none): Pause is what stops the microphone.
- **No "thinking", no "wait" and no spinner on the face.** There is no spinner under the picture and no "thinking", "reading", "give me a moment", "AI" or "avatar" anywhere on the call (`callStatus()` in `lib/interview/conversation-turns.js` is the one place that decides what, if anything, is written, and `tests/interview/no-waiting-words.mjs` fails if waiting wording comes back anywhere the candidate reads or hears). Whose turn it is shows as a colour on the round mark by the buttons, not as words. While an answer is being noted there is a still pen and three words, "Noting your answer". The call shows the interviewer's name and the plain role "Interviewer" (`lib/interview/presence.js`); no human job title is invented.
- **A natural rhythm.** The moment an answer is sent the interviewer says a short "mm-hm, thank you" (fixed lines, `services/interview/opening.js`, in three banks chosen by the *shape* of the answer only: a longer thanks after a long answer, a kinder line after "I'm not sure", the plain one otherwise; never by how good the answer was), a quarter to four tenths of a second of quiet, and then the next question. Nothing is said in between, however long the server takes: the interviewer no longer asks the candidate to wait. The microphone opens by itself half a second after the interviewer finishes, and a live interviewer answers after about 1.7 seconds of quiet (1.5 s for a clearly finished answer of a dozen words or more, 1.3 s for a long one that ended with a full stop), instead of the 2.3 seconds of the plain voice interview (`endOfTurnPlan(text, { quick: true })`).
- A real-looking person (waist-up, natural blinking and head movement) whose mouth follows the interviewer's voice.
- A different person and a different voice for each of the nine interviewers, as in the roster in `services/interview/interviewer-persona.js`. Which one a candidate meets is still decided by the existing rotation and stored on the session; the avatar never changes it.
- Warmth that comes through the voice. The faces themselves have no expression control (see the limits), so the delivery changes with the moment of the interview: welcoming at the start, genuinely appreciative after a strong answer, gentle, patient and reassuring after a weak one, attentive in between. The tone is picked from the last answer's stored verdict, so it adds no AI call, and it only changes how the already-chosen question is said, never what is asked or how anything is scored.
- A personal opening and goodbye. The interviewer greets the candidate by first name, says who they are and what the conversation is for (the role and company the candidate typed), tells them how it will go in their own manner (a warm interviewer reassures, a direct one says it will ask for specifics) and then asks the first question. At the end, while the report is built, they thank the candidate and say the feedback is coming, without saying how it went. The words are written by code from the session's facts (`services/interview/opening.js`; see `docs/interview-engine.md`), not by a model, so they are checked, free and never say anything surprising.
- If the avatar is unavailable for any reason (monthly cap reached, Simli down, the connection dropping mid-interview), the page carries on with the normal voice and orb. The interview is never blocked by the avatar.

### Who plays whom

Faces are Simli's ready-made preset faces, which work on every plan including the free one and need no upload. Voices are OpenAI voices (`gpt-4o-mini-tts`), no two interviewers sharing one.

**The faces were chosen to look professional.** Simli's gallery holds 28 faces (3 Nov 2026) and most of them are casual (a knitted jumper, a T-shirt), in costume (a chef, a Roman, a gorilla) or drawn (a watercolour, two cartoons). The first set of nine looked too young and too casual for people who interview, so the nine below are the photo-style faces in a blazer, a smart shirt or a blouse, with a mix of ages from about 28 to about 58. Where the roster's description and a professional look disagree, the professional look won, and the differences are listed under the table. The first interviewer is the face every page shows first and the one a candidate meets in their first interview, so the most formal face plays interviewer 1.

| # | Interviewer | Simli face | Voice | Manner |
|---|---|---|---|---|
| 1 | Amara O. | Mei | coral | warm and conversational |
| 2 | Rajiv M. | Victor | echo | measured and precise |
| 3 | Yuki T. | Tina | sage | calm and structured |
| 4 | Peter H. | Hank | onyx | relaxed and encouraging |
| 5 | Camila R. | Sara | nova | direct and efficient |
| 6 | Jamal B. | Jordan | verse | energetic and approachable |
| 7 | Leila H. | Zahra | shimmer | formal and rigorous |
| 8 | Daniel K. | Daniel | ash | thoughtful and curious |
| 9 | Susan W. | Sophie | alloy | polished and even-handed |

The face ids live in `services/interview/avatar/character-assets.js` (`SIMLI_PRESET_FACES`) and the voices in `services/interview/avatar/speech-style.js` (`AVATAR_VOICES`). A custom face (paid plan) replaces one preset with no code change, by setting `SIMLI_CHARACTER_0N_FACE_ID` (N = 1 to 9) to the face id. `scripts/avatar/create-simli-character.mjs` makes one from a portrait. Only Amara O. has a reference portrait in the repo today (`services/interview/avatar/reference-portraits/character-01-amara.png`); any other custom face needs a portrait that matches that interviewer's description in the roster.

**Where a face is not what the roster describes** (the roster in `services/interview/interviewer-persona.js` is a brief for portraits, so it is more specific than a fixed gallery):

- **Amara O.** is described as a Black woman with short natural curls in a charcoal blazer. No ready-made face is both that and professional, so Mei, in a black blazer over a white top with short dark hair, plays her. A portrait of the exact Amara is already in the repo (`services/interview/avatar/reference-portraits/character-01-amara.png`); a custom face made from it (a paid-plan feature) is the way to get her.
- **Camila R.** is described with long dark wavy hair and a blazer. Sara has the curls and is the only photo-style Black woman in the gallery, but she wears a knitted jumper: she is the one relaxed look among the nine, kept for that reason, and the first face a custom one should replace. Simli's "Elena" would match the hair best, but she is a watercolour painting, not a photograph, and every interviewer has to look like a real person.
- **Leila H.** is described with a hijab; no preset face wears one, and Zahra is the closest in look.
- **Rajiv M.** is described in a navy suit and glasses and Victor wears a dark jumper without glasses; **Peter H.** is described as 50 to 55 and Hank looks nearer 40.

Changing a face changes it in the live call too: it is one table (`SIMLI_PRESET_FACES`), and the pictures on the public pages are made from it.

### The same faces on the public pages

The home page, `/video-interview` and `/pricing` show these same nine faces, so a visitor sees there the people they will meet in the call. They are photographs of the Simli faces above, never a drawing: `public/interviewers/interviewer-0N-512.jpg` (the picture on the screen) and `interviewer-0N-96.jpg` (the small round one in the row of nine). `node scripts/interviewers/make-photos.mjs` makes all eighteen from Simli's gallery pictures, reading which face is which interviewer from `SIMLI_PRESET_FACES` so the pages and the call cannot disagree; after a change, raise `INTERVIEWER_ASSET_VERSION` in `packages/seo/video-interviewers.js` so that browsers fetch the new pictures. `tests/policy/policy-content.test.mjs` checks that every interviewer in the roster has both pictures, that they are real photographs of the right size, that none of the gallery's casual, costume or drawn faces plays an interviewer, and that at most one relaxed look is among the nine.

The moving versions are recordings made once with the admin clip maker (`/admin/interviewer-clips`, see [interviewer-clips.md](./interviewer-clips.md)): the interviewer says their example line in the voice of the live call, animated by Simli from the same face. Until a recording exists the page shows the photograph and the line as text, with no play button, and it says so honestly.

**Licence.** Simli's documentation offers the preset faces for use through its service and says nothing either way about showing their pictures on a marketing page. Ask Simli to confirm in writing before the pages are promoted widely. If they decline, the nine pictures and recordings are replaced with faces we hold the rights to (a custom face, above) and nothing else about the pages changes.

### Switching it on

1. Create a Simli account at app.simli.com. The free plan is enough to start.
2. Copy the API key from the Simli dashboard.
3. In Render, open the `notcookedjobs-production` service, then **Environment**, and add:
   - `SIMLI_API_KEY` = the key (paste it there yourself; it is a secret and should never be sent in chat or committed)
   - `INTERVIEW_AVATAR_PROVIDER` = `simli`
4. Save. Render redeploys. Start a video interview to try it.

To switch it off again, set `INTERVIEW_AVATAR_PROVIDER` to `none` (or remove it). No code change or deploy of code is needed.

### The monthly minute cap

This is what keeps the bill from surprising anyone. The server checks it **before** it hands the browser a session token:

- `SIMLI_MONTHLY_MINUTES_CAP` sets the cap in streamed minutes per calendar month (UTC). **Default 45**, inside the free plan's 50. Raise it on purpose when the plan is raised. A missing, empty, negative or non-numeric value means the default, never "unlimited"; `0` switches the avatar off.
- The usage figure is read from Simli's own session history, the same record Simli bills from, so nothing is counted twice and a restart forgets nothing.
- A session starts only if at least 15 minutes are left (or the whole cap, if it is smaller), and the session's own length limit is cut to what is left. Simli itself ends the stream at that point, and the page continues in the normal voice.
- If the usage cannot be read (network error, a refused key, an answer that is not a history at all), the answer is **no avatar**, not "unlimited". The reason is logged without the key.
- **"Nothing used yet" is not "cannot read".** Simli's schema does not say how an account with no sessions is answered, and a brand-new key is the first thing production meets. An empty list, a missing list, a `null` list, a bare `null` and an empty object all count as zero minutes used. An object that carries an `error` or `detail`, or whose shape is not a history, still fails closed. (The first version of this guard treated a new account's answer as unreadable; on 1 Nov 2026 that kept the avatar off for the first real candidate with nothing actually wrong.)
- Answers are cached (one minute while there is room, five minutes once capped, 30 seconds after a failure), so a busy hour does not become a storm of calls. Once the cap is reached the session view stops offering the avatar, so candidates go straight to the orb.
- The log shows one line per read: `[avatar-budget] 12 of 45 Simli minutes used this month (2026-11)`. When Simli's answer is not the documented `{ sessions: [...] }` but was still understood as a history, the line ends with what it was: `(Simli sent an object with sessions (null))`.
- When the usage cannot be read, the warning says why and names the fields Simli sent and their kinds, never a value: `[avatar-budget] could not read Simli usage, so new avatar sessions are paused for now: Simli history answered in an unexpected shape: an object with foo (string)`. The next read is tried 30 seconds later.

Rough cost on a paid plan (check Simli's pricing page for current figures): the $10 plan includes 1,000 minutes, which is about 65 fifteen-minute interviews, or around 15 cents of avatar time per interview, plus a few cents of text-to-speech. The free plan's 50 minutes are about three interviews a month.

### When the avatar does not show

A failure explains itself in the Render log within seconds, without anyone opening a browser console. Four lines tell the story, in the order a candidate meets them:

| Log line | What it means |
|---|---|
| `[avatar-budget] ...` | The spending guard's read of Simli's usage (see above). |
| `[avatar] session not started` | The server refused or failed to start the session. Fields: `interview`, `stage` (`session`), `code`, `reason` (`budget_unknown` or `monthly_cap` when it was the guard), `status` (503 when unavailable, 400 otherwise) and `message`. |
| `[avatar] speech not prepared` | The question's audio could not be made (the text-to-speech call failed). Same fields, `stage` = `speech`. |
| `[avatar] reported by the page` | Something only a browser can see: the connection never opened (`stage` = `connect`, including the 15 second timeout), the stream ended or errored while running (`runtime`), or the page's own start-up or audio step failed. |

The page reports through `POST /api/interview/:id/avatar/report` (signed in, rate limited like the other light AI calls). (Until this was fixed the route was written but not listed in the API router, so no report from a browser ever reached the log. `tests/interview/avatar-problem.mjs` now reads the real router and the routes the page calls and fails if they ever disagree.) The text of a report comes from the browser, so it is treated as untrusted: control characters are removed, anything that looks like a token, key or password is replaced by `[hidden]`, the text is cut at 240 characters, the stage must be one of four known words, and the status must be a real HTTP status. A report never carries the candidate's words, an answer or a question, and the route reads no stored data and calls no paid service. The page sends at most six reports per interview and the same failure only once. Healthy endings and a candidate leaving on purpose send nothing.

**What the candidate's browser actually did.** The server can see that a session was made and that speech was requested, but not whether the picture played or the sound came out. So once, a few seconds after the interviewer first speaks (and once more later), the page sends a handful of numbers and yes/no answers under `stage` = `health`: how long the connection took, the picture's size (and whether it is the wide one), whether the picture element is playing, whether the sound element is paused, muted or was blocked by the browser, whether the picture service reported the mouth moving, and how many pieces were played. Only these known fields are kept, each clamped to a sane range; it can carry no text from the candidate. At most two are sent per interview. If a candidate says "I could see her but heard nothing", this line is what to read.

The interview id is logged under the key `interview`, not `session`, because the logger blanks any field called `session` as a possible login token.

### Other settings (all optional)

| Variable | Effect |
|---|---|
| `SIMLI_MONTHLY_MINUTES_CAP` | Monthly cap in minutes, default 45. |
| `SIMLI_CAMERA_ZOOM` | Starting camera zoom for the video, a number above 0 and at most 4. Unset uses Simli's own framing. Try it only if the faces look too distant or too close on the live call. |
| `SIMLI_STREAM_WIDTH`, `SIMLI_STREAM_HEIGHT` | The picture Simli draws. Default 1366 x 768 (16:9) so it fills a laptop screen; any size Simli accepts (both sides 512 to 1920, shape 1:1, 16:9 or 9:16) is used, anything else means the default. |
| `SIMLI_STREAM_FRAMING` | `off` asks for no size at all (Simli's own 768 x 768 square). Use it if Simli ever refuses the wide picture on the current plan: the page then shows the square picture cropped to fill the window. |
| `SIMLI_AVATAR_POSITION_X`, `SIMLI_AVATAR_POSITION_Y` | Where the person sits on the canvas, 0 to 1 (default centred across, 1 = bottom edge). |
| `SIMLI_CHARACTER_01_FACE_ID` … `SIMLI_CHARACTER_09_FACE_ID` | Use a custom face instead of the preset for that interviewer. |
| `SIMLI_BASE_URL` | Leave empty for Simli's default. |
| `INTERVIEW_TTS_MODEL`, `INTERVIEW_TTS_VOICE` | Speech model and the fallback voice. The delivery instructions are only sent to `gpt-4o*` speech models; older ones would reject them. |
| `INTERVIEW_TTS_VOICE_MAP` | Optional JSON such as `{"1":"marin","3":"cedar"}`: another OpenAI voice for individual interviewers (ids 1 to 9). Bad entries are ignored one by one. |
| `INTERVIEW_TTS_INSTRUCTIONS` | Optional extra delivery guidance (at most 300 characters, one line) added to every spoken line, for example `Speak a little slower.` |
| `INTERVIEW_AUDIO_POLISH` | `off` sends the voice exactly as the model made it (no trimming of leading and trailing silence, levelling or fades). Default on. |

### How the pieces fit

```
server                                                   browser
------                                                   -------
getAvatarProvider(env)  -> session.avatar  ------------> useInterviewAvatar
  none | simli | internal   {character_id, available,      connect(): POST /avatar/session
                             provider}  (no key, no         SimliClient(token, video, audio, ice)
                             face id, ever)                 speakActiveQuestion(): POST /avatar/speech
                                                              speakClosing():        POST /avatar/speech
                                                              speakAck({ackKind})
                                                              ~6000-byte PCM chunks -> SimliClient, paced to
                                                              the clock, a quarter of a second ahead
                                                              (lib/interview/speech-pacer.js)
POST /avatar/session
  budget.check()  -- usage from Simli history, cap, fail closed
  /compose/token  -- faceId, maxSessionLength cut to what is left
  /compose/ice
POST /avatar/speech   body: nothing | {repeat: true} | {kind: 'closing' | 'ack'}
                      plus {part: 0..49}, {qid: '<question id>'} and, for 'ack',
                      {ackKind: 'long' | 'unsure'} (a closed word; the plain line has none)
  refused, before anything is paid for, unless the interview is a
  VIDEO interview that is still running and whose interviewer can
  be shown (the goodbye may arrive just after the interview was
  marked complete): avatar-not-video, avatar-not-running,
  avatar-unavailable (picture service off, or out of minutes)
  question text from the STORED session (nothing from the client);
  the first question of a video interview comes with its greeting,
  the goodbye is composed here and only after the interview ended;
  'ack' ("mm-hm, thank you") is a fixed line picked by the session's
  seed from the bank named by ackKind; the old 'bridge' ("give me a
  moment") is gone and is refused (avatar-no-kind)
  a long question is cut at a natural break into parts (the first
  short, so the first words come quickly) and the page asks for
  them one at a time; each part is cached for ten minutes
  (24 MB, in memory); a job that never answers is given up on after
  25 seconds so it cannot block that line for good. Starting an
  interview prepares only the first question; after each answer the
  next question and the plain "mm-hm" for the turn after it are
  prepared in the background (and the page asks for the bank that
  fits ahead as soon as the candidate starts speaking; acknowledgement
  lines are kept six hours, they are the same for everyone), so most
  requests are a cache hit and nobody pays for lines an abandoned
  interview never needed
  voice + delivery from the roster and the last answer's verdict
  OpenAI gpt-4o-mini-tts (PCM 24 kHz) -> resample 16 kHz -> base64
```

The Simli key stays on the server. The browser receives a token that lives five minutes and the connection servers, and never calls the SDK helpers that take the key. The interview page asks for nothing but the session id and, for speech, one of two closed switches (say the question again without the greeting; say the goodbye): the character and the words come from the stored session and from the server's own writer, so the avatar cannot be pointed at a different person or made to say something else. The question-choice, answer-analysis and coverage code never references the avatar or its delivery; the tests check that.

### Honest limits

- **No expression control, and that caps how lifelike it can look.** Simli's realtime API accepts audio, not "smile", "nod" or "look concerned" (its docs list playing animations on command as upcoming). The picture is generated by Simli's model: lip-sync, blinking and small head and shoulder movement come from it, and between sentences it plays its own idle motion (the session is created with `handleSilence`). Empathy is therefore carried by the voice and the wording. More human body language (nodding while you answer, gestures, a changing expression) is not something this service can be told to do; it would take a different provider, probably a paid one, and a decision about cost.
- **Slow replies are shortened, not hidden.** After an answer is sent the server scores it and chooses the next question. Production logs showed 7 to 9 seconds for that, mostly because the question writer was rejected by the checker and run a second time on every turn; that retry is gone on the common path (see `docs/interview-realism.md`). The turn still takes whatever scoring and writing take (an estimated 5 to 6 seconds), and the candidate hears a short "mm-hm" at once and then quiet, with a still "Noting your answer" on the screen. Nothing asks them to wait and nothing fills the quiet with words. The server and the page write `[turn-latency]` log lines (numbers only) so the real figure can be read after each interview.
- **A quick turn can cut off a long thought.** The live interviewer replies after about 1.3 to 1.7 seconds of quiet (longer after something that sounds unfinished, 6 seconds after "let me think"). A candidate who pauses for longer than that in the middle of a thought can be cut off; pausing the interview or typing the answer avoids it.
- **The interviewer is not hidden.** The welcome screen, before anything starts, says once and calmly: "AI-led interview: your interviewer is an AI, so treat it like a real call." Inside the call nothing repeats it, nothing says "avatar" or "thinking", and the interviewer never claims to be a person (the greeting and goodbye say who they are and what the conversation is for, nothing more). That is a deliberate line: telling people they are talking to an AI is a transparency duty in a growing number of places (for example Article 50 of the EU AI Act) and the right thing to do either way, and it costs the experience very little. Do not remove it, and do not add wording that suggests a human is on the call.
- **Face match is approximate.** The presets are a fixed set. Leila H. is described with a hijab and no preset wears one; Rajiv M. and Daniel K. have no glasses; Peter H. looks younger than described. A custom face (paid plan) fixes any of these. Differences like these show only in the picture, never in anything said.
- **Not fully tested against the live service.** The code follows Simli's published contract and is tested against fakes (no key was available in the build environment). The first real interview after switching it on found one gap that a fake could not (the guard's reading of a brand-new account, fixed above), and once that was fixed the live face did appear on a real candidate's screen, so the token, connection and video steps have been seen working. What nobody has seen live yet: the interviewer speaking every line through that face (the speech-to-face hand-over, lip-sync and sound quality on real machines), the wide 1366×768 picture (whether the free plan accepts that size; if it does not, the connection is retried without it), the full-screen call layout and how the face is framed in it. The browser tests draw a still photo in place of the live video, so they prove the layout and the timing, not what the real face looks like. The page now sends one small "health" report after the first spoken line (did the face play, did the sound start, a few timings), so the first real interview shows in the Render log as an `[avatar] health` line. Watch the Render log for `[avatar-budget]`, `[avatar]` and `[simli]` lines. If the framing looks off, try `SIMLI_CAMERA_ZOOM`.
- **The greeting and goodbye are fixed pools of wording, not a conversation.** They vary by the interview's seed and the interviewer's warmth but are not generated, so they cannot react to the candidate beyond the role, company and first name. The interviewer's reactions during the interview are the engine's existing lead-ins before a changed topic. If a candidate's profile has no usable first name the greeting simply omits it.
- **The greeting adds roughly 15 to 20 seconds of avatar time per interview**, and the goodbye roughly 10, counted against the monthly minute cap like everything else the avatar says.
- **The candidate's first name is sent to the voice service** (OpenAI text-to-speech) as part of the spoken greeting and goodbye, because the avatar has to say it. It is not in any prompt a model reads.
- **Voices were not listened to.** The voice names are real OpenAI voices chosen to match each person's presented gender and manner; whether each sounds right is a matter of taste. Change `AVATAR_VOICES` to taste.
- **Cost depends on Simli's current pricing**, which the cap bounds in minutes but not in dollars. Check their pricing page before raising the cap.

## Tests

```
npm run test:avatars            # all of the below
npm run test:avatar-provider    # the provider switch and the nine-face mapping
npm run test:photoreal-avatar   # the spending guard, voices and delivery (including the goodbye's tone), the service wiring and the rules for when the server will make speech at all, the failure log and report route (and that every route the page calls is reachable through the router), how a line is cut into parts, the short-lived speech cache with its 25 s deadline, the pacer that hands sound to the face at speaking pace, and the browser hook (greeting, repeat and goodbye requests, interrupting, a question that was not heard being asked again)
npm run test:interviewer-opening  # the greeting, goodbye and "mm-hm" writers (three banks), and the wait for the goodbye
npm run test:no-waiting-words   # nothing the candidate reads or hears asks them to wait
npm run test:internal-avatar    # the illustrated in-house avatar
npm run test:create-simli-character
```

None of them needs a key or a network: the network is faked, and a fake that is asked for anything unexpected fails the test.
