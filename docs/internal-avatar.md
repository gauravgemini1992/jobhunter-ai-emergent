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

These illustrated portraits are **not** shown on the public pages. The video scene of the home page, `/video-interview` and `/pricing` show the real, photo-style faces of the same nine interviewers (the faces the live Simli call animates) and, once they have been made, recordings of each one saying an example line. See [interview-avatars.md](./interview-avatars.md) for the faces and [interviewer-clips.md](./interviewer-clips.md) for the recordings.

Release 12 had shown these drawings there as a preview, and a visitor pointed out the obvious: a page that sells a realistic video interview must not show cartoon faces. Release 13 removed the preview (the nine drawings, the device-voice example lines and the code that fetched them when the visitor scrolled near). The drawings remain only as the opt-in `internal` provider and in the gallery above. `packages/voice/browser-provider.js` still takes the `shouldSpeak` and `localOnly` options the preview needed; they are generic and tested (`tests/interview/internal-avatar-speech.mjs`, section 5).

## Honest limits

- **Stylised, not photoreal.** These are illustrated portraits, which is why they are not the default. The realistic faces come from Simli (see [interview-avatars.md](./interview-avatars.md)).
- **Voices depend on the device.** A Mac, a Windows PC and a phone each ship different free voices, from natural neural voices to plainly robotic ones. The mapping is stable per device, not identical across devices. English voices only.
- **Lip-sync is estimated** from the words and the browser's timing events, not from the audio. It reads as natural speech but is not phoneme-exact.
- **No audio is generated, stored or uploaded**, and no new network call, cookie or storage key was added.
- A device with no speech engine still shows the faces; the page says plainly that sound is unavailable.

## Extending

- **Expressions on cue:** the face already supports all twelve of the roster's expressions (try each in the gallery). The interview page does not drive them yet; it lets the face choose from what is happening (speaking, listening, thinking). To drive one, pass `expression` to `InternalInterviewerFace`, choosing it with `suggestExpression()` from `interviewer-persona.js`, which is deliberately forgiving: a weak or vague answer never maps to a negative-looking expression.
- **A tenth interviewer:** add the character to `interviewer-persona.js`, add a look to `looks.js` (the looks test requires one per roster character) and a row to `TUNING` in `voice-profile.js`.
- **Better voices later:** a small neural text-to-speech model that runs inside the browser would give every device the same high-quality voices for the price of a one-off download, with `speechSynthesis` kept as the fallback. Not built; the lip-sync and face code would not change.
