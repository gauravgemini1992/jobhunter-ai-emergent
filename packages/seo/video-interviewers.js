// The nine interviewers, for the pages that show them (packages/seo/InterviewerStage.jsx on /video-interview and /pricing, and the video
// scene of the home page).
//
// Who they are and how each goes about an interview is read from the one roster (services/interview/interviewer-persona.js), so a name or a
// manner is never typed twice and nobody is invented here. What this file adds is one EXAMPLE opening line for each, written to match the
// manner the roster gives that person (a warm interviewer puts you at ease, a direct one gets to the point, a formal one asks for evidence).
// The pages label the line as an example: a real interview asks questions built from the candidate's own resume and set-up choices, and the
// interviewer opens with the role and company the candidate typed, so these lines are the style of an opening, not a script.
//
// Plain JS and no React, so tests/policy/policy-content.test.mjs can check every line without a browser.
import { INTERVIEWER_CHARACTERS } from '@/services/interview/interviewer-persona'

// id -> the example line. A line greets by first name, says nothing about being a person, makes no promise and fits in about eight seconds
// of speech (the test checks the length and the first name against the roster).
const EXAMPLE_LINES = Object.freeze({
  1: "Hi, I'm Amara. There's no rush. Tell me about a project you're proud of, and what made it work.",
  2: "Hello, I'm Rajiv. Let's be precise. Tell me about a process you improved, and by how much.",
  3: "Hi, I'm Yuki. We'll take this one step at a time. First, what was the situation, and what was your part in it?",
  4: "Hello, I'm Peter. Take your time. Tell me about a time something went wrong at work, and how you handled it.",
  5: "Hi, I'm Camila. Let's get to it. What is the biggest result you delivered, and how do you know?",
  6: "Hey, I'm Jamal. I'd love to hear your story. What led you to this work, and what keeps you going?",
  7: "Good day, I'm Leila. Please give one specific example, with evidence, of a decision you made under pressure.",
  8: "Hi, I'm Daniel. I'm curious about your thinking. Tell me about something you built or changed, and why you went about it that way.",
  9: "Good day, I'm Susan. Describe a time you disagreed with a colleague, and how you reached a fair outcome.",
})

const capital = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text)

/** The nine interviewers in roster order: [{ id, name, firstName, manner, line }]. `manner` is the roster's own short description
 * ("warm and conversational"), and `line` is the example opening line. */
export function videoInterviewers() {
  return INTERVIEWER_CHARACTERS.map((character) => {
    const name = character.displayName
    return {
      id: character.id,
      name,
      firstName: String(name).split(/\s+/)[0].replace(/\.$/, ''),
      manner: capital(String(character.personality?.baseCommunicationStyle || '').split(' — ')[0]),
      line: EXAMPLE_LINES[character.id] || '',
    }
  })
}

/** What a screen reader is told while a line plays. The line itself is not put in a live region: the voice of the device says it, and a screen
 * reader reading it at the same moment would talk over it. When no voice is heard (no speech engine, or none played) the line is included, so
 * nobody loses it. An empty string while nothing plays. Lives here, not in the hook, so the screens can be drawn without the speech code. */
export function spokenStatus({ person, speaking, sound, noVoice }) {
  if (!speaking || !person) return ''
  const asking = `${person.name} is asking an example question.`
  return !sound || noVoice ? `${asking} ${person.line}` : asking
}

/** About how long a spoken line takes, in milliseconds, for the moments when there is no sound to time it by (no speech engine on the
 * device, or a voice that never started): about 2.6 words a second, with a little before and after. */
export function estimateSpeechMs(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length
  return Math.max(2500, Math.round(words * 380 + 700))
}
