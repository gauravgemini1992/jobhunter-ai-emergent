// The recorded example clips of the nine interviewers (public/interviewers/clips/), as the interviewer screens on the home page,
// /video-interview and /pricing know them.
//
// This file is WRITTEN BY scripts/interviewers/ingest-clips.mjs after the clips have been made with the admin clip maker (see
// docs/interviewer-clips.md) and looked at by a person: nothing here is typed by hand. All nine have an entry, or none does (the test fails on
// anything in between, so a visitor is never offered a recording of some interviewers and not others). With no entries the screens show each
// interviewer's picture and example line without a play button, and a page is never broken by a clip that is missing.
//
// An entry is { file, poster, seconds, bytes, hash, line, voice, faceId, madeAt }:
//   file     the MP4 in public/interviewers/clips/
//   poster   the first frame of the clip as a JPEG in the same folder, shown before the clip is played so nothing jumps when it starts
//   seconds  how long it runs
//   bytes    the size of the MP4
//   hash     the first ten characters of the MP4's SHA-256: the address of the clip carries it, so a clip that is made again is never shown
//            from a browser's or a network's old copy. The test fails when it is not the fingerprint of the file in the folder
//   line     the exact words spoken in it. tests/policy/policy-content.test.mjs fails when this is not the example line on the screen, so a
//            line can never be changed without making the clip again
//   voice    the voice the live interview uses for this interviewer (services/interview/avatar/speech-style.js)
//   faceId   the Simli face that was animated (services/interview/avatar/character-assets.js)
//   madeAt   the day it was made (YYYY-MM-DD)
export const INTERVIEWER_CLIPS = Object.freeze({})
