# Answering a question and moving on (live interview)

After the first question a candidate could not get to the next one: voice mode had no Submit button at all, and text mode had only a small link. This page explains what the candidate sees now, what was wrong, and how it is tested.

## What the candidate sees

**Text mode.** A four-line answer box with a large **Submit answer** button directly under it. Enter submits, Shift+Enter starts a new line, Ctrl/Cmd+Enter also submits.

**Voice mode.** The words appear on screen as they are spoken. Two buttons sit right under them: **Stop mic** (or *Answer by voice* / *Add more by voice* when the mic is off) and **Done — submit answer**. When the candidate stops talking, a countdown appears ("Submitting in 3s. Keep talking to add more."). If they speak again the full pause starts over, so nobody is cut off while thinking. The pause is four seconds.

**Either mode.** The candidate can switch between voice and typing at any time without losing what they said. The answer box, Submit and the mic button are all on screen without scrolling, down to a 1280 x 650 window. While the report is being built the last question stays on screen instead of going blank.

## What was wrong

1. Voice mode had no Submit button. It relied on "pause for 2.5 seconds", and that timer lived inside a React effect that also depended on the page's submit function. The live microphone meter re-renders the page about ten times a second, so the effect was torn down and re-armed again and again and the timer practically never fired.
2. Text mode showed a one-line input and a tiny link, hidden whenever the mic was on.
3. The control bar sat below the fold (the page container hides overflow), so on a laptop it was not visible.
4. Submitting used only the finalised words, so the last sentence the recogniser was still working on was dropped.
5. A late result from a mic that had just been stopped could refill the next question's box.
6. A server reply without a next question was read as "the interview is over", and the page went blank while the report was generated.

## How it works now

All the rules live in `lib/interview/answer-flow.js` as plain functions with no React in them, so they can be tested in plain node:

- `createSilenceSubmitter` is a small timer that lives outside React's render cycle. Touching it again with the same text (which is what a re-render looks like) changes nothing, so renders can no longer cancel or postpone the deadline. New speech pushes the deadline back by a full pause. It fires at most once per question.
- `composeDraft` joins the finalised and in-progress words, so nothing is dropped on submit.
- `answerControls` decides the Submit label, whether Submit is allowed and the helper hint in one place, so the box, the mic and the button can never disagree.
- `interpretTurn` decides what to do with the server's reply: show the next question, finish the interview, or re-read the session from the server and carry on. One bad reply no longer ends an interview.
- A "Question not found" reply means the page's copy is stale: the page refreshes the question, keeps the candidate's draft, and one more Submit works.

## Tests

| Command | What it checks |
|---|---|
| `npm run test:answer-flow` | 63 checks of the rules above in plain node, using a fake clock. One of them is the exact bug: repeated re-renders must not cancel or postpone the auto-submit. |
| `npm run test:e2e:interview-answer-submit` | 9 checks in a real Chromium browser against the real interview page, with every API call mocked and a fake speech recogniser: text mode through every question, voice auto-submit with the countdown on every question, Submit while still listening, speaking again during the countdown, switching to typing while the mic is on, a reply with no next question, a stale question id, the report-building screen, and a double submit during a slow evaluation. |

The browser tests need a page that renders without signing in. `scripts/e2e/stubbed-auth-harness.sh` gets one safely: it copies the app to a temporary folder, swaps Clerk for the stubs in `scripts/e2e/stubs/` **inside that copy only**, starts a dev server on 127.0.0.1, runs the spec, then stops the server and deletes the copy. There is deliberately no "skip login" switch in the real `next.config.js` or middleware, and the script refuses to run when `RENDER` or `NODE_ENV=production` is set.

## What these tests cannot prove

The browser tests use a fake speech recogniser, so they prove the page logic and the layout, not how well a real microphone and the browser's recogniser understand a real voice. That needs a person trying it once on the live site.
