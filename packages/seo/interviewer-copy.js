// The words and sizes the interviewer screens share (the home page's video scene, and the screen on /video-interview and /pricing).
//
// Plain JS with no imports, so the screens that run in the browser can use it without taking the roster of interviewers
// (services/interview/interviewer-persona.js) along with them: the server hands them the nine interviewers as data
// (packages/seo/video-interviewers.js), and this file holds only what they say around that data. tests/policy/policy-content.test.mjs reads
// it too, so every sentence here is checked without a browser.

/** Pixels on a side: the picture shown on the screen, and the small round one in the row of nine. */
export const PHOTO_SIZE = 512
export const THUMB_SIZE = 96

// The note under the screen. It says what the visitor is looking at (a recording, or only a line with a face), that the interviewers are AI,
// and what a real interview is: live, built on the candidate's own answers, with the nine in turn (so nobody expects to choose who interviews
// them), and the face shown only when the video service is on (services/interview/avatar/index.js: the default is the voice alone).
export const CAPTION_WITH_CLIPS = 'A recording made in advance. The interviewers are AI. A real interview is live, follows up on your own answers and takes the nine interviewers in turn; the face shows when the video service is on.'
export const CAPTION_WITHOUT_CLIPS = 'An example opening line. The interviewers are AI. A real interview is live, follows up on your own answers and takes the nine interviewers in turn; the face shows when the video service is on.'

/** The note under the screen: `hasClips` is whether any interviewer has a recording to play. */
export function captionFor(hasClips) {
  return hasClips ? CAPTION_WITH_CLIPS : CAPTION_WITHOUT_CLIPS
}

/** What a recording that cannot be played says on the screen (the line is above it, as text, so nothing is lost). */
export const CLIP_FAILED_TEXT = 'This recording could not be played here. The question is above, as text.'

/** What a screen reader is told. While a clip plays it is told who is asking, not the line itself: the clip says the line aloud, and a screen
 * reader reading it at the same moment would talk over it. The line is always on the screen as text. When the last clip could not be played it
 * is told so. An empty string otherwise. */
export function spokenStatus({ person, speaking = false, failed = false }) {
  if (!person) return ''
  if (speaking) return `${person.name} is asking an example question.`
  if (failed) return CLIP_FAILED_TEXT
  return ''
}
