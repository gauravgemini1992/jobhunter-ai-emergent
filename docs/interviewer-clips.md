# Interviewer clips: the nine interviewers, talking

The home page, `/video-interview` and `/pricing` show the nine interviewers with their real, photo-style faces (the faces the live video interview animates, see [interview-avatars.md](./interview-avatars.md)). A short recording of each one saying an example opening line makes those screens move: the visitor presses play, hears the interviewer's own voice and sees their face talk, before they have signed up for anything.

The recordings are made **once, by an admin, from the admin clip maker**. They are never made for a visitor: a visit to the public pages costs nothing, calls no outside service and sends nothing anywhere. Until the nine recordings have been made, looked at and added to the site, the pages show each interviewer's photograph and example line as text, with no play button, and say so honestly ("an example opening line").

## How the pieces fit

```
admin clip maker  ->  nine recordings on Simli  ->  ingest tool  ->  files + list in the repository  ->  the public pages
(/admin/interviewer-clips)   (their address is kept      (shrinks, checks,         (public/interviewers/clips/,      (play button, poster,
                              in our database)           writes)                   packages/seo/interviewer-clips.js) caption)
```

1. **Who says what.** `services/interview/avatar/clip-maker.js` reads everything from the places the live call reads it: the roster (`services/interview/interviewer-persona.js`), the example line (`services/interview/interviewer-example-lines.js`, the same words the pages show), the voice and delivery (`speech-style.js`) and the face (`character-assets.js`). A recording can therefore never be of a different person, voice or line than the call and the pages.
2. **The voice.** The live call's own routine makes the speech (`SimliAvatarProvider.prepareSpeechAudio`: OpenAI text-to-speech, brought to 16 kHz and polished), so a clip sounds exactly as the interviewer sounds in the call.
3. **The face.** The sound is sent to Simli's static video service (`POST https://api.simli.ai/static/audio`, key in the `x-simli-api-key` header, a 768 by 768 picture). Simli answers when the video is ready with its address. The answer is only accepted when that address is `https` on Simli's own host with no login in front of it.
4. **Keeping track.** `clip-jobs.js` holds the rules (below); `clip-store.js` keeps one document per interviewer in `interviewer_clip_jobs` and one per start in `interviewer_clip_starts` (which MongoDB removes by itself after two days). They hold the address of a public video and the words spoken. They hold no key and no personal data other than the admin's own user id.
5. **Onto the site.** `scripts/interviewers/ingest-clips.mjs` downloads the nine videos, shrinks each to 512 by 512 H.264 with sound (about 500 KB for eight seconds), cuts the first frame as a JPEG poster and writes the list in `packages/seo/interviewer-clips.js`.

## Making the recordings (admin)

Sign in as an admin and open **Admin, Interviewer clips**. It lists the nine interviewers, each with their face, voice and example line.

- **Make all nine** starts the whole set. **Make this one** (or **Make again**, or **Try again**) starts one. Both ask "are you sure" on the page, with a second press: starting uses our Simli account and the speech service. A browser pop-up is never used.
- A recording takes about a minute and they are made **one after the other**, so a full set takes about ten minutes. You can leave the page and come back; the page refreshes itself every few seconds while something is being made.
- Each recording shows as **Not made**, **Being made**, **Ready** (with a video to watch, its length and when it was made) or **Failed** (with the reason in plain words). A failure never stops the recordings after it, and can be tried again.
- **Out of date** means the recording was made from a line, voice or face that has changed since. Make it again.
- The page also shows how many recordings were started in the last 24 hours.

### Limits that keep it from wasting money

- Nothing starts without an explicit confirmation (`confirm: true`).
- One recording at a time; one that is already being made is not started a second time.
- At most **27 starts in any 24 hours** (three full sets: one set and two corrections). It is counted from the stored record, so a restart does not reset it.
- Speech longer than **15 seconds** is refused before Simli is asked, so a wrong line cannot become a long, paid video.
- Simli is given four minutes to answer; after that the recording counts as failed.

### The routes (admin only)

Both sit behind the admin check of `app/api/[[...path]]/route.js`, are rate limited as admin routes, and write to the audit log (`interviewer_clips.make`).

- `GET /api/admin/interviewer-clips` answers `{ ok, simli_configured, busy, starts_today, max_starts_per_day, clips: [...] }`. Each clip has `id, name, first_name, face_name, photo, line, voice, status, up_to_date, mp4_url, seconds, made_at, started_at, error`.
- `POST /api/admin/interviewer-clips/make` with `{ "character_ids": "all" | [1, 4], "confirm": true }` answers `202 { accepted, skipped }` at once, `400` without the confirmation, `429` when it would pass the daily limit and `503` when the Simli key is not set on the server.

The Simli key stays on the server (`SIMLI_API_KEY` on Render). It is never in an answer, a log line, a stored document or an error message, and a face id is not in an answer either.

### If the server restarts

The recordings are made by the server process that took the request, in the background. A restart or a deploy while one is being made loses it. The clip shows as **Failed, interrupted** after ten minutes and can be made again. So: **do not release while a set is being made** (a release restarts the server).

## Putting the set on the site (a release of its own)

1. Make all nine and **watch each one** on the admin page: the right person, the right words, the voice, the mouth, nothing odd.
2. Save the list as `status.json`: with the admin page open, run `copy(await (await fetch('/api/admin/interviewer-clips')).text())` in the browser console and paste it into the file.
3. From the repository: `node scripts/interviewers/ingest-clips.mjs status.json --dry-run`, then again without `--dry-run`. It needs `ffmpeg` and `ffprobe`.
4. It writes `public/interviewers/clips/interviewer-0N.mp4` and `interviewer-0N.jpg` for N from 1 to 9 and the nine entries in `packages/seo/interviewer-clips.js`. Commit exactly those files.
5. Run `npm run test:interviewer-clips`, the policy test (`tests/policy/policy-content.test.mjs`) and the video-interview browser test, build, release with approval, then **play each clip on the live site in a real browser** (Chrome, and Safari or an iPhone if possible).

### What the tool refuses, before it downloads or writes anything

It accepts a list only when **all nine** recordings are `ready` **and** `up_to_date`, each at a Simli address, each saying exactly the line on the pages, each in the voice and of the face the live call gives that interviewer, each between 3 and 20 seconds, each with a day it was made. Otherwise it says which interviewer and why, and stops.

After shrinking it looks at what it made: it must be H.264, 512 by 512, have sound (a talking clip without sound is a bug, not a clip), run 3 to 20 seconds and weigh under 2 MB. A video that is not square is cropped to the middle, never squashed. **Nothing is written until all nine have passed**, so a failure on the fifth leaves the repository exactly as it was. Files in the clips folder that are not one of the eighteen are removed, so no leftover is shipped.

It never reads a key, never sends anything but a plain `GET` to the addresses in the list and never touches the database.

## What the pages do with the list

`packages/seo/interviewer-clips.js` holds `{ file, poster, seconds, bytes, hash, line, voice, faceId, madeAt }` for each interviewer: **all nine or none**. `tests/policy/policy-content.test.mjs` checks every field against the files, the roster and the live call, so:

- a line cannot be changed without making the recording again (the test fails until the list is rewritten for the new line);
- the address of a clip carries its fingerprint (`?v=<hash>`), so a clip that is made again is never shown from a browser's or network's old copy (clips are cached for a year);
- the folder holds exactly the files the list names.

With a list, the screen shows the first frame of the clip at rest, a play button, the interviewer's name and line, and plays the clip when pressed (one at a time; a clip only starts loading when it is pressed, so the pages stay light). If a clip cannot be played the screen says so and shows the question as text. A screen reader is told who is asking, not the line, because the recording says it. The note under the screen says "a recording made in advance" only when a recording can be played.

## Licence and honesty

- The nine faces are Simli's preset gallery faces. Simli's pages say nothing about using them in marketing. **Ask Simli to confirm in writing** that the faces may be used on our public pages before the pages are promoted widely. If they say no, the long-term fix is custom faces (a paid-plan feature; `scripts/avatar/create-simli-character.mjs`), including one made from the repository's reference portrait for Amara.
- The screens and the note under them always say the interviewers are AI, and that a real interview is live, built on the candidate's own answers and takes the nine interviewers in turn.
- If `SIMLI_CHARACTER_0N_FACE_ID` is ever set on the server for a custom face, the recording is of that face and the list will name the preset one; change the table in `character-assets.js` at the same time.

## Tests

- `npm run test:interviewer-clips` runs `tests/interview/clip-maker.mjs` (the maker, the job rules, the admin routes, the secrets) and `tests/interview/ingest-clips.mjs` (the ingest tool on nine made-up videos). Neither calls a paid service.
- The browser test `tests/e2e/video-interview.spec.js` runs the screens without recordings and, with `E2E_FAKE_CLIPS=1`, with nine stand-in recordings that exist only in the test's temporary copy (never in the repository).
