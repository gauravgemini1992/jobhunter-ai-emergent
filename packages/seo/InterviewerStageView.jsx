'use client'
// What the interview screen on /video-interview and /pricing looks like, drawn from what it is given: the interviewer, the nine example lines
// (which size the box the line is in, see InterviewerLine.jsx), whether a line is being spoken, the face and the nine portraits (as slots), and
// the button's handler. It holds no state and knows nothing about speech, so it is
// light, and the very same markup is used twice:
//   - while the page is being read, before the visitor gets near the screen (packages/seo/LazyInterviewerStage.jsx): the first interviewer,
//     still, with the line they would open with under it, and no buttons;
//   - once the visitor is near (packages/seo/InterviewerStage.jsx): the live face, the nine portraits and the buttons.
// Because both are this one component, the screen does not change size or move anything when the live one takes over.
//
// Honest about what it is: the caption under the screen says it is a preview, that the faces are drawn and the voice is the visitor's own, and
// what a real interview uses instead (a voice made by our service and, only when the video service is available, a lifelike face; the
// default is the voice alone, see services/interview/avatar/index.js), and that the nine interviewers come in turn, so nobody expects to
// choose who interviews them.
//
// The question is always on the screen as text. A screen reader is told who is asking while the line plays (and gets the line itself only
// when no voice is heard), so it does not read the sentence over the voice that is saying it.
import { Play, Square } from 'lucide-react'
import { InterviewerLine } from '@/packages/seo/InterviewerLine'
import { spokenStatus } from '@/packages/seo/video-interviewers'

// The bars beside the interviewer while the line is spoken, delays in seconds. Decoration only (the CSS in app/globals.css moves them).
const BARS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9]

/** The frame of the face: the same size for the live face and for the still one, so nothing moves when they swap. */
export const STAGE_FACE_CLASS = 'h-full w-auto aspect-square'

export function InterviewerStageView({ rootRef, className = '', person, lines, speaking, ready, sound, noVoice, face, picker, onToggle }) {
  return (
    <div ref={rootRef} className={`relative mx-auto w-full max-w-md ${className}`} data-testid="interviewer-stage" data-speaking={speaking ? 'true' : 'false'}>
      <div className="rounded-[1.75rem] border border-white/12 bg-[#0b0912]/90 p-3 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.85)]">
        <div className="flex items-center justify-between px-2 pb-2.5 pt-1 text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            Interview preview
          </span>
          <span>Nine interviewers</span>
        </div>

        <div
          className="relative aspect-[4/3] overflow-hidden rounded-2xl"
          style={{ background: 'radial-gradient(70% 80% at 50% 28%, rgba(168,139,250,0.3) 0%, rgba(11,9,18,0) 70%), linear-gradient(180deg, #17122a 0%, #0b0912 100%)' }}
        >
          <div className="absolute inset-0 flex items-center justify-center p-3 pb-4">{face}</div>
          <div aria-hidden="true" className="absolute bottom-3 right-3 h-[30%] w-[22%] overflow-hidden rounded-xl border border-white/20 bg-[#1d1738]">
            <div className="absolute left-1/2 top-[18%] h-[30%] w-[32%] -translate-x-1/2 rounded-full bg-white/35" />
            <div className="absolute left-1/2 top-[56%] h-[62%] w-[68%] -translate-x-1/2 rounded-t-[999px] bg-white/25" />
            <span className="absolute bottom-1 left-1.5 text-[9px] uppercase tracking-[0.18em] text-white/75">You</span>
          </div>
          {speaking && (
            <div aria-hidden="true" className="ncj-eq absolute bottom-3 left-4 flex h-6 items-end gap-1">
              {BARS.map((delay) => <span key={delay} className="w-1 rounded-full bg-primary/70" style={{ '--d': `${delay}s` }} />)}
            </div>
          )}
        </div>

        <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
          {/* The name and "AI interviewer" are always on two rows: on one row they fit or not depending on the width of the screen and the length of the
              name, and a row that wraps for some interviewers and not for others would move everything below it. Both rows are as wide for every
              interviewer, so where "Example" no longer fits beside them (a very narrow screen) it drops below them for all nine alike. */}
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-[10px] font-medium uppercase tracking-[0.2em]">
            <span className="whitespace-nowrap text-primary/80" data-testid="stage-name"><span className="block">{person.name}</span>{' '}<span className="block text-muted-foreground">AI interviewer</span></span>
            <span className="text-muted-foreground">Example</span>
          </div>
          <InterviewerLine person={person} lines={lines} className="mt-1 text-[12.5px] leading-relaxed" />
          <p className="mt-1 text-[11.5px] text-muted-foreground" data-testid="stage-manner">{person.manner}</p>
        </div>
        <p role="status" className="sr-only" data-testid="stage-status">{spokenStatus({ person, speaking, sound, noVoice })}</p>

        {/* The controls come with the scripts. Until then the space is held, so nothing jumps when they appear. */}
        <div className="mt-3 min-h-[11.75rem]">
          {ready ? (
            <div className="flex flex-col items-center gap-3">
              {/* Two rows tall on a narrow screen: "Hear Daniel ask a question" needs two rows there for some names and not for others, and the button
                  turns into "Stop" when it is pressed, so a button that took its height from its words would move the portraits under it. */}
              <button
                type="button"
                onClick={onToggle}
                data-testid="stage-speak"
                className="inline-flex min-h-[3.75rem] min-[360px]:min-h-11 items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] px-5 py-2.5 text-sm font-medium tracking-tight text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.3)] transition hover:shadow-[0_0_34px_rgba(245,201,123,0.5)]"
              >
                {speaking ? <Square className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                {speaking ? 'Stop' : `Hear ${person.firstName} ask a question`}
              </button>
              {!sound && <p className="text-center text-[11.5px] text-muted-foreground" data-testid="stage-no-sound">This browser cannot play speech, so the face moves while you read the question.</p>}
              {sound && noVoice && <p className="text-center text-[11.5px] text-muted-foreground" data-testid="stage-no-voice">No voice on this device played the question, so the face moved while you read it.</p>}
              {picker}
            </div>
          ) : null}
        </div>
      </div>
      <p className="mt-3 text-center text-[11px] leading-relaxed text-muted-foreground" data-testid="stage-caption">
        A preview: drawn faces and your device&rsquo;s own voice, made in your browser. A real interview uses our voice and, when the video service is on, a lifelike face, with the nine interviewers in turn.
      </p>
    </div>
  )
}
