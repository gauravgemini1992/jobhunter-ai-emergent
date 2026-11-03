'use client'
// The interview screen on /video-interview and /pricing: the real face of an interviewer, nine interviewers to choose from, and a button that
// plays the recording of the one shown asking their example question, out loud, with the face moving.
//
// The faces are the same photo-style people the live video interview animates (services/interview/avatar/character-assets.js), never a drawing.
// What moves is a recording made once with the admin clip maker (docs/interviewer-clips.md): the interviewer says their example line in the voice
// of the live call, so the mouth and the words always agree. Until a recording exists the screen shows the picture and the line as text, with no
// play button, and says so (packages/seo/interviewer-copy.js, captionFor).
//
// Everything in the page's own HTML is drawn by the server: the picture, the name, the line and the note under the screen, so a visitor without
// scripts and a search engine see the whole screen. The buttons come with the scripts, and the space for them is held until then, so nothing
// moves when they appear. Nothing is sent anywhere, nothing is recorded, no microphone or camera is asked for, and sound starts only after a
// press (packages/seo/useInterviewerClip.js).
//
// `people` is the nine interviewers as data (packages/seo/video-interviewers.js), handed over by the server page
// (packages/seo/InterviewerStageSlot.jsx), so the roster of interviewers is not sent to the browser with this file.
//
// The line is always on the screen as text. A screen reader is told who is asking while a recording plays, not given the line: the recording
// says it aloud, and reading it at the same moment would talk over it.
import { Loader2, Play, Square } from 'lucide-react'
import InterviewerFace from '@/packages/seo/InterviewerFace'
import InterviewerPicker from '@/packages/seo/InterviewerPicker'
import { InterviewerLine } from '@/packages/seo/InterviewerLine'
import { CLIP_FAILED_TEXT, captionFor, spokenStatus } from '@/packages/seo/interviewer-copy'
import { useInterviewerClip } from '@/packages/seo/useInterviewerClip'

// The bars beside the interviewer while a recording plays, delays in seconds. Decoration only (the CSS in app/globals.css moves them).
const BARS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9]

/** The frame of the face. */
export const STAGE_FACE_CLASS = 'h-full w-auto aspect-square'

export default function InterviewerStage({ people, initialId = 1, className = '' }) {
  const { person, selected, speaking, loading, failed, ready, hasClips, videoRef, rootRef, handlers, play, toggle } = useInterviewerClip({ people, initialId })
  const canPlay = ready && !!person.clip
  const busy = speaking || loading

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
          <div className="absolute inset-0 flex items-center justify-center p-3 pb-4">
            <InterviewerFace
              person={person}
              speaking={speaking}
              withVideo={hasClips}
              videoRef={videoRef}
              handlers={handlers}
              canPlay={canPlay}
              onTap={toggle}
              className={STAGE_FACE_CLASS}
            />
          </div>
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
          <InterviewerLine person={person} lines={people.map((p) => p.line)} className="mt-1 text-[12.5px] leading-relaxed" />
          <p className="mt-1 text-[11.5px] text-muted-foreground" data-testid="stage-manner">{person.manner}</p>
        </div>
        <p role="status" className="sr-only" data-testid="stage-status">{spokenStatus({ person, speaking, failed })}</p>

        {/* The controls come with the scripts. Until then the space is held, so nothing jumps when they appear. */}
        <div className={`mt-3 ${hasClips ? 'min-h-[11.75rem]' : 'min-h-[8.25rem]'}`} data-testid="stage-controls">
          {ready ? (
            <div className="flex flex-col items-center gap-3">
              {/* Two rows tall on a narrow screen: "Hear Daniel ask a question" needs two rows there for some names and not for others, and the button
                  turns into "Stop" when it is pressed, so a button that took its height from its words would move the portraits under it. */}
              {person.clip && (
                <button
                  type="button"
                  onClick={toggle}
                  data-testid="stage-speak"
                  className="inline-flex min-h-[3.75rem] min-[360px]:min-h-11 items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] px-5 py-2.5 text-sm font-medium tracking-tight text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.3)] transition hover:shadow-[0_0_34px_rgba(245,201,123,0.5)]"
                >
                  {busy
                    ? (speaking ? <Square className="h-4 w-4" aria-hidden="true" /> : <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />)
                    : <Play className="h-4 w-4" aria-hidden="true" />}
                  {busy ? 'Stop' : `Hear ${person.firstName} ask a question`}
                </button>
              )}
              {failed && <p className="text-center text-[11.5px] text-muted-foreground" data-testid="stage-failed">{CLIP_FAILED_TEXT}</p>}
              <InterviewerPicker people={people} selected={selected} onPick={play} ready={ready} speaking={speaking} />
            </div>
          ) : null}
        </div>
      </div>
      <p className="mt-3 text-center text-[11px] leading-relaxed text-muted-foreground" data-testid="stage-caption">{captionFor(hasClips)}</p>
    </div>
  )
}
