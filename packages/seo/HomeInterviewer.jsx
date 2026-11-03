'use client'
// The centre of the video scene on the home page: the real face of an interviewer as a video tile, nine to choose from, and a button that plays
// the recording of the one shown asking their example question out loud while the bars move.
//
// It is the same people, faces and recordings as the interview screen on /video-interview and /pricing (packages/seo/InterviewerStage.jsx): one
// shared piece of logic (packages/seo/useInterviewerClip.js) and the same photo-style faces the live video interview animates, never a drawing.
// Until a recording exists the scene shows the picture and the line as text, with no play button, and says so (packages/seo/interviewer-copy.js).
//
// The picture, the name, the line and the note under the scene are in the page's own HTML, so a visitor without scripts and a search engine see
// them. The buttons come with the scripts, and the space for them is held until then, so nothing moves when they appear. Nothing is sent
// anywhere, nothing is recorded, sound starts only after a press, and the line is always on the screen as text (a screen reader is told who is
// asking while a recording plays, not given the line: the recording says it aloud). Motion respects the visitor's reduced-motion setting.
//
// The home page is itself a browser page, so the nine interviewers are worked out here, once, when this file is loaded.
import { motion, useReducedMotion } from 'framer-motion'
import { Loader2, Square, Video } from 'lucide-react'
import { GradientButton } from '@/components/ds'
import InterviewerFace from '@/packages/seo/InterviewerFace'
import InterviewerPicker from '@/packages/seo/InterviewerPicker'
import { InterviewerLine } from '@/packages/seo/InterviewerLine'
import { CLIP_FAILED_TEXT, captionFor, spokenStatus } from '@/packages/seo/interviewer-copy'
import { useInterviewerClip } from '@/packages/seo/useInterviewerClip'
import { videoInterviewers } from '@/packages/seo/video-interviewers'

const PEOPLE = videoInterviewers()

/** The frame of the face: fills the video tile. */
export const HOME_TILE_CLASS = 'h-full w-full'
const BAR_COUNT = 28

export default function HomeInterviewer() {
  const { person, selected, speaking, loading, failed, ready, hasClips, videoRef, rootRef, handlers, play, toggle } = useInterviewerClip({ people: PEOPLE })
  const reduce = !!useReducedMotion()
  const canPlay = ready && !!person.clip
  const busy = speaking || loading

  return (
    <div ref={rootRef} className="flex w-full flex-col items-center gap-4 md:gap-5" data-testid="home-interviewer" data-speaking={speaking ? 'true' : 'false'}>
      {/* The video tile: the face, and two rings that pulse while the interviewer speaks */}
      {/* No entrance animation on the tile itself. What animates here is only the rings and the bars, and only while a recording plays. They start
          in the state they are in (`initial={false}`: the resting look, at rest), so the page is sent with the rings and the bars already drawn at
          rest, and nothing fades or grows when the scripts arrive. The resting look does not depend on the reduced-motion setting, so the server
          and the browser draw the same thing. */}
      <div className="relative aspect-square w-44 sm:w-48 md:w-56">
        <motion.div
          aria-hidden="true"
          initial={false}
          animate={{ scale: speaking && !reduce ? [1, 1.06, 1] : 1 }}
          transition={{ duration: 1.4, repeat: speaking && !reduce ? Infinity : 0 }}
          className="absolute -inset-3 rounded-[2rem] border border-secondary/30"
        />
        <motion.div
          aria-hidden="true"
          initial={false}
          animate={{ scale: speaking && !reduce ? [1, 1.16, 1] : 1, opacity: speaking ? (reduce ? 0.6 : [0.6, 0, 0.6]) : 0.35 }}
          transition={{ duration: 2, repeat: speaking && !reduce ? Infinity : 0 }}
          className="absolute -inset-7 rounded-[2.5rem] border border-secondary/25"
        />
        <div className="absolute inset-0 rounded-3xl" style={{ boxShadow: '0 0 60px rgba(168,139,250,0.5)' }}>
          <InterviewerFace
            person={person}
            speaking={speaking}
            withVideo={hasClips}
            videoRef={videoRef}
            handlers={handlers}
            canPlay={canPlay}
            onTap={toggle}
            className={HOME_TILE_CLASS}
          />
        </div>
        <span aria-hidden="true" className="absolute -bottom-2 -right-2 rounded-full bg-[#2A1650] px-2.5 py-1 text-[9px] font-medium uppercase tracking-widest text-primary shadow-lg">AI</span>
      </div>

      {/* Who it is, and what they say. The name and "AI interviewer" are always on two rows, as wide for every interviewer, so the label never
          wraps for some and not for others (that would move everything below it). */}
      <div className="w-full max-w-xs text-center">
        <div className="flex items-center justify-center gap-2 text-[10px] font-medium uppercase tracking-[0.22em]">
          <span className="whitespace-nowrap text-secondary/90" data-testid="stage-name"><span className="block">{person.name}</span>{' '}<span className="block text-muted-foreground">AI interviewer</span></span>
          <span className="rounded-full border border-white/15 px-2 py-0.5 text-[9px] text-muted-foreground">Example</span>
        </div>
        <InterviewerLine person={person} lines={PEOPLE.map((p) => p.line)} className="mt-2 text-[13px] leading-relaxed" />
        <p className="mt-1 text-[11.5px] text-muted-foreground" data-testid="stage-manner">{person.manner}</p>
        <p role="status" className="sr-only" data-testid="stage-status">{spokenStatus({ person, speaking, failed })}</p>
      </div>

      {/* The bars move while a recording plays, and only then: they repeat while it plays, and settle in a moment when it ends (a repeat that
          went on after the target had become the resting height would keep them moving for ever). */}
      <div aria-hidden="true" data-testid="home-bars" className="flex h-12 sm:h-14 md:h-16 w-full max-w-sm md:max-w-md items-center justify-center gap-[3px] sm:gap-1 md:gap-1.5 overflow-hidden">
        {Array.from({ length: BAR_COUNT }).map((_, i) => (
          <motion.div
            key={i}
            initial={false}
            className="w-1 md:w-1.5 rounded-full bg-gradient-to-t from-secondary to-primary"
            animate={{ height: speaking ? (reduce ? 8 + (i % 9) * 3 : [6, 20 + (i % 9) * 4, 6]) : 5 }}
            transition={reduce ? { duration: 0 } : speaking ? { duration: 0.7 + (i % 5) * 0.15, repeat: Infinity, delay: (i % 14) * 0.04 } : { duration: 0.3 }}
          />
        ))}
      </div>

      {/* The controls come with the scripts. Until then the space is held, so nothing jumps when they appear. */}
      <div className={`flex ${hasClips ? 'min-h-[13rem]' : 'min-h-[8.5rem]'} w-full max-w-xs flex-col items-center gap-4`} data-testid="stage-controls">
        {ready ? (
          <>
            {person.clip && (
              <GradientButton
                variant="purple"
                size="lg"
                icon={busy ? (speaking ? Square : Loader2) : Video}
                onClick={toggle}
                data-testid="stage-speak"
              >
                {busy ? 'Stop' : `Hear ${person.firstName} ask a question`}
              </GradientButton>
            )}
            {failed && <p className="max-w-xs text-center text-[11.5px] text-muted-foreground" data-testid="stage-failed">{CLIP_FAILED_TEXT}</p>}
            <InterviewerPicker people={PEOPLE} selected={selected} onPick={play} ready={ready} speaking={speaking} />
          </>
        ) : null}
      </div>
      <p className="max-w-xs text-center text-[10.5px] leading-relaxed text-muted-foreground/80" data-testid="stage-caption">{captionFor(hasClips)}</p>
    </div>
  )
}
