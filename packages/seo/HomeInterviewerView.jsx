'use client'
// What the centre of the video scene on the home page looks like, drawn from what it is given: the interviewer, the nine example lines (which
// size the box the line is in, see InterviewerLine.jsx), whether a line is being spoken, the face and the nine portraits (as slots) and the
// button's handler. It holds no state and knows nothing about speech, so it is
// light, and the same markup is used twice: while the page is being read, before the visitor gets near the scene (packages/seo/
// LazyHomeInterviewer.jsx: the first interviewer, still, no buttons), and once they are near (packages/seo/HomeInterviewer.jsx: the live
// face, the nine portraits and the buttons). Because both are this one component, the scene does not change size when the live one takes over.
//
// It replaced the purple orb that used to stand here. Honest about what it is: the interviewer is called an AI interviewer next to the face,
// a spoken line is marked as an example, and a note says this is a preview (drawn faces, the visitor's own device voice) and what a real
// interview uses instead. The question is always on the screen as text; a screen reader is told who is asking while the line plays (and gets
// the line itself only when no voice is heard), so it does not read the sentence over the voice that is saying it. Motion respects the
// visitor's reduced-motion setting.
import { motion, useReducedMotion } from 'framer-motion'
import { Video } from 'lucide-react'
import { GradientButton } from '@/components/ds'
import { InterviewerLine } from '@/packages/seo/InterviewerLine'
import { spokenStatus } from '@/packages/seo/video-interviewers'

/** The frame of the face: the same for the live face and the still one, so nothing moves when they swap. */
export const HOME_TILE_CLASS = 'h-full w-full'
const BAR_COUNT = 28

export function HomeInterviewerView({ rootRef, person, lines, speaking, ready, sound, noVoice, face, picker, onToggle }) {
  const reduce = !!useReducedMotion()
  return (
    <div ref={rootRef} className="flex w-full flex-col items-center gap-4 md:gap-5" data-testid="home-interviewer" data-speaking={speaking ? 'true' : 'false'}>
      {/* The video tile: the face, and two rings that pulse while the interviewer speaks (as the orb's did) */}
      {/* No entrance animation on the tile itself: it is replaced when the live scene arrives (and again if the visitor lands on the scene by a link),
          and a tile that fades in each time it is replaced would flicker. What animates here is only the rings and the bars, and only while a line
          is spoken. They start in the state they are in (`initial={false}`: the resting look, at rest), so the page is sent with the rings and the
          bars already drawn at rest, and nothing fades or grows when the live scene takes over. The resting look does not depend on the
          reduced-motion setting, so the server and the browser draw the same thing. */}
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
        <div className="absolute inset-0 rounded-3xl" style={{ boxShadow: '0 0 60px rgba(168,139,250,0.5)' }}>{face}</div>
        <span aria-hidden="true" className="absolute -bottom-2 -right-2 rounded-full bg-[#2A1650] px-2.5 py-1 text-[9px] font-medium uppercase tracking-widest text-primary shadow-lg">AI</span>
      </div>

      {/* Who it is, and what they say. The name and "AI interviewer" are always on two rows, as wide for every interviewer, so the label never
          wraps for some and not for others (that would move everything below it). */}
      <div className="w-full max-w-xs text-center">
        <div className="flex items-center justify-center gap-2 text-[10px] font-medium uppercase tracking-[0.22em]">
          <span className="whitespace-nowrap text-secondary/90" data-testid="stage-name"><span className="block">{person.name}</span>{' '}<span className="block text-muted-foreground">AI interviewer</span></span>
          <span className="rounded-full border border-white/15 px-2 py-0.5 text-[9px] text-muted-foreground">Example</span>
        </div>
        <InterviewerLine person={person} lines={lines} className="mt-2 text-[13px] leading-relaxed" />
        <p className="mt-1 text-[11.5px] text-muted-foreground" data-testid="stage-manner">{person.manner}</p>
        <p role="status" className="sr-only" data-testid="stage-status">{spokenStatus({ person, speaking, sound, noVoice })}</p>
      </div>

      {/* The bars move while the interviewer speaks, and only then: they repeat while a line is spoken, and settle in a moment when it ends (a
          repeat that went on after the target had become the resting height would keep them moving for ever). */}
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
      <div className="flex min-h-[13rem] w-full max-w-xs flex-col items-center gap-4">
        {ready ? (
          <>
            <GradientButton
              variant="purple"
              size="lg"
              icon={Video}
              onClick={onToggle}
              data-testid="stage-speak"
            >
              {speaking ? 'Stop' : `Hear ${person.firstName} ask a question`}
            </GradientButton>
            {!sound && <p className="max-w-xs text-center text-[11.5px] text-muted-foreground" data-testid="stage-no-sound">This browser cannot play speech, so the face moves while you read the question.</p>}
            {sound && noVoice && <p className="max-w-xs text-center text-[11.5px] text-muted-foreground" data-testid="stage-no-voice">No voice on this device played the question, so the face moved while you read it.</p>}
            {picker}
          </>
        ) : null}
      </div>
      <p className="max-w-xs text-center text-[10.5px] leading-relaxed text-muted-foreground/80" data-testid="stage-caption">
        A preview: drawn faces and your device&rsquo;s own voice. A real interview uses our voice and, when the video service is on, a lifelike face, with the nine interviewers in turn.
      </p>
    </div>
  )
}
