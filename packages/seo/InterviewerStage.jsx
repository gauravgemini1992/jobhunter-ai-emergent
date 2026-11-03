'use client'
// The live interview screen on /video-interview and /pricing: a face that moves, nine interviewers to hear from, and a button that makes the
// selected one ask an example question out loud. What it looks like is packages/seo/InterviewerStageView.jsx; this file gives that screen its
// face, its portraits and its buttons. It is loaded only when the visitor scrolls near the screen (packages/seo/LazyInterviewerStage.jsx), so
// the code that draws and speaks is not part of what the rest of the page waits for.
//
// Every piece is the code the product already has for its in-house interviewer avatars (docs/internal-avatar.md): the nine portraits drawn in
// code (services/interview/avatar/internal/looks.js and rig.js), the animation loop that makes a face breathe, blink, glance and nod
// (InternalInterviewerFace), the lip-sync that follows the voice's own word timings, and a voice picked from the visitor's own device
// (packages/voice/browser-provider.js, voice-profile.js; all of it wired together in useInterviewerVoice.js). Nothing is sent anywhere and
// nothing is recorded: no network call, no microphone, no camera, no cookie. Sound starts only when the visitor presses a button, and the line
// is always on the screen as text. The voice is only ever one installed on the device (useInterviewerVoice.js), never an online one.
//
// Kind to the page: once the screen has been scrolled out of view the live face is swapped for a still drawing of the same face (so nothing is
// redrawn forty times a second for nobody), and a line that is being spoken stops.
import { useEffect, useMemo, useRef } from 'react'
import { InternalInterviewerFace } from '@/packages/ui/interview/InternalInterviewerFace'
import { getInternalLook } from '@/services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '@/services/interview/avatar/internal/rig.js'
import { cn } from '@/packages/utils/cn'
import InterviewerPicker from '@/packages/seo/InterviewerPicker'
import InterviewerInitials from '@/packages/seo/InterviewerInitials'
import { InterviewerStageView, STAGE_FACE_CLASS } from '@/packages/seo/InterviewerStageView'
import { useInView } from '@/packages/seo/useInView'
import { useInterviewerVoice } from '@/packages/seo/useInterviewerVoice'

// The same face, still: what is shown while the screen is out of view. Same size and frame as the live face, so nothing moves when they swap.
function StillFace({ id, name }) {
  const html = useMemo(() => {
    const look = getInternalLook(id)
    return look ? { __html: renderAvatarSvg(look, { idPrefix: `ncj-still-${id}` }) } : null
  }, [id])
  if (!html) return <div className={cn('overflow-hidden rounded-3xl border border-white/10', STAGE_FACE_CLASS)}><InterviewerInitials name={name} /></div>
  return (
    <div
      aria-hidden="true"
      className={cn('relative shrink-0 overflow-hidden rounded-3xl border border-white/[0.1] bg-black/60 shadow-lg [&>svg]:block [&>svg]:h-full [&>svg]:w-full', STAGE_FACE_CLASS)}
      dangerouslySetInnerHTML={html}
    />
  )
}

export default function InterviewerStage({ initialId = 1, className = '' }) {
  const voice = useInterviewerVoice({ initialId })
  const { people, person, selected, speaking, ready, sound, noVoice, controller, say, stop, toggle } = voice

  const rootRef = useRef(null)
  const inView = useInView(rootRef, { initial: false })
  useEffect(() => { if (!inView && speaking) stop() }, [inView, speaking, stop])

  const face = inView ? (
    <InternalInterviewerFace
      key={selected}
      characterId={selected}
      controller={controller}
      speaking={speaking}
      speechText={person.line}
      size="md"
      className={STAGE_FACE_CLASS}
      fallback={<div className={cn('overflow-hidden rounded-3xl border border-white/10', STAGE_FACE_CLASS)}><InterviewerInitials name={person.name} /></div>}
    />
  ) : <StillFace id={selected} name={person.name} />

  return (
    <InterviewerStageView
      rootRef={rootRef}
      className={className}
      person={person}
      lines={people.map((p) => p.line)}
      speaking={speaking}
      ready={ready}
      sound={sound}
      noVoice={noVoice}
      face={face}
      picker={<InterviewerPicker people={people} selected={selected} onPick={say} ready={ready} />}
      onToggle={toggle}
    />
  )
}
