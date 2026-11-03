'use client'
// The face on the interviewer screens (the one on /video-interview and /pricing, and the centre of the home page's video scene): the
// interviewer's real picture, and over it the recording of them speaking once a press has asked for it.
//
// The picture is always in the page (so it is there for a visitor without scripts and for a search engine, with the interviewer's name in its
// description). The video is laid over it and stays transparent until a clip is really playing, then fades in; when the clip ends it fades out
// and the picture is back, so the face never goes blank and nothing is resized. The video has no source until a press gives it one
// (packages/seo/useInterviewerClip.js), so a visitor who never presses anything downloads no clip at all, and a page with no clips yet has no
// <video> at all (`withVideo` is false).
//
// The frame is whatever size its parent gives it (`className`): the home page and the screen on /pricing and /video-interview frame it
// differently. If the picture cannot be loaded, two letters on a plain tile stand in for it rather than a broken-image mark.
import { useEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import InterviewerInitials from '@/packages/seo/InterviewerInitials'
import { PHOTO_SIZE } from '@/packages/seo/interviewer-copy'

export default function InterviewerFace({ person, speaking = false, withVideo = false, videoRef, handlers, canPlay = false, onTap, className = '' }) {
  const [brokenFor, setBrokenFor] = useState(null) // the id of an interviewer whose picture could not be loaded
  const imageRef = useRef(null)
  const broken = brokenFor === person.id

  // A picture that failed before the page's scripts were running never told React, so look once when it is mounted and whenever the face changes.
  useEffect(() => {
    const image = imageRef.current
    if (image && image.complete && image.naturalWidth === 0) setBrokenFor(person.id)
  }, [person.id, person.still])

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-3xl border border-white/[0.1] bg-black/60 shadow-lg ${className}`}
      data-testid="stage-face"
      data-interviewer={person.id}
    >
      {broken ? (
        <InterviewerInitials name={person.name} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a fixed set of nine small files from our own folder, sized by the frame
        <img
          ref={imageRef}
          src={person.still}
          alt={person.alt}
          width={PHOTO_SIZE}
          height={PHOTO_SIZE}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          data-testid="stage-photo"
          onError={() => setBrokenFor(person.id)}
        />
      )}
      {withVideo && (
        <video
          ref={videoRef}
          playsInline
          preload="none"
          aria-hidden="true"
          tabIndex={-1}
          data-testid="stage-video"
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${speaking ? 'opacity-100' : 'opacity-0'}`}
          {...handlers}
        />
      )}
      {canPlay && !speaking && (
        <span aria-hidden="true" data-testid="stage-play-badge" className="pointer-events-none absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-sm">
          <Play className="h-3 w-3" aria-hidden="true" /> Play
        </span>
      )}
      {canPlay && onTap && (
        // Pressing the face does the same as the button under it, so it works where a finger lands first. The button under it is the one a
        // keyboard or a screen reader uses, so this one is out of the tab order and hidden from them (it would only say the same thing twice).
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={onTap} data-testid="stage-face-tap" className="absolute inset-0 cursor-pointer" />
      )}
    </div>
  )
}
