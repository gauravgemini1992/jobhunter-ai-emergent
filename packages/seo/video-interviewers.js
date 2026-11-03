// The nine interviewers, for the pages that show them (packages/seo/InterviewerStage.jsx on /video-interview and /pricing, and the video
// scene of the home page, packages/seo/HomeInterviewer.jsx).
//
// Who they are and how each goes about an interview is read from the one roster (services/interview/interviewer-persona.js), so a name or a
// manner is never typed twice and nobody is invented here. What this file adds is one EXAMPLE opening line for each, written to match the
// manner the roster gives that person (a warm interviewer puts you at ease, a direct one gets to the point, a formal one asks for evidence),
// the picture of their face, and the recorded clip of them saying that line once it has been made (packages/seo/interviewer-clips.js).
// The pages label the line as an example: a real interview asks questions built from the candidate's own resume and set-up choices, and the
// interviewer opens with the role and company the candidate typed, so these lines are the style of an opening, not a script.
//
// The faces are the REAL ones: the same photo-style faces the live video interview animates (services/interview/avatar/character-assets.js),
// never a drawing. A visitor must see here the people they will meet there.
//
// Plain JS and no React, so tests/policy/policy-content.test.mjs can check every line without a browser. It is used by the server (the pages
// hand the nine interviewers to the screens as data) and by tests: the screens that run in the browser take only what they are given, and the
// words around the data are in packages/seo/interviewer-copy.js (which has no imports), so the roster is not sent to the browser with them.
import { INTERVIEWER_CHARACTERS } from '@/services/interview/interviewer-persona'
import { EXAMPLE_LINES } from '@/services/interview/interviewer-example-lines'
import { INTERVIEWER_CLIPS } from '@/packages/seo/interviewer-clips'
import { PHOTO_SIZE, THUMB_SIZE } from '@/packages/seo/interviewer-copy'

export { PHOTO_SIZE, THUMB_SIZE, CAPTION_WITH_CLIPS, CAPTION_WITHOUT_CLIPS, CLIP_FAILED_TEXT, captionFor, spokenStatus } from '@/packages/seo/interviewer-copy'

// id -> the example line, from services/interview/interviewer-example-lines.js (the admin clip maker has each interviewer say exactly these words).
export { EXAMPLE_LINES }

/** Added to the address of every picture. Raise it whenever a picture in public/interviewers is replaced, so that a browser, or the network
 * in front of the site, never keeps showing the old one (they are kept for a year). A clip's address carries its own fingerprint instead
 * (`hash` in packages/seo/interviewer-clips.js), which changes by itself whenever the clip is made again. */
export const INTERVIEWER_ASSET_VERSION = '1'

const photoUrl = (path) => `${path}?v=${INTERVIEWER_ASSET_VERSION}`
const clipUrl = (file, entry) => `/interviewers/clips/${file}?v=${encodeURIComponent(entry.hash || entry.madeAt || INTERVIEWER_ASSET_VERSION)}`

const capital = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text)

/**
 * The nine interviewers in roster order:
 *   { id, name, firstName, manner, line, photo, thumb, still, alt, clip }
 * `manner` is the roster's own short description ("warm and conversational"), `line` the example opening line. `photo` is the interviewer's
 * face, `thumb` the small round version of it, and `still` the picture shown while no clip plays (the first frame of the clip when there is
 * one, so nothing jumps when it starts; otherwise the photo). `clip` is { src, poster, seconds } or null when none has been made yet.
 * `clips` is injectable for tests; the pages use the real list.
 */
export function videoInterviewers(clips = INTERVIEWER_CLIPS) {
  return INTERVIEWER_CHARACTERS.map((character) => {
    const name = character.displayName
    const entry = clips?.[character.id] || null
    const photo = photoUrl(`/interviewers/${character.slug}-${PHOTO_SIZE}.jpg`)
    const clip = entry
      ? {
        src: clipUrl(entry.file, entry),
        poster: entry.poster ? clipUrl(entry.poster, entry) : null,
        seconds: entry.seconds,
      }
      : null
    return {
      id: character.id,
      name,
      firstName: String(name).split(/\s+/)[0].replace(/\.$/, ''),
      manner: capital(String(character.personality?.baseCommunicationStyle || '').split(' — ')[0]),
      line: EXAMPLE_LINES[character.id] || '',
      photo,
      thumb: photoUrl(`/interviewers/${character.slug}-${THUMB_SIZE}.jpg`),
      still: clip?.poster || photo,
      alt: `${name}, an AI interviewer`,
      clip,
    }
  })
}
