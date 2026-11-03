# In-house illustrated interviewer avatars (free, opt-in)

> **Status.** These illustrated portraits are **not the default and not what candidates see inside an interview**. They were judged too stylised for the product, which wants realistic faces: see [interview-avatars.md](./interview-avatars.md) for the realistic (Simli) avatars and for the switch that decides everything. This avatar stays in the code as a zero-cost option (`INTERVIEW_AVATAR_PROVIDER=internal`), loaded only when selected. The same faces are also shown, as an interactive preview, on three public pages: see [On the public pages](#on-the-public-pages).

The video interview has nine AI interviewers. Each one is a portrait **drawn in code and animated live in the candidate's own browser**, and each one speaks with a **voice the candidate's device already has**. There is no video service, no API key, no per-minute bill and no audio file to host.

## What the candidate sees and hears

- A head-and-shoulders portrait of the interviewer who was assigned to their session (`persona.character`, the same nine people as `services/interview/interviewer-persona.js`). Their name is in the caption under the face ("Amara O. is asking…").
- The face is alive while idle: it breathes, blinks, glances around a little and drifts slightly. It listens (attentive eyes, small nods) while the candidate answers and looks thoughtful while the answer is being evaluated.
- When the interviewer asks a question, the mouth follows the voice: opening on vowels, closing on b / m / p, showing teeth for "ee" and "f", pausing at commas and full stops.
- With "reduce motion" switched on in the operating system, all the idle movement stops. The mouth still follows the speech, because that is content, not decoration.
- Hidden browser tab: the animation pauses and costs nothing.

## Turning it on

One environment variable decides everything. It is read on the server for every session, so a change on Render takes effect on the next deploy or restart with no code change.

| `INTERVIEW_AVATAR_PROVIDER` | Result |
|---|---|
| `internal` | **These illustrated avatars.** Nothing else to configure. |
| unset, empty, `none`, `auto` or any typo | **No avatar (default).** The interview page shows the plain Nova voice orb it always had. |
| `simli` | The realistic Simli avatars, see [interview-avatars.md](./interview-avatars.md). |

The browser never receives a face id or a credential: the session view only carries `avatar = { character_id, available, provider }`. This avatar's code (face, animation, lip-sync) is loaded on demand, only for a session whose provider is `internal`, so it adds nothing to the interview page for anyone else.

## How it works

```
server                                       browser
------                                       -------
getAvatarProvider(env)  ──►  session.avatar  ──►  useInternalAvatar(avatarMeta)
  internal | simli | none     {provider:'internal'}   look + voice profile for the character
                                                       │
interview page asks a question ───────────────────────►│ speak(text, voiceProfile, onStart, onBoundary, onEnd)
                                                       ▼
        speechSynthesis (device voice) ── start / word-boundary / end events
                                                       ▼
        lip-sync controller (text → mouth shapes, re-timed by those events)
                                                       ▼
        face driver (one animation loop) ── animator (blink, gaze, sway, expression) ──► SVG portrait
```

**Server.** `services/interview/avatar/index.js` picks the provider. `InternalAvatarProvider` has no network or vendor behind it: it only confirms the character has a portrait (`internalFaceId`) and returns a marker session that tells the browser to render locally. `character-assets.js` resolves the per-provider asset, and `interview.service.js` puts the public `avatar` block on the session view.

**Voices.** `packages/voice/voice-selection.js` chooses, deterministically, which of the device's installed voices a given interviewer uses: English voices only; voices of the interviewer's gender first (judged from the voice name), then voices whose gender is unknown, and another gender's voice only as a last resort; the best voices first (neural and premium before basic, never the novelty voices); and the interviewer's `slot` picks among the best four, so interviewers of the same gender get different voices when the device has enough of them. When two interviewers still land on the same voice, their small pitch and pace offsets (`services/interview/avatar/internal/voice-profile.js`) keep them sounding like two people. The same interviewer on the same device always gets the same voice. Accent is deliberately **not** derived from a character's background, because the roster is written to avoid exactly that stereotype.

**Lip-sync.** A web page cannot read the samples of the browser's built-in voice, so there is no audio to analyse. `lipsync.js` turns the words into a mouth-shape timeline and re-synchronises it to the real voice using the start and word-boundary events the browser does give us. If a browser reports no boundaries, the timeline simply runs from the text and the speaking rate. Accuracy is about plus or minus 100 ms, which a viewer cannot tell apart from the real thing. If the voice never reports that it started, the face driver estimates after 700 ms so the mouth is never frozen while sound is playing.

**Animation.** `face-driver.js` is a framework-free loop (about 45 frames a second, capped step so a background tab cannot cause a jump). It asks `animator.js` for the pose, and `rig.js` turns a pose into SVG attribute changes on a 25-part rig. Each interviewer has its own seed, so nine faces never blink in step, and every random behaviour is seeded, so tests are exact.

**Portraits.** `looks.js` holds the nine looks (skin, hair, eyes, glasses, facial hair, outfit, background). `rig.js`, `rig-hair.js`, `rig-outfit.js` and `svg-kit.js` draw them. A look is data, so adding or retouching a person never touches the animation code.

## Where the code is

| Area | Files |
|---|---|
| Provider switch | `services/interview/avatar/index.js`, `internal/internal-provider.js`, `character-assets.js`, `interview.service.js` |
| Browser glue | `hooks/useInternalAvatar.js`, `packages/ui/interview/InternalInterviewerFace.jsx`, `hooks/useNovaVoice.js`, `app/(dashboard)/interview/page.jsx` |
| Voice | `packages/voice/voice-selection.js`, `packages/voice/browser-provider.js`, `internal/voice-profile.js` |
| Face | `internal/face-driver.js`, `animator.js`, `lipsync.js`, `rig.js`, `rig-hair.js`, `rig-outfit.js`, `svg-kit.js`, `looks.js` |
| Preview | `scripts/avatar/build-internal-avatar-gallery.mjs`, `scripts/avatar/internal-avatar-gallery.entry.js` |

(`internal/` is `services/interview/avatar/internal/`.)

## Looking at it and testing it

```
npm run build:avatar-gallery        # writes ./internal-avatar-gallery.html (one self-contained page)
npm run test:internal-avatar        # every offline suite for this illustrated avatar, plain node + jsdom
npm run test:avatars                # all avatar suites: provider switch, realistic avatars, this one
```

The gallery shows all nine interviewers; press **Speak** on one or **Hear all nine** to compare the voices your own device gives them. It runs exactly the modules the live interview runs, so it is also the quickest way to look at a change to a portrait, an expression or a voice. Open it in Chrome, Edge or Safari. Nothing needs a network.

## On the public pages

The same nine faces, motion and voices are also shown as a **preview** on three public pages, so a visitor can meet the interviewers before signing up: the video scene of the home page, `/video-interview` and `/pricing`. The preview does not depend on `INTERVIEW_AVATAR_PROVIDER` (that switch only decides what a candidate sees inside an interview) and never calls Simli or any other service.

- The visitor presses a button, or one of the nine small portraits, and that interviewer says **one example opening line** in a voice from the visitor's own device. The nine lines are written in `packages/seo/video-interviewers.js`, each opening with a greeting and the name; names and manners are read from the roster, so nobody is invented. The line is always on the screen as text, the mouth follows the voice's word timings, **Stop** ends it, and pressing another portrait replaces the first. A real interview does not work this way: the nine come in turn (`resolveInterviewerForNumber`), so no page offers the visitor a choice of who interviews them.
- Nothing is sent or stored: no network call, microphone, camera, cookie or storage key. Sound starts only after a press. **The voice is only ever one installed on the device.** The page asks the provider for `localOnly: true` (`packages/voice/browser-provider.js`), which keeps only voices that say `localService === true`: a "network" voice (the Google voices in Chrome, the "Online" voices in Edge) would send the example line to the browser maker's servers to be turned into sound. When no installed voice can say it, nothing is spoken and the browser's own default voice is not used either, because that may be an online voice too. The face still moves, and a note says no voice on the device played the question. The same provider call takes `shouldSpeak()`, asked once the browser's voice list is in (Chrome fills it in a moment after the page starts), so a line the visitor already stopped, or replaced by another portrait, is never heard afterwards.
- It says what it is: "AI interviewer" beside every face, the line marked "Example", and a caption under the screen: *a preview: drawn faces and your device's own voice; a real interview uses our voice and, when the video service is on, a lifelike face, with the nine interviewers in turn.* (Inside an interview the face is whatever `INTERVIEW_AVATAR_PROVIDER` selects, a lifelike Simli face only when that service is on, or the voice alone.) The wording is pinned by `tests/policy/policy-content.test.mjs`.
- For a screen reader the caption is not a live region (the device voice is already saying the line, and a second voice reading it would talk over the first). A hidden status line says who is asking while a line plays, and includes the line itself only when no voice is heard (`spokenStatus` in `useInterviewerVoice.js`). The main button changes its own label ("Hear Amara ask a question" / "Stop") and so carries no pressed state; the nine portraits are a labelled group of toggle buttons. The home page scene respects the reduced-motion setting.
- A device with no speech engine, or a voice that does not start within 4 seconds (`START_WAIT_MS`), still shows the moving face for as long as the line takes, with the line as text. A voice that starts and never reports its end is stopped after twice the expected time, and never sooner than 8 seconds (`CAP_MIN_MS`), so **Stop** cannot be left showing for ever. Out of view, the live face is swapped for a still drawing and a line being spoken stops; a hidden tab stops it too. A live screen starts as the still drawing and becomes the moving face only once the browser reports that it is on the screen (`useInView(rootRef, { initial: false })`), so a screen that is near but not yet on it never builds a moving face for nothing; a browser without the observer reports "on the screen" at once, so the face moves there as it always did.
- **Fetched when the visitor gets near, so the page does not wait for it.** The code that draws a face, moves it and speaks is large (it is the same code the interview uses), and nobody needs it before they reach the screen. Each page therefore first shows the screen *at rest*: the first interviewer, still, with the line they would open with and the caption, all in the page's own HTML (so a visitor without scripts, and a search engine, read it). Only when the visitor scrolls within about 700 px of the screen (`useNear` in `useInView.js`) is the live screen fetched on its own (`React.lazy`), and it takes the resting screen's place. If it cannot be fetched, the resting screen stays and the page carries on. The resting and live screens are the same markup (`InterviewerStageView.jsx`, `HomeInterviewerView.jsx`; the space for the buttons and portraits is reserved), so nothing changes size or moves when the live one arrives. On `/video-interview` and `/pricing` the first interviewer's face is drawn on the server (`InterviewerStageSlot.jsx`), so the page ships the picture and not the drawing code; on the home page, which is a client page, the resting screen is a plain tile with the interviewer's initials. Measured on a production build, this keeps the first-load JavaScript of the home page at 299 kB (291 kB before the preview existed; 319 kB if the live screen were part of the page) and of `/pricing` at 262 kB (254 before; 286 kB).
- **Nothing moves when another interviewer is chosen.** The nine opening lines are of different lengths and a narrow screen wraps each onto its own number of rows, so a fixed height is never right at every width and in every font. `InterviewerLine.jsx` therefore lays all nine lines in the same cell of a grid, the eight that are not shown invisible and drawn from an attribute (`before:content-[attr(data-line)]`, so they are not text in the page for a screen reader or a search engine), which makes the box as tall as the tallest line at whatever width the screen has. The name and "AI interviewer" are always on two rows (on one row they fit or not depending on the name), and on a narrow screen the main button is two rows tall, because "Hear Daniel ask a question" needs two rows there for some names and the button turns into "Stop" when pressed. Measured at widths from 300 px to 1280 px, with all nine interviewers, speaking and at rest, the main button and the first portrait do not move.
- Code: `packages/seo/InterviewerStageView.jsx` and `HomeInterviewerView.jsx` (what each screen looks like, with no state), `InterviewerLine.jsx` (the box for the opening line), `InterviewerStage.jsx` and `HomeInterviewer.jsx` (the live screens: face, portraits, buttons), `LazyInterviewerStage.jsx` and `LazyHomeInterviewer.jsx` (the resting screens, which fetch the live ones), `InterviewerStageSlot.jsx` (the server page's slot), `InterviewerPicker.jsx`, `InterviewerInitials.jsx`, `useInterviewerVoice.js`, `useInView.js`, `video-interviewers.js`. Tests: `tests/policy/policy-content.test.mjs` (every line is checked, and the page's static imports are walked to prove the drawing, animating and speaking code is not sent with the page) and `tests/e2e/video-interview.spec.js` (`npm run test:e2e:video-interview`; a stand-in speech engine is installed before the page loads; it also checks that nothing is fetched until the visitor is near, that the resting and live screens take the same space at 320 to 1280 px, and that a slow or failed download leaves the resting screen on the page).

## Honest limits

- **Stylised, not photoreal.** These are illustrated portraits, which is why they are not the default. The realistic faces come from Simli (see [interview-avatars.md](./interview-avatars.md)).
- **Voices depend on the device.** A Mac, a Windows PC and a phone each ship different free voices, from natural neural voices to plainly robotic ones. The mapping is stable per device, not identical across devices. English voices only.
- **Lip-sync is estimated** from the words and the browser's timing events, not from the audio. It reads as natural speech but is not phoneme-exact.
- **No audio is generated, stored or uploaded**, and no new network call, cookie or storage key was added.
- A device with no speech engine still shows the faces; the page says plainly that sound is unavailable.
- **On Linux Chrome with only the Google network voices, the preview is silent by design.** Those voices are online, so they are never used here; the face moves while the visitor reads the line, and the page says no voice on the device played it. Chrome on Windows and macOS, Edge and Safari ship voices that run on the device.

## Extending

- **Expressions on cue:** the face already supports all twelve of the roster's expressions (try each in the gallery). The interview page does not drive them yet; it lets the face choose from what is happening (speaking, listening, thinking). To drive one, pass `expression` to `InternalInterviewerFace`, choosing it with `suggestExpression()` from `interviewer-persona.js`, which is deliberately forgiving: a weak or vague answer never maps to a negative-looking expression.
- **A tenth interviewer:** add the character to `interviewer-persona.js`, add a look to `looks.js` (the looks test requires one per roster character) and a row to `TUNING` in `voice-profile.js`.
- **Better voices later:** a small neural text-to-speech model that runs inside the browser would give every device the same high-quality voices for the price of a one-off download, with `speechSynthesis` kept as the fallback. Not built; the lip-sync and face code would not change.
