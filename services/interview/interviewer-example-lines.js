// The example opening line of each of the nine interviewers: the words shown on the home page, /video-interview and /pricing
// (packages/seo/video-interviewers.js), and the words the admin clip maker has each interviewer say in their recording
// (services/interview/avatar/clip-maker.js). One list, no imports, so the screen and the recording can never differ.
//
// A line greets by first name, says nothing about being a person, makes no promise, and fits in about eight seconds of speech. It is written
// to match the manner the roster gives that person (a warm interviewer puts you at ease, a direct one gets to the point, a formal one asks
// for evidence). tests/policy/policy-content.test.mjs checks every line against the roster. A recording that was made from an older version
// of a line is out of date: the manifest keeps the words that were spoken (packages/seo/interviewer-clips.js) and the test fails when they differ.
//
// id -> the example line.
export const EXAMPLE_LINES = Object.freeze({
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
