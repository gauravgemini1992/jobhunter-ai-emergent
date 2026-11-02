# The interview question engine (v2)

The interview used to pick the next question from a list of competencies and let the model write a "follow-up" on the side. Nothing said *why* a topic ended, the same wording could come back twice, and a question could be a stock one that ignored the candidate's field, years and past roles. The v2 engine fixes that with one rule: **after every answer the engine makes one decision, and every decision has a name.** Either the conversation *continues* on the same topic (a follow-up, with a named move), or it *breaks* (the topic is finished, the interview moves on, with a named reason and a short lead-in that rebuilds continuity).

It is a set of plain modules in `services/interview/`. The model is asked to do what only a model can do (understand an answer, write a sentence); every rule about *what to do next* is deterministic code that can be read, logged and tested.

## The loop

```
candidate's answer
   |
   v
answer analysis            what kind of reply (substantive, vague, declined, a question back ...),
(answer-analysis.service)  how strong the evidence is, which points are worth probing ("hooks")
   |
   v
memory + coverage          what we now know about the candidate, which competencies are covered
   |
   v
continuity decision        decideNextStep()  <-- THE BREAK POINT: one named reason per answer
(continuity-engine)        |
   |                       |-- continue -> follow-up (a move: drill_down, probe_gap, challenge ...)
   |                       |-- break    -> next topic, with a lead-in         (BREAK_REASONS)
   |                       '-- complete  -> the interview is over              (question_budget_reached / coverage_complete)
   v
the next question          every question goes through the question checker (question-validator)
(turn-engine)              before the candidate hears it
```

`services/interview/turn-engine.js` owns this order. `startTurnsV2` writes the opening question; `processTurnV2` runs the loop once per submitted answer. The engine keeps no state of its own: everything it needs comes in and everything that changed comes back as new objects (the service saves them on the session).

## What shapes a question

- **The candidate's dossier** (`candidate-dossier.js`): years in this field and in total, past roles, employers, skills and tools, read from the career profile and the résumé. Questions are pitched at the person as well as the title (`calibrateDepth`): a Senior role with a candidate of three years is asked at an answerable level, never above the role.
- **Field notes** (`field-knowledge.js`, see `docs/interview-field-knowledge.md`): what present-day practice looks like in the candidate's field at their depth, plus retired terms the question must not use.
- **Conversation memory and coverage**: what has already been asked and learned, and which competencies are still uncovered.
- **The question checker** (`question-validator.js`): blocks stock questions, invented references, stacked asks, yes/no questions and dated terminology; the model gets one rewrite with the problem spelled out.

## Where the conversation continues or breaks

`decideNextStep` checks these in this order and stops at the first that applies.

| # | Check | If true |
|---|---|---|
| 0 | The answer could not be analysed (the model was down) | **break** `analysis_unavailable` |
| 1 | The candidate declined to answer | **break** `declined_to_answer` |
| 2 | The candidate asked what we meant | continue `follow_up_clarify_request` (twice at most), then **break** `candidate_struggling` |
| 3 | Off topic, or the candidate put a question back to us | continue `follow_up_redirect` (once), then **break** `off_topic_repeat` |
| 4 | Two thin answers in a row | **break** `candidate_struggling` |
| 5 | The topic's follow-up limit for this level was reached | **break** `thread_limit` |
| 6 | The interview's follow-up allowance is spent | **break** `total_budget` |
| 7 | Strong evidence after a follow-up (and no conflict to settle) | **break** `competency_satisfied` |
| 8 | The model asked for a follow-up, or the answer has an unused verified hook (a senior candidate's first good answer is probed even if the model did not ask) | continue with a probing move |
| 9 | Nothing concrete left to build on | **break** `no_hook` (or `competency_satisfied` for an adequate answer) |

Two more break reasons are decided by the caller, because only it can know: `follow_up_invalid` (a follow-up was wanted but none passed the checker and none could be built from the candidate's words) and `recovered_from_error` (something unexpected failed and the interview carried on). When a break would start a new topic but the planned number of questions has been asked, or no competency is left, it becomes a **complete**: the reason is `question_budget_reached` or `coverage_complete`, and the topic's own break reason is kept as `thread_break_reason`.

The follow-up moves (`CONTINUE_REASONS`): `follow_up_probe_gap` (ask for what the answer left out), `follow_up_drill_down` (one level deeper on something said), `follow_up_challenge` (test a choice with a realistic constraint), `follow_up_clarify_conflict` (reconcile two things said), `follow_up_redirect` and `follow_up_clarify_request` (put the question another way). A new topic is recorded as `opening_question` (the first) or `new_competency`.

### The limits

| Limit | Value |
|---|---|
| Follow-ups per topic, by level | entry 1, junior 1, mid 2, senior 2, lead 3, manager 3, director 3, VP/executive 3; an HR round always 1 |
| Follow-ups for the whole interview | 80% of the planned questions, never fewer than 2 (2 when the plan size is unknown) |
| Clarifications per topic | 2 |
| Steers back on topic | 1 |
| Thin answers in a row before moving on | 2 |
| Turn log kept | the newest 80 entries |

Follow-ups that only restate the question (clarify, redirect) do not use up the allowance.

## Where a follow-up comes from

A follow-up is accepted only if it passes the question checker. The ladder, in order:

1. **The analysis' own follow-up**, written in the same model call that understood the answer (`answer_analysis_follow_up`).
2. **The follow-up writer** (`follow-up.service.js`): one model call told the move and the exact point of the answer to build on. If step 1 was rejected it gets one rewrite that shows what was wrong (`follow_up_rewrite`); otherwise up to two tries (`follow_up_writer`). A writer that is down is not retried.
3. **A follow-up assembled from the candidate's own words** (`question-fallbacks.js`), which needs no model (`follow_up_grounded`).
4. **Nothing usable**: the topic ends with `follow_up_invalid`. The candidate always gets a next question or the end of the interview, never a dead end.

A clarification or a redirect skips the model altogether and restates the question in different words.

A new topic's first question has the same shape: the model writes it (`ai`, or `ai_retry_after_check` after one rewrite), else a question built from the candidate's résumé (`grounded_fallback`), else the competency's template (`template_fallback_after_check`).

## Lead-ins

When a topic ends the next question starts with a short lead-in so the change of subject sounds natural. There are four kinds (`BRIDGE_KINDS`): `transition` (the normal case), `declined` ("that is completely fine, we can skip that one"), `struggling` ("let's come at this from a different direction") and `refocus` (after a topic that stayed off track). For a normal transition the model may write a lead-in that refers to what the candidate just said; it is checked so it cannot praise, judge, ask or add facts. Otherwise one is picked from a small fixed pool, deterministically from the interview's seed. The same sentence is never spoken twice in one interview while the pool has an unused wording left.

The avatar speaks the lead-in and the question together. The core question is stored separately (`core_question`) and is what the answer is scored against.

## The greeting and the goodbye (video interviews only)

A real interviewer says hello before the first question and goodbye after the last. In a video interview the avatar does both. The words are written by **code, not by a model** (`services/interview/opening.js`), from facts the session already holds: the interviewer's first name, the candidate's first name (from their own profile or résumé analysis), the role and company they typed, the interview type and the interviewer's warmth. Because it is code, it is checked as plain text in the tests: always 14 to 60 words, never a question, never "undefined" or an empty "the  role", each name said once, and a warm interviewer reassures where a direct one says it will ask for specifics. The interview's seed picks the wording, so two interviews do not open alike.

- **The greeting** is kept next to the first question as `current_question.opening` (`{id, text}`). It is **never inside** `question` or `core_question`, so scoring, repeat detection and every model prompt see the question alone. Only the first question has one. The speech route says it before the question, in one go; a "repeat" says the question alone.
- **The goodbye** is composed by the server when the page asks for it and only once the interview has really ended (at least one answer, no question left). It thanks the candidate by first name and says the feedback is being put together; it never says how the interview went. It is spoken while the report is built, and the page waits (at most 15 seconds) for the interviewer to finish before the report replaces the screen.
- **The candidate's first name** is kept on the session as `candidate_first_name` for the goodbye and stripped from the public view. It goes into exactly one place besides the screen: the spoken text sent to the voice service (OpenAI text-to-speech) that the avatar needs to say it. It is never put in a prompt a model reads (the question writer, the answer analysis and the scorer), and the dossier that does reach models still has the name scrubbed. The tests check that no model prompt of a video interview contains it.
- **Not a video interview, or no avatar:** nothing changes. A text or voice interview has no greeting. If the avatar cannot start, the plain voice asks the questions without the greeting and says its usual closing line. When an avatar is on offer the page no longer reads the "Hello, I'm Nova" brief aloud, so two different voices do not both introduce the interview; the brief stays on screen as text, labelled with the interviewer's name.

### The short lines around the questions

One more fixed line is written by the same code (`composeAck` in `services/interview/opening.js`): the quick "mm-hm, thank you" the interviewer says the moment an answer is sent. It is picked from a small pool by the interview's seed and the turn number, says nothing about the answer, uses no name and asks nothing. There are three pools ("banks"): the plain one, a longer thanks for a long answer and a kinder line for "I'm not sure"; the page names one by the *shape* of the answer only (`lib/interview/ack-kind.js`: its length, or the candidate saying they are not sure), never by how good it was, and never with words of its own. (There used to be a second line, "give me just a moment", for a slow wait. It is gone: the interviewer does not ask the candidate to wait, and the server refuses a request for it with `avatar-no-kind`.)

**Who may be spoken to, and what is made ahead.** The speech route refuses (before any text-to-speech is paid for) unless the interview is a **video** interview that is **still running** and whose interviewer **can be shown**: a text or voice interview, an interview that has ended or been abandoned, and one whose picture service is switched off or out of minutes are all refused with their own code (`avatar-not-video`, `avatar-not-running`, `avatar-unavailable`). The goodbye is the one exception to "still running", because it is asked for a moment before the report is stored and may arrive just after the interview was marked complete. Starting an interview prepares only the first question's speech in the background; after each answer the next question and the acknowledgement for the turn after it are prepared (there is no "give me a moment" line any more). Anything prepared ahead is for the same words, voice and delivery that are asked for later, is never made twice, and is given up on after 25 seconds if the speech service never answers.

## When something fails

The engine is built to degrade, not to stop:

- A model that is down gives a question built from the résumé; a failed analysis gives "move on" with `analysis_unavailable`.
- If the v2 code throws on an answer, the **classic engine** processes that answer so the interview carries on. The turn is tagged `recovered_from_error`, `generation_meta.engine` is `classic_recovery` and the log has `issues: engine_error`.
- **Kill switch:** set `INTERVIEW_QUESTION_ENGINE=classic` in Render to start every new session on the classic engine. Anything else (or unset) is v2. Sessions that were already running keep the engine they started with.

## What is saved on a session

`engine_version: 2`, `engine_seed`, `dossier`, `depth_calibration`, `thread` (the topic in progress), `turn_log`, `follow_ups_used`, and, once the interview is complete, `flow_summary`. A video interview also has `candidate_first_name` and its first question has `opening` (see above). None of this is sent to the browser except the greeting text, which is spoken to the candidate: the public session view strips the dossier (résumé content), the thread, the turn log, the calibration, the summary, the seed and the stored first name. The thread and the log hold no question or answer text.

## Reading the log

Every turn writes one JSON line starting `[interview/flow]` (personal data is redacted by the logger, and there is no answer or question text in it). In Render's logs, search for `interview/flow`, or for one interview's id to follow it from its `start` line to its last turn.

| Field | Meaning |
|---|---|
| `interview` | The interview's id, the same on every line of one interview. (It is not called `session`: the logger blanks any field with that name as a possible login token.) |
| `n` | Turn number (0 is the opening question) |
| `action` | `start`, `follow_up`, `next_question` or `complete` |
| `reason` | The named reason from the tables above |
| `thread_break` | On `complete` only: why the last topic ended |
| `move` | The follow-up move, when `action` is `follow_up` |
| `answer_kind`, `evidence` | How the answer was read (`substantive`, `vague`, `declined` ...; `strong`, `adequate`, `weak` ...) |
| `method` | How the next question was made (`ai`, `answer_analysis_follow_up`, `follow_up_grounded`, `grounded_fallback` ...) |
| `bridge` | The id of the lead-in used (`transition_3`, `ai`, ...) |
| `issues` | What the checker complained about on the first attempt, `engine_error` after a recovery, or `writer_unavailable` |
| `analysis`, `ms` | How the answer was understood (`ai`, `ai_salvaged`, `failed`) and how long the turn took |

To answer "why did it move on?" find the line for that turn and read `reason`; `describeDecision()` in `continuity-engine.js` turns any reason into a plain sentence. `flow_summary` on a finished session gives the shape of the whole interview: `{turns, follow_ups, topics_closed, breaks: {reason: count}, ended_by}`. A healthy interview breaks mostly on `competency_satisfied` and `thread_limit`. Many `no_hook` or `analysis_unavailable` breaks mean answers are thin or the model is struggling; many `follow_up_invalid` breaks mean the checker is rejecting what the model writes.

## Tests

```
npm run test:interview-engine
```

runs the whole family in plain node, with the model calls replaced by scripted ones (no network, no keys): the continuity engine (`continuity-engine`, every reason and limit), the follow-up writer, the question generator, the answer analysis, the question checker, the fallbacks, the dossier and field packs, the orchestrator, and two end-to-end suites.

`interview-continuity-simulation` plays whole interviews through the engine (strong, weak, declining, off-topic, clarifying and failing-model candidates) and asserts the reasons, the limits, the lead-in variety, the recovery path and that no input is ever modified.

`interview-service-v2` runs the real `startSession`, `evaluateAnswer`, `completeSession` and `getSession` of `interview.service.js` against a fake database (every read and write goes through JSON, as it would through MongoDB) and asserts what is saved after each turn, what the browser is shown, what is logged, the kill switch at the start and flipped in the middle of an interview, a model that is down, and a session that started before the engine existed. It also covers a video interview's greeting and goodbye: what is saved and what is hidden, that the name is in no model prompt, and exactly what the avatar is asked to say at the start, after a follow-up and at the end.

`interviewer-opening` tests the greeting and goodbye writer on its own: first names from every shape of profile value (titles, "Last, First", capitals, accents, placeholders, e-mail addresses), hostile role and company text, a property check over all nine interviewers, every interview type and warmth, and many seeds, and the wait for the goodbye.

## What this cannot promise

The structure is tested; the *quality of the wording* depends on the live model and has only been exercised against scripted replies. The field packs are hand-written, not expert-reviewed. A turn that breaks a topic or rewrites a follow-up makes one or two extra model calls, so a few seconds of extra waiting on those turns is expected. There is no model "critic" second-guessing questions; the checker is deterministic. The wording of the last-resort résumé fallback is adequate rather than polished.
