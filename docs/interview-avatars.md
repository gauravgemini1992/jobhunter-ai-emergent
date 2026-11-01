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

- A real-looking person on a video tile (waist-up, natural blinking and head movement) whose mouth follows the interviewer's voice.
- A different person and a different voice for each of the nine interviewers, as in the roster in `services/interview/interviewer-persona.js`. Which one a candidate meets is still decided by the existing rotation and stored on the session; the avatar never changes it.
- Warmth that comes through the voice. The faces themselves have no expression control (see the limits), so the delivery changes with the moment of the interview: welcoming at the start, genuinely appreciative after a strong answer, gentle, patient and reassuring after a weak one, attentive in between. The tone is picked from the last answer's stored verdict, so it adds no AI call, and it only changes how the already-chosen question is said, never what is asked or how anything is scored.
- If the avatar is unavailable for any reason (monthly cap reached, Simli down, the connection dropping mid-interview), the page carries on with the normal voice and orb. The interview is never blocked by the avatar.

### Who plays whom

Faces are Simli's ready-made preset faces, which work on every plan including the free one and need no upload. They were matched to the roster's own description of each person. Voices are OpenAI voices (`gpt-4o-mini-tts`), no two interviewers sharing one.

| # | Interviewer | Simli face | Voice | Manner |
|---|---|---|---|---|
| 1 | Amara O. | Sara | coral | warm and conversational |
| 2 | Rajiv M. | Victor | echo | measured and precise |
| 3 | Yuki T. | Tina | sage | calm and structured |
| 4 | Peter H. | Hank | onyx | relaxed and encouraging |
| 5 | Camila R. | Elena | nova | direct and efficient |
| 6 | Jamal B. | Jordan | verse | energetic and approachable |
| 7 | Leila H. | Zahra | shimmer | formal and rigorous |
| 8 | Daniel K. | Daniel | ash | thoughtful and curious |
| 9 | Susan W. | Sophie | alloy | polished and even-handed |

The face ids live in `services/interview/avatar/character-assets.js` (`SIMLI_PRESET_FACES`) and the voices in `services/interview/avatar/speech-style.js` (`AVATAR_VOICES`). A custom face (paid plan) replaces one preset with no code change, by setting `SIMLI_CHARACTER_0N_FACE_ID` (N = 1 to 9) to the face id. `scripts/avatar/create-simli-character.mjs` makes one from a portrait. Only Amara O. has a reference portrait in the repo today (`services/interview/avatar/reference-portraits/character-01-amara.png`); any other custom face needs a portrait that matches that interviewer's description in the roster.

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

The page reports through `POST /api/interview/:id/avatar/report` (signed in, rate limited like the other light AI calls). The text of a report comes from the browser, so it is treated as untrusted: control characters are removed, anything that looks like a token, key or password is replaced by `[hidden]`, the text is cut at 240 characters, the stage must be one of four known words, and the status must be a real HTTP status. A report never carries the candidate's words, an answer or a question, and the route reads no stored data and calls no paid service. The page sends at most six reports per interview and the same failure only once. Healthy endings and a candidate leaving on purpose send nothing.

The interview id is logged under the key `interview`, not `session`, because the logger blanks any field called `session` as a possible login token.

### Other settings (all optional)

| Variable | Effect |
|---|---|
| `SIMLI_MONTHLY_MINUTES_CAP` | Monthly cap in minutes, default 45. |
| `SIMLI_CAMERA_ZOOM` | Starting camera zoom for the video, a number above 0 and at most 4. Unset uses Simli's own framing. Try it only if the faces look too distant or too close in the live tile. |
| `SIMLI_CHARACTER_01_FACE_ID` … `SIMLI_CHARACTER_09_FACE_ID` | Use a custom face instead of the preset for that interviewer. |
| `SIMLI_BASE_URL` | Leave empty for Simli's default. |
| `INTERVIEW_TTS_MODEL`, `INTERVIEW_TTS_VOICE` | Speech model and the fallback voice. The delivery instructions are only sent to `gpt-4o*` speech models; older ones would reject them. |

### How the pieces fit

```
server                                                   browser
------                                                   -------
getAvatarProvider(env)  -> session.avatar  ------------> useInterviewAvatar
  none | simli | internal   {character_id, available,      connect(): POST /avatar/session
                             provider}  (no key, no         SimliClient(token, video, audio, ice)
                             face id, ever)                 speakActiveQuestion(): POST /avatar/speech
                                                              20 ms PCM chunks -> SimliClient
POST /avatar/session
  budget.check()  -- usage from Simli history, cap, fail closed
  /compose/token  -- faceId, maxSessionLength cut to what is left
  /compose/ice
POST /avatar/speech
  question text from the STORED session (nothing from the client)
  voice + delivery from the roster and the last answer's verdict
  OpenAI gpt-4o-mini-tts (PCM 24 kHz) -> resample 16 kHz -> base64
```

The Simli key stays on the server. The browser receives a token that lives five minutes and the connection servers, and never calls the SDK helpers that take the key. The interview page asks for nothing but the session id: the character and the words come from the stored session, so the avatar cannot be pointed at a different person or made to say something else. The question-choice, answer-analysis and coverage code never references the avatar or its delivery; the tests check that.

### Honest limits

- **No expression control.** Simli's realtime API accepts audio, not "smile" or "look concerned" (its docs list playing animations on command as upcoming). Empathy is therefore carried by the voice and the wording, and by the lip-synced face moving naturally with it. Listening and idle moments look the weakest, because the face is only animated while it has audio to follow.
- **Face match is approximate.** The presets are a fixed set. Leila H. is described with a hijab and no preset wears one; Rajiv M. and Daniel K. have no glasses; Peter H. looks younger than described. A custom face (paid plan) fixes any of these. Differences like these show only in the picture, never in anything said.
- **Not fully tested against the live service.** The code follows Simli's published contract and is tested against fakes (no key was available in the build environment). The first real interview after switching it on found one gap that a fake could not (the guard's reading of a brand-new account, fixed above); the live token, ICE and video steps have not yet been seen working. Watch the Render log for `[avatar-budget]`, `[avatar]` and `[simli]` lines. If the framing looks off, try `SIMLI_CAMERA_ZOOM`.
- **Voices were not listened to.** The voice names are real OpenAI voices chosen to match each person's presented gender and manner; whether each sounds right is a matter of taste. Change `AVATAR_VOICES` to taste.
- **Cost depends on Simli's current pricing**, which the cap bounds in minutes but not in dollars. Check their pricing page before raising the cap.

## Tests

```
npm run test:avatars            # all of the below
npm run test:avatar-provider    # the provider switch and the nine-face mapping
npm run test:photoreal-avatar   # the spending guard, voices and delivery, the service wiring, the failure log and report route, the browser hook
npm run test:internal-avatar    # the illustrated in-house avatar
npm run test:create-simli-character
```

None of them needs a key or a network: the network is faked, and a fake that is asked for anything unexpected fails the test.
