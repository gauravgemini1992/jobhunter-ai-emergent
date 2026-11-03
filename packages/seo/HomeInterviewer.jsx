'use client'
// The live centre of the video scene on the home page: the interviewer as a moving video tile, nine to hear from, and a button that makes the
// selected one ask an example question out loud while the bars move. What it looks like is packages/seo/HomeInterviewerView.jsx; this file
// gives that scene its face, its portraits and its buttons. It is loaded only when the visitor scrolls near the scene
// (packages/seo/LazyHomeInterviewer.jsx), so the code that draws and speaks is not part of what the rest of the home page waits for.
//
// It is the same people, faces and voices as the interview screen on /video-interview and /pricing (packages/seo/InterviewerStage.jsx): one
// shared piece of logic (useInterviewerVoice.js), the product's own drawn faces and the visitor's own device voice. Nothing is sent anywhere,
// nothing is recorded, sound starts only after a press, and the line is always on the screen as text. The voice is only ever one installed on
// the device, never an online one (useInterviewerVoice.js).
import { useEffect, useMemo, useRef } from 'react'
import { InternalInterviewerFace } from '@/packages/ui/interview/InternalInterviewerFace'
import { getInternalLook } from '@/services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '@/services/interview/avatar/internal/rig.js'
import { cn } from '@/packages/utils/cn'
import InterviewerInitials from '@/packages/seo/InterviewerInitials'
import InterviewerPicker from '@/packages/seo/InterviewerPicker'
import { HOME_TILE_CLASS, HomeInterviewerView } from '@/packages/seo/HomeInterviewerView'
import { useInView } from '@/packages/seo/useInView'
import { useInterviewerVoice } from '@/packages/seo/useInterviewerVoice'

// The same face, still: what is shown while the scene is out of view. Same frame as the live face, so nothing moves when they swap.
function StillFace({ id, name }) {
  const html = useMemo(() => {
    const look = getInternalLook(id)
    return look ? { __html: renderAvatarSvg(look, { idPrefix: `ncj-home-still-${id}` }) } : null
  }, [id])
  if (!html) return <div className={cn('overflow-hidden rounded-3xl border border-white/10', HOME_TILE_CLASS)}><InterviewerInitials name={name} /></div>
  return (
    <div
      aria-hidden="true"
      className={cn('relative shrink-0 overflow-hidden rounded-3xl border border-white/[0.1] bg-black/60 shadow-lg [&>svg]:block [&>svg]:h-full [&>svg]:w-full', HOME_TILE_CLASS)}
      dangerouslySetInnerHTML={html}
    />
  )
}

export default function HomeInterviewer() {
  const voice = useInterviewerVoice()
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
      className={HOME_TILE_CLASS}
      fallback={<div className={cn('overflow-hidden rounded-3xl border border-white/10', HOME_TILE_CLASS)}><InterviewerInitials name={person.name} /></div>}
    />
  ) : <StillFace id={selected} name={person.name} />

  return (
    <HomeInterviewerView
      rootRef={rootRef}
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
